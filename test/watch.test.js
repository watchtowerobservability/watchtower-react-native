'use strict';
const wt = require('../src');
const { memoryTransport } = require('../src/testing');
const { validate, toEvents, scrubText, LIMITS } = require('../src/watch-map');

const KEY = 'wtp_test_not_real';
const start = (o = {}) => {
  const t = memoryTransport();
  const c = wt.init({ key: KEY, service: 'shop', release: '2.0.0', native: null, fetch: t.fetch, captureErrors: false, network: false, stalls: false, remoteConfig: false, ...o });
  return { t, c };
};
afterEach(() => wt.close());

const batch = (over = {}) => ({
  v: 1, src: 'garmin', sid: 's1', app: { id: 'com.crossly.watch', version: '1.4.0' }, device: { model: 'fenix7', os: '8.1' },
  entries: [{ id: 'e1', ts: Date.now(), lvl: 'error', type: 'ParseError', msg: 'bad value', stack: 'at parse (pkg.mc:12)' }], ...over,
});

test('scrubText: home dirs to ~, URL queries and fragments cut, emails and tokens masked', () => {
  expect(scrubText('open /Users/jane/app/x.js and /home/bob/y C:\\Users\\Al\\z')).toBe('open ~/app/x.js and ~/y ~\\z');
  expect(scrubText('GET https://api.x.com/v1/a?token=abc&u=1#frag ok')).toBe('GET https://api.x.com/v1/a ok');
  expect(scrubText('mail a.b@example.co.uk now')).toBe('mail [email] now');
  expect(scrubText('Bearer abcdefghijkl and wtp_abcdefghij12')).toBe('[redacted] and [redacted]');
});

test('validate: limits, version, source, app', () => {
  expect(validate('{not json').error).toBe('bad_json');
  expect(validate('x'.repeat(LIMITS.batchBytes + 1)).error).toBe('too_large');
  expect(validate(batch({ v: 2 })).error).toBe('bad_version');
  expect(validate(batch({ src: 'palm' })).error).toBe('bad_source');
  expect(validate(batch({ app: {} })).error).toBe('bad_app');
  expect(validate(batch({ entries: [] })).error).toBe('no_entries');
  const many = validate(batch({ entries: Array.from({ length: 80 }, (_, i) => ({ type: 'E', msg: String(i) })) }));
  expect(many.batch.entries).toHaveLength(LIMITS.entries);
  const long = validate(batch({ entries: [{ type: 'E', msg: 'm'.repeat(5000), stack: 's'.repeat(20000), attrs: { 'wt.tenant': 'x', ok: 1, n: { nested: true } } }] }));
  expect(long.batch.entries[0].msg).toHaveLength(LIMITS.msg);
  expect(long.batch.entries[0].stack).toHaveLength(LIMITS.stack);
  expect(long.batch.entries[0].attrs).toEqual({ ok: 1 });
  expect(validate(batch({ entries: [null, 7, { type: 'E' }] })).dropped).toBe(2);
});

test('toEvents maps one entry to an error event with watch context', () => {
  const [e] = toEvents(validate(batch()).batch, 5e12);
  expect(e.name).toBe('ParseError');
  expect(e.attrs).toMatchObject({
    'error.message': 'bad value', 'crash.handled': true, 'error.source': 'watch', 'device.class': 'watch', 'os.name': 'Garmin',
    'watch.platform': 'garmin', 'watch.app_version': '1.4.0', 'watch.device_model': 'fenix7', 'watch.session_id': 's1',
  });
});

test('nothing is recorded without consent, and a denial mid-run stops relayed batches', async () => {
  const { t } = start({ consent: 'denied' });
  expect(wt.ingestWatchBatch(batch())).toEqual({ accepted: 0, dropped: 0, error: 'no_consent' });
  await wt.flush();
  expect(t.requests).toHaveLength(0);
  wt.setConsent('granted');
  expect(wt.ingestWatchBatch(batch()).accepted).toBe(1);
  wt.setConsent('denied');
  expect(wt.ingestWatchBatch(batch({ entries: [{ type: 'E', msg: 'x', id: 'new' }] })).error).toBe('no_consent');
  await wt.flush();
  expect(t.requests).toHaveLength(0);
});

test('granted: the phone client sends it with its release, the watch time and a stable id; a resend is not recorded twice', async () => {
  const { t } = start();
  const ts = Date.now() - 60000;
  const b = batch({ entries: [{ id: 'dup-1', ts, type: 'E', msg: 'm' }] });
  expect(wt.ingestWatchBatch(b)).toEqual({ accepted: 1, dropped: 0 });
  expect(wt.ingestWatchBatch(JSON.stringify(b))).toEqual({ accepted: 0, dropped: 1 });
  await wt.flush();
  const ev = t.events();
  expect(ev).toHaveLength(1);
  expect(ev[0]).toMatchObject({ id: 'dup-1', type: 'error', ts_ns: ts * 1e6 });
  expect(t.requests[0].body.app.release).toBe('2.0.0');
});

test('PII: the phone scrubs what the watch sent, and JS errors too', async () => {
  const { t } = start();
  wt.ingestWatchBatch(batch({ entries: [{ id: 'p1', type: 'E', msg: 'user bob@x.org at /Users/bob/w', stack: 'GET https://a.b/c?secret=1', attrs: { url: 'https://a.b/?q=1' } }] }));
  wt.captureException(new Error('failed for jane@x.org in /home/jane/app?x'));
  await wt.flush();
  const text = JSON.stringify(t.events());
  expect(text).not.toMatch(/bob|jane|secret=1|q=1/);
  expect(text).toContain('~/w');
});

test('JS errors are not sent without consent', async () => {
  const { t } = start({ consent: 'denied' });
  wt.captureException(new Error('x'));
  await wt.flush();
  expect(t.requests).toHaveLength(0);
});

test('startWatchRelay: batches from the native emitter are ingested, consent and release go to the watch, stop detaches', async () => {
  const { t } = start();
  const sent = [];
  let handler;
  const removed = [];
  const native = { watchStart: () => Promise.resolve([JSON.stringify(batch({ entries: [{ id: 'backlog', type: 'E', msg: 'old' }] }))]), watchConfig: (j) => sent.push(JSON.parse(j)) };
  const emitter = { addListener: (n, f) => { expect(n).toBe('WatchtowerWatchBatch'); handler = f; return { remove: () => removed.push(1) }; } };
  const r = wt.startWatchRelay({ native, emitter, reactNative: { Platform: { OS: 'android' }, NativeModules: {} } });
  expect(r.active).toBe(true);
  await new Promise((res) => setImmediate(res));
  expect(sent[0]).toEqual({ v: 1, consent: 'granted', release: '2.0.0', env: null });
  handler(JSON.stringify(batch({ src: 'wearos', entries: [{ id: 'live', type: 'Crash', msg: 'x', fatal: true }] })));
  wt.setConsent('denied');
  expect(sent[1].consent).toBe('denied');
  r.stop();
  expect(removed).toHaveLength(1);
  wt.setConsent('granted');
  expect(sent).toHaveLength(2);
  await wt.flush();
  expect(t.events().map((e) => e.id).sort()).toEqual([]); // denied wiped the queue before it was flushed
});

test('startWatchRelay without the native module is inactive, never throws', () => {
  start();
  expect(wt.startWatchRelay({ reactNative: { Platform: { OS: 'ios' }, NativeModules: {} } }).active).toBe(false);
  wt.close();
  expect(wt.startWatchRelay().active).toBe(false);
});
