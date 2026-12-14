/**
 * LinkGuardian — popup.js
 * UI logic for the extension popup.
 *
 *   - Reads/writes global settings & counters from chrome.storage.local.
 *   - Queries the active tab's content script for per-page stats.
 *   - Lets the user toggle protection, rescan the page, and report a site.
 */
'use strict';

document.addEventListener('DOMContentLoaded', init);

const $ = (id) => document.getElementById(id);

// TODO: ganti dengan alamat email / endpoint laporan asli sebelum rilis ke
// Chrome Web Store. Alamat `.local` saat ini adalah placeholder yang tidak akan
// pernah terkirim.
const REPORT_EMAIL = 'report@linkguardian.local';

let currentHostname = null;

function init() {
  loadGlobalState();
  loadPageStats();
  loadSiteInfo();
  bindEvents();
}

// ---------------------------------------------------------------------------
// State loading
// ---------------------------------------------------------------------------
function loadGlobalState() {
  chrome.storage.local.get(
    { linkguardian_enabled: true, linkguardian_blocked: 0 },
    (res) => {
      $('toggle').checked = !!res.linkguardian_enabled;
      $('total-blocked').textContent = formatCount(res.linkguardian_blocked || 0);
      renderStatus(!!res.linkguardian_enabled);
    }
  );
}

function loadPageStats() {
  queryActiveTab((tab) => {
    if (!tab || !tab.id) {
      renderPageStats(null);
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'getStats' }, (res) => {
      // Last error is benign when the page has no content script (e.g. chrome://).
      if (chrome.runtime.lastError) {
        renderPageStats(null);
        return;
      }
      renderPageStats(res || null);
    });
  });
}

function renderStatus(enabled) {
  const dot = $('status-dot');
  const text = $('status-text');
  dot.className = 'status-dot ' + (enabled ? 'active' : 'inactive');
  text.textContent = enabled ? 'Perlindungan Aktif' : 'Perlindungan Nonaktif';
}

function renderPageStats(stats) {
  const empty = { ads: 0, traps: 0, popups: 0, links: 0 };
  const s = stats && stats.stats ? stats.stats : empty;
  $('page-ads').textContent = formatCount(s.ads || 0);
  $('page-traps').textContent = formatCount(s.traps || 0);
  $('page-popups').textContent = formatCount(s.popups || 0);
  $('page-links').textContent = formatCount(s.links || 0);
}

// ---------------------------------------------------------------------------
// Per-site allowlist
// ---------------------------------------------------------------------------
function hostnameFromTab(tab) {
  if (!tab || !tab.url) return null;
  try {
    const u = new URL(tab.url);
    return u.protocol === 'http:' || u.protocol === 'https:'
      ? u.hostname.replace(/^www\./i, '').toLowerCase()
      : null;
  } catch (_) {
    return null;
  }
}

function loadSiteInfo() {
  queryActiveTab((tab) => {
    const host = hostnameFromTab(tab);
    currentHostname = host;
    $('site-host').textContent = host || '(situs tidak didukung)';
    chrome.storage.local.get({ linkguardian_allowlist: [] }, (res) => {
      const list = Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist : [];
      const allowlisted = !!host && list.indexOf(host) !== -1;
      renderSiteToggle(allowlisted, !!host);
    });
  });
}

function renderSiteToggle(allowlisted, available) {
  const btn = $('toggle-site');
  if (!available) {
    btn.disabled = true;
    btn.textContent = 'Situs tidak didukung';
    return;
  }
  btn.disabled = false;
  btn.textContent = allowlisted ? '▶ Aktifkan di situs ini' : '⏸ Nonaktifkan di situs ini';
}

function toggleSiteAllowlist() {
  if (!currentHostname) return;
  chrome.storage.local.get({ linkguardian_allowlist: [] }, (res) => {
    const list = Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist.slice() : [];
    const idx = list.indexOf(currentHostname);
    if (idx === -1) {
      list.push(currentHostname);
    } else {
      list.splice(idx, 1);
    }
    chrome.storage.local.set({ linkguardian_allowlist: list }, () => {
      loadSiteInfo();
      loadPageStats(); // reflect the effective enabled state
    });
  });
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
function bindEvents() {
  $('open-options').addEventListener('click', () => chrome.runtime.openOptionsPage());

  $('toggle').addEventListener('change', (e) => {
    const enabled = e.target.checked;
    chrome.storage.local.set({ linkguardian_enabled: enabled });
    renderStatus(enabled);
    queryActiveTab((tab) => {
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'setEnabled', enabled }, () => {
          if (chrome.runtime.lastError) return;
          loadPageStats();
        });
      }
    });
  });

  $('rescan').addEventListener('click', () => {
    queryActiveTab((tab) => {
      if (tab && tab.id) {
        chrome.tabs.sendMessage(tab.id, { type: 'rescan' }, () => {
          loadPageStats();
        });
      }
    });
  });

  $('toggle-site').addEventListener('click', toggleSiteAllowlist);

  $('report').addEventListener('click', () => {
    queryActiveTab((tab) => {
      const url = tab && tab.url ? tab.url : '';
      const subject = encodeURIComponent('[LinkGuardian] Laporan Situs Safelink/Ads');
      const body = encodeURIComponent(
        'URL situs: ' + url + '\n\nJelaskan masalah yang ditemukan (pop-up, tombol palsu, click-trap, link Base64):\n'
      );
      window.open('mailto:' + REPORT_EMAIL + '?subject=' + subject + '&body=' + body, '_blank');
    });
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function queryActiveTab(callback) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    callback(tabs && tabs[0]);
  });
}

function formatCount(n) {
  const num = Number(n) || 0;
  return num > 999 ? '999+' : String(num);
}
