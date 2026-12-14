/**
 * LinkGuardian — options.js
 * Settings page logic.
 *
 *   - Global on/off switch (auto-saved to chrome.storage.local).
 *   - Total blocked counter.
 *   - Bulk management of the per-site allowlist (add / remove hostnames).
 *
 * All changes are written to chrome.storage.local and picked up live by the
 * content scripts and the background service worker (via storage.onChanged).
 */
'use strict';

document.addEventListener('DOMContentLoaded', init);

const $ = (id) => document.getElementById(id);

function init() {
  loadSettings();
  bindEvents();
}

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------
function loadSettings() {
  chrome.storage.local.get(
    {
      linkguardian_enabled: true,
      linkguardian_blocked: 0,
      linkguardian_allowlist: [],
      linkguardian_custom_filters: [],
    },
    (res) => {
      $('enabled').checked = !!res.linkguardian_enabled;
      $('total-blocked').textContent = formatCount(res.linkguardian_blocked || 0);
      renderAllowlist(Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist : []);
      renderCustomFilters(Array.isArray(res.linkguardian_custom_filters) ? res.linkguardian_custom_filters : []);
    }
  );
}

function renderAllowlist(list) {
  const ul = $('allowlist');
  ul.innerHTML = '';
  $('empty-note').style.display = list.length ? 'none' : 'block';

  // Show sorted for readability.
  list.slice().sort().forEach((host) => {
    const li = document.createElement('li');

    const span = document.createElement('span');
    span.textContent = host;

    const btn = document.createElement('button');
    btn.textContent = 'Hapus';
    btn.className = 'btn btn-danger';
    btn.addEventListener('click', () => removeSite(host));

    li.appendChild(span);
    li.appendChild(btn);
    ul.appendChild(li);
  });
}

function renderCustomFilters(list) {
  const ul = $('custom-filters');
  ul.innerHTML = '';
  $('filters-empty-note').style.display = list.length ? 'none' : 'block';

  list.slice().sort().forEach((filter) => {
    const li = document.createElement('li');

    const span = document.createElement('span');
    span.textContent = filter;

    const btn = document.createElement('button');
    btn.textContent = 'Hapus';
    btn.className = 'btn btn-danger';
    btn.addEventListener('click', () => removeFilter(filter));

    li.appendChild(span);
    li.appendChild(btn);
    ul.appendChild(li);
  });
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
function bindEvents() {
  $('enabled').addEventListener('change', (e) => {
    chrome.storage.local.set({ linkguardian_enabled: e.target.checked });
  });

  $('add-site').addEventListener('click', addSite);
  $('new-site').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addSite();
  });

  $('add-filter').addEventListener('click', addFilter);
  $('new-filter').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addFilter();
  });
}

function addSite() {
  const input = $('new-site');
  const host = normalizeHost(input.value);
  if (!host) {
    input.focus();
    return;
  }

  chrome.storage.local.get({ linkguardian_allowlist: [] }, (res) => {
    const list = Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist.slice() : [];
    if (list.indexOf(host) === -1) list.push(host);
    chrome.storage.local.set({ linkguardian_allowlist: list }, () => {
      input.value = '';
      renderAllowlist(list);
    });
  });
}

function removeSite(host) {
  chrome.storage.local.get({ linkguardian_allowlist: [] }, (res) => {
    const list = (Array.isArray(res.linkguardian_allowlist) ? res.linkguardian_allowlist.slice() : []).filter(
      (h) => h !== host
    );
    chrome.storage.local.set({ linkguardian_allowlist: list }, () => renderAllowlist(list));
  });
}

function addFilter() {
  const input = $('new-filter');
  const filter = normalizeFilter(input.value);
  if (!filter) {
    input.focus();
    return;
  }

  chrome.storage.local.get({ linkguardian_custom_filters: [] }, (res) => {
    const list = Array.isArray(res.linkguardian_custom_filters)
      ? res.linkguardian_custom_filters.slice()
      : [];
    if (list.indexOf(filter) === -1) list.push(filter);
    chrome.storage.local.set({ linkguardian_custom_filters: list }, () => {
      input.value = '';
      renderCustomFilters(list);
    });
  });
}

function removeFilter(filter) {
  chrome.storage.local.get({ linkguardian_custom_filters: [] }, (res) => {
    const list = (Array.isArray(res.linkguardian_custom_filters)
      ? res.linkguardian_custom_filters.slice()
      : []
    ).filter((f) => f !== filter);
    chrome.storage.local.set({ linkguardian_custom_filters: list }, () => renderCustomFilters(list));
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function normalizeHost(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^https?:\/\//, '').replace(/^www\./i, '');
  s = s.split('/')[0].split('?')[0].split('#')[0].split(':')[0]; // strip path/query/hash/port
  // Simple validation: must contain a dot, no spaces or path remnants.
  if (!s.includes('.') || /\s/.test(s) || !s) return null;
  return s;
}

/**
 * Normalise a custom filter. Accepts either a full URL (reduced to its
 * hostname) or a loose substring such as "doubleclick" or "adserver", which is
 * matched anywhere inside an ad link/iframe source.
 */
function normalizeFilter(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (/^https?:\/\//.test(s)) {
    try {
      s = new URL(s).hostname.replace(/^www\./i, '');
    } catch (_) {
      /* fall through and keep the raw string */
    }
  } else {
    s = s.split('/')[0];
  }
  s = s.replace(/\s+/g, '').replace(/[?&#]/g, '');
  return s || null;
}

function formatCount(n) {
  const num = Number(n) || 0;
  return num > 999 ? '999+' : String(num);
}
