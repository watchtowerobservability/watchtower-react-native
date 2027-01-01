'use strict';
// Named logger, the Node SDK's API; a plain-JS port of sdks/browser/src/logger.ts (keep the two aligned):
// both arg orders give one record, Errors become OTel exception.* (causes up to 3 levels), child, once, throttle, sample.
// once/throttle state is per app session (one JS runtime).

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
const UNIT = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
const { redactRecord, stringifyRedacted, explain } = require('./redact');
const SECRET = /pass|secret|token|auth|cookie|key|session|card|cvv/i;

function windowMs(w) {
  if (typeof w === 'number') return w;
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/.exec(String(w).trim());
  return m ? Number(m[1]) * UNIT[m[2]] : 6e4;
}

const prim = (v) => ['string', 'number', 'boolean'].includes(typeof v);

function errorAttrs(e, out = {}, pre = 'exception', depth = 0) {
  out[`${pre}.type`] = e.name || 'Error';
  out[`${pre}.message`] = String(e.message ?? '');
  if (e.stack) out[`${pre}.stacktrace`] = String(e.stack);
  for (const k of Object.keys(e)) {
    const v = e[k];
    if (k !== 'cause' && prim(v) && !SECRET.test(k)) out[`${pre}.${k}`] = v;
  }
  const c = e.cause;
  if (c instanceof Error && depth < 2) errorAttrs(c, out, `${pre}.cause`, depth + 1);
  else if (c !== undefined && prim(c) && depth < 3) out[`${pre}.cause.message`] = String(c);
  return out;
}

function normalize(a, b, base = {}) {
  let msg = a;
  let raw = b;
  if (a !== null && typeof a === 'object' && !(a instanceof Error) && (typeof b === 'string' || b === undefined)) [msg, raw] = [b, a];
  const out = {};
  const put = (o) => {
    for (const [k, v] of Object.entries(o)) {
      if (v instanceof Error) errorAttrs(v, out);
      else if (prim(v)) out[k] = v;
      else if (v != null) {
        try { out[k] = stringifyRedacted(v).slice(0, 2048); } catch (_) { /* cyclic: dropped */ }
      }
    }
  };
  put(base);
  if (raw instanceof Error) errorAttrs(raw, out);
  else if (raw && typeof raw === 'object') put(raw);
  if (msg instanceof Error) { errorAttrs(msg, out); msg = msg.message; }
  return [msg == null ? String(out['exception.message'] ?? '') : String(msg), out];
}

// Remote config hooks (remote-config.js): minimum level, sample rate per logger name, window (ms) per once/throttle key.
const ORDER = { trace: 0, debug: 1, info: 2, warn: 3, error: 4, fatal: 5 };
let policy = {};
const setLogPolicy = (p) => { policy = p || {}; };
const call = (f, x) => { try { return f ? f(x) : undefined; } catch (_) { return undefined; } };
const windowAttr = (ms) => (ms ? { 'log.window_s': Math.max(1, Math.round(ms / 1000)) } : {});

// withContext: RN has no AsyncLocalStorage, so the context holds for the synchronous part of `fn` and, when `fn`
// returns a promise, until it settles (concurrent async scopes can overlap). shortcut: no per-task isolation, upgrade if RN gets ALS.
let CTX = {};
function withContext(attrs, fn) {
  const prev = CTX;
  CTX = { ...prev, ...attrs };
  let r;
  try { r = fn(); } catch (e) { CTX = prev; throw e; }
  if (r && typeof r.then === 'function') return r.finally(() => { CTX = prev; });
  CTX = prev;
  return r;
}
const getContext = () => CTX;

const SESSION = { seen: new Set(), th: new Map() };

/** `sink(level, message, attrs)`; `o.fresh` gives the logger its own once/throttle state (tests). */
function makeLogger(name, sink, o = {}) {
  const st = o.fresh ? { seen: new Set(), th: new Map() } : SESSION;
  return build(name, {}, sink, { now: o.now || Date.now, random: o.random || Math.random, ...st });
}

function build(name, base, sink, sh) {
  const emit = (level, a, b, extra) => {
    try {
      const min = call(policy.level, name);
      if (min && ORDER[level] < ORDER[min]) return;
      const rate = call(policy.sample, name);
      if (rate !== undefined && rate < 1 && !(sh.random() < rate)) return;
      const [m, at] = normalize(a, b, { ...CTX, ...base });
      const all = { ...at, ...extra, 'logger.name': name, ...(rate !== undefined && rate < 1 ? { 'sample.rate': rate } : {}) };
      sink(level, ...redactRecord(m, all));
    } catch (_) { /* a logger never throws into the app */ }
  };
  const flushThrottle = (key, t) => {
    if (t.n > 0) emit(t.level, t.msg, t.attrs, { 'repeat.count': t.n, 'throttle.key': key, 'log.dedupe_key': key });
    t.n = 0;
  };
  const log = {};
  for (const l of LEVELS) log[l] = (a, b) => emit(l, a, b);
  log.child = (attrs) => build(name, { ...base, ...attrs }, sink, sh);
  log.once = (key, level, msg, attrs) => {
    const k = `${name}\u0000${key}`;
    if (sh.seen.has(k)) return;
    sh.seen.add(k);
    emit(level, msg, attrs, { 'log.dedupe_key': key, ...windowAttr(call(policy.window, key)) });
  };
  log.throttle = (key, window, level, msg, attrs) => {
    const now = sh.now();
    const k = `${name}\u0000${key}`;
    const t = sh.th.get(k);
    if (t && now < t.until) { Object.assign(t, { n: t.n + 1, level, msg, attrs }); return; }
    if (t) flushThrottle(key, t);
    const ms = call(policy.window, key) || windowMs(window);
    const nt = { until: now + ms, n: 0, level, msg, attrs };
    sh.th.set(k, nt);
    emit(level, msg, attrs, { 'log.dedupe_key': key, ...windowAttr(ms) });
    const timer = setTimeout(() => { if (sh.th.get(k) === nt) { flushThrottle(key, nt); sh.th.delete(k); } }, ms);
    if (timer && timer.unref) timer.unref();
  };
  log.sample = (rate, level, msg, attrs) => { if (sh.random() < rate) emit(level, msg, attrs, { 'sample.rate': rate }); };
  return log;
}

// shortcut: nested objects are redacted while stringified, so their inner fields are not listed in `masked`; flatten if asked.
/** A record after this app's redaction and which rule masked each field (`msg` is the body). */
function scrubPreview(rec) {
  const [m0, a0] = normalize((rec && (rec.msg ?? rec.body)) ?? '', rec && rec.attrs);
  const [m1, a1] = redactRecord(m0, { ...a0 });
  const masked = {};
  if (m1 !== m0) masked.msg = explain('log.body', m0);
  for (const k of Object.keys(a0)) if (a1[k] !== a0[k]) masked[k] = explain(k, a0[k]);
  return { body: m1, attrs: a1, masked };
}

module.exports = { makeLogger, setLogPolicy, scrubPreview, withContext, getContext, normalize, errorAttrs, windowMs, LEVELS };
