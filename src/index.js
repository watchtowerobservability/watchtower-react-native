'use strict';
const { Client, get, setClient } = require('./client');
const errors = require('./errors');
const perf = require('./perf');
const nav = require('./navigation');
const { sendFeedback } = require('./feedback');
const storage = require('./storage');
const logmod = require('./logger');
const { makeLogger } = logmod;
const { redact } = require('./redact');
const remote = require('./remote-config');
const focus = require('./focus');
const watch = require('./watch');

/** Foreground: send what is queued (also what an earlier offline run stored). Background: end the session (JS-only), store what is unsent. */
function installAppState(c, rn) {
  try {
    const { AppState } = rn || require('react-native');
    const sub = AppState.addEventListener('change', (s) => {
      c.foreground = s === 'active';
      if (s === 'active') { c.resumeSession(); c.flush(); if (c.remote) c.remote.poll(); } else if (s === 'background') { c.endSession(); c.persist(); }
    });
    c.cleanups.push(() => sub && sub.remove && sub.remove());
  } catch (_) { /* not in a React Native runtime (tests, SSR) */ }
}

/** Start Watchtower. Call once, as early as possible (top of index.js). Returns the client; never throws on a bad runtime, only on a missing key. */
function init(options) {
  const c = setClient(new Client(options));
  nav.resetNavigationState();
  const o = options || {};
  if (o.captureErrors !== false) errors.installGlobalHandlers(c);
  if (o.network !== false) perf.installNetwork(c);
  if (o.stalls !== false) perf.installStallDetector(c);
  installAppState(c, o.reactNative);
  if (focus.isTV(o.reactNative)) {
    focus.resetFocus();
    c.context = { 'device.class': 'tv', ...c.context };
    if (o.remoteKeys !== false) c.cleanups.push(focus.installRemoteKeys(c, o.reactNative));
  }
  if (o.remoteConfig !== false && c.fetch) {
    // paused while backgrounded (AppState), re-polled on foreground
    c.remote = remote.pollSdkConfig({ endpoint: c.cfg.endpoint, headers: c.headers(), fetch: c.fetch, service: c.cfg.service, active: () => c.foreground !== false });
    c.cleanups.push(() => { c.remote.stop(); remote.applySdkConfig({}); });
  }
  return c;
}

const lazy = () => require('./components');

module.exports = {
  init,
  captureException: errors.captureException,
  captureMessage: errors.captureMessage,
  addBreadcrumb(category, message, data) { const c = get(); if (c) c.breadcrumb(category, message, data); },
  /** Attributes added to every later event (not `wt.*`). */
  setContext(attrs) { const c = get(); if (c) c.context = { ...c.context, ...attrs }; },
  /** Named logger, the Node SDK's API (both arg orders, Errors to exception.*, child, once, throttle, sample); OTLP log records. */
  logger(name) { return makeLogger(String(name), (level, msg, attrs) => { const c = get(); if (c) c.log(level, msg, attrs); }); },
  /** Run `fn` with `attrs` on every log record inside it (sync part, and until a returned promise settles). */
  withContext: logmod.withContext,
  getContext: logmod.getContext,
  /** `redact.keys(...)`, `redact.register(...)`: client-side log redaction on top of the strict preset. */
  redact,
  /** A record after redaction and which rule masked each field. */
  scrubPreview: logmod.scrubPreview,
  /** The remote config last applied (`{}` before the first poll), and its kill switches. */
  sdkConfig: remote.sdkConfig,
  killed: remote.killed,
  /** Alias of `stop()`: capture stops, queues and the user hash are cleared, the denial persists across launches. */
  optOut() { const c = get(); if (c) c.stop(); },
  startSpan: perf.startSpan,
  reportAppReady: perf.reportAppReady,
  flush() { const c = get(); return c ? c.flush() : Promise.resolve(); },
  /** User feedback linked to `eventId`, by default the last error recorded; resolves false when not accepted (never throws). */
  feedback(f) { const c = get(); return c ? sendFeedback(c, f) : Promise.resolve(false); },
  /** Consecutive launch crashes and whether the app is crash looping (enter a safe mode); never throws. */
  crashLoop() { const c = get(); return c ? c.crashLoop() : Promise.resolve({ launchCrashCount: 0, isCrashLooping: false }); },
  /** `{ id }` hashed like the browser SDK (SHA-256 of salt:id); `null` clears. */
  setUser(u) { const c = get(); if (c) c.setUser(u); },
  /** `'granted' | 'denied'`; denied is `stop()`. */
  setConsent(v) { const c = get(); if (c) c.setConsent(v); },
  /** Stop capture now and persist the denial natively until `setConsent('granted')`. */
  stop() { const c = get(); if (c) c.stop(); },
  close() { setClient(null); },
  /** Forward a watch error-log batch (Apple Watch, Wear OS, Garmin, Zepp) through this client; see docs/product/sdk/watch-ingest.md. */
  ingestWatchBatch: watch.ingestWatchBatch,
  /** Receive batches relayed by a paired watch and tell it the consent and release; `{ active, stop }`. */
  startWatchRelay: watch.startWatchRelay,
  /** `{ v, consent, release, env }`: what to tell a watch whose transport you run yourself (Garmin `wt_cfg`); null before `init`. */
  getWatchConfig() { const c = get(); return c ? JSON.parse(watch.watchConfig(c)) : null; },
  isTV: focus.isTV,
  instrumentNavigation: nav.instrumentNavigation,
  trackRoute: nav.trackRoute,
  useExpoRouterTracking: nav.useExpoRouterTracking,
  instrumentAsyncStorage: storage.instrumentAsyncStorage,
  instrumentMMKV: storage.instrumentMMKV,
  instrumentSQLite: storage.instrumentSQLite,
  instrumentWatermelon: storage.instrumentWatermelon,
  instrumentRealm: storage.instrumentRealm,
  recordStoreSize: storage.recordStoreSize,
  get WatchtowerTouchBoundary() { return lazy().WatchtowerTouchBoundary; },
  get withRenderSpan() { return lazy().withRenderSpan; },
  get ErrorBoundary() { return lazy().ErrorBoundary; },
};
