'use strict';
const wt = require('../src');
const { makeLogger } = require('../src/logger');
const { applySdkConfig, pollSdkConfig } = require('../src/remote-config');
const { stubLogger, captured } = require('../src/testing');

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlX3h4';
const rec = () => { const out = []; return { out, log: (n = 'app') => makeLogger(n, (l, m, a) => out.push({ l, m, a }), { fresh: true }) }; };

afterEach(() => { applySdkConfig({}); wt.close(); });

test('strict preset: key names at any depth, JWT/Bearer in msg and exception fields', () => {
  const { out, log } = rec();
  const err = new Error(`bad ${JWT}`, { cause: new Error('Bearer abcdefgh12345') });
  log().error(`auth ${JWT}`, { userEmail: 'a@b.c', count: 3, user: { profile: { phone: '+1', name: 'Al' } }, err });
  const { m, a } = out[0];
  expect(m).toBe('auth [redacted]');
  expect(a.userEmail).toBe('[redacted]');
  expect(a.count).toBe(3);
  expect(JSON.parse(a.user)).toEqual({ profile: { phone: '[redacted]', name: 'Al' } });
  expect(a['exception.message']).toBe('bad [redacted]');
  expect(a['exception.stacktrace']).not.toContain('eyJ');
  expect(a['exception.cause.message']).toBe('[redacted]');
});

test('redact.keys and redact.register, with undo; scrubPreview names the rule', () => {
  const { out, log } = rec();
  const offK = wt.redact.keys([/^x-internal-/, 'stripeRef']);
  const offR = wt.redact.register(/ORD-\d+/);
  log().info('order ORD-42', { 'x-internal-id': 5, stripeRef: 'r', plain: 'ORD-1' });
  expect(out[0]).toMatchObject({ m: 'order [redacted]', a: { 'x-internal-id': '[redacted]', stripeRef: '[redacted]', plain: '[redacted]' } });
  const p = wt.scrubPreview({ msg: `t ${JWT}`, attrs: { token: 'x', stripeRef: 'y', note: 'ORD-9', ok: 'fine' } });
  expect(p.masked).toEqual({ msg: 'value:jwt', token: 'strict:key', stripeRef: 'redactKeys', note: 'value:registered' });
  offK(); offR();
  log().info('ORD-1', { stripeRef: 'r' });
  expect(out[1]).toMatchObject({ m: 'ORD-1', a: { stripeRef: 'r' } });
});

test('testing: stubLogger spies are jest-compatible; captured() collects', () => {
  captured.reset();
  const log = stubLogger({ warn: () => 'w' });
  log.child({ a: 1 }).info('hi', { x: 1 });
  expect(log.info).toHaveBeenCalledWith('hi', { x: 1 });
  expect(log.info._isMockFunction).toBe(true);
  expect(log.warn('z')).toBe('w');
  expect(captured().map((c) => c.method)).toEqual(['info', 'warn']);
  expect(captured('info')[0].args).toEqual(['hi', { x: 1 }]);
});

test('remote config: level per glob, sample, windows, redaction, kill, expired override', () => {
  const { out, log } = rec();
  const past = Date.now() / 1000 - 10, future = Date.now() / 1000 + 600;
  applySdkConfig({
    log_levels: [{ logger: 'ebay:*', level: 'warn' }], sample_rates: [{ logger: 'noisy', rate: 0 }],
    throttle_windows: [{ key: 'k*', window: '2m' }], redact: ['SKU-\\d+'], kill: { metrics: true },
    overrides: [{ id: 'o1', expires_at: past, log_levels: [{ logger: 'ebay:*', level: 'trace' }] }, { id: 'o2', expires_at: future, service: 'shop', kill: { calls: true } }],
  }, 'shop');
  log('ebay:sig').info('dropped');
  log('ebay:sig').warn('kept SKU-7');
  log('noisy').error('sampled out');
  log('other').once('k1', 'info', 'o');
  expect(out.map((r) => r.m)).toEqual(['kept [redacted]', 'o']);
  expect(out[1].a).toMatchObject({ 'log.dedupe_key': 'k1', 'log.window_s': 120 });
  expect(wt.killed('metrics')).toBe(true);
  expect(wt.killed('calls')).toBe(true);
  applySdkConfig({});
  log('ebay:sig').info('back');
  expect(out).toHaveLength(3);
  expect(wt.killed('metrics')).toBe(false);
});

test('poll: service param, ETag, 304, paused in background', async () => {
  const calls = [];
  let active = true;
  const fetch = jest.fn(async (url, init) => {
    calls.push({ url, h: init.headers });
    if (init.headers['If-None-Match']) return { ok: false, status: 304 };
    return { ok: true, status: 200, headers: { get: () => 'W/"1"' }, json: async () => ({ config: { log_levels: [{ logger: '*', level: 'error' }] } }) };
  });
  const p = pollSdkConfig({ endpoint: 'http://edge', headers: { Authorization: 'Bearer wtp_x' }, fetch, service: 'my app', active: () => active, everyMs: 1e9 });
  await new Promise((r) => setTimeout(r, 0));
  expect(calls[0].url).toBe('http://edge/v1/sdk-config?service=my%20app');
  expect(wt.sdkConfig().log_levels[0].level).toBe('error');
  await p.poll();
  expect(calls[1].h['If-None-Match']).toBe('W/"1"');
  active = false;
  await p.poll();
  expect(calls).toHaveLength(2);
  p.stop();
});

test('init polls by default, remoteConfig:false disables, background pauses', async () => {
  let handler;
  const reactNative = { AppState: { addEventListener: (_e, cb) => { handler = cb; return { remove() {} }; } } };
  const fetch = jest.fn(async () => ({ ok: false, status: 304 }));
  const base = { key: 'wtp_test', service: 'shop', endpoint: 'http://edge', native: null, fetch, captureErrors: false, network: false, stalls: false, offlineStore: false, reactNative };
  wt.init({ ...base, remoteConfig: false });
  expect(fetch.mock.calls.filter(([u]) => u.includes('sdk-config'))).toHaveLength(0);
  const c = wt.init(base);
  await new Promise((r) => setTimeout(r, 0));
  const n = () => fetch.mock.calls.filter(([u]) => u.includes('sdk-config')).length;
  expect(n()).toBe(1);
  handler('background');
  await c.remote.poll();
  expect(n()).toBe(1);
  handler('active');
  expect(n()).toBe(2);
});
