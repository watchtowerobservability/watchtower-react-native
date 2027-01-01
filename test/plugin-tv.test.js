'use strict';
const withWatchtower = require('../plugin/withWatchtower');

const manifest = () => ({ manifest: { application: [{ $: {} }] } });

test('tv: touchscreen is declared not required, once', () => {
  const m = manifest();
  withWatchtower.applyManifest(m, { tv: true });
  withWatchtower.applyManifest(m, { tv: true });
  expect(m.manifest['uses-feature']).toEqual([{ $: { 'android:name': 'android.hardware.touchscreen', 'android:required': 'false' } }]);
});

test('watch: the data-layer service is added once and is exported', () => {
  const m = manifest();
  withWatchtower.applyManifest(m, { watch: true });
  withWatchtower.applyManifest(m, { watch: true });
  const s = m.manifest.application[0].service;
  expect(s).toHaveLength(1);
  expect(s[0].$['android:name']).toBe('dev.watchtower.rn.WatchtowerWatchService');
  expect(s[0]['intent-filter'][0].data[0].$['android:pathPrefix']).toBe('/wt/');
  expect(m.manifest['uses-feature']).toBeUndefined();
});

test('setProp adds or updates a gradle property', () => {
  const p = [{ type: 'property', key: 'a', value: '1' }];
  withWatchtower.setProp(p, 'watchtower.watch', 'true');
  withWatchtower.setProp(p, 'a', '2');
  expect(p).toEqual([{ type: 'property', key: 'a', value: '2' }, { type: 'property', key: 'watchtower.watch', value: 'true' }]);
});

test('extra.watchtower.tv follows options.tv and EXPO_TV; a phone build has no such key', () => {
  const old = process.env.EXPO_TV;
  try {
    delete process.env.EXPO_TV;
    expect(withWatchtower({ slug: 's' }, { key: 'wtp_x' }).extra.watchtower).not.toHaveProperty('tv');
    process.env.EXPO_TV = '1';
    expect(withWatchtower({ slug: 's', plugins: [] }, { key: 'wtp_x', tv: false }).extra.watchtower).not.toHaveProperty('tv');
  } finally {
    if (old === undefined) delete process.env.EXPO_TV; else process.env.EXPO_TV = old;
  }
});
