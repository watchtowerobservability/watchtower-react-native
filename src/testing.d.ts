import type { Logger } from './index';

export interface StubFn<A extends unknown[] = unknown[], R = unknown> {
  (...args: A): R;
  mock: { calls: A[]; results: { type: 'return' | 'throw'; value: unknown }[]; instances: unknown[]; contexts: unknown[]; invocationCallOrder: number[]; lastCall?: A };
  _isMockFunction: true;
  getMockName(): string;
  mockClear(): StubFn<A, R>;
}
export function stubFn<A extends unknown[] = unknown[], R = unknown>(name?: string, impl?: (...a: A) => R): StubFn<A, R>;
export type StubbedLogger = { [K in keyof Logger]: Logger[K] & StubFn<Parameters<Logger[K]>, ReturnType<Logger[K]>> };
/** A Logger whose every method is a spy that records and does nothing (`child` returns the same stub). */
export function stubLogger(overrides?: Partial<Logger>): StubbedLogger;
export interface CapturedCall { method: string; args: unknown[] }
/** Every call made on any stub logger, optionally only `method`. */
export const captured: ((method?: string) => CapturedCall[]) & { reset(): void };
export interface MemoryTransport {
  /** Pass as `init({ fetch: t.fetch, native: null })`. */
  fetch(url: string, init: { headers: Record<string, string>; body?: string }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
  requests: { url: string; headers: Record<string, string>; body: any }[];
  /** HTTP status the next answers carry (default 202). */
  status: number;
  /** RUM events sent so far. */
  events(): any[];
  /** OTLP log records sent so far. */
  logs(): any[];
  clear(): void;
}
/** In-memory transport: reports are captured, never sent. */
export function memoryTransport(): MemoryTransport;
