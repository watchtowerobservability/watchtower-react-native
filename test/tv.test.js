'use strict';
const semver = require('semver');
const wt = require('../src');
const { memoryTransport } = require('../src/testing');
const focus = require('../src/focus');
const rnPkg = require('../package.json');
// The expo package sits next to this one in the monorepo only; the mirror repo has react-native alone.
let expoPkg = null;
try { expoPkg = require('../../expo/package.json'); } catch { /* mirror checkout */ }
const pkgs = [rnPkg, expoPkg].filter(Boolean);

const KEY = 'wtp_test_not_real';
afterEach(() => { wt.close(); focus.resetFocus(); });

// react-native-tvos ships prereleases (0.88.2-0). The plain range ">=0.72" never matches one. Strict semver lets a prerelease through
// only for a comparator with the same major.minor.patch, so 0.88.2-0 is listed by name; package managers check peers with
// includePrerelease, and `>=x.y.z-0` is what makes every other prerelease pass there.
test('peer ranges accept react-native-tvos prereleases', () => {
  expect(semver.satisfies('0.88.2-0', '>=0.72')).toBe(false);
  for (const pkg of pkgs) {
    const r = pkg.peerDependencies['react-native'];
    expect(semver.satisfies('0.88.2-0', r)).toBe(true);
    expect(semver.satisfies('0.79.5-1', r, { includePrerelease: true })).toBe(true);
    expect(semver.satisfies('0.88.2', r)).toBe(true);
    expect(semver.satisfies('0.71.9', r, { includePrerelease: true })).toBe(false);
  }
  for (const pkg of pkgs) {
    for (const [name, range] of Object.entries(pkg.peerDependencies)) {
      const min = semver.minVersion(range);
      expect(`${name} ${range}`).toMatch(/>=\d+\.\d+\.\d+-0/);
      expect(semver.satisfies(`${min.major + 1}.0.0-0`, range, { includePrerelease: true })).toBe(true);
      expect(semver.satisfies(`${min.major + 1}.1.2`, range)).toBe(true);
    }
  }
});

const tvRn = (extra = {}) => ({ Platform: { OS: 'ios', isTV: true, isTVOS: true }, NativeModules: {}, ...extra });
const fiber = (label) => ({ _targetInst: { memoizedProps: { style: 1 }, return: { memoizedProps: { testID: label }, return: null } } });

test('isTV follows Platform.isTV and never throws', () => {
  expect(focus.isTV(tvRn())).toBe(true);
  expect(focus.isTV({ Platform: { OS: 'android', isTV: true } })).toBe(true);
  expect(focus.isTV({ Platform: { OS: 'ios', isTV: false } })).toBe(false);
  expect(focus.isTV({})).toBe(false);
});

test('the boundary listens for focus on TV and for touches elsewhere', () => {
  const touch = () => {};
  expect(Object.keys(focus.boundaryProps(true, touch))).toEqual(['onFocusCapture']);
  expect(focus.boundaryProps(false, touch)).toEqual({ onTouchEndCapture: touch });
});

test('TV: init tags the device class, focus and remote keys become breadcrumbs, labels only', () => {
  const t = memoryTransport();
  let listener;
  const removed = [];
  const rn = tvRn({ TVEventHandler: { addListener: (f) => { listener = f; return { remove: () => removed.push(1) }; } } });
  const c = wt.init({ key: KEY, native: null, fetch: t.fetch, reactNative: rn, captureErrors: false, network: false, stalls: false, remoteConfig: false });
  focus.onFocus(fiber('PlayButton'));
  focus.onFocus(fiber('PlayButton')); // same element again: no new crumb
  focus.onFocus(fiber('Settings'));
  listener({ eventType: 'right', eventKeyAction: 0 });
  listener({ eventType: 'right', eventKeyAction: 1 });
  listener({ eventType: 'focus', tag: 42 });
  listener({ eventType: 'select' });
  expect(c.crumbs.map((x) => `${x.category}:${x.message}`)).toEqual(['focus:PlayButton', 'focus:Settings', 'remote:right', 'remote:select']);
  wt.captureException(new Error('boom'));
  return wt.flush().then(() => {
    const e = t.events().find((x) => x.type === 'error');
    expect(e.attrs['device.class']).toBe('tv');
    expect(JSON.parse(e.attrs.breadcrumbs).map((x) => x.category)).toEqual(['focus', 'focus', 'remote', 'remote']);
    wt.close();
    expect(removed).toHaveLength(1);
  });
});

test('TV: the older TVEventHandler.enable API works too', () => {
  let cb;
  let disabled = false;
  class H { enable(_c, f) { cb = f; } disable() { disabled = true; } }
  const c = wt.init({ key: KEY, native: null, fetch: memoryTransport().fetch, reactNative: tvRn({ TVEventHandler: H }), captureErrors: false, network: false, stalls: false, remoteConfig: false });
  cb(null, { eventType: 'menu' });
  expect(c.crumbs[0]).toMatchObject({ category: 'remote', message: 'menu' });
  wt.close();
  expect(disabled).toBe(true);
});

test('a phone build gets no TV tag and no remote handler', () => {
  const c = wt.init({ key: KEY, native: null, fetch: memoryTransport().fetch, reactNative: { Platform: { OS: 'ios', isTV: false }, NativeModules: {} }, captureErrors: false, network: false, stalls: false, remoteConfig: false });
  expect(c.context['device.class']).toBeUndefined();
});

test('the native module is looked up in the TurboModule registry, then NativeModules; absent on TV is fine', () => {
  const mod = { record() {} };
  const mk = (rn) => wt.init({ key: KEY, fetch: memoryTransport().fetch, reactNative: rn, captureErrors: false, network: false, stalls: false, remoteConfig: false, startNative: false });
  expect(mk({ TurboModuleRegistry: { get: (n) => (n === 'WatchtowerRN' ? mod : null) }, NativeModules: {} }).native).toBe(mod);
  expect(mk({ TurboModuleRegistry: { get: () => null }, NativeModules: { WatchtowerRN: mod } }).native).toBe(mod);
  expect(mk({ NativeModules: {} }).native).toBeNull();
  expect(mk({ TurboModuleRegistry: { get: () => { throw new Error('no such module'); } }, NativeModules: {} }).native).toBeNull();
});
