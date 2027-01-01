'use strict';
// TV targets (Apple TV, Android TV; react-native-tvos): no touches, so focus moves and remote keys are the breadcrumbs.
const { get } = require('./client');
const { labelFromTouch } = require('./touch');

/** True on tvOS and Android TV (`Platform.isTV`), false everywhere else and outside a React Native runtime. */
function isTV(rn) {
  try { const P = (rn || require('react-native')).Platform; return !!(P && (P.isTV || P.isTVOS)); } catch (_) { return false; }
}

let lastFocus = null;
/** Focus moved to a labelled element (`wt-label`, `testID`, `accessibilityLabel`; never its text). */
function onFocus(event) {
  const c = get();
  if (!c) return;
  const label = labelFromTouch(event);
  if (!label || label === lastFocus) return;
  lastFocus = label;
  c.breadcrumb('focus', label);
}

const KEYS = new Set(['up', 'down', 'left', 'right', 'select', 'longSelect', 'menu', 'playPause', 'rewind', 'fastForward', 'pageUp', 'pageDown', 'swipeUp', 'swipeDown', 'swipeLeft', 'swipeRight']);

/** Remote key presses as `remote` breadcrumbs (`TVEventHandler`, the listener API or the older `enable`). Returns the undo. */
function installRemoteKeys(c, rn) {
  try {
    const H = (rn || require('react-native')).TVEventHandler;
    if (!H) return () => {};
    const on = (e) => {
      const k = e && e.eventType;
      if (KEYS.has(k) && !(e.eventKeyAction === 1)) c.breadcrumb('remote', k); // 1 = key up, the press was recorded on down
    };
    if (typeof H.addListener === 'function') { const s = H.addListener(on); return () => s && s.remove && s.remove(); }
    const h = new H();
    h.enable(null, (_cmp, e) => on(e));
    return () => h.disable();
  } catch (_) { return () => {}; }
}

/** The `View` props of `WatchtowerTouchBoundary`: focus capture on TV, touch capture elsewhere. */
function boundaryProps(tv, onTouch) { return tv ? { onFocusCapture: onFocus } : { onTouchEndCapture: onTouch }; }

function resetFocus() { lastFocus = null; }

module.exports = { isTV, onFocus, installRemoteKeys, boundaryProps, resetFocus, KEYS };
