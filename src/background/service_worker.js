/**
 * LinkGuardian — service_worker.js (background, Manifest V3)
 *
 * Responsibilities:
 *   - Persist the global "threats blocked" counter in chrome.storage.local.
 *   - Update the toolbar badge (green shield counter).
 *   - Swap the toolbar icon to GRAY for tabs whose site is allowlisted, and
 *     back to GREEN otherwise (reflected live when the allowlist changes).
 *   - Set default settings on install.
 */
'use strict';

const DEFAULTS = {
  linkguardian_enabled: true,
  linkguardian_blocked: 0,
  linkguardian_allowlist: [],
  linkguardian_custom_filters: [],
};

const GREEN_ICONS = {
  16: 'assets/icon-16.png',
  48: 'assets/icon-48.png',
  128: 'assets/icon-128.png',
};

const GRAY_ICONS = {
  16: 'assets/icon-16-gray.png',
  48: 'assets/icon-48-gray.png',
  128: 'assets/icon-128-gray.png',
};

let globalBlocked = 0; // cached in-memory copy (also persisted to storage)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function hostnameFromUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch (_) {
    return null;
  }
}

function formatBadge(total) {
  return total > 999 ? '999+' : String(total);
}

function getAllowlist(callback) {
  chrome.storage.local.get({ linkguardian_allowlist: [] }, (res) => {
    callback(Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist : []);
  });
}

/** Apply icon + badge + tooltip for a single tab. */
function applyTabState(tabId, allowlisted) {
  chrome.action.setIcon({ tabId, path: allowlisted ? GRAY_ICONS : GREEN_ICONS });
  chrome.action.setBadgeText({
    tabId,
    text: allowlisted ? '' : globalBlocked > 0 ? formatBadge(globalBlocked) : '',
  });
  chrome.action.setBadgeBackgroundColor({ tabId, color: allowlisted ? '#6e7681' : '#00c853' });
  chrome.action.setTitle({
    tabId,
    title: allowlisted ? 'LinkGuardian — nonaktif di situs ini' : 'LinkGuardian',
  });
}

/** Re-evaluate a single tab's icon based on the current allowlist. */
function refreshTab(tabId) {
  chrome.tabs.get(tabId, (tab) => {
    if (chrome.runtime.lastError || !tab) return;
    const host = hostnameFromUrl(tab.url);
    if (!host) {
      applyTabState(tabId, false);
      return;
    }
    getAllowlist((list) => applyTabState(tabId, list.indexOf(host) !== -1));
  });
}

/** Re-evaluate every open tab (used after the allowlist changes). */
function refreshAllTabs() {
  // Read the allowlist ONCE, then apply it to every tab. The old code called
  // getAllowlist() inside the per-tab loop (N storage reads for N tabs).
  getAllowlist((list) => {
    chrome.tabs.query({}, (tabs) => {
      tabs.forEach((tab) => {
        if (tab.id == null) return;
        const host = hostnameFromUrl(tab.url);
        applyTabState(tab.id, !!host && list.indexOf(host) !== -1);
      });
    });
  });
}

/** Update the global badge (and, optionally, a single tab's badge). */
function updateBadge(total, tabId) {
  globalBlocked = total;
  const text = total > 0 ? formatBadge(total) : '';
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: '#00c853' });
  if (tabId != null) {
    // Keep the reporting tab's badge in sync immediately (no need to touch
    // every open tab on every single block).
    chrome.action.setBadgeText({ tabId, text });
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#00c853' });
  }
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULTS, (res) => {
    chrome.storage.local.set({
      linkguardian_enabled: res.linkguardian_enabled !== false,
      linkguardian_blocked: res.linkguardian_blocked || 0,
      linkguardian_allowlist: Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist : [],
      linkguardian_custom_filters: Array.isArray(res.linkguardian_custom_filters) ? res.linkguardian_custom_filters : [],
    });
    updateBadge(res.linkguardian_blocked || 0);
    refreshAllTabs();
  });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.get({ linkguardian_blocked: 0 }, (res) => {
    updateBadge(res.linkguardian_blocked || 0);
    refreshAllTabs();
  });
});

// ---------------------------------------------------------------------------
// Tab navigation -> keep icons in sync
// ---------------------------------------------------------------------------
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') refreshTab(tabId);
});

chrome.tabs.onActivated.addListener((activeInfo) => refreshTab(activeInfo.tabId));

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id != null) refreshTab(tab.id);
});

// ---------------------------------------------------------------------------
// Message handling
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;

  // A content script reports one or more blocked threats.
  if (msg.type === 'reportBlock') {
    const delta = typeof msg.delta === 'number' ? msg.delta : 1;
    chrome.storage.local.get({ linkguardian_blocked: 0 }, (res) => {
      const total = (res.linkguardian_blocked || 0) + delta;
      chrome.storage.local.set({ linkguardian_blocked: total });
      updateBadge(total, _sender && _sender.tab ? _sender.tab.id : null);
    });
    sendResponse({ ok: true });
    return false;
  }

  // The popup asks for the global counters.
  if (msg.type === 'getGlobalStats') {
    chrome.storage.local.get(DEFAULTS, (res) => sendResponse(res));
    return true; // async response
  }
});

// ---------------------------------------------------------------------------
// Live refresh when the allowlist or the counter changes
// ---------------------------------------------------------------------------
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;

  if (changes.linkguardian_allowlist) {
    refreshAllTabs();
  }

  if (changes.linkguardian_blocked) {
    globalBlocked = changes.linkguardian_blocked.newValue || 0;
    chrome.action.setBadgeText({ text: globalBlocked > 0 ? formatBadge(globalBlocked) : '' });
  }
});
