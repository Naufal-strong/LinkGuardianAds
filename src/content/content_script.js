/**
 * LinkGuardian — content_script.js
 * The main engine, running in the ISOLATED world at document_start.
 *
 * Responsibilities (mapped to the blueprint's 3 protection layers):
 *   Layer 1 (Keamanan): Inject inject_script.js into the MAIN world to override
 *                       window.open, then use a MutationObserver to destroy
 *                       transparent click-trap overlays.
 *   Layer 2 (Pemindaian Visual): Blur ad iframes & fake buttons, hide sticky
 *                                side ads pinned to the left/right edge, and
 *                                highlight the real download button.
 *   Layer 3 (Bypass): Scan for hidden/obfuscated URLs (Base64, hex, percent,
 *                      ROT13, reversed), decode them, and surface them in a
 *                      floating panel under the page. Also skips safelink
 *                      countdown timers.
 *
 * It also reports every blocked threat to the background service worker and
 * answers the popup's status queries.
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants & state
  // ---------------------------------------------------------------------------
  const NONCE = Math.random().toString(36).slice(2); // shared session token
  const ROOT_CLASS = 'lg-enabled'; // added to <html> when protection is active
  const STYLE_ID = 'linkguardian-style'; // our injected <style> element id
  const PANEL_ID = 'linkguardian-decoded-panel';

  const H = LinkGuardianHelpers;

  let globalEnabled = true; // master on/off switch (popup)
  let allowlisted = false;  // true when the current site is in the per-site allowlist
  let enabled = true;       // effective state = globalEnabled && !allowlisted

  // Per-page counters (reported to popup via getStats).
  const stats = { ads: 0, traps: 0, popups: 0, links: 0 };

  // URLs already decoded on this page (prevents double-counting + re-render).
  const decodedUrls = new Set();

  // User-supplied custom domain filters (loose substring matches against ad
  // links/iframes). Loaded from storage and kept in sync via storage.onChanged.
  let customFilters = new Set();

  // ---------------------------------------------------------------------------
  // 1. MAIN-world injection (Layer 1)
  // ---------------------------------------------------------------------------
  function injectMainWorld() {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('src/content/inject_script.js');
    script.dataset.nonce = NONCE;
    script.async = false;
    script.onload = () => script.remove();
    const target = document.head || document.documentElement;
    if (target) {
      target.appendChild(script);
    }
  }

  function postToMainWorld(payload) {
    try {
      window.postMessage(Object.assign({ __linkguardian: NONCE }, payload), '*');
    } catch (_) {
      /* ignore */
    }
  }

  // Inject as early as possible so window.open is overridden before page code.
  if (document.head || document.documentElement) {
    injectMainWorld();
  } else {
    document.addEventListener('DOMContentLoaded', injectMainWorld, { once: true });
  }

  // ---------------------------------------------------------------------------
  // 2. Injected <style> (Layer 2 visual effects)
  //    All rules are scoped under html.lg-enabled so disabling the extension
  //    instantly restores the original page.
  // ---------------------------------------------------------------------------
  const STYLE_TEXT = `
    html.${ROOT_CLASS} .lg-ad-blocked {
      filter: blur(4px) brightness(0.55) !important;
      pointer-events: none !important;
      user-select: none !important;
      outline: 2px dashed rgba(255, 60, 60, 0.7) !important;
    }
    html.${ROOT_CLASS} .lg-fake-button {
      filter: blur(2px) opacity(0.35) !important;
      pointer-events: none !important;
      user-select: none !important;
    }
    html.${ROOT_CLASS} .lg-side-ad {
      display: none !important;
    }
    html.${ROOT_CLASS} .lg-real-download {
      font-weight: 700 !important;
    }

    /* Floating decoded-links panel (Layer 3) */
    #${PANEL_ID} {
      position: fixed !important;
      top: 12px !important;
      left: 12px !important;
      z-index: 2147483647 !important;
      width: 320px !important;
      max-width: calc(100vw - 24px) !important;
      background: #0d1117 !important;
      color: #e6edf3 !important;
      border: 1px solid #00c853 !important;
      border-radius: 10px !important;
      box-shadow: 0 8px 30px rgba(0,0,0,0.5) !important;
      font: 12px/1.5 -apple-system, Segoe UI, Roboto, sans-serif !important;
      overflow: hidden !important;
    }
    #${PANEL_ID} .lg-panel-header {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 8px !important;
      padding: 10px 12px !important;
      background: rgba(0,200,83,0.12) !important;
      border-bottom: 1px solid rgba(0,200,83,0.35) !important;
      font-weight: 600 !important;
    }
    #${PANEL_ID} .lg-panel-close {
      cursor: pointer !important;
      border: none !important;
      background: transparent !important;
      color: #e6edf3 !important;
      font-size: 16px !important;
      line-height: 1 !important;
      padding: 0 4px !important;
    }
    #${PANEL_ID} .lg-panel-body {
      padding: 8px 12px !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 6px !important;
    }
    #${PANEL_ID} a {
      color: #00e676 !important;
      text-decoration: none !important;
      word-break: break-all !important;
      display: block !important;
      padding: 4px 0 !important;
    }
    #${PANEL_ID} a:hover { text-decoration: underline !important; }
  `;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE_TEXT;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // 3. Threat reporting (to background service worker)
  // ---------------------------------------------------------------------------
  function report(kind, detail, delta) {
    if (!enabled) return;
    const inc = typeof delta === 'number' && delta > 0 ? delta : 1;
    stats[kind] = (stats[kind] || 0) + inc;
    try {
      chrome.runtime.sendMessage({
        type: 'reportBlock',
        kind,
        detail: detail || null,
        url: location.href,
        delta: inc, // background already supports this for the global counter
      }).catch(() => {});
    } catch (_) {
      /* background may be unavailable (e.g. extension reload) */
    }
  }

  /** True when `value` contains any user-supplied custom filter (substring). */
  function isCustomFiltered(value) {
    if (!customFilters.size || !value || typeof value !== 'string') return false;
    const v = value.toLowerCase();
    for (const f of customFilters) {
      if (v.includes(f)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // 4. Layer 1 — click-trap detection & removal
  // ---------------------------------------------------------------------------
  function onclickLooksLikeAd(el) {
    const oc = (el.getAttribute('onclick') || '') + ' ' + (el.getAttribute('onmouseup') || '');
    return (
      H.isAdUrl(oc) ||
      H.isSafelinkUrl(oc) ||
      isCustomFiltered(oc) ||
      /window\.open|location\.(href|assign|replace)|showModalDialog/i.test(oc)
    );
  }

  // Click-traps are always block/inline containers or media embeds.
  const CLICKTRAP_TAGS = new Set(['DIV', 'SECTION', 'A', 'IFRAME', 'SPAN']);

  /**
   * Conservative click-trap detector.
   *
   * An element is only removed when ALL of the following hold:
   *   1. fixed/absolute with a (near-)transparent background;
   *   2. covers most of the viewport AND sits on top (z-index >= 1000);
   *   3. demonstrably ad-like: an inline onclick/href that opens an ad, or it
   *      contains an ad-network iframe;
   *   4. carries no meaningful content (little text, no form controls/media).
   *
   * This deliberately avoids class/id-name heuristics so legitimate overlays
   * (e.g. Moodle drawers, modals) are never removed.
   */
  function isClickTrap(el) {
    if (el.nodeType !== 1) return false;
    if (el.id === STYLE_ID || el.id === PANEL_ID || el.classList.contains('lg-ui')) return false;

    // Cheap pre-filter: click-traps are always block/inline containers or media
    // embeds. This avoids a forced reflow (getComputedStyle) on script/style/etc.
    if (!CLICKTRAP_TAGS.has(el.tagName)) return false;

    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return false;

    const pos = style.position;
    if (pos !== 'fixed' && pos !== 'absolute') return false;
    if (!H.isTransparentColor(style.backgroundColor)) return false;

    const rect = el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return false;

    const vw = Math.max(window.innerWidth, 1);
    const vh = Math.max(window.innerHeight, 1);
    const coverage = (rect.width * rect.height) / (vw * vh);
    if (coverage < 0.8) return false; // must be (near) full-screen

    const z = parseInt(style.zIndex, 10);
    if (isNaN(z) || z < 1000) return false; // must be on top

    // Strong ad signals only.
    const adOnclick = onclickLooksLikeAd(el);
    const adHref =
      el.tagName === 'A' &&
      (H.isAdUrl(el.getAttribute('href')) ||
        H.isSafelinkUrl(el.getAttribute('href')) ||
        isCustomFiltered(el.getAttribute('href')));
    const adIframe = Array.from(el.querySelectorAll('iframe')).some((f) => {
      const src = f.getAttribute('src') || '';
      return H.isAdUrl(src) || H.AD_NETWORK_REGEX.test((f.id || '') + ' ' + (f.className || ''));
    });
    if (!(adOnclick || adHref || adIframe)) return false;

    // Safety: no meaningful content.
    const text = (el.innerText || '').trim();
    if (text.length > 20) return false;
    if (el.querySelector('input, textarea, select, button, [role="button"], video, canvas')) return false;

    return true;
  }

  function destroyClickTrap(el) {
    if (!el || !el.parentNode) return;
    report('traps', { tag: el.tagName, id: el.id, className: el.className });
    el.remove();
  }

  /**
   * Collect matching elements for `root`. Includes `root` itself when it is an
   * element that matches, PLUS all matching descendants. This matters inside
   * the MutationObserver, where `root` is often the freshly-added node itself.
   */
  function collectMatches(root, selector, selfMatches) {
    const out = [];
    const scope = root && root.querySelectorAll ? root : document;
    if (root && root.nodeType === 1 && selfMatches(root)) out.push(root);
    for (const el of scope.querySelectorAll(selector)) out.push(el);
    return out;
  }

  function scanForClickTraps(root) {
    if (!enabled) return;
    // Collect candidate descendants with fixed/absolute positioning cheaply.
    const candidates = (root || document).querySelectorAll('div, section, a, iframe, span');
    for (const el of candidates) {
      if (isClickTrap(el)) destroyClickTrap(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Layer 2 — ad iframes & fake/real button classification
  // ---------------------------------------------------------------------------
  function classifyIframes(root) {
    if (!enabled) return;
    const iframes = collectMatches(root, 'iframe', (n) => n.tagName === 'IFRAME');
    iframes.forEach((iframe) => {
      const src = (iframe.getAttribute('src') || '').toLowerCase();
      const idClass = ((iframe.id || '') + ' ' + (iframe.className || '')).toLowerCase();
      if (H.AD_NETWORK_REGEX.test(src) || H.AD_NETWORK_REGEX.test(idClass) || isCustomFiltered(iframe.getAttribute('src'))) {
        if (!iframe.classList.contains('lg-ad-blocked')) {
          iframe.classList.add('lg-ad-blocked');
          report('ads', { kind: 'iframe', src: iframe.getAttribute('src') });
        }
      }
    });
  }

  const BUTTON_SELECTOR = 'a, button, [role="button"], input[type="submit"], input[type="button"]';

  function classifyButtons(root) {
    if (!enabled) return;
    const elements = collectMatches(root, BUTTON_SELECTOR, (n) => n.matches(BUTTON_SELECTOR));
    elements.forEach((el) => {
      if (el.id === PANEL_ID || el.closest('#' + PANEL_ID)) return;

      const href = (el.getAttribute('href') || '').trim();
      const text = ((el.innerText || el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).trim();
      const idClass = ((el.id || '') + ' ' + (el.className && el.className.toString ? el.className.toString() : '')).toLowerCase();

      const isAdLike = H.isAdUrl(href) || H.isSafelinkUrl(href) || isCustomFiltered(href) || H.AD_CLASS_REGEX.test(idClass);
      const looksLikeDownload = H.DOWNLOAD_KEYWORD_REGEX.test(text);

      // Real download: points at a file/direct host, or is a download button not targeting ads.
      if (H.isFileUrl(href) || (looksLikeDownload && href && !isAdLike && !/^javascript:/i.test(href) && href !== '#')) {
        if (!el.classList.contains('lg-real-download')) {
          el.classList.add('lg-real-download');
        }
        el.classList.remove('lg-fake-button');
        return;
      }

      // Fake download: advertises a download but routes through ads/safelink.
      if (looksLikeDownload && (isAdLike || /^javascript:/i.test(href) || !href)) {
        if (!el.classList.contains('lg-fake-button')) {
          el.classList.add('lg-fake-button');
          report('ads', { kind: 'fake-button', href, text: text.slice(0, 80) });
        }
        el.classList.remove('lg-real-download');
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 5b. Sticky side ads (fixed banners pinned to the left/right edge)
  // ---------------------------------------------------------------------------
  const SIDE_AD_SELECTOR = 'div, aside, section, a, ins, iframe, span, img';
  const BANNER_AD_SELECTOR = 'div, aside, section, a, ins, iframe';
  // Common gambling/banner ad marker visible in the supplied IDLIX example
  // (e.g. "QQ724", "QQ101"). Kept narrow to avoid hiding normal headings.
  const BANNER_AD_TEXT_REGEX = /\bqq\d{3,}\b/i;

  /**
   * Does this element look like an ad container? Strong signals only:
   *   - an ad-specific class/id (word-bounded);
   *   - the element itself links/embeds an ad network or safelink;
   *   - a descendant iframe/img/a points at an ad network or safelink;
   *   - a tiny standalone "Ad"/"Iklan"/"Sponsored" label.
   */
  function hasAdSignal(el) {
    const ownIdClass = ((el.id || '') + ' ' + (el.className && el.className.toString ? el.className.toString() : '')).toLowerCase();
    const adAttributes = [
      el.getAttribute('data-ad'),
      el.getAttribute('data-ad-slot'),
      el.getAttribute('data-ad-client'),
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
    ].filter(Boolean).join(' ');
    if (H.SIDE_AD_CLASS_REGEX.test(ownIdClass) || H.AD_LABEL_REGEX.test(adAttributes)) return true;

    const selfRef =
      el.tagName === 'IFRAME' || el.tagName === 'IMG'
        ? (el.getAttribute('src') || '')
        : (el.getAttribute('href') || '');
    if (H.isAdUrl(selfRef) || H.isSafelinkUrl(selfRef) || isCustomFiltered(selfRef)) return true;

    const kids = el.querySelectorAll('iframe, img, a');
    for (const k of kids) {
      const ref = (k.getAttribute('src') || k.getAttribute('href') || '').toLowerCase();
      const idClass = ((k.id || '') + ' ' + (k.className || '')).toLowerCase();
      if (H.AD_NETWORK_REGEX.test(ref) || H.AD_NETWORK_REGEX.test(idClass) || H.isSafelinkUrl(ref) || isCustomFiltered(ref)) return true;
    }

    const text = (el.innerText || '').trim();
    if (text && text.length <= 120 && (H.AD_LABEL_REGEX.test(text) || BANNER_AD_TEXT_REGEX.test(text))) return true;

    return false;
  }

  /**
   * A side ad is a fixed/absolute element pinned to exactly ONE horizontal edge
   * (full-width bars and centered modals are excluded), reasonably narrow, and
   * demonstrably ad-like.
   */
  function isSideAd(el) {
    if (el.nodeType !== 1) return false;
    if (el.id === STYLE_ID || el.id === PANEL_ID || el.classList.contains('lg-ui')) return false;
    if (el.classList.contains('lg-side-ad')) return false;

    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const pos = style.position;
    if (pos !== 'fixed' && pos !== 'absolute') return false;

    const rect = el.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return false;

    const vw = Math.max(window.innerWidth, 1);
    const vh = Math.max(window.innerHeight, 1);
    const onLeft = rect.left <= 24;
    const onRight = rect.right >= vw - 24;
    if (onLeft === onRight) return false; // exactly one edge
    if (rect.width > 500) return false;   // not a full-width bar
    if ((rect.width * rect.height) / (vw * vh) >= 0.8) return false; // full-screen = click-trap

    return hasAdSignal(el);
  }

  function markSideAd(el) {
    el.classList.add('lg-side-ad');
    report('ads', { kind: 'side-ad', id: el.id, className: el.className });
  }

  /**
   * Detect wide top/bottom ad banners like the banners in Poto.png.
   * Requires ad signal and excludes normal full-width site containers.
   */
  function isBannerAd(el) {
    if (el.nodeType !== 1) return false;
    if (el.id === STYLE_ID || el.id === PANEL_ID || el.classList.contains('lg-ui')) return false;
    if (el.classList.contains('lg-side-ad')) return false;

    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    // Banners can be in-flow (static/relative), pinned (fixed/absolute) or
    // sticky; geometry + ad-signal below are the real gates, so we don't
    // filter on position (the old guard silently skipped sticky banners).

    const rect = el.getBoundingClientRect();
    const vw = Math.max(window.innerWidth, 1);
    if (rect.width < 250 || rect.width > vw * 0.98 || rect.height < 45 || rect.height > 180) return false;
    if (rect.width / Math.max(rect.height, 1) < 3) return false;

    // Only hide banners near top/bottom viewport or inside a clearly ad-like wrapper.
    const nearEdge = rect.top <= 220 || rect.bottom >= window.innerHeight - 80;
    if (!nearEdge) return false;

    const text = (el.innerText || '').trim();
    const imageAlt = Array.from(el.querySelectorAll('img')).map((img) => img.alt || '').join(' ');
    const hasBannerText = BANNER_AD_TEXT_REGEX.test(text + ' ' + imageAlt);
    if (!hasAdSignal(el) && !hasBannerText) return false;
    return true;
  }

  function markBannerAd(el) {
    el.classList.add('lg-side-ad');
    report('ads', { kind: 'banner-ad', id: el.id, className: el.className });
  }

  /**
   * Detect a large fixed ad overlay/pop-under. Requires both high stacking
   * order and an ad signal; normal video players and site dialogs are ignored.
   */
  function isAdOverlay(el) {
    if (el.nodeType !== 1) return false;
    if (el.id === STYLE_ID || el.id === PANEL_ID || el.classList.contains('lg-ui')) return false;
    if (el.classList.contains('lg-side-ad')) return false;

    const style = getComputedStyle(el);
    if (style.position !== 'fixed') return false;
    const z = parseInt(style.zIndex, 10);
    if (!Number.isFinite(z) || z < 1000) return false;

    const rect = el.getBoundingClientRect();
    const vw = Math.max(window.innerWidth, 1);
    const vh = Math.max(window.innerHeight, 1);
    const coverage = (rect.width * rect.height) / (vw * vh);
    if (coverage < 0.12 || coverage > 0.95) return false;
    if (!hasAdSignal(el)) return false;
    return true;
  }

  function markAdOverlay(el) {
    el.classList.add('lg-side-ad');
    report('ads', { kind: 'overlay-ad', id: el.id, className: el.className });
  }

  function scanForSideAds(root) {
    if (!enabled) return;
    const candidates = collectMatches(root, SIDE_AD_SELECTOR, (n) => n.matches && n.matches(SIDE_AD_SELECTOR));
    for (const el of candidates) {
      if (el.classList.contains('lg-side-ad')) continue;
      if (isSideAd(el)) markSideAd(el);
    }

    const banners = collectMatches(root, BANNER_AD_SELECTOR, (n) => n.matches && n.matches(BANNER_AD_SELECTOR));
    for (const el of banners) {
      if (el.classList.contains('lg-side-ad')) continue;
      if (isBannerAd(el)) markBannerAd(el);
      else if (isAdOverlay(el)) markAdOverlay(el);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Layer 3 — Hidden URL decoding
  // ---------------------------------------------------------------------------
  function renderDecodedLinks(urls) {
    if (!urls || urls.length === 0) return;
    let panel = document.getElementById(PANEL_ID);
    if (!panel) {
      panel = document.createElement('div');
      panel.id = PANEL_ID;
      panel.className = 'lg-ui';
      panel.innerHTML =
        '<div class="lg-panel-header"><span>🛡️ LinkGuardian — Decoded Links</span>' +
        '<button class="lg-panel-close" title="Close">×</button></div>' +
        '<div class="lg-panel-body"></div>';
      (document.body || document.documentElement).appendChild(panel);
      panel.querySelector('.lg-panel-close').addEventListener('click', () => panel.remove());
    }
    const body = panel.querySelector('.lg-panel-body');
    if (!body) return;
    body.innerHTML = '';
    urls.slice(0, 6).forEach((url) => {
      const a = document.createElement('a');
      a.href = url;
      a.textContent = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      body.appendChild(a);
    });
  }

  function scanForHiddenLinks() {
    if (!enabled || !document.body) return;
    const text = document.body.innerText || '';
    if (text.length === 0 || text.length > 300000) return;

    const found = H.extractHiddenUrls(text);
    const fresh = [];
    found.forEach((url) => {
      if (!decodedUrls.has(url)) {
        decodedUrls.add(url);
        fresh.push(url);
      }
    });
    if (fresh.length > 0) {
      report('links', { count: fresh.length }, fresh.length);
      renderDecodedLinks(Array.from(decodedUrls));
    }
  }

  // ---------------------------------------------------------------------------
  // 6b. Auto-bypass countdown (skip safelink wait timers)
  // ---------------------------------------------------------------------------
  const COUNTDOWN_TEXT_REGEX =
    /\d+\s*(detik|seconds?|second|menit|minutes?|min)\b|\bcountdown\b|\bskip\s*(the\s*)?ad\b/i;
  const REVEAL_KEY_REGEX =
    /(download|unduh|get\s*link|getlink|unlock|generate|continue|skip|lewati|lanjut|reveal|show\s*link|tombol)/i;

  let lastBypassAt = 0;

  function detectCountdown() {
    if (!document.body) return false;
    // Signal 1: a disabled button/input that looks like a download/get-link target.
    const disabled = document.querySelector('button[disabled], input[disabled]');
    if (disabled) {
      const idClass = ((disabled.id || '') + ' ' + (disabled.className || '')).toLowerCase();
      const text = ((disabled.innerText || disabled.value || '') + ' ' + (disabled.getAttribute('aria-label') || '')).toLowerCase();
      if (REVEAL_KEY_REGEX.test(idClass + ' ' + text)) return true;
    }
    // Signal 2: countdown text (e.g. "15 detik", "15 seconds", "countdown", "skip ad").
    const text = (document.body.innerText || '').slice(0, 4000);
    return COUNTDOWN_TEXT_REGEX.test(text);
  }

  function revealDownloadTargets() {
    const nodes = document.querySelectorAll('a, button, input[type=submit], input[type=button], [role=button]');
    nodes.forEach((el) => {
      if (el.id === PANEL_ID || el.closest('#' + PANEL_ID)) return;
      const idClass = ((el.id || '') + ' ' + (el.className && el.className.toString ? el.className.toString() : '')).toLowerCase();
      const text = ((el.innerText || el.value || '') + ' ' + (el.getAttribute('aria-label') || '')).toLowerCase();
      if (!REVEAL_KEY_REGEX.test(idClass + ' ' + text)) return;

      // Enable.
      if (el.disabled) el.disabled = false;
      if (el.hasAttribute('aria-disabled')) el.removeAttribute('aria-disabled');
      // Reveal self.
      if (el.style.display === 'none') el.style.display = '';
      if (el.style.visibility === 'hidden') el.style.visibility = 'visible';
      if (el.style.pointerEvents === 'none') el.style.pointerEvents = '';

      // Reveal a hidden wrapper (common: button inside a hidden "get link" div).
      let p = el.parentElement;
      while (p && p !== document.body) {
        const pidClass = ((p.id || '') + ' ' + (p.className && p.className.toString ? p.className.toString() : '')).toLowerCase();
        if (!REVEAL_KEY_REGEX.test(pidClass)) break;
        if (p.style.display === 'none') p.style.display = '';
        if (p.style.visibility === 'hidden') p.style.visibility = 'visible';
        p = p.parentElement;
      }
    });
  }

  function bypassCountdown() {
    if (!enabled) return;
    const now = Date.now();
    if (now - lastBypassAt < 5000) return; // 5s cooldown
    if (!detectCountdown()) return;
    lastBypassAt = now;

    // Fast-forward remaining timers in the MAIN world for a short window.
    postToMainWorld({ type: 'setFastTimers', enabled: true });
    setTimeout(() => postToMainWorld({ type: 'setFastTimers', enabled: false }), 6000);

    // Reveal/enable the download/get-link elements directly.
    revealDownloadTargets();

    // Re-run shortly in case revealing exposes the next step; also re-highlight.
    setTimeout(() => {
      revealDownloadTargets();
      classifyButtons(document);
    }, 700);
  }

  // ---------------------------------------------------------------------------
  // 7. Orchestration: initial scan + MutationObserver
  // ---------------------------------------------------------------------------
  let scanTimer = null;

  // Recurring "visual" scan (debounced): ads, buttons, click-traps.
  function runVisualScan() {
    classifyIframes(document);
    classifyButtons(document);
    scanForClickTraps(document);
    scanForSideAds(document);
  }

  // Full scan (used by the popup's "rescan"): visual + hidden-link decode + countdown.
  function runFullScan() {
    runVisualScan();
    scanForHiddenLinks();
    bypassCountdown();
  }

  function scheduleFullScan(delay) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      runVisualScan();
      bypassCountdown(); // cheap: guarded by its own 5s cooldown
    }, delay || 250);
  }

  function startObserver() {
    // Non-visual tags never host click-traps/ads; skipping them avoids a forced
    // reflow (getComputedStyle) for every injected script/style/link on heavy
    // pages (SPAs, virtual lists, etc.).
    const NON_VISUAL_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'TITLE', 'BASE']);

    const observer = new MutationObserver((mutations) => {
      if (!enabled) return;
      let newContent = false;
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length) {
          newContent = true;
          // React immediately to newly added click-traps / ads.
          m.addedNodes.forEach((node) => {
            if (node.nodeType !== 1 || NON_VISUAL_TAGS.has(node.tagName)) return;
            if (isClickTrap(node)) destroyClickTrap(node);
            classifyIframes(node);
            classifyButtons(node);
            scanForSideAds(node);
          });
        }
      }
      if (newContent) scheduleFullScan(600); // debounced deep re-scan
    });

    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function applyEnabledState() {
    const html = document.documentElement;
    if (!html) return;
    if (enabled) {
      html.classList.add(ROOT_CLASS);
    } else {
      html.classList.remove(ROOT_CLASS);
    }
    postToMainWorld({ type: 'setEnabled', enabled });
  }

  /**
   * Recompute the effective enabled state from stored settings:
   *   enabled = master switch AND NOT (this site is allowlisted).
   */
  function applySettings(res) {
    globalEnabled = res.linkguardian_enabled !== false;
    const allowlist = Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist : [];
    const host = (location.hostname || '').replace(/^www\./i, '').toLowerCase();
    allowlisted = allowlist.indexOf(host) !== -1;
    enabled = globalEnabled && !allowlisted;

    customFilters = new Set(
      (Array.isArray(res.linkguardian_custom_filters) ? res.linkguardian_custom_filters : [])
        .map((s) => String(s).trim().toLowerCase())
        .filter(Boolean)
    );

    applyEnabledState();
  }

  function init() {
    injectStyle();

    const DEFAULTS = { linkguardian_enabled: true, linkguardian_allowlist: [] };
    chrome.storage.local.get(DEFAULTS, (res) => {
      applySettings(res);
      scheduleFullScan(150);
    });

    // React live to setting changes (master toggle or allowlist edits).
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.linkguardian_enabled || changes.linkguardian_allowlist || changes.linkguardian_custom_filters) {
        chrome.storage.local.get(DEFAULTS, (res) => {
          applySettings(res);
          scheduleFullScan(150);
        });
      }
    });

    startObserver();

    // Hidden-link decoding runs a few times on a timer instead of on every DOM
    // mutation (reading innerText is relatively expensive). Countdown bypass
    // rides the same timer since it also performs a light body-text scan.
    [400, 1500, 4000, 8000].forEach((d) => setTimeout(() => {
      scanForHiddenLinks();
      bypassCountdown();
    }, d));

    // Run once more when the page is fully interactive.
    document.addEventListener('DOMContentLoaded', () => scheduleFullScan(500));
    if (document.readyState === 'complete' || document.readyState === 'interactive') {
      scheduleFullScan(500);
    }
  }

  // ---------------------------------------------------------------------------
  // 8. Message routing
  // ---------------------------------------------------------------------------
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__linkguardian !== NONCE) return;
    if (data.type === 'popupBlocked') {
      report('popups', { url: data.url, features: data.features });
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;

    if (msg.type === 'getStats') {
      sendResponse({
        enabled,
        globalEnabled,
        allowlisted,
        hostname: location.hostname,
        stats,
      });
      return;
    }

    if (msg.type === 'setEnabled') {
      globalEnabled = !!msg.enabled;
      enabled = globalEnabled && !allowlisted;
      applyEnabledState();
      scheduleFullScan(150);
      sendResponse({ ok: true, enabled });
      return;
    }

    if (msg.type === 'rescan') {
      runFullScan();
      sendResponse({ ok: true });
      return;
    }
  });

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  init();
})();
