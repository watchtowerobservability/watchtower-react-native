'use strict';
// Expo config plugin. app.json: ["@watchtowerobservability/react-native", { "key": "wtp_...", "endpoint": "...",
//   "service": "app", "uploadSourceMaps": { "api": "https://api.example.com", "project": "my-project" }, "uploadDsyms": true }]
// - exposes the (public) options to JS as expo-constants `extra.watchtower`
// - optionally adds an iOS build phase and an Android Gradle hook that upload Hermes source maps on release builds
//   (secret key from WT_API_KEY in the build environment; it is never written into the project).
// - with `uploadDsyms` (needs uploadSourceMaps for api/project) an iOS build phase uploads the build's dSYMs, so an EAS build
//   (WT_API_KEY as an EAS secret) uploads its source maps and dSYMs with no extra step.
// - `tv: true` (or EXPO_TV=1, what @react-native-tvos/config-tv sets for a TV prebuild): marks the build as TV in `extra.watchtower.tv`
//   and declares `touchscreen` not required, so an Android TV build is not filtered out of the Play store. The pod supports tvOS.
// - `watch: true`: Wear OS relay receiver on the phone (gradle.properties `watchtower.watch=true`, the data-layer service in the
//   manifest). Apple Watch needs nothing here: the iOS pod includes the WatchConnectivity receiver.
const MARK = 'Watchtower source maps';
const WATCH_SERVICE = 'dev.watchtower.rn.WatchtowerWatchService';
const SCRIPT = 'node_modules/@watchtowerobservability/react-native/scripts/upload-sourcemaps.js';
const DSYM_MARK = 'Watchtower dSYMs';
const DSYM_SCRIPT = 'node_modules/@watchtowerobservability/react-native/scripts/upload-dsyms.js';

function gradleSnippet(up) {
  const args = `'--api', '${up.api}', '--project', '${up.project}'`;
  return `
// ${MARK}
afterEvaluate {
    ['Release'].each { variant ->
        def bundle = tasks.findByName("createBundle\${variant}JsAndAssets")
        if (bundle == null) return
        bundle.doLast {
            def metro = file("$buildDir/generated/sourcemaps/react/release/index.android.bundle.map")
            def hermes = file("$buildDir/intermediates/sourcemaps/react/release/index.android.bundle.hbc.map")
            if (!metro.exists()) return
            def cmd = ['node', '../../${SCRIPT}', '--bundle', 'index.android.bundle', '--map', metro.path, ${args}]
            if (hermes.exists()) cmd += ['--hermes-map', hermes.path]
            exec { commandLine cmd; ignoreExitValue true }
        }
    }
}
`;
}

function iosPhase(up) {
  return `set -e
[ -n "$WT_API_KEY" ] || { echo "watchtower: WT_API_KEY unset, skipping source map upload"; exit 0; }
MAP="\${SOURCEMAP_FILE:-$CONFIGURATION_BUILD_DIR/main.jsbundle.map}"
[ -f "$MAP" ] || exit 0
node "$SRCROOT/../${SCRIPT}" --bundle main.jsbundle --map "$MAP" --api "${up.api}" --project "${up.project}" || true`;
}

function dsymPhase(up) {
  return `[ -n "$WT_API_KEY" ] || { echo "watchtower: WT_API_KEY unset, skipping dSYM upload"; exit 0; }
[ "$CONFIGURATION" = "Debug" ] && exit 0
node "$SRCROOT/../${DSYM_SCRIPT}" --api "${up.api}" --project "${up.project}" || echo "warning: watchtower: dSYM upload failed"`;
}

function setProp(props, key, value) {
  const i = props.findIndex((p) => p.type === 'property' && p.key === key);
  if (i >= 0) props[i].value = value; else props.push({ type: 'property', key, value });
}

function addOnce(list, pred, item) { if (!list.some(pred)) list.push(item); }

