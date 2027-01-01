'use strict';
const wt = require('../src');
const { makeLogger } = require('../src/logger');

const KEY = 'wtp_test_not_real';

function memStore(init) {
  const m = new Map(init ? [['wt.offline.v1', init]] : []);
  return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => m.set(k, v), del: async (k) => m.delete(k) };
}

function start(extra = {}) {
  const sent = [];
  let up = true;
  const fetch = jest.fn((url, init) => {
    if (!up) return Promise.reject(new Error('offline'));
    sent.push({ url, body: JSON.parse(init.body) });
    return Promise.resolve({ ok: true, status: 202 });
  });
  const c = wt.init({ key: KEY, service: 'shop', endpoint: 'http://edge:4318', native: null, fetch, captureErrors: false, network: false, stalls: false, ...extra });
  return { c, sent, setUp: (v) => (up = v) };
}

const attrs = (rec) => Object.fromEntries(rec.attributes.map((a) => [a.key, Object.values(a.value)[0]]));

afterEach(() => wt.close());

test('both arg orders give one record; errors become exception.*', () => {
  const out = [];
  const log = makeLogger('ebay:signature', (l, m, a) => out.push([l, m, a]), { fresh: true });
  log.info('sold', { userId: 7 });
  log.info({ userId: 7 }, 'sold');
  expect(out[0]).toEqual(out[1]);
  const err = Object.assign(new Error('upload failed'), { cause: new TypeError('closed'), code: 'E1', token: 'x' });
  log.error('x', { err, userId: 1 });
  log.error(err);
  expect(out[2][2]).toMatchObject({ 'exception.type': 'Error', 'exception.message': 'upload failed', 'exception.code': 'E1', 'exception.cause.type': 'TypeError', userId: 1 });
  expect(out[2][2]['exception.token']).toBeUndefined();
  expect(out[3][1]).toBe('upload failed');
});

test('once, throttle and sample', () => {
  jest.useFakeTimers();
  let t = 0;
  const out = [];
  const log = makeLogger('n', (l, m, a) => out.push(a), { fresh: true, now: () => t, random: () => 0.5 });
  log.once('k', 'warn', 'm');
  log.once('k', 'warn', 'm');
  expect(out).toHaveLength(1);
  log.throttle('k', '1m', 'error', 'down', { n: 1 });
  log.throttle('k', '1m', 'error', 'down', { n: 2 });
  t = 60000;
  jest.advanceTimersByTime(60000);
  expect(out[2]).toMatchObject({ n: 2, 'repeat.count': 1 });
  log.sample(0.4, 'info', 'x');
  log.sample(0.6, 'info', 'x');
  expect(out[3]['sample.rate']).toBe(0.6);
  expect(out).toHaveLength(4);
  jest.useRealTimers();
});

test('logger records go to /v1/logs as OTLP with logger.name, session and lucida ids', async () => {
  const { sent } = start({ lucida: { getSessionId: () => 'ls', getDistinctId: () => 'ld' } });
  wt.logger('ebay:signature').child({ jobId: 'j' }).warn({ platform: 'ebay' }, 'slow');
  await wt.flush();
  const req = sent.find((s) => s.url === 'http://edge:4318/v1/logs');
  const rec = req.body.resourceLogs[0].scopeLogs[0].logRecords[0];
  expect(rec.severityText).toBe('WARN');
  expect(rec.body.stringValue).toBe('slow');
  expect(attrs(rec)).toMatchObject({ 'logger.name': 'ebay:signature', jobId: 'j', platform: 'ebay', 'lucida.session_id': 'ls', 'lucida.distinct_id': 'ld' });
  expect(attrs(rec)['session.id']).toBeTruthy();
});

test('offline: unsent events and logs persist and go out on the next launch', async () => {
  const store = memStore();
  const a = start({ offlineStore: store });
  a.setUp(false);
  wt.captureMessage('m');
  wt.logger('x').info('hello');
  await wt.flush();
  expect(JSON.parse(store.m.get('wt.offline.v1')).logs).toHaveLength(1);
  wt.close();
  const b = start({ offlineStore: store });
  await wt.flush();
  expect(b.sent.map((s) => s.url).sort()).toEqual(['http://edge:4318/v1/logs', 'http://edge:4318/v1/rum/events']);
  expect(store.m.has('wt.offline.v1')).toBe(false);
});

test('foreground flushes, background persists', async () => {
  let cb;
  const reactNative = { AppState: { addEventListener: (_e, f) => { cb = f; return { remove() {} }; } } };
  const store = memStore();
  const { c } = start({ offlineStore: store, reactNative });
  c.flush = jest.fn(() => Promise.resolve());
  c.persist = jest.fn(() => Promise.resolve());
  cb('active');
  cb('background');
  expect(c.flush).toHaveBeenCalledTimes(1);
  expect(c.persist).toHaveBeenCalledTimes(1);
});

test('a fatal JS error ends the session as crashed (crash-free sessions)', async () => {
  const { sent } = start();
  wt.captureException(new Error('boom'), { 'crash.handled': false });
  await wt.flush();
  const ev = sent.flatMap((s) => s.body.events || []);
  expect(ev.find((e) => e.name === 'session_end').attrs['session.end_reason']).toBe('crash');
});

test('withContext stamps records inside (sync and until the promise settles); strict redaction', async () => {
  const out = [];
  const log = makeLogger('job', (l, m, a) => out.push(a), { fresh: true });
  wt.withContext({ jobId: 'j1' }, () => log.info('a', { apiKey: 'k', accessToken: 't', n: 1 }));
  log.info('b');
  let release;
  const p = wt.withContext({ jobId: 'j2' }, () => new Promise((r) => { release = r; }));
  log.info('c');
  release(); await p;
  log.info('d');
  expect(out[0]).toMatchObject({ jobId: 'j1', apiKey: '[redacted]', accessToken: '[redacted]', n: 1 });
  expect(out[1].jobId).toBeUndefined();
  expect(out[2].jobId).toBe('j2');
  expect(out[3].jobId).toBeUndefined();
});

test('optOut clears the user and the persisted queue', async () => {
  const { c } = start({ offlineStore: memStore() });
  wt.setUser({ id: 'u1' });
  wt.optOut();
  expect(c.consent).toBe('denied');
  expect(c.userHash).toBeUndefined();
  expect(c.queue).toEqual([]);
});
