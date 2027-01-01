import type { ComponentType, ReactNode, Component } from 'react';

export interface ReplayOptions {
  enabled?: boolean;
  /** Mask every label and input (default true). */
  maskText?: boolean;
  /** `screenshot` (default) or `wireframe`: the view hierarchy with masked text and image placeholders, no pixels. */
  mode?: 'screenshot' | 'wireframe';
}

export interface RumEvent {
  id: string;
  ts_ns: number;
  type: 'view' | 'vital' | 'error' | 'resource' | 'action' | 'longtask' | 'journey' | 'frustration' | 'flag' | 'nav' | 'db' | 'storage';
  name: string;
  value?: number;
  attrs: Record<string, string | number | boolean>;
  trace_id?: string;
  span_id?: string;
}

export interface InitOptions {
  /** Publishable ingest key. Secret keys are refused. */
  key: string;
  /** Edge base URL; defaults to WT_OTLP_ENDPOINT or http://localhost:4318. */
  endpoint?: string;
  service?: string;
  environment?: string;
  release?: string;
  /** Last chance to edit or drop (return null) an event. Runs before native hand-off. */
  redact?: (e: RumEvent) => RumEvent | null;
  replay?: ReplayOptions;
  /** Add a W3C `traceparent` header to fetches whose URL matches (string contains, or RegExp). */
  tracePropagationTargets?: Array<string | RegExp>;
  /**
   * iOS bundle id / Android package name sent as `X-Watchtower-App-Id`; must be on the publishable
   * key's app ids. Defaults to the native module's value.
   */
  appId?: string;
  /** `crashLoop().isCrashLooping` is true from this many consecutive launch crashes (native default 2). */
  crashLoopThreshold?: number;
  /** Passed to the native SDK: native views/resources, hang threshold, launch profiling, build id, propagateTo. */
  nativeOptions?: {
    trackViews?: boolean;
    trackNetwork?: boolean;
    hangThresholdMs?: number;
    profileLaunch?: boolean;
    buildId?: string;
    propagateTo?: string[];
  };
  /** Default true. */
  captureErrors?: boolean;
  network?: boolean;
  stalls?: boolean;
  /** Set false when the native SDK is started from AppDelegate / Application for earlier crash capture. */
  startNative?: boolean;
  debug?: boolean;
  /**
   * `pending`: nothing is captured or sent until `setConsent('granted')`. Unset: granted, unless a denial persisted
   * by `stop()` / `setConsent('denied')` is still in force natively. `'granted'` lifts that persisted denial.
   */
  consent?: 'granted' | 'pending' | 'denied';
  /** Update id reported as `dist` so frames symbolicate against the OTA bundle's map; default `expo-updates` `updateId`. */
  dist?: string;
  /** Lucida client (or getter) whose ids are stamped as `lucida.session_id` / `lucida.distinct_id`; default `globalThis.lucida`. */
  lucida?: LucidaLike | (() => LucidaLike | undefined);
  /**
   * Store for events and logs the network refused, sent on the next foreground or launch. Default: react-native-mmkv
   * when installed, else @react-native-async-storage/async-storage, else memory only. `false` turns persistence off.
   */
  /** Poll the edge's `/v1/sdk-config` (60 s, ETag, paused in the background) for log levels, sampling, windows, redaction, kill switches. Default true. */
  remoteConfig?: boolean;
  offlineStore?: false | OfflineStore;
}

export interface LucidaLike {
  getSessionId?: () => string;
  getDistinctId?: () => string;
}

export type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
/** Storage adapter for the offline queue (bring your own; default: react-native-mmkv, else AsyncStorage). Methods may be sync or async. */
export interface OfflineStore {
  get(k: string): Promise<string | null> | string | null;
  set(k: string, v: string): unknown;
  del(k: string): unknown;
}