/** Android manifest and gradle.properties edits for TV and Wear OS relay builds (pure on the modResults; see `withDeviceFeatures`). */
function applyManifest(manifest, { tv, watch }) {
  const m = manifest.manifest;
  if (tv) {
    m['uses-feature'] = m['uses-feature'] || [];
    addOnce(m['uses-feature'], (f) => f.$['android:name'] === 'android.hardware.touchscreen', { $: { 'android:name': 'android.hardware.touchscreen', 'android:required': 'false' } });
  }
  if (watch) {
    const app = m.application[0];
    app.service = app.service || [];
    addOnce(app.service, (x) => x.$['android:name'] === WATCH_SERVICE, {
      $: { 'android:name': WATCH_SERVICE, 'android:exported': 'true' },
      'intent-filter': [{ action: [{ $: { 'android:name': 'com.google.android.gms.wearable.MESSAGE_RECEIVED' } }], data: [{ $: { 'android:scheme': 'wear', 'android:host': '*', 'android:pathPrefix': '/wt/' } }] }],
    });
  }
  return manifest;
}

function withDeviceFeatures(config, f) {
  const plugins = require('@expo/config-plugins');
  config = plugins.withAndroidManifest(config, (c) => { applyManifest(c.modResults, f); return c; });
  if (f.watch) config = plugins.withGradleProperties(config, (c) => { setProp(c.modResults, 'watchtower.watch', 'true'); return c; });
  return config;
}

function withWatchtower(config, options = {}) {
  const { key, endpoint, service, environment, uploadSourceMaps: up } = options;
  if (!key || !String(key).startsWith('wtp_')) throw new Error('watchtower: the Expo plugin needs a publishable `key` (wtp_...)');
  const tv = options.tv === true || (options.tv === undefined && process.env.EXPO_TV === '1');
  config.extra = { ...config.extra, watchtower: { key, endpoint, service: service || config.slug, environment, ...(tv && { tv: true }) } };
  if (tv || options.watch) config = withDeviceFeatures(config, { tv, watch: options.watch === true });
  if (!up) {
    if (options.uploadDsyms) throw new Error('watchtower: uploadDsyms needs uploadSourceMaps { api, project }');
    return config;
  }
  if (!up.api || !up.project) throw new Error('watchtower: uploadSourceMaps needs `api` and `project`');
  const plugins = require('@expo/config-plugins');
  config = plugins.withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes(MARK)) c.modResults.contents += gradleSnippet(up);
    return c;
  });
  return plugins.withXcodeProject(config, (c) => {
    const proj = c.modResults;
    const has = Object.values(proj.hash.project.objects.PBXShellScriptBuildPhase || {}).some((p) => p && p.name && String(p.name).includes(MARK));
    if (!has) {
      proj.addBuildPhase([], 'PBXShellScriptBuildPhase', `"${MARK}"`, null, { shellPath: '/bin/sh', shellScript: iosPhase(up) });
    }
    const hasDsym = Object.values(proj.hash.project.objects.PBXShellScriptBuildPhase || {}).some((p) => p && p.name && String(p.name).includes(DSYM_MARK));
    if (options.uploadDsyms && !hasDsym) {
      // the input file makes Xcode run the phase after dsymutil wrote the app's dSYM
      proj.addBuildPhase([], 'PBXShellScriptBuildPhase', `"${DSYM_MARK}"`, null, {
        shellPath: '/bin/sh', shellScript: dsymPhase(up),
        inputPaths: ['"${DWARF_DSYM_FOLDER_PATH}/${DWARF_DSYM_FILE_NAME}/Contents/Resources/DWARF/${PRODUCT_NAME}"'],
      });
    }
    return c;
  });
}

module.exports = withWatchtower;
module.exports.gradleSnippet = gradleSnippet;
module.exports.applyManifest = applyManifest;
module.exports.setProp = setProp;
module.exports.iosPhase = iosPhase;
module.exports.dsymPhase = dsymPhase;
