/**
 * LinkGuardian — helpers.js
 * Shared utility functions and detection patterns.
 *
 * This file is loaded as a content script BEFORE content_script.js, so both
 * share the same ISOLATED-world global scope. Everything is namespaced under
 * `LinkGuardianHelpers` to avoid collisions with page globals.
 *
 * NOTE: inject_script.js runs in the MAIN world and therefore CANNOT see this
 * file. It keeps its own minimal, self-contained copies of the patterns it
 * needs.
 */
'use strict';

const LinkGuardianHelpers = (() => {
  // ---------------------------------------------------------------------------
  // 1. Detection patterns (regular expressions)
  // ---------------------------------------------------------------------------

  /** Common ad-network / ad-serving domains and keywords found in iframe src/class. */
  const AD_NETWORK_REGEX =
    /(doubleclick|googleadservices|googlesyndication|adsbygoogle|adservice|adnxs|adroll|outbrain|taboola|popads|popunder|propellerads|adsterra|exoclick|trafficjunky|juicyads|clickadu|popcash|adcash|revcontent|mgid|adcolony|unityads|vungle|applovin|admob|infolinks|media\.net|yieldmo|pubmatic|criteo|rubiconproject|openx|sharethrough|sonobi|gumgum)/i;

  /** Safelink / shortener / ad-redirect domains that disguise the real link. */
  const SAFELINK_REGEX =
    /(ouo\.io|adf\.ly|adfoc|shorte\.st|bc\.vc|bit\.ly|tinyurl|linkvertise|sflnk|short\.ly|cutt\.ly|rebrand\.ly|shr\.ink|cur\.ly|tiny\.cc|is\.gd|v\.gd|shorturl|adfly|linkshrink|ayurl|clk\.sh|gsurl|okezone|m\.ly|soo\.gl|goo\.gl)/i;

  /**
   * Ad-related keywords found in element class/id names.
   * Word-bounded on purpose so normal words like "card", "header" or
   * "breadcrumb" do NOT match.
   */
  const AD_CLASS_REGEX =
    /\b(ads?|popup|popunder|pop-under|overlay|backdrop|modal|banner|sponsor|advert|advertisement|clicktrap|click-trap|interstitial|adsense|adsbygoogle)\b/i;

  /**
   * Ad-specific class/id tokens for sticky side ads. Narrower than
   * AD_CLASS_REGEX on purpose: "popup"/"modal"/"backdrop"/"overlay" are
   * excluded so floating chat widgets and dialog backdrops are never caught.
   */
  const SIDE_AD_CLASS_REGEX =
    /\b(ads?|adslot|advert|advertisement|advertising|sponsor|sponsored|adsbygoogle|ad[-_]?(banner|sidebar|side|sticky|float|container|wrapper|left|right)|banner[-_]?ad|side[-_]?ad|sticky[-_]?ad|float[-_]?ad)\b/i;

  /** A tiny standalone "Ad" / "Iklan" / "Sponsored" label (word-bounded). */
  const AD_LABEL_REGEX = /\b(ad|ads|iklan|advertisement|sponsored|advertising)\b/i;

  /** Direct-download file extensions (the "real" payload). */
  const FILE_EXTENSION_REGEX =
    /\.(zip|rar|7z|exe|msi|apk|iso|dmg|tar|gz|bz2|xz|torrent|pdf|docx?|xlsx?|pptx?|mp3|mp4|mkv|avi|jar|bin|csv|txt)([?#].*)?$/i;

  /** Reputable direct-file hosts. */
  const DIRECT_HOST_REGEX =
    /(mediafire\.com|mega\.nz|drive\.google\.com|docs\.google\.com|github\.com|sourceforge\.net|dropbox\.com|zippyshare\.com|solidfiles\.com|pixeldrain\.com|gofile\.io|wetransfer\.com|anonfiles\.com|catbox\.moe|1fichier\.com|send\.cm|uploadhaven\.com|gdrive|mdisk|racaty)/i;

  /** Download-related keywords used to spot a "Download" button. */
  const DOWNLOAD_KEYWORD_REGEX =
    /(download|unduh|mengunduh|get file|direct link|direct download|mirror link|server \d|mulai unduh|link asli|original link|file asli)/i;

  /** Base64 token scanner: long runs of base64 alphabet (standard + URL-safe), optional padding. */
  const BASE64_TOKEN_REGEX = /[A-Za-z0-9+/_-]{20,}={0,2}/g;

  /**
   * The blueprint's strict, anchored Base64 validator (kept for reference and
   * for validating short candidates). Standard alphabet only; URL-safe chars
   * are normalised to +/ before validation.
   */
  const BASE64_STRICT_REGEX =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

  /** Plain-text URL extractor (used on decoded / transformed blobs). */
  const HTTP_URL_REGEX = /https?:\/\/[^\s"'<>()\[\]{}]+/gi;

  /** Raw hex runs (even length) that may decode to a URL. */
  const HEX_TOKEN_REGEX = /[0-9a-fA-F]{16,}/g;

  /** Percent-encoded (URL-encoded) URLs — the "http(s)://" part is encoded too. */
  const PERCENT_URL_REGEX = /https?%3a%2f%2f[^\s"'<>()\[\]{}]+/gi;

  /** ROT13-encoded URLs: rot13("http") = "uggc", rot13("https") = "uggcf". */
  const ROT13_URL_REGEX = /(?:uggc|uggcf):\/\/[^\s"'<>()\[\]{}]+/gi;

  /** Cheap marker hinting at a reversed URL before paying for a full reverse. */
  const REVERSED_URL_HINT_REGEX = /\/\/:(?:sptth|ptth)/i;

  // ---------------------------------------------------------------------------
  // 2. Detection helpers
  // ---------------------------------------------------------------------------

  /** True if a URL string targets an ad network. */
  function isAdUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return AD_NETWORK_REGEX.test(url);
  }

  /** True if a URL string targets a safelink/shortener. */
  function isSafelinkUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return SAFELINK_REGEX.test(url);
  }

  /** True if a URL points directly at a downloadable file. */
  function isFileUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (FILE_EXTENSION_REGEX.test(url)) return true;
    return DIRECT_HOST_REGEX.test(url);
  }

  /** True if a URL string is a valid absolute http(s) URL. */
  function isHttpUrl(str) {
    if (!str || typeof str !== 'string') return false;
    try {
      const u = new URL(str.trim());
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  /** True if a CSS color string is transparent (or nearly so). */
  function isTransparentColor(color) {
    if (!color || color === 'transparent') return true;
    const m = String(color).match(/rgba?\(([^)]+)\)/);
    if (!m) return false;
    const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
    const alpha = parts.length === 4 ? parts[3] : 1;
    return alpha <= 0.05;
  }

  /**
   * Attempt to decode a Base64 token. Returns the decoded string, or null.
   * Adds padding if necessary and swallows malformed input.
   */
  function tryDecodeBase64(token) {
    if (!token || typeof token !== 'string') return null;
    // Normalise URL-safe alphabet (-_ -> +/) and strip any trailing padding.
    // We re-add padding below so that UNPADDED Base64 (very common when the
    // '=' sign is stripped from URLs) still decodes. The previous code ran the
    // strict validator BEFORE padding, which silently rejected unpadded tokens.
    let t = token.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (!t.length) return null;
    const rem = t.length % 4;
    if (rem === 1) return null; // a valid Base64 length is never ≡ 1 (mod 4)
    while (t.length % 4 !== 0) t += '=';
    if (!BASE64_STRICT_REGEX.test(t)) return null;
    try {
      return atob(t);
    } catch (_) {
      return null;
    }
  }

  /** Decode a raw hex string to text (returns null on odd length / error). */
  function tryDecodeHex(token) {
    if (!token || typeof token !== 'string' || token.length % 2 !== 0) return null;
    try {
      let out = '';
      for (let i = 0; i < token.length; i += 2) {
        out += String.fromCharCode(parseInt(token.substr(i, 2), 16));
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  /** Apply the ROT13 substitution cipher to a string. */
  function rot13(str) {
    return str.replace(/[a-zA-Z]/g, (c) => {
      const base = c <= 'Z' ? 65 : 97;
      return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
    });
  }

  /**
   * Scan a block of text for hidden URLs using several common obfuscation
   * techniques, returning a Set of unique valid http(s) URLs:
   *   - standard + URL-safe Base64
   *   - raw hex encoding
   *   - percent (URL) encoding
   *   - ROT13 substitution
   *   - reversed strings
   */
  function extractHiddenUrls(text) {
    const found = new Set();
    if (!text || typeof text !== 'string') return found;

    const addUrl = (s) => {
      if (!s) return;
      const u = s.trim();
      if (isHttpUrl(u)) found.add(u);
    };
    const addUrlsFrom = (s) => {
      if (!s) return;
      const matches = s.match(HTTP_URL_REGEX) || [];
      matches.forEach(addUrl);
    };

    // 1) Base64 (standard + URL-safe).
    const b64 = text.match(BASE64_TOKEN_REGEX) || [];
    for (const t of b64) {
      const d = tryDecodeBase64(t);
      if (d) addUrlsFrom(d);
    }

    // 2) Raw hex.
    const hex = text.match(HEX_TOKEN_REGEX) || [];
    for (const t of hex) {
      if (t.length > 4000) continue; // a URL is never this long
      const d = tryDecodeHex(t);
      if (d) addUrlsFrom(d);
    }

    // 3) Percent-encoded URLs.
    const pct = text.match(PERCENT_URL_REGEX) || [];
    for (const m of pct) {
      try {
        addUrl(decodeURIComponent(m));
      } catch (_) {
        /* ignore malformed escapes */
      }
    }

    // 4) ROT13 URLs.
    const rot = text.match(ROT13_URL_REGEX) || [];
    for (const m of rot) addUrl(rot13(m));

    // 5) Reversed URLs (only after a cheap marker check).
    if (REVERSED_URL_HINT_REGEX.test(text)) {
      addUrlsFrom(text.split('').reverse().join(''));
    }

    return found;
  }

  return {
    AD_NETWORK_REGEX,
    SAFELINK_REGEX,
    AD_CLASS_REGEX,
    SIDE_AD_CLASS_REGEX,
    AD_LABEL_REGEX,
    FILE_EXTENSION_REGEX,
    DIRECT_HOST_REGEX,
    DOWNLOAD_KEYWORD_REGEX,
    BASE64_TOKEN_REGEX,
    BASE64_STRICT_REGEX,
    HTTP_URL_REGEX,
    HEX_TOKEN_REGEX,
    PERCENT_URL_REGEX,
    ROT13_URL_REGEX,
    REVERSED_URL_HINT_REGEX,
    isAdUrl,
    isSafelinkUrl,
    isFileUrl,
    isHttpUrl,
    isTransparentColor,
    tryDecodeBase64,
    tryDecodeHex,
    rot13,
    extractHiddenUrls,
  };
})();