/** One level method of a Logger (stable public type). */
export type LogFn = {
  (message: string | Error, attrs?: Record<string, unknown> | Error): void;
  (attrs: Record<string, unknown>, message?: string): void;
};
/** Same API as the Node SDK's logger: both arg orders give one record; an Error becomes `exception.*`. */
export type Logger = Record<Level, LogFn> & {
  child(attrs: Record<string, unknown>): Logger;
  /** Once per key per app session. */
  once(key: string, level: Level, message: string | Error, attrs?: Record<string, unknown> | Error): void;
  /** First in full, then one record per window (`'24h'`, `'15m'` or ms) with `repeat.count` and the last attrs. */
  throttle(key: string, window: string | number, level: Level, message: string | Error, attrs?: Record<string, unknown> | Error): void;
  /** Keeps `rate` (0..1) of calls, kept records carry `sample.rate`. */
  sample(rate: number, level: Level, message: string | Error, attrs?: Record<string, unknown> | Error): void;
};

export interface Feedback {
  message: string;
  name?: string;
  email?: string;
  /** Error event this is about; default: the last error the SDK recorded. */
  eventId?: string;
}

export interface Span {
  traceId: string;
  spanId: string;
  end(attrs?: Record<string, string | number | boolean>): void;
}

export interface NavigationRefLike {
  addListener(event: 'state', cb: () => void): () => void;
  getCurrentRoute(): { name: string; params?: object } | undefined;
  isReady?(): boolean;
}

export class Client {
  toString(): string;
}

export function init(options: InitOptions): Client;
/** A named logger (`logger.name`); records are OTLP logs sent to `/v1/logs` on the edge. */
export function logger(name: string): Logger;
export type RedactKey = string | RegExp;
export type RedactRule = RegExp | ((key: string, value: string) => string | undefined);
/** Client-side log redaction on top of the always-on strict preset; each call returns its undo. */
export const redact: {
  keys(keys: RedactKey | readonly RedactKey[]): () => void;
  register(rule: RedactRule): () => void;
  rules(): RedactRule[];
};
export interface ScrubPreview {
  body: string;
  attrs: Record<string, unknown>;
  /** Field (`msg` for the body) -> rule: `redactKeys`, `strict:key`, `value:jwe|jwt|bearer|ed25519-key|api-token|registered`, `hook`. */
  masked: Record<string, string>;
}
export function scrubPreview(rec: { msg?: string; body?: string; attrs?: Record<string, unknown> }): ScrubPreview;
export interface SdkConfig {
  log_levels?: { logger: string; level: Level }[];
  sample_rates?: { logger: string; rate: number }[];
  throttle_windows?: { key: string; window: string }[];
  kill?: Record<string, boolean>;
  redact?: string[];
  overrides?: (Omit<SdkConfig, 'overrides'> & { id: string; expires_at: number; service?: string })[];
}
/** The remote config last applied (`{}` before the first poll or with `remoteConfig: false`). */
export function sdkConfig(): SdkConfig;
/** A remote kill switch is on (base config or a live override). */
export function killed(name: string): boolean;
export function captureException(err: unknown, attrs?: Record<string, string | number | boolean>): void;
export function captureMessage(message: string, attrs?: Record<string, string | number | boolean>): void;
export function addBreadcrumb(category: string, message: string, data?: object): void;
export function setContext(attrs: Record<string, string | number | boolean>): void;
export function startSpan(name: string, attrs?: Record<string, string | number | boolean>): Span;
export function reportAppReady(): void;
export function flush(): Promise<void>;
/** Sends user feedback to the edge; resolves false when it was not accepted (never throws). */
export function feedback(f: Feedback): Promise<boolean>;
export interface CrashLoopState {
  /** Consecutive launches that crashed within 5 s, counted by the native SDK. */
  launchCrashCount: number;
  isCrashLooping: boolean;
}
/** The native crash-loop guard; zeros without the native module. Never throws. */
export function crashLoop(): Promise<CrashLoopState>;
export function close(): void;
/** Attach a user to every batch as a salted SHA-256 hash (the raw id never leaves the device); `null` clears. */
export function setUser(user: ({ id: string } & Record<string, unknown>) | null): void;
/** `denied` stops capture now (same as `stop()`), `granted` resumes. */
export function setConsent(consent: 'granted' | 'denied'): void;
/** Uninstall native crash capture, delete the native crash buffer, clear timers and queues; persisted until granted. */
export function stop(): void;
/** Same as `stop()`. For an identified user: the user hash is cleared and nothing more is sent from this device (queued and persisted events included) until `setConsent('granted')`; data already sent stays until a deletion request. */
export function optOut(): void;
/** Run `fn` with `attrs` on every log record inside it: the synchronous part, and until a returned promise settles. Returns what `fn` returns. */
export function withContext<T>(attrs: Record<string, unknown>, fn: () => T): T;
export function getContext(): Record<string, unknown>;
export function instrumentNavigation(ref: NavigationRefLike): { onReady(): void; unsubscribe(): void };
export function trackRoute(name: string, params?: object): void;
export function useExpoRouterTracking(): void;

