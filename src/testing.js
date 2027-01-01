'use strict';
// `@watchtowerobservability/react-native/testing`: framework-free logger spies (jest/vitest-compatible `mock.calls`,
// `_isMockFunction`, so `toHaveBeenCalledWith` works) and `captured()`, the calls every stub logger has recorded.
const seen = [];
const METHODS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'once', 'throttle', 'sample'];

let order = 0;
/** One spy; `impl` runs on every call (its result or throw is recorded). */
function stubFn(name = 'stubFn', impl) {
  const fn = function (...a) {
    fn.mock.calls.push(a);
    fn.mock.lastCall = a;
    fn.mock.contexts.push(this);
    fn.mock.instances.push(this);
    fn.mock.invocationCallOrder.push(++order);
    try { const v = impl ? impl(...a) : undefined; fn.mock.results.push({ type: 'return', value: v }); return v; } catch (e) { fn.mock.results.push({ type: 'throw', value: e }); throw e; }
  };
  const fresh = () => ({ calls: [], results: [], instances: [], contexts: [], invocationCallOrder: [] });
  fn.mock = fresh();
  fn._isMockFunction = true;
  fn.getMockName = () => name;
  fn.mockClear = () => { fn.mock = fresh(); return fn; };
  return fn;
}

/** A Logger whose every method is a spy that records and does nothing (`child` returns the same stub); `overrides` replace methods. */
function stubLogger(overrides = {}) {
  const s = {};
  for (const m of METHODS) {
    s[m] = stubFn(m, (...a) => { seen.push({ method: m, args: a }); return overrides[m] ? overrides[m](...a) : undefined; });
  }
  s.child = stubFn('child', (...a) => (overrides.child ? overrides.child(...a) : s));
  return s;
}

/** Every call made on any stub logger (`{ method, args }`), optionally only `method`; `captured.reset()` clears. */
function captured(method) { return method ? seen.filter((r) => r.method === method) : seen.slice(); }
captured.reset = () => { seen.length = 0; };

/**
 * In-memory transport for `init({ fetch, native: null })`: nothing leaves the process. `requests` holds every POST
 * (`{ url, headers, body }`), `events()` the RUM events sent and `logs()` the OTLP log records, so a suite can assert that
 * nothing was sent without consent and that PII was scrubbed. `status` makes the next answers fail (e.g. 503 for the offline path).
 */
function memoryTransport() {
  const t = {
    requests: [],
    status: 202,
    fetch: async (url, init) => {
      t.requests.push({ url, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      return { ok: t.status < 300, status: t.status, json: async () => ({}) };
    },
    events: () => t.requests.filter((r) => r.url.endsWith('/v1/rum/events')).flatMap((r) => r.body.events),
    logs: () => t.requests.filter((r) => r.url.endsWith('/v1/logs')).flatMap((r) => r.body.resourceLogs.flatMap((l) => l.scopeLogs.flatMap((s) => s.logRecords))),
    clear: () => { t.requests.length = 0; },
  };
  return t;
}

module.exports = { stubFn, stubLogger, captured, memoryTransport };
