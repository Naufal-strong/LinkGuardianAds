/**
 * LinkGuardian — inject_script.js
 * Runs in the MAIN world (page context), injected as early as possible by
 * content_script.js so we can override window.open BEFORE the page's own
 * scripts run.
 *
 * The MAIN world cannot see helpers.js, so the patterns needed here are kept
 * minimal and self-contained.
 */
(() => {
  'use strict';

  // Session nonce shared with the content script. It is stamped on the
  // <script data-nonce="..."> element that injected us.
  const current = document.currentScript;
  const NONCE = current && current.dataset ? current.dataset.nonce : null;

  // ---------------------------------------------------------------------------
  // Minimal patterns (duplicated from helpers.js — MAIN world isolation).
  // ---------------------------------------------------------------------------
  const AD_POPUP_REGEX =
    /(doubleclick|googleadservices|googlesyndication|adsbygoogle|adservice|popads|popunder|propellerads|adsterra|exoclick|trafficjunky|juicyads|clickadu|popcash|adcash|adf\.ly|adfoc|shorte\.st|ouo\.io|linkvertise)/i;

  let enabled = true; // toggled by the content script via postMessage
  let fastMode = false; // temporary countdown fast-forward (set by content script)

  const originalOpen = window.open;

  /**
   * Decide whether an incoming window.open() call looks like an ad pop-up.
   * Heuristics:
   *   - URL targets a known ad network/safelink domain.
   *   - A popup window (explicit width/height) opening about:blank / empty /
   *     javascript: (classic pop-under pattern).
   */
  function shouldBlock(url, features) {
    if (!enabled) return false;
    const f = String(features || '').toLowerCase();
    const hasPopupSize = /(width|height|left|top)\s*=/.test(f) || /popup/i.test(f);
    const u = String(url || '').toLowerCase();
    if (AD_POPUP_REGEX.test(u)) return true;
    if (hasPopupSize && (!u || u === 'about:blank' || u.startsWith('javascript:'))) return true;
    return false;
  }

  /** Post a message from MAIN world to the content script's ISOLATED world. */
  function post(type, payload) {
    try {
      window.postMessage(Object.assign({ __linkguardian: NONCE, type }, payload || {}), '*');
    } catch (_) {
      /* ignore */
    }
  }

  // Override window.open to intercept ad pop-ups.
  window.open = function (url, target, features) {
    if (shouldBlock(url, features)) {
      post('popupBlocked', {
        url: String(url || ''),
        target: String(target || ''),
        features: String(features || ''),
      });
      return null; // block the pop-up
    }
    return originalOpen.apply(window, arguments);
  };

  // ---------------------------------------------------------------------------
  // Countdown fast-forward (auto-bypass timer).
  //
  // When fastMode is on we shrink "countdown-like" delays (>= 1 second) by a
  // large factor so a 15s wait collapses to a fraction of a second. Sub-second
  // timers (animations, rAF-style loops) are left untouched.
  // ---------------------------------------------------------------------------
  const ACCEL_FACTOR = 40;
  const ACCEL_MIN_DELAY = 10;
  const ACCEL_THRESHOLD = 1000;

  const originalSetTimeout = window.setTimeout;
  const originalSetInterval = window.setInterval;

  function acceleratedDelay(delay) {
    const d = Number(delay) || 0;
    if (!fastMode || d < ACCEL_THRESHOLD) return d;
    return Math.max(ACCEL_MIN_DELAY, d / ACCEL_FACTOR);
  }

  window.setTimeout = function (fn, delay, ...args) {
    return originalSetTimeout(fn, acceleratedDelay(delay), ...args);
  };

  window.setInterval = function (fn, delay, ...args) {
    return originalSetInterval(fn, acceleratedDelay(delay), ...args);
  };

  // Receive control messages (e.g. enable/disable) from the content script.
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__linkguardian !== NONCE) return;
    if (data.type === 'setEnabled') {
      enabled = !!data.enabled;
    }
    if (data.type === 'setFastTimers') {
      fastMode = !!data.enabled;
    }
  });
})();
