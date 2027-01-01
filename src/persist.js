'use strict';
// Key-value store for the offline queue: react-native-mmkv when the app installed it (sync, survives a crash
// mid-write), else @react-native-async-storage/async-storage, else none (memory only). Both are optional peers,
// detected at runtime. Every method resolves and never throws.

function mmkv() {
  try {
    const { MMKV } = require('react-native-mmkv');
    const s = new MMKV({ id: 'watchtower' });
    return {
      kind: 'mmkv',
      get: async (k) => s.getString(k) ?? null,
      set: async (k, v) => s.set(k, v),
      del: async (k) => s.delete(k),
    };
  } catch (_) { return null; }
}

function asyncStorage() {
  try {
    const m = require('@react-native-async-storage/async-storage');
    const s = m.default || m;
    if (!s || typeof s.getItem !== 'function') return null;
    return { kind: 'async-storage', get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v), del: (k) => s.removeItem(k) };
  } catch (_) { return null; }
}

function safe(s) {
  if (!s) return null;
  const wrap = (f, d) => (...a) => Promise.resolve().then(() => f(...a)).catch(() => d);
  return { kind: s.kind, get: wrap(s.get, null), set: wrap(s.set, undefined), del: wrap(s.del, undefined) };
}

/** `override`: a store object (`{get,set,del}`, tests or custom), `false` (no persistence) or undefined (detect). */
function openStore(override) {
  if (override === false) return null;
  return safe(override || mmkv() || asyncStorage());
}

module.exports = { openStore };