/** Client storage options: calls at or over `slowMs` (default 100) are reported; synchronous ones use 16 ms (one frame). */
export interface StoreOptions {
  /** `db.namespace`, e.g. the database file name */
  name?: string;
  slowMs?: number;
}
/** Wrap your own module or instance in place (returned for chaining); slow or failed calls become `db` events. */
export function instrumentAsyncStorage<T extends object>(storage: T, o?: Omit<StoreOptions, 'name'>): T;
export function instrumentMMKV<T extends object>(mmkv: T, o?: StoreOptions): T;
/** op-sqlite, quick-sqlite, nitro-sqlite and expo-sqlite handles. Records the operation and first table only. */
export function instrumentSQLite<T extends object>(db: T, o?: StoreOptions): T;
export function instrumentWatermelon<T extends object>(database: T, o?: StoreOptions): T;
export function instrumentRealm<T extends object>(realm: T, o?: StoreOptions): T;
/** A store's on-disk size in bytes (read with your file-system module), sent as `wt.embedded.file_size`. */
export function recordStoreSize(system: string, bytes: number, o?: { namespace?: string; walBytes?: number }): void;
export function withRenderSpan<P>(Component: ComponentType<P>, name?: string): ComponentType<P>;
export const WatchtowerTouchBoundary: ComponentType<{ children?: ReactNode }>;
export class ErrorBoundary extends Component<{ fallback?: ReactNode; children?: ReactNode }> {}

/** Watch error-log batch v1 (docs/product/sdk/watch-ingest.md). */
export interface WatchBatch {
  v: 1;
  src: 'watchos' | 'wearos' | 'garmin' | 'zepp';
  sid: string;
  app: { id: string; version?: string };
  device?: { model?: string; os?: string };
  entries: { id?: string; ts: number; lvl?: 'warn' | 'error' | 'fatal'; fatal?: boolean; type: string; msg?: string; stack?: string; crumbs?: { ts: number; cat: string; msg: string }[]; attrs?: Record<string, string | number | boolean> }[];
}
/** Forward one watch batch (object or JSON) through this client: its consent, release and session apply. Never throws. */
export function ingestWatchBatch(batch: WatchBatch | string): { accepted: number; dropped: number; error?: 'no_client' | 'no_consent' | 'too_large' | 'bad_json' | 'bad_version' | 'bad_source' | 'bad_app' | 'no_entries' };
/** Receive batches from a paired Apple Watch or Wear OS watch and send the watch this client's consent and release. */
export function startWatchRelay(): { active: boolean; stop(): void };
/** True on tvOS and Android TV (`Platform.isTV`). */
export function isTV(): boolean;
/** What to tell a watch: the phone client's consent, release and environment; null before `init`. */
export function getWatchConfig(): { v: 1; consent: string; release: string | null; env: string | null } | null;
