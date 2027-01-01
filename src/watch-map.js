'use strict';
// Watch error-log batch v1 (docs/product/sdk/watch-ingest.md): validation, PII scrubbing and the mapping to RUM error events.
// Self-contained and dependency free on purpose: sdks/zepp/app-side/watchtower-map.js is this file with another export line
// (a test keeps them identical), and the phone companion, the Zepp side service and the tests all run it.
const VERSION = 1;
const LIMITS = { batchBytes: 16384, entries: 50, type: 128, msg: 1024, stack: 8192, crumbs: 20, crumbMsg: 200, attrs: 16, attrKey: 64, attrVal: 256, id: 64 };
const SOURCES = { watchos: 'watchOS', wearos: 'Android', garmin: 'Garmin', zepp: 'ZeppOS' };
const LEVELS = ['warn', 'error', 'fatal'];

const RULES = [
  [/(?:\/Users\/|\/home\/|[A-Za-z]:[\\/]Users[\\/])[^/\\\s:'")\]]+/g, '~'],
  [/\b(https?:\/\/[^\s'"<>?#]+)[?#][^\s'"<>]*/gi, '$1'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[email]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted]'],
  [/\bBearer\s+[\w~+/.=-]{8,}/gi, '[redacted]'],
  [/\bwt[ps]_[A-Za-z0-9_-]{8,}/g, '[redacted]'],
];

/** Home directories become `~`, URLs lose query and fragment, emails and tokens are masked. */
function scrubText(s) {
  let out = String(s);
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}

const cut = (s, n) => (s.length > n ? s.slice(0, n) : s);
const str = (v, n) => cut(scrubText(v), n);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function entryOf(raw, i, sid) {
  if (!isObj(raw)) return null;
  const type = typeof raw.type === 'string' ? str(raw.type, LIMITS.type) : '';
  const msg = raw.msg === undefined || raw.msg === null ? '' : str(raw.msg, LIMITS.msg);
  if (!type && !msg) return null;
  const lvl = LEVELS.includes(raw.lvl) ? raw.lvl : 'error';
  const e = {
    id: typeof raw.id === 'string' && raw.id ? cut(raw.id, LIMITS.id) : `${sid}:${i}`,
    ts: Number.isFinite(raw.ts) ? Math.trunc(raw.ts) : 0,
    lvl, fatal: raw.fatal === true || lvl === 'fatal', type: type || 'Error', msg,
  };
  if (typeof raw.stack === 'string' && raw.stack) e.stack = str(raw.stack, LIMITS.stack);
  if (Array.isArray(raw.crumbs)) {
    e.crumbs = raw.crumbs.filter(isObj).slice(-LIMITS.crumbs).map((c) => ({
      ts: Number.isFinite(c.ts) ? Math.trunc(c.ts) : 0, cat: str(c.cat || 'log', 32), msg: str(c.msg ?? '', LIMITS.crumbMsg),
    }));
  }
  if (isObj(raw.attrs)) {
    e.attrs = {};
    for (const k of Object.keys(raw.attrs).slice(0, LIMITS.attrs)) {
      const v = raw.attrs[k];
      if (k.length > LIMITS.attrKey || k.startsWith('wt.')) continue;
      if (typeof v === 'string') e.attrs[k] = str(v, LIMITS.attrVal);
      else if (typeof v === 'number' || typeof v === 'boolean') e.attrs[k] = v;
    }
  }
  return e;
}

/**
 * Parse (a JSON string or an object), check and normalise one batch. Never throws.
 * `{ batch, dropped }` or `{ error }` (`too_large`, `bad_json`, `bad_version`, `bad_source`, `bad_app`, `no_entries`).
 */
function validate(input) {
  let b = input;
  if (typeof input === 'string') {
    if (input.length > LIMITS.batchBytes) return { error: 'too_large' };
    try { b = JSON.parse(input); } catch (_) { return { error: 'bad_json' }; }
  }
  if (!isObj(b)) return { error: 'bad_json' };
  if (b.v !== VERSION) return { error: 'bad_version' };
  if (!Object.prototype.hasOwnProperty.call(SOURCES, b.src)) return { error: 'bad_source' };
  const app = isObj(b.app) ? b.app : {};
  if (typeof app.id !== 'string' || !app.id) return { error: 'bad_app' };
  if (!Array.isArray(b.entries) || !b.entries.length) return { error: 'no_entries' };
  const sid = typeof b.sid === 'string' && b.sid ? cut(b.sid, LIMITS.id) : 'watch';
  const device = isObj(b.device) ? b.device : {};
  const raw = b.entries.slice(0, LIMITS.entries);
  const entries = raw.map((e, i) => entryOf(e, i, sid)).filter(Boolean);
  if (!entries.length) return { error: 'no_entries' };
  return {
    dropped: b.entries.length - entries.length,
    batch: {
      v: VERSION, src: b.src, sid,
      app: { id: str(app.id, LIMITS.id), version: typeof app.version === 'string' ? str(app.version, 64) : undefined },
      device: { model: typeof device.model === 'string' ? str(device.model, 64) : undefined, os: typeof device.os === 'string' ? str(device.os, 32) : undefined },
      entries,
    },
  };
}

/** RUM events (`{ id, ts, name, attrs }`, ts in ms) of a validated batch; the caller adds session, release and consent. */
function toEvents(batch, now = Date.now()) {
  const { src, sid, app, device } = batch;
  return batch.entries.map((e) => {
    const attrs = {
      'error.type': e.type, 'error.message': e.msg, 'crash.handled': !e.fatal, 'error.fatal': e.fatal, 'error.source': 'watch',
      'device.class': 'watch', 'os.name': SOURCES[src], 'watch.platform': src, 'watch.session_id': sid, 'watch.app_id': app.id,
    };
    if (e.stack) attrs['error.stack'] = e.stack;
    if (app.version) attrs['watch.app_version'] = app.version;
    if (device.model) attrs['watch.device_model'] = device.model;
    if (device.os) attrs['watch.os_version'] = device.os;
    if (e.crumbs && e.crumbs.length) attrs.breadcrumbs = JSON.stringify(e.crumbs);
    for (const k of Object.keys(e.attrs || {})) attrs[`watch.attr.${k}`] = e.attrs[k];
    return { id: e.id, ts: e.ts > 0 && e.ts <= now + 86400000 ? e.ts : now, name: e.type, attrs };
  });
}

// --- exports ---
module.exports = { VERSION, LIMITS, SOURCES, scrubText, validate, toEvents };
