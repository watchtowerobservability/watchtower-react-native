'use strict';
// Remote config, the Node SDK's sdk-config.ts in plain JS: poll `GET <endpoint>/v1/sdk-config[?service=]` (the app's key, ETag)
// every 60 s while the app is in the foreground. Telemetry only: minimum log level and sample rate per logger glob, once/throttle
// windows per key glob, kill switches, extra redaction regexes; `overrides` (expires_at unix s, optional service glob) win until
// they expire. A failed poll keeps the last good config; nothing here throws.
const { redact } = require('./redact');
const { setLogPolicy, windowMs } = require('./logger');

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
let current = {};
let service;
let unregister = [];

function globMatch(glob, name) {
  return new RegExp(`^${String(glob).split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(name);
}
const layers = () => {
  const t = Date.now() / 1000;
  const live = (current.overrides || []).filter((o) => o && o.expires_at > t && (!o.service || (service !== undefined && globMatch(o.service, service))));
  return [...live, current];
};
const first = (pick, name) => {
  if (name === undefined) return undefined;
  for (const l of layers()) {
    const list = pick(l);
    const hit = Array.isArray(list) ? list.find((r) => r && globMatch(r.logger ?? r.key ?? '', name)) : undefined;
    if (hit) return hit;
  }
  return undefined;
};
/** A kill switch (`calls`, `metrics`, ...) is on when the base config or a live override sets it. */
const killed = (k) => layers().some((l) => !!(l.kill && l.kill[k] === true));
const sdkConfig = () => current;

/** Apply a config document (also used by tests). */
function applySdkConfig(c, svc = service) {
  current = c && typeof c === 'object' ? c : {};
  service = svc;
  for (const off of unregister) off();
  unregister = [];
  const add = (p, o) => {
    try {
      const re = new RegExp(p, 'g');
      unregister.push(redact.register(o ? (_k, v) => (layers().includes(o) ? v.replace(re, '[redacted]') : undefined) : re));
    } catch (_) { /* invalid: skipped */ }
  };
  for (const p of current.redact || []) add(p);
  for (const o of current.overrides || []) for (const p of (o && o.redact) || []) add(p, o);
  setLogPolicy({
    level: (name) => { const l = first((x) => x.log_levels, name); return l && LEVELS.includes(l.level) ? l.level : undefined; },
    sample: (name) => { const r = first((x) => x.sample_rates, name); return r && typeof r.rate === 'number' ? r.rate : undefined; },
    window: (key) => { const w = first((x) => x.throttle_windows, key); return w ? windowMs(w.window) : undefined; },
  });
}

/** Poll now and every `everyMs` while `active()`; `onForeground` re-polls at once. Returns the stop function. */
function pollSdkConfig({ endpoint, headers, fetch, service: svc, everyMs = 60000, active = () => true }) {
  let etag = '';
  service = svc;
  const poll = async () => {
    if (!fetch || !active()) return;
    try {
      const h = { ...headers };
      delete h['Content-Type'];
      if (etag) h['If-None-Match'] = etag;
      const res = await fetch(`${endpoint}/v1/sdk-config${svc ? `?service=${encodeURIComponent(svc)}` : ''}`, { headers: h });
      if (!res || res.status === 304 || !res.ok) return;
      const body = await res.json();
      applySdkConfig((body && body.config) || {}, svc);
      etag = (res.headers && res.headers.get && res.headers.get('ETag')) || '';
    } catch (_) { /* keep the last good config */ }
  };
  poll();
  const t = setInterval(poll, everyMs);
  return { poll, stop: () => clearInterval(t) };
}

module.exports = { applySdkConfig, pollSdkConfig, sdkConfig, killed, globMatch };
