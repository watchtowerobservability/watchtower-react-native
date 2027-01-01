'use strict';
const wt = require('../src');
const { installGlobalHandlers } = require('../src/errors');

const KEY = 'wtp_test_not_real';

function memStore() {
  const m = new Map();
  return { m, get: (k) => m.get(k) ?? null, set: (k, v) => { m.set(k, v); }, del: (k) => { m.delete(k); } };
}

afterEach(() => wt.close());

test('offline queue: refused batches are persisted and sent first on the next launch', async () => {
  const store = memStore();
  const down = jest.fn(() => Promise.reject(new Error('offline')));
  let c = wt.init({ key: KEY, service: 'shop', endpoint: 'http://edge:4318', native: null, fetch: down, captureErrors: false, network: false, stalls: false, offlineStore: store });
  wt.captureMessage('while offline');
  await c.flush();
  expect(store.m.size).toBe(1);
  wt.close();

  const sent = [];
  const up = jest.fn((url, init) => { sent.push(JSON.parse(init.body)); return Promise.resolve({ ok: true, status: 202 }); });
  c = wt.init({ key: KEY, service: 'shop', endpoint: 'http://edge:4318', native: null, fetch: up, captureErrors: false, network: false, stalls: false, offlineStore: store });
  await c.flush();
  const msgs = sent.flatMap((b) => b.events || []).map((e) => e.attrs && e.attrs['error.message']);
  expect(msgs).toContain('while offline');
  expect(store.m.size).toBe(0);
});

test('fatal JS error without the native module ends the session as crashed', async () => {
  const sent = [];
  const fetch = jest.fn((url, init) => { sent.push(JSON.parse(init.body)); return Promise.resolve({ ok: true, status: 202 }); });
  const c = wt.init({ key: KEY, service: 'shop', endpoint: 'http://edge:4318', native: null, fetch, captureErrors: false, network: false, stalls: false, offlineStore: false });
  let handler;
  const ErrorUtils = { getGlobalHandler: () => () => {}, setGlobalHandler: (f) => { handler = f; } };
  installGlobalHandlers(c, { ErrorUtils, __wtRejectionTracking: { enable() {} } });
  handler(new Error('boom'), true);
  await c.flush();
  const end = sent.flatMap((b) => b.events || []).find((e) => e.name === 'session_end');
  expect(end.attrs).toMatchObject({ 'session.end_reason': 'crash', 'session.crashed': true });
});
