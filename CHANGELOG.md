# Changelog

## 0.6.0
- TV: peer ranges accept `react-native-tvos` (including the prerelease `0.88.2-0`); focus and remote-key breadcrumbs instead of touch breadcrumbs; native crash handlers build on tvOS and Android TV. See `docs/product/sdk/react-native-tv.md`.
- Watches: `ingestWatchBatch` forwards a watch error-log batch (watchOS, Wear OS, Garmin, Zepp) through the phone client, inheriting its consent, release and session.

## 0.5.0 (2026-12-18)
- Crossly C9 audit: logger parity with the Node SDK (levels, `child`, strict redaction, `once`/`throttle` with `log.dedupe_key`), the persisted offline queue (MMKV / AsyncStorage / custom `offlineStore`), crash-free sessions (`session_end` on background and on a fatal JS error) and the Expo config plugin (`uploadSourceMaps` + `uploadDsyms` for EAS builds) are all in this release line; 0.5.0 marks the set as complete.
- The SDK version sent with batches and log scopes was stuck at 0.2.1; it is now the package version.
- Tests: the offline queue survives a relaunch and is sent first; a fatal JS error without the native module ends the session with `session.end_reason: crash`.

## 0.4.2 (2026-12-18)
- `OfflineStore` type exported: the storage adapter interface (`get` / `set` / `del`, sync or async) for a custom `offlineStore`; MMKV and AsyncStorage stay the detected defaults.

## 0.4.1 (2026-12-17)
- Logger parity with the Node SDK: `LogFn` exported next to `Logger`; strict redaction by key name at any depth and of JWT/JWE/Bearer values in the message and `exception.*`; `redact.keys(...)`, `redact.register(...)`, `scrubPreview()`.
- `@watchtowerobservability/react-native/testing`: `stubLogger(overrides?)` (jest-compatible spies) and `captured()`.
- Remote config: polls the edge `/v1/sdk-config` (`?service=`, ETag, 60 s, paused in the background) for levels, sampling, once/throttle windows, redaction, kill switches and expiring overrides; `remoteConfig: false` disables. once/throttle records carry `log.dedupe_key` / `log.window_s`.

## 0.4.0 (2026-12-17)
- JS-only (no native module): going to the background ends the session with a `session_end` (`session.end_reason: background`, `session.errored: true` after a handled error); the next foreground starts a new session id. Feeds the crash-free and errored session rates.

## 0.3.0

- `logger(name)`: the Node and browser SDKs' logger API (both arg orders, Errors to `exception.*`, `child`, `once` / `throttle` per app session, `sample`), sent as OTLP log records to `/v1/logs` on the edge with `logger.name`, `session.id` and Lucida ids.
- `lucida` option (client or getter, default `globalThis.lucida`): `lucida.session_id` / `lucida.distinct_id` on every event and log, like the browser SDK.
- Offline queue: events and logs the network refused are kept in react-native-mmkv (when the app has it) or AsyncStorage (optional peers, detected at runtime; `offlineStore: false` turns it off), sent on the next foreground (AppState `active`) or launch; stored on `background` and on a fatal JS error.
- A fatal JS error without the native module ends the session with a `session_end` event, `session.end_reason: "crash"` (what the native SDKs send), for crash-free sessions.
- `wt-rn-dsyms` uploads iOS dSYMs (universal binaries split per architecture) with the same request as `wtctl debug-files upload`; the config plugin's `uploadDsyms: true` adds an Xcode build phase that runs it on release builds, so EAS builds upload source maps and dSYMs with `WT_API_KEY` as an EAS secret.

## 0.2.1

- Native Android dependency from Maven Central (`io.github.watchtowerobservability:watchtower-android:0.1.2`), iOS WatchtowerSDK from CocoaPods trunk (`~> 0.1`).

## 0.2.0

- `setUser({ id })` / `setUser(null)`: the id is sent as `user.id_hash`, SHA-256 of `salt:id` with the project salt from `/v1/rum/config`, exactly like the browser SDK; the raw id never leaves the device. (JS transport; with the native module events go through the native SDK's own batches.)
- Consent: `setConsent('granted' | 'denied')`, `stop()` and `consent: 'pending'` at init (nothing captured or sent until granted). `stop()` is immediate: JS timers, queues and breadcrumbs are cleared and the native module's new `stop` method removes the iOS exception and signal handlers (Android: restores the previous JVM uncaught-exception handler), deletes the native crash and offline buffers and persists the denial, so the next launch does not start native capture until `consent: 'granted'` or `setConsent('granted')`. Limit: the Android NDK signal handler has no native uninstall and stays until the process exits.
- Over-the-air updates: `wt-rn-sourcemaps --expo-export <dist> [--update-id <id>]` uploads every `_expo/static/js/{ios,android}` bundle map with release = app version and dist = the update id. At runtime `dist` is `options.dist` or expo-updates `updateId` (optional peer), sent as `app.dist` on the batch and events.
- One-time `console.warn` when the edge refuses events (4xx) or answers 429 (rate limit or quota).
- The pod depends on `WatchtowerSDK ~> 0.1` instead of this package's exact version.

## Unreleased before 0.2.0 (shipped in 0.2.0)

- Client storage: `instrumentAsyncStorage`, `instrumentMMKV`, `instrumentSQLite` (op-sqlite, quick/nitro-sqlite, expo-sqlite), `instrumentWatermelon`, `instrumentRealm` record slow or failed calls as `db` events (synchronous JS-thread work flagged `db.main_thread`); `recordStoreSize` and MMKV `size` as `storage` events. Pass-the-module, no new dependencies.
- `crashLoop()` reads the native crash-loop guard (`launchCrashCount`, `isCrashLooping`); `crashLoopThreshold` option.
- `appId` option (default: the native module's bundle id / package name), sent as `X-Watchtower-App-Id`.
- The pod depends on the native `WatchtowerSDK` pod (was `Watchtower`).
- `feedback({ message, name, email, eventId })` posts user feedback linked to the last error.

## 0.1.0

- JS error capture (global handler, unhandled rejections, error boundary) with trace/span ids and breadcrumbs.
- Navigation tracking for React Navigation and Expo Router; touch breadcrumbs and rage-tap detection.
- Performance: manual spans, fetch resource events with optional `traceparent`, JS stall detection, app-ready vital, render spans.
- Native bridge to the Watchtower iOS and Android SDKs (crashes, hangs/ANR, replay, offline buffer).
- Expo config plugin and Hermes source map upload (`wt-rn-sourcemaps`).
