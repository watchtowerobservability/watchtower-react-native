'use strict';
// Phone side of the watch integrations (docs/product/sdk/watch-relay.md, watch-ingest.md): batches from a paired Apple Watch
// or Wear OS watch (relayed by the native receivers) or from a Garmin / Zepp companion go through the phone's client, so
// they follow its consent, release, environment and session, and use its queue and offline store.
const { get } = require('./client');
const { validate, toEvents } = require('./watch-map');

const SEEN_MAX = 2000;
const seen = new Set(); // at-least-once relays resend: an entry id is recorded once per process

/** Forward one watch batch (JSON string or object). `{ accepted, dropped, error? }`; never throws. */
function ingestWatchBatch(input) {
  const c = get();
  if (!c) return { accepted: 0, dropped: 0, error: 'no_client' };
  if (c.consent !== 'granted') return { accepted: 0, dropped: 0, error: 'no_consent' };
  const v = validate(input);
  if (v.error) return { accepted: 0, dropped: 0, error: v.error };
  let accepted = 0;
  let dropped = v.dropped;
  for (const e of toEvents(v.batch, c.now())) {
    if (seen.has(e.id)) { dropped++; continue; }
    seen.add(e.id);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
    c.record('error', e.name, e.attrs, undefined, undefined, { ts: e.ts, id: e.id });
    accepted++;
  }
  return { accepted, dropped };
}

/** What the watch is told: consent, release and environment of the phone's client (`wt_cfg` / `/wt/config`). */
function watchConfig(c) {
  return JSON.stringify({ v: 1, consent: c.consent, release: c.cfg.release || null, env: c.cfg.environment || null });
}

/**
 * Start receiving relayed batches and push the phone's consent and release to the watch. Call after `init`.
 * Returns `{ active, stop() }`; `active` is false when the native relay is not linked (tvOS, Expo Go, tests).
 * Options (tests): `native`, `emitter`, `reactNative`.
 */
function startWatchRelay(o = {}) {
  const none = { active: false, stop() {} };
  const c = get();
  if (!c) return none;
  let rn;
  try { rn = o.reactNative || require('react-native'); } catch (_) { return none; }
  const ios = rn.Platform && rn.Platform.OS === 'ios';
  const mod = o.native || (ios ? rn.NativeModules.WatchtowerWatchRelay : rn.NativeModules.WatchtowerRN);
  if (!mod || typeof mod.watchStart !== 'function') return none;
  const emitter = o.emitter || (ios ? new rn.NativeEventEmitter(mod) : rn.DeviceEventEmitter);
  const sub = emitter.addListener('WatchtowerWatchBatch', (s) => ingestWatchBatch(s));
  const push = () => { try { mod.watchConfig(watchConfig(c)); } catch (_) { /* best effort */ } };
  c.consentListeners.push(push);
  Promise.resolve(mod.watchStart()).then((backlog) => { (backlog || []).forEach(ingestWatchBatch); push(); }).catch(() => {});
  return {
    active: true,
    stop() { if (sub && sub.remove) sub.remove(); const i = c.consentListeners.indexOf(push); if (i >= 0) c.consentListeners.splice(i, 1); },
  };
}

module.exports = { ingestWatchBatch, startWatchRelay, watchConfig };
