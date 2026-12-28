'use strict';

let eventSource = null;
let totalFiles = 0;
let reconnectTimer = null;
let activelyProcessing = false;

// ── Single-tab guard ──────────────────────────────────────
const TAB_ID  = Math.random().toString(36).slice(2);
const TAB_KEY = 'vd_active_tab';
const TAB_TTL = 30000;  // ms — entry older than this = dead tab (crash/force-quit)
const TAB_HB  = 5000;   // ms — heartbeat interval
let _tabHeartbeat = null;

function _writeHeartbeat() {
  try {
    const s = JSON.parse(localStorage.getItem(TAB_KEY));
    if (s && s.id === TAB_ID)
      localStorage.setItem(TAB_KEY, JSON.stringify({id: TAB_ID, ts: Date.now()}));
  } catch {}
}

function claimTab() {
  try {
    localStorage.setItem(TAB_KEY, JSON.stringify({id: TAB_ID, ts: Date.now()}));
  } catch { return; }
  clearInterval(_tabHeartbeat);
  _tabHeartbeat = setInterval(_writeHeartbeat, TAB_HB);
}
function releaseTab() {
  clearInterval(_tabHeartbeat);
  _tabHeartbeat = null;
  try {
    const s = JSON.parse(localStorage.getItem(TAB_KEY));
    if (s && s.id === TAB_ID) localStorage.removeItem(TAB_KEY);
  } catch { try { localStorage.removeItem(TAB_KEY); } catch {} }
}
function checkSingleTab() {
  try {
    const s = JSON.parse(localStorage.getItem(TAB_KEY) || 'null');
    if (!s || s.id === TAB_ID || Date.now() - s.ts > TAB_TTL) return;
    document.getElementById('multi-tab-banner')?.style.setProperty('display', 'flex');
  } catch { try { localStorage.removeItem(TAB_KEY); } catch {} }
}
// visibilitychange fires before the browser can freeze setInterval — refreshing
// the timestamp here ensures a backgrounded-but-alive tab isn't mistaken for dead
// when a second tab opens right after.
document.addEventListener('visibilitychange', _writeHeartbeat);
window.addEventListener('beforeunload', releaseTab);

// ── Tab title + favicon state ─────────────────────────────
const _APP_TITLE = 'Video Describer';

function _faviconHref(dotColor) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#1c1c1e"/><rect x="4" y="7" width="24" height="5" rx="1.5" fill="#f0f0f0"/><polygon points="8,7 11,7 8.8,12 5.8,12" fill="#1c1c1e"/><polygon points="13,7 16,7 13.8,12 10.8,12" fill="#1c1c1e"/><polygon points="18,7 21,7 18.8,12 15.8,12" fill="#1c1c1e"/><polygon points="23,7 26,7 23.8,12 20.8,12" fill="#1c1c1e"/><rect x="4" y="13" width="24" height="13" rx="2" fill="#f0f0f0"/><rect x="7" y="18" width="18" height="1.2" rx="0.6" fill="#c0c0c0"/><rect x="7" y="22" width="18" height="1.2" rx="0.6" fill="#c0c0c0"/><circle cx="26" cy="26" r="5" fill="${dotColor}" stroke="#1c1c1e" stroke-width="1.5"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

function setTabState(state, label) {
  const link = document.querySelector('link[rel~="icon"][type="image/svg+xml"]');
  switch (state) {
    case 'processing':
      if (link) link.href = _faviconHref('#ff9f0a');
      document.title = label ? `[${label}] ${_APP_TITLE}` : _APP_TITLE;
      break;
    case 'done':
      if (link) link.href = _faviconHref('#34c759');
      document.title = `✓ ${_APP_TITLE}`;
      break;
    case 'error':
      if (link) link.href = _faviconHref('#ff3b30');
      document.title = `✗ ${_APP_TITLE}`;
      break;
    default:
      if (link) link.href = '/static/icons/favicon.svg';
      document.title = _APP_TITLE;
  }
}

// ── i18n ──────────────────────────────────────────────────
let I18N = {};                  // current dictionary
let CURRENT_LANG = 'en';
const SUPPORTED_LANGS = ['en', 'pl'];

function detectInitialLang() {
  const saved = localStorage.getItem('ui_language');
  if (saved && SUPPORTED_LANGS.includes(saved)) return saved;
  const nav = (navigator.language || 'en').toLowerCase().slice(0, 2);
  return SUPPORTED_LANGS.includes(nav) ? nav : 'en';
}

function t(key, vars) {
  // dot-notation lookup with optional {{var}} interpolation
  const parts = key.split('.');
  let val = I18N;
  for (const p of parts) {
    if (val && typeof val === 'object' && p in val) val = val[p];
    else return key;  // missing key — return the key so it's noticeable
  }
  if (typeof val !== 'string') return key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      val = val.replace(new RegExp(`{{${k}}}`, 'g'), String(v));
    }
  }
  return val;
}

async function loadI18n(lang) {
  const res = await fetch(`/static/i18n/${lang}.json`);
  if (!res.ok) throw new Error(`Failed to load i18n for ${lang}`);
  return res.json();
}

function applyTranslations() {
  // textContent
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  // innerHTML (for strings that contain markup like <b>, <code>)
  document.querySelectorAll('[data-i18n-html]').forEach(el => {
    const vars = el.dataset.i18nVars ? JSON.parse(el.dataset.i18nVars) : undefined;
    el.innerHTML = t(el.dataset.i18nHtml, vars);
  });
  // attributes: data-i18n-attr-<name>="key" → sets that attribute
  document.querySelectorAll('*').forEach(el => {
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-i18n-attr-')) {
        const targetAttr = attr.name.slice('data-i18n-attr-'.length);
        el.setAttribute(targetAttr, t(attr.value));
      }
    }
  });
}

async function setLang(lang) {
  if (!SUPPORTED_LANGS.includes(lang)) lang = 'en';
  try {
    I18N = await loadI18n(lang);
    CURRENT_LANG = lang;
    localStorage.setItem('ui_language', lang);
    document.documentElement.lang = lang;
    document.querySelectorAll('.lang-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === lang);
    });
    applyTranslations();
    // Re-render dynamic content that wasn't done via data-i18n
    rerenderDynamicLabels();
  } catch (e) {
    console.error('Failed to set language:', e);
  }
}

function rerenderDynamicLabels() {
  // Update status text if currently in a known state
  const statusText = $('status-text');
  if (statusText && statusText.dataset.stateKey) {
    statusText.textContent = t(statusText.dataset.stateKey);
  }
  // Refresh Start button tooltip (translated)
  updateStartEnabled();
  // Update person row placeholders (baked in at creation time, need manual refresh)
  const namePh = t('form.people.name_placeholder');
  const descPh = t('form.people.desc_placeholder');
  document.querySelectorAll('.person-name').forEach(el => {
    el.placeholder = namePh;
    el.setAttribute('aria-label', namePh);
  });
  document.querySelectorAll('.person-desc').forEach(el => {
    el.placeholder = descPh;
    el.setAttribute('aria-label', descPh);
  });
  renderSyscheck(lastSysinfo);
}

// ── Helpers ───────────────────────────────────────────────
function $(id) { return document.getElementById(id); }
function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function renderSyscheck(s) {
  const syscheck = $('syscheck-rows');
  if (!syscheck || !s) return;

  const row = (label, value, ok) => {
    const icon = ok === true ? '✓' : ok === false ? '✗' : '—';
    const cls  = ok === true ? 'ok' : ok === false ? 'err' : 'na';
    return `<div class="syscheck-row">
      <span class="syscheck-label">${escHtml(label)}</span>
      <span class="syscheck-value">${escHtml(value)}</span>
      <span class="syscheck-icon ${cls}">${icon}</span>
    </div>`;
  };

  const chip = s.apple_silicon
    ? t('settings.syscheck.apple_silicon', { ram: s.ram_gb })
    : s.platform === 'Darwin'
      ? t('settings.syscheck.ram_only', { ram: s.ram_gb })
      : t('settings.syscheck.unsupported_platform', { platform: s.platform, ram: s.ram_gb });
  const isMacos = s.platform === 'Darwin';
  const whisperVal = s.whisper_backend === 'mlx'
    ? t('settings.syscheck.whisper_mlx')
    : s.whisper_backend === 'faster-whisper'
      ? t('settings.syscheck.whisper_cpu')
      : t('settings.syscheck.whisper_missing');

  syscheck.innerHTML = [
    row(t('settings.syscheck.macos'), chip, isMacos),
    row(
      t('settings.syscheck.ffmpeg'),
      s.ffmpeg ? t('settings.syscheck.installed') : t('settings.syscheck.ffmpeg_missing'),
      s.ffmpeg,
    ),
    row(t('settings.syscheck.whisper'), whisperVal, s.whisper_backend ? true : null),
    row(
      t('settings.syscheck.claude'),
      s.anthropic_connected ? t('settings.syscheck.api_key_configured') : t('settings.syscheck.api_key_missing'),
      s.anthropic_connected,
    ),
    row(
      t('settings.syscheck.openai'),
      s.openai_connected ? t('settings.syscheck.api_key_configured') : t('settings.syscheck.optional_not_configured'),
      s.openai_connected ? true : null,
    ),
  ].join('');
}

// ── Connector state ───────────────────────────────────────
let providerConnected = { anthropic: false, openai: false, gemini: false };
let lastSysinfo = null;

function _setAnthropicConnected(connected) {
  providerConnected.anthropic = connected;
  updateStartEnabled();
}

// ── Connectors tab ────────────────────────────────────────
const supportsTextSecurity = CSS.supports && (
  CSS.supports('-webkit-text-security', 'disc') || CSS.supports('text-security', 'disc')
);

function _applyMasking(input) {
  if (!supportsTextSecurity) {
    input.type = 'password';
    input.classList.remove('masked');
  }
}

async function loadConnectors() {
  // Apply masking to connector key inputs
  ['anthropic', 'openai', 'gemini'].forEach(p => {
    const el = $(`conn-key-${p}`);
    if (el) _applyMasking(el);
  });

  try {
    const res = await fetch('/connectors');
    const data = await res.json();
    _renderConnectorBadge('anthropic', data.anthropic);
    _renderConnectorBadge('openai', data.openai);
    _renderConnectorBadge('gemini', data.gemini);
    providerConnected.anthropic = data.anthropic?.connected || false;
    providerConnected.openai    = data.openai?.connected    || false;
    providerConnected.gemini    = data.gemini?.connected    || false;
    updateStartEnabled();
  } catch (e) {
    console.warn('Failed to load connectors:', e);
  }
}

function _renderConnectorBadge(provider, info) {
  if (!info) return;
  const badge = $(`conn-badge-${provider}`);
  if (!badge) return;
  const input = $(`conn-key-${provider}`);

  if (info.connected) {
    badge.innerHTML = `<span>${t('connectors.connected')}</span>`;
    badge.className = 'conn-badge ok';

    // Show masked key in input so user sees "a key is stored"
    if (input && info.masked && !input.dataset.userEditing) {
      input.value = info.masked;
      input.dataset.storedMask = 'true';  // sentinel — not a real key

      // Attach focus listener once: clear field so user can paste a new key
      if (!input._maskFocusAdded) {
        input._maskFocusAdded = true;
        input.addEventListener('focus', () => {
          if (input.dataset.storedMask === 'true') {
            input.value = '';
            delete input.dataset.storedMask;
          }
        });
        // If user starts typing, mark as actively editing
        input.addEventListener('input', () => {
          input.dataset.userEditing = 'true';
          delete input.dataset.storedMask;
        });
        // On blur with empty field after clearing, restore the mask
        input.addEventListener('blur', () => {
          if (input.value === '' && info.connected && info.masked) {
            input.value = info.masked;
            input.dataset.storedMask = 'true';
            delete input.dataset.userEditing;
          }
        });
      }
    }
  } else {
    badge.innerHTML = `<span>${t('connectors.not_set')}</span>`;
    badge.className = 'conn-badge';
    if (input) {
      input.value = '';
      delete input.dataset.storedMask;
      delete input.dataset.userEditing;
    }
  }

  // Env hint line
  const hintEl = $(`conn-env-hint-${provider}`);
  if (hintEl) hintEl.style.display = (info.connected && info.from_env) ? '' : 'none';
}

async function saveConnector(provider) {
  const keyEl = $(`conn-key-${provider}`);
  if (!keyEl) return;
  const statusEl = $(`conn-status-${provider}`);

  // If the field still shows the stored-mask placeholder, the user hasn't
  // entered a new key — there is nothing to save.
  if (keyEl.dataset.storedMask === 'true') return;

  const key = keyEl.value.trim();
  statusEl.textContent = t('connectors.saving');
  statusEl.className = 'conn-status';

  try {
    const res = await fetch('/connectors/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, api_key: key }),
    });
    const data = await res.json();
    if (data.ok) {
      statusEl.textContent = t('connectors.saved');
      statusEl.className = 'conn-status ok';
      // Refresh badges + status row
      loadConnectors();
    } else {
      statusEl.textContent = `✗ ${data.error}`;
      statusEl.className = 'conn-status err';
    }
  } catch (e) {
    statusEl.textContent = `✗ ${e.message}`;
    statusEl.className = 'conn-status err';
  }
}

async function verifyConnector(provider) {
  const keyEl = $(`conn-key-${provider}`);
  if (!keyEl) return;
  // If the field contains the stored-mask placeholder (or is empty), send '' —
  // the backend will fall back to the stored key from config/env.
  const isPlaceholder = keyEl.dataset.storedMask === 'true';
  const key = isPlaceholder ? '' : keyEl.value.trim();
  const statusEl = $(`conn-status-${provider}`);

  // Only block if truly no key anywhere (field empty AND not connected)
  if (!key && !isPlaceholder) {
    const badge = $(`conn-badge-${provider}`);
    const isConnected = badge && badge.classList.contains('ok');
    if (!isConnected) {
      statusEl.textContent = t('verify.enter_key');
      statusEl.className = 'conn-status err';
      return;
    }
  }

  statusEl.textContent = t('connectors.checking');
  statusEl.className = 'conn-status';

  try {
    const res = await fetch('/connectors/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, api_key: key }),
    });
    const data = await res.json();
    if (data.ok) {
      if (provider === 'anthropic') {
        statusEl.textContent = t('connectors.verify_ok_anthropic', { model: data.model });
      } else if (provider === 'gemini') {
        statusEl.textContent = t('connectors.verify_ok_gemini', { model: data.model });
      } else {
        statusEl.textContent = t('connectors.verify_ok_openai');
      }
      statusEl.className = 'conn-status ok';
    } else {
      statusEl.textContent = t('connectors.verify_fail', { error: data.error || 'error' });
      statusEl.className = 'conn-status err';
    }
  } catch (e) {
    statusEl.textContent = t('connectors.verify_fail', { error: e.message });
    statusEl.className = 'conn-status err';
  }
}

// ── File / folder picker + info ───────────────────────────
let pickerBusy = false;
let selectedPaths = null;   // display names / paths for UI (array or null)
let selectionId = null;     // server-side selection_id token (preferred over raw paths)

function showPickerError(message) {
  const infoEl = $('path-info');
  infoEl.innerHTML = `<span class="path-info-err">⚠ ${escHtml(message)}</span>`;
  infoEl.style.display = 'block';
}

function showPickerPending() {
  const infoEl = $('path-info');
  const previous = {
    html: infoEl.innerHTML,
    display: infoEl.style.display,
  };
  infoEl.innerHTML = `<span class="path-info-pending">${escHtml(t('path_info.picker_opening'))}</span>`;
  infoEl.style.display = 'block';
  return previous;
}

function restorePathInfo(previous) {
  const infoEl = $('path-info');
  infoEl.innerHTML = previous.html;
  infoEl.style.display = previous.display;
}

function pickerErrorMessage(data) {
  if (data?.code === 'timeout') return t('path_info.picker_timeout');
  if (data?.code === 'missing_osascript') return t('path_info.picker_missing_osascript');
  return data?.error || t('path_info.picker_failed');
}

async function runPicker(endpoint) {
  if (pickerBusy) return;
  pickerBusy = true;
  const buttons = document.querySelectorAll('.btn-pick');
  const previousPathInfo = showPickerPending();
  buttons.forEach(b => b.disabled = true);
  try {
    const res = await fetch(endpoint);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.ok && data.paths && data.paths.length > 1) {
      selectedPaths = data.paths;
      selectionId = data.selection_id || null;
      $('path').value = '';
      showMultiFileInfo(data.paths);
      updateStartEnabled();
    } else if (data.ok && data.path) {
      selectedPaths = null;
      selectionId = data.selection_id || null;
      $('path').value = data.path;
      loadPathInfo();
      updateStartEnabled();
    } else if (data.cancelled) {
      restorePathInfo(previousPathInfo);
    } else if (!data.cancelled) {
      showPickerError(pickerErrorMessage(data));
    }
  } catch (e) {
    showPickerError(e.message || t('path_info.picker_failed'));
  } finally {
    pickerBusy = false;
    buttons.forEach(b => b.disabled = false);
  }
}

function pickFolder() { runPicker('/pick-folder'); }
function pickFile()   { runPicker('/pick-file');   }

function showMultiFileInfo(paths) {
  const infoEl = $('path-info');
  const names = paths.map(p => p.split('/').pop());
  let html = `<div class="path-info-header">🎬 <b>${paths.length} files selected</b></div>`;
  html += '<ul class="path-info-files">';
  names.forEach(name => {
    html += `<li><span class="file-name">${escHtml(name)}</span></li>`;
  });
  html += '</ul>';
  infoEl.innerHTML = html;
  infoEl.style.display = 'block';
}

function onFileToggle(checkbox) {
  const li = checkbox.closest('li');
  li.classList.toggle('deselected', !checkbox.checked);
  updateStartEnabled();
  // Update summary header count
  const list = document.getElementById('path-file-list');
  if (!list) return;
  const checked = list.querySelectorAll('input[type="checkbox"]:checked').length;
  const total   = list.querySelectorAll('input[type="checkbox"]').length;
  const header  = document.querySelector('.path-info-header');
  if (header && checked !== total) {
    // Dim summary to show selection is active
    header.style.opacity = '0.7';
  } else if (header) {
    header.style.opacity = '';
  }
}

/** Returns array of selected filenames, or empty array (= all files) */
function getSelectedFiles() {
  const list = document.getElementById('path-file-list');
  if (!list) return [];
  const all  = list.querySelectorAll('li[data-filename]');
  const selected = [...all]
    .filter(li => li.querySelector('input[type="checkbox"]')?.checked)
    .map(li => li.dataset.filename);
  // If all selected, send empty (server interprets as "all")
  if (selected.length === all.length) return [];
  return selected;
}

function onPathChange() {
  selectedPaths = null;
  selectionId = null;
  $('path-info').replaceChildren();
  $('path-info').style.display = 'none';
  updateStartEnabled();
}

async function ensureSelection() {
  if (selectionId) return selectionId;
  const path = $('path').value.trim();
  const res = await fetch('/select', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({path}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  if (path !== $('path').value.trim() || selectedPaths) throw new Error('Selection changed');
  selectionId ||= data.selection_id;
  return selectionId;
}

async function loadPathInfo() {
  const path = $('path').value.trim();
  const infoEl = $('path-info');
  if (!path) {
    infoEl.style.display = 'none';
    return;
  }
  try {
    const id = await ensureSelection();
    const res = await fetch('/folder-info?selection_id=' + encodeURIComponent(id));
    const data = await res.json();
    if (id !== selectionId) return;
    if (data.error) {
      infoEl.innerHTML = `<span class="path-info-err">⚠ ${escHtml(data.error)}</span>`;
      infoEl.style.display = 'block';
      return;
    }
    if (data.is_file) {
      const f = data.files[0];
      if (f) {
        const icon = f.type === 'video' ? '🎬' : '📷';
        infoEl.innerHTML = `<div class="path-info-header">${icon} <b>${escHtml(f.name)}</b> — ${escHtml(f.size)}</div>`;
      } else {
        infoEl.innerHTML = `<span class="path-info-err">${escHtml(t('path_info.unsupported'))}</span>`;
      }
    } else {
      const parts = [];
      if (data.videos > 0) parts.push(`${data.videos} ${t('path_info.video')}`);
      if (data.photos > 0) parts.push(`${data.photos} ${t('path_info.photos')}`);
      const summary = parts.join(', ') || t('path_info.no_supported');
      const folderIcon = data.is_multi ? '🎬' : '📁';
      let html = `<div class="path-info-header">${folderIcon} <b>${escHtml(data.name)}</b> — ${escHtml(summary)}</div>`;

      if (data.subfolders && data.subfolders.length > 0) {
        // Subfolder breakdown — no individual file checkboxes
        html += '<ul class="path-info-files">';
        data.subfolders.forEach(sf => {
          const sfParts = [];
          if (sf.videos > 0) sfParts.push(`${sf.videos} ${t('path_info.video')}`);
          if (sf.photos > 0) sfParts.push(`${sf.photos} ${t('path_info.photos')}`);
          html += `<li class="subfolder-item">` +
            `<span class="subfolder-name">📂 <b>${escHtml(sf.name)}</b></span>` +
            `<span class="subfolder-count">${escHtml(sfParts.join(', '))}</span>` +
            `</li>`;
        });
        html += '</ul>';
      } else if (data.count > 0) {
        html += '<ul class="path-info-files" id="path-file-list">';
        data.files.forEach((f, idx) => {
          const icon = f.type === 'video' ? '🎬' : '📷';
          const safeName = escHtml(f.name);
          const inputId = `path-file-${idx}`;
          html += `<li data-filename="${safeName}">` +
            `<input type="checkbox" id="${inputId}" name="selected_files" checked ${data.has_more ? 'disabled' : ''} onchange="onFileToggle(this)">` +
            `<label class="file-name" for="${inputId}">${icon} ${safeName}</label>` +
            `<span class="file-size">${escHtml(f.size)}</span>` +
            `</li>`;
        });
        if (data.has_more) {
          const more = t('path_info.more', { count: data.count - data.files.length });
          html += `<li class="muted" style="list-style:none;padding:2px 0 0 19px">${escHtml(more)}</li>`;
        }
        html += '</ul>';
      }
      infoEl.innerHTML = html;
    }
    updateStartEnabled();
    infoEl.style.display = 'block';
  } catch (e) {
    infoEl.innerHTML = `<span class="path-info-err">⚠ ${escHtml(e.message)}</span>`;
    infoEl.style.display = 'block';
  }
}

// ── People list (dynamic +/-) ─────────────────────────────
const DEFAULT_PEOPLE_FALLBACK = [
  { name: 'Filip', desc: 'mężczyzna, kierowca motocykla' },
  { name: 'Jadzia', desc: 'kobieta, pasażerka' },
];
let personRowId = 0;

function renderPeople(people) {
  const list = $('people-list');
  list.innerHTML = '';
  people.forEach(p => addPersonRow(p.name, p.desc));
}

function addPerson() {
  addPersonRow('', '');
}

function addPersonRow(name, desc) {
  const list = $('people-list');
  const row = document.createElement('div');
  row.className = 'person-row';
  const index = personRowId++;
  const namePh = t('form.people.name_placeholder');
  const descPh = t('form.people.desc_placeholder');
  const removeTitle = t('form.people.remove_title');
  row.innerHTML = `
    <input type="text" id="person-name-${index}" name="person_name[]" class="person-name" placeholder="${escHtml(namePh)}" value="${escHtml(name)}" aria-label="${escHtml(namePh)}">
    <input type="text" id="person-desc-${index}" name="person_desc[]" class="person-desc" placeholder="${escHtml(descPh)}" value="${escHtml(desc)}" aria-label="${escHtml(descPh)}">
    <button class="btn-mini btn-remove" onclick="removePerson(this)" title="${escHtml(removeTitle)}">−</button>
  `;
  list.appendChild(row);
}

function removePerson(btn) {
  btn.closest('.person-row').remove();
}

function getPeopleString() {
  const rows = document.querySelectorAll('.person-row');
  return [...rows].map(r => {
    const name = r.querySelector('.person-name').value.trim();
    const desc = r.querySelector('.person-desc').value.trim();
    if (!name) return '';
    return desc ? `${name} - ${desc}` : name;
  }).filter(s => s).join('; ');
}

function onTranscribeChange() {
  const checked = $('transcribe').checked;
  $('whisper-row').classList.toggle('visible', checked);
  updateStartEnabled();
}

// ── Start button enable/disable + tooltip ─────────────────
function hasEnabledNleFormats() {
  const nle = _cachedSettingsCfg?.nle_export || {};
  return ['fcpxml', 'edl', 'fcp7xml'].some(k => {
    if (Object.prototype.hasOwnProperty.call(nle, k)) return !!nle[k];
    const el = $('cfg-nle-' + k);
    return el ? el.checked : false;
  });
}

function noFilesChecked() {
  const list = $('path-file-list');
  return list && !list.querySelector('input:checked');
}

function updateStartEnabled() {
  if (activelyProcessing) return;  // locked during processing
  const path = $('path').value.trim();
  const convertMode = !!$('convert_existing')?.checked;

  let reason = '';
  if ((!path && !selectedPaths) || noFilesChecked()) {
    reason = t('tooltip.start_no_path');
  } else if (convertMode) {
    if (!hasEnabledNleFormats()) reason = t('convert.warn_no_formats');
  } else {
    const aiOn = $('analyze_images').checked;
    const transcribeOn = $('transcribe').checked;
    if (!aiOn && !transcribeOn) reason = t('tooltip.start_no_features');
    else if (aiOn && !providerConnected[activeProviderName]) reason = t('tooltip.start_no_key');
  }

  const btn = $('btn-start');
  btn.disabled = !!reason;
  btn.title = reason || '';
}

function onConvertModeChange() {
  const on = !!$('convert_existing')?.checked;
  const warn = $('convert-warn-inline');
  if (warn) warn.style.display = (on && !hasEnabledNleFormats()) ? '' : 'none';
  const rowOverwrite = $('row-overwrite-sidecars');
  if (rowOverwrite) rowOverwrite.style.display = on ? '' : 'none';
  onOverwriteSidecarsChange();
  updateStartEnabled();
}

function onOverwriteSidecarsChange() {
  const convertOn  = !!$('convert_existing')?.checked;
  const overwriteOn = !!$('overwrite_sidecars')?.checked;
  const rowBackup = $('row-backup-sidecars');
  if (rowBackup) rowBackup.style.display = (convertOn && overwriteOn) ? '' : 'none';
}

// ── UI updates ────────────────────────────────────────────
function setStatus(state, text, stateKey) {
  $('status-dot').className = 'dot ' + state;
  const el = $('status-text');
  el.textContent = text;
  if (stateKey) el.dataset.stateKey = stateKey;
  else delete el.dataset.stateKey;
}

function addLog(text, cls = '') {
  const log = $('log');
  const empty = $('empty-state');
  if (empty) empty.remove();
  const ts = new Date().toTimeString().slice(0, 8);
  const line = document.createElement('div');
  line.className = 'log-line' + (cls ? ' ' + cls : '');
  line.innerHTML = `<span class="ts">${ts}</span><span class="msg">${escHtml(text)}</span>`;
  log.appendChild(line);
  log.scrollTop = log.scrollHeight;
}

function addFileCard(icon, name, preview, outputPath, fileTokens, fileCost) {
  const cards = $('file-cards');
  cards.style.display = 'flex';
  if ($('card-' + name)) return;
  const card = document.createElement('div');
  card.className = 'file-card';
  card.id = 'card-' + name;

  // Inline usage (tokens · cost) on same line as filename, separated by ·
  const usagePart = (fileTokens > 0)
    ? `<span class="file-usage">· ${formatTokens(fileTokens)} tok · $${fileCost.toFixed(3)}</span>`
    : '';

  card.innerHTML = `
    <div class="icon">${icon}</div>
    <div style="flex:1;min-width:0">
      <div class="file-card-name-row">
        <span class="name">${escHtml(name)}</span>
        ${usagePart}
      </div>
      ${preview ? `<div class="preview">${escHtml(preview)}</div>` : ''}
    </div>
    ${outputPath ? `<button class="reveal-btn" title="${t('file_card.open_title') || 'Open file'}">${t('file_card.open_btn') || 'Open'}</button>` : ''}`;

  if (outputPath) {
    const btn = card.querySelector('.reveal-btn');
    btn.addEventListener('click', () => openFile(outputPath));
  }

  cards.appendChild(card);
  cards.scrollTop = cards.scrollHeight;
}

async function openFile(path) {
  await fetch('/open-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

// ── Whisper active indicator ──────────────────────────────
let _whisperActiveTimer = null;
function setWhisperActive(active) {
  const el = $('m-whisper-status');
  if (!el) return;
  clearTimeout(_whisperActiveTimer);
  if (active) {
    el.textContent = '●';
    el.className = 'metric-value active';
  } else {
    el.textContent = '';
    el.className = 'metric-value idle';
  }
}

// ── Live step status ──────────────────────────────────────
function _fmtElapsed(raw) {
  // "0min 25s" → "25s"  |  "2min 03s" → "2min 03s"  |  pass-through anything else
  if (!raw) return '';
  const m = raw.match(/^(\d+)min\s+(\d+)s$/);
  if (!m) return raw;
  const min = parseInt(m[1], 10);
  const sec = parseInt(m[2], 10);
  return min === 0 ? `${sec}s` : `${min}min ${sec}s`;
}

function updateStepStatus(msg) {
  const el = $('step-status');
  if (!el) return;
  el.classList.add('active');

  // Whisper with VAD never reaches 100% — use an indeterminate shimmer + mic icon
  const isWhisper = msg.step && /transcrib|whisper/i.test(msg.step);

  const icon = $('step-icon');
  if (icon) icon.textContent = isWhisper ? '🎙' : '⏳';

  // Clean up step name: strip trailing "..." and backend noise
  const stepName = (msg.step || '').replace(/\.\.\.$/, '').replace(/\s*\(Whisper\)/, '');
  $('step-name').textContent = stepName;

  const bar     = $('step-bar');
  const barWrap = bar.parentElement;
  const pct     = $('step-pct');
  const elapsed = $('step-elapsed');
  const hasProgress = !isWhisper && msg.progress !== null && msg.progress !== undefined;

  barWrap.classList.toggle('indeterminate', isWhisper);

  if (isWhisper) {
    // Indeterminate shimmer + elapsed — no percentage (VAD makes it meaningless)
    barWrap.style.display = 'block';
    pct.style.display = 'none';
    const t = _fmtElapsed(msg.elapsed);
    elapsed.textContent = t;
    elapsed.style.display = t ? 'inline' : 'none';
  } else if (hasProgress) {
    bar.style.width = (msg.progress * 100).toFixed(0) + '%';
    barWrap.style.display = 'block';
    pct.textContent = msg.progress_label || `${(msg.progress * 100).toFixed(0)}%`;
    pct.style.display = 'inline';
    elapsed.style.display = 'none';
  } else {
    barWrap.style.display = 'none';
    pct.style.display = 'none';
    elapsed.textContent = _fmtElapsed(msg.elapsed);
    elapsed.style.display = 'inline';
  }

  $('step-eta').textContent = msg.eta_files || '';
}

function hideStepStatus() {
  const el = $('step-status');
  if (el) el.classList.remove('active');
}

// ── Token usage / cost (tracked internally; shown per-file in cards) ─────────
function updateUsage(msg) {
  // Usage widget removed from header — costs are shown inline in file cards.
  // This function kept as a no-op stub so state restore still works cleanly.
}

function formatTokens(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return String(n);
}

function formatCost(usd) {
  if (usd >= 1000) return '$' + (usd / 1000).toFixed(1) + 'k';
  if (usd >= 100)  return '$' + usd.toFixed(0);      // $100, $234
  return '$' + usd.toFixed(2);                        // $0.00 – $99.99
}

// ── SSE message handling ──────────────────────────────────
function handleMsg(msg) {
  if (msg.type === 'ping') return;
  if (msg.type === 'ok') {
    addLog(msg.text, 'ok');
  } else if (msg.type === 'log') {
    addLog(msg.text);
  } else if (msg.type === 'warn') {
    addLog(msg.text, 'warn');
  } else if (msg.type === 'step_status') {
    updateStepStatus(msg);
    setWhisperActive(msg.step && /transcrib|whisper/i.test(msg.step));
  } else if (msg.type === 'usage') {
    updateUsage(msg);
  } else if (msg.type === 'total') {
    totalFiles = msg.total;
  } else if (msg.type === 'progress') {
    setWhisperActive(false);
    const pct = Math.round((msg.current / msg.total) * 100);
    $('progress-bar').style.width = pct + '%';
    setStatus('running', `[${msg.current}/${msg.total}] ${msg.file}`);
    setTabState('processing', `${msg.current}/${msg.total}`);
    hideStepStatus();
  } else if (msg.type === 'done_file') {
    setWhisperActive(false);
    addFileCard('✅', msg.file, msg.preview, msg.output, msg.file_tokens || 0, msg.file_cost || 0);
    hideStepStatus();
  } else if (msg.type === 'skipped') {
    setWhisperActive(false);
    addFileCard('⏭️', msg.file, t('status.skipped'));
  } else if (msg.type === 'error_file') {
    setWhisperActive(false);
    addLog(`${t('status.error_file_prefix')}: ${msg.file} — ${msg.error}`, 'err');
    addFileCard('❌', msg.file, msg.error);
    hideStepStatus();
  } else if (msg.type === 'error') {
    setWhisperActive(false);
    addLog(msg.text, 'err');
    setStatus('error', t('status.error'), 'status.error');
    setTabState('error');
    activelyProcessing = false;
    hideStepStatus();
    resetUI();
  } else if (msg.type === 'done') {
    setWhisperActive(false);
    $('progress-bar').style.width = '100%';
    setStatus('done', t('status.done_summary', msg));
    addLog(t('status.finished_summary', msg), 'ok');
    setTabState('done');
    activelyProcessing = false;
    hideStepStatus();
    if (_cachedSettingsCfg?.notifications?.browser_notify &&
        'Notification' in window && Notification.permission === 'granted') {
      const totalSecs = Math.round(msg.duration_sec || 0);
      const mins = Math.floor(totalSecs / 60);
      const secs = totalSecs % 60;
      const timeStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
      const fileLabel = msg.first_file
        ? msg.first_file
        : `${msg.processed} file${msg.processed !== 1 ? 's' : ''}`;
      const body = `${fileLabel} · $${(msg.cost_usd || 0).toFixed(3)} · ${timeStr}`;
      const notif = new Notification('Video Describer', {
        body,
        icon: '/static/icons/icon-192.png',
      });
      notif.onclick = () => { window.focus(); notif.close(); };
    }
    resetUI();
  }
}

// ── Start / stop ──────────────────────────────────────────
async function startProcessing(resumeExtra = {}, callbacks = {}) {
  const path = $('path').value.trim();
  if (!path && !selectedPaths) { alert(t('alerts.provide_path')); return; }

  try {
    await ensureSelection();
  } catch (error) {
    alert(error.message);
    callbacks.onError?.();
    return;
  }
  // Resume always uses /start — convert mode must not intercept a batch resume
  const isResume = Object.keys(resumeExtra).some(k => k.startsWith('resume_'));
  if (!isResume && noFilesChecked()) return;
  const convertMode = !isResume && !!$('convert_existing')?.checked;

  const ctxEl = $('context');
  const context = ctxEl.value.trim() || ctxEl.placeholder || '';

  const config = {
    selection_id: selectionId,
    people:         getPeopleString(),
    context:        context,
    interval:       parseInt($('interval').value) || 5,
    analyze_images: $('analyze_images').checked,
    transcribe:     $('transcribe').checked,
    whisper_model:  $('whisper_model').value,
    output_dir:     null,
    overwrite:      $('overwrite').checked,
    generate_summary: $('generate_summary').checked,
    budget_usd:     (v => isNaN(v) ? null : v)(parseFloat($('budget_usd').value)),
    files:          getSelectedFiles(),  // [] = all, [...] = filtered subset
    ...resumeExtra,
  };

  $('log').innerHTML = '';
  $('file-cards').innerHTML = '';
  $('file-cards').style.display = 'none';
  $('progress-bar').style.width = '0%';
  totalFiles = 0;
  activelyProcessing = true;
  claimTab();

  $('btn-start').style.display = 'none';
  $('btn-stop').style.display = 'block';
  const statusKey = convertMode ? 'convert.status_running' : 'status.processing';
  setStatus('running', t(statusKey), statusKey);
  setFormLocked(true);

  const endpoint = convertMode ? '/convert' : '/start';
  const body = convertMode
    ? JSON.stringify({
        selection_id: selectionId,
        files: config.files,
        output_dir: null,
        overwrite_sidecars: !!$('overwrite_sidecars')?.checked,
        backup_sidecars:    !!$('backup_sidecars')?.checked,
      })
    : JSON.stringify(config);

  fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  }).then(r => r.json()).then(data => {
    if (data.error) {
      addLog(data.error, 'err');
      setStatus('idle', t('status.ready'), 'status.ready');
      resetUI();
      if (callbacks.onError) callbacks.onError();
      return;
    }
    if (callbacks.onSuccess) callbacks.onSuccess();
    setTabState('processing');
    connectStream();
  }).catch(err => {
    addLog(`Failed to start: ${err}`, 'err');
    setStatus('idle', t('status.ready'), 'status.ready');
    resetUI();
    if (callbacks.onError) callbacks.onError();
  });
}

function stopProcessing() {
  fetch('/stop', { method: 'POST' });
  setStatus('idle', t('status.stopping'), 'status.stopping');
  activelyProcessing = false;
  $('btn-stop').disabled = true;
}

function resetUI() {
  activelyProcessing = false;
  releaseTab();
  $('btn-start').style.display = 'block';
  $('btn-stop').style.display = 'none';
  $('btn-stop').disabled = false;
  setFormLocked(false);
  updateStartEnabled();
}

function setFormLocked(locked) {
  // CSS class kills pointer-events on left panel (except form-actions)
  const panelLeft = document.querySelector('.panel-left');
  if (panelLeft) panelLeft.classList.toggle('locked', locked);

  // Disable settings inputs while processing — Save / Restore defaults stay active
  // because they affect the next run, not the current batch.
  const SETTINGS_ALWAYS_ON = new Set(['btn-save-settings', 'btn-reset-settings']);
  document.querySelectorAll('#pane-settings input, #pane-settings textarea, #pane-settings select, #pane-settings button').forEach(el => {
    if (!SETTINGS_ALWAYS_ON.has(el.id)) el.disabled = locked;
  });
  const status = $('settings-status');
  if (status) {
    if (locked) {
      status.textContent = t('lock.banner');
      status.className = 'warn';
    } else if (status.className === 'warn') {
      status.textContent = '';
      status.className = '';
    }
  }
}

// ── SSE connection (with auto-reconnect) ──────────────────
function connectStream() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (eventSource) eventSource.close();

  eventSource = new EventSource('/stream');
  eventSource.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    handleMsg(msg);
    if (msg.type === 'done' || msg.type === 'error') eventSource.close();
  };
  eventSource.onerror = () => {
    eventSource.close();
    if (activelyProcessing) scheduleReconnect();
    else resetUI();
  };
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  setStatus('running', t('status.connection_lost'), 'status.connection_lost');
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    try {
      const res = await fetch('/status');
      const data = await res.json();
      if (data.processing) {
        addLog(t('status.reconnected'), 'ok');
        connectStream();
      } else {
        await restoreState();
      }
    } catch {
      scheduleReconnect();
    }
  }, 3000);
}

async function restoreState() {
  try {
    const res = await fetch('/state');
    const state = await res.json();

    if (state.usage && (state.usage.input || state.usage.output)) {
      updateUsage(state.usage);
    }

    if (state.log.length === 0 && !state.processing) return;

    addLog(t('status.restoring'), 'ok');
    for (const msg of state.log) handleMsg(msg);

    if (state.processing) {
      activelyProcessing = true;
      $('btn-start').style.display = 'none';
      $('btn-stop').style.display = 'block';
      const progressLabel = state.progress?.current && state.progress?.total
        ? `${state.progress.current}/${state.progress.total}` : null;
      setTabState('processing', progressLabel);
      setStatus('running', state.progress?.file
        ? `[${state.progress.current}/${state.progress.total}] ${state.progress.file}`
        : t('status.processing'));
      setFormLocked(true);
      connectStream();
    }
  } catch (e) {
    console.warn('Failed to fetch state:', e);
  }
}

// ── Static system info (fetched once on load) ─────────────
async function fetchSysinfo() {
  try {
    const res = await fetch('/sysinfo');
    if (!res.ok) return;
    const s = await res.json();

    const wrap = $('m-whisper-wrap');
    const label = $('m-whisper-label');
    const status = $('m-whisper-status');

    if (s.whisper_backend) {
      label.textContent = s.whisper_backend === 'mlx' ? 'NE' : 'WSPR';
      status.textContent = '';
      status.className = 'metric-value idle';
      wrap.title = `Whisper: ${s.whisper_label}${s.apple_silicon ? ' · Apple Silicon' : ''} · ${s.ram_gb} GB RAM`;
      wrap.style.display = '';
    }

    lastSysinfo = s;
    renderSyscheck(s);

    if (typeof s.anthropic_connected !== 'undefined') providerConnected.anthropic = s.anthropic_connected;
    if (typeof s.openai_connected   !== 'undefined') providerConnected.openai    = s.openai_connected;
    if (typeof s.gemini_connected   !== 'undefined') providerConnected.gemini    = s.gemini_connected;
    updateStartEnabled();
  } catch {
    // server not ready yet — ignore
  }
}

// ── System metrics polling ────────────────────────────────
async function pollMetrics() {
  try {
    const res = await fetch('/metrics');
    if (!res.ok) return;
    const m = await res.json();

    const cpuEl = $('m-cpu');
    cpuEl.textContent = `${m.cpu.toFixed(0)}%`;
    cpuEl.className = 'metric-value' + (m.cpu > 90 ? ' hot' : m.cpu > 70 ? ' warn' : '');

    const ramEl = $('m-ram');
    ramEl.textContent = `${m.ram.toFixed(0)}%`;
    ramEl.className = 'metric-value' + (m.ram > 90 ? ' hot' : m.ram > 75 ? ' warn' : '');

    const loadEl = $('m-load');
    loadEl.textContent = m.load.toFixed(1);
    const loadRatio = m.load / m.ncpu;
    loadEl.className = 'metric-value' + (loadRatio > 2 ? ' hot' : loadRatio > 1.3 ? ' warn' : '');

    const therm = $('m-thermal');
    therm.className = 'thermal ' + m.thermal;
    therm.title = `${t('metrics.thermal_tooltip')}: ${m.thermal_label}`;
  } catch {
    // server offline — keep previous values
  }
}

// ── Tabs (Processing / Settings / Connectors) ─────────────
function switchTab(tab) {
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  $('pane-run').style.display         = tab === 'run'         ? '' : 'none';
  $('pane-settings').style.display    = tab === 'settings'    ? '' : 'none';
  $('pane-connectors').style.display  = tab === 'connectors'  ? '' : 'none';
  if (tab === 'connectors') loadConnectors();
}

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.tab');
  if (btn) switchTab(btn.dataset.tab);
});

// ── Settings: load / save / reset / preset ────────────────
async function loadSettings() {
  const status = $('settings-status');
  status.textContent = t('settings.loading');
  status.className = '';
  try {
    const res = await fetch('/config');
    const data = await res.json();
    fillSettingsForm(data.config, data.prompt);
    status.textContent = '';
  } catch (e) {
    status.textContent = '✗ ' + e.message;
    status.className = 'err';
  }
}

// Tracks the active provider name (read from config) so save can write
// back to the same provider section. Currently only 'anthropic' but ready
// to extend when more providers land.
let activeProviderName = 'anthropic';

// Full config cached so onProviderChange can re-read provider-specific fields
let _cachedSettingsCfg = null;

function _syncBrowserNotifyState(wantEnabled) {
  const el = $('cfg-browser-notify');
  if (!el) return;
  const supported = 'Notification' in window;
  if (!supported || Notification.permission === 'denied') {
    el.checked = false;
    el.disabled = true;
    return;
  }
  el.disabled = false;
  if (wantEnabled === undefined) return;  // called from fillSettingsForm — just update disabled state
  el.checked = wantEnabled;
  if (wantEnabled && Notification.permission !== 'granted') {
    Notification.requestPermission().then(p => {
      if (p !== 'granted') { el.checked = false; }
    });
  }
}

function _handleBrowserNotifyToggle() {
  _syncBrowserNotifyState($('cfg-browser-notify')?.checked);
}

function _updateWebhookVis() {
  const enabled = !!$('cfg-webhook-enabled')?.checked;
  const panel = document.getElementById('webhook-sub-settings');
  if (panel) panel.style.display = enabled ? 'flex' : 'none';
}

function fillSettingsForm(cfg, prompt) {
  _cachedSettingsCfg = cfg;
  activeProviderName = cfg.ai?.provider || 'anthropic';
  const providerSel = $('cfg-ai-provider');
  if (providerSel) providerSel.value = activeProviderName;

  updateStartEnabled();

  const p = cfg.ai[activeProviderName] || {};
  $('cfg-model').value = p.model ?? '';
  $('cfg-max-video').value = p.max_tokens_video ?? '';
  $('cfg-max-photo').value = p.max_tokens_photo ?? '';
  $('cfg-price-in').value = p.price_input_per_mtok_usd ?? '';
  $('cfg-price-out').value = p.price_output_per_mtok_usd ?? '';
  $('cfg-timeout').value = p.timeout_sec ?? '';

  $('cfg-video-width').value = cfg.frames.video_width_px;
  $('cfg-photo-width').value = cfg.frames.photo_width_px;
  $('cfg-jpeg-q').value = cfg.frames.jpeg_quality;
  $('cfg-max-frames').value = cfg.frames.max_per_video;

  $('cfg-whisper-default').value = cfg.whisper.default_model;
  $('cfg-whisper-tiers').value = cfg.whisper.fallback_tiers.join(', ');

  $('cfg-default-context').value = cfg.defaults.context;
  $('cfg-default-interval').value = cfg.defaults.interval_sec;

  const nle = cfg.nle_export || {};
  $('cfg-nle-fcpxml').checked  = !!nle.fcpxml;
  $('cfg-nle-edl').checked     = !!nle.edl;
  $('cfg-nle-fcp7xml').checked = !!nle.fcp7xml;

  const n = cfg.notifications || {};
  $('cfg-macos-notify').checked      = !!n.macos_notify;
  _syncBrowserNotifyState(!!n.browser_notify);
  $('cfg-webhook-enabled').checked   = !!n.webhook_enabled;
  $('cfg-webhook-url').value         = n.webhook_url || '';
  $('cfg-webhook-on-error').checked  = n.webhook_on_error !== false;
  _updateWebhookVis();

  $('cfg-prompt').value = prompt;
}

function onProviderChange(name) {
  if (!_cachedSettingsCfg) return;
  activeProviderName = name;
  updateStartEnabled();
  const p = _cachedSettingsCfg.ai[name] || {};
  $('cfg-model').value = p.model ?? '';
  $('cfg-max-video').value = p.max_tokens_video ?? '';
  $('cfg-max-photo').value = p.max_tokens_photo ?? '';
  $('cfg-price-in').value = p.price_input_per_mtok_usd ?? '';
  $('cfg-price-out').value = p.price_output_per_mtok_usd ?? '';
  $('cfg-timeout').value = p.timeout_sec ?? '';
}

function readSettingsForm() {
  const providerCfg = {
    model: $('cfg-model').value.trim(),
    max_tokens_video: parseInt($('cfg-max-video').value),
    max_tokens_photo: parseInt($('cfg-max-photo').value),
    price_input_per_mtok_usd: parseFloat($('cfg-price-in').value),
    price_output_per_mtok_usd: parseFloat($('cfg-price-out').value),
    timeout_sec: parseInt($('cfg-timeout').value),
  };
  // Merge active provider config into existing ai section so other providers are preserved
  const existingAi = _cachedSettingsCfg?.ai || {};
  return {
    config: {
      ai: {
        ...existingAi,
        provider: activeProviderName,
        [activeProviderName]: providerCfg,
      },
      frames: {
        video_width_px: parseInt($('cfg-video-width').value),
        photo_width_px: parseInt($('cfg-photo-width').value),
        jpeg_quality: parseInt($('cfg-jpeg-q').value),
        max_per_video: parseInt($('cfg-max-frames').value),
      },
      whisper: {
        default_model: $('cfg-whisper-default').value,
        fallback_tiers: $('cfg-whisper-tiers').value.split(',').map(s => s.trim()).filter(Boolean),
        timeout_sec: 300,
      },
      defaults: {
        people: [],
        context: $('cfg-default-context').value,
        interval_sec: parseInt($('cfg-default-interval').value),
      },
      nle_export: {
        fcpxml:  $('cfg-nle-fcpxml').checked,
        edl:     $('cfg-nle-edl').checked,
        fcp7xml: $('cfg-nle-fcp7xml').checked,
      },
      notifications: {
        macos_notify:     !!$('cfg-macos-notify')?.checked,
        browser_notify:   !!$('cfg-browser-notify')?.checked,
        webhook_enabled:  !!$('cfg-webhook-enabled')?.checked,
        webhook_url:      $('cfg-webhook-url')?.value.trim() || '',
        webhook_on_error: !!$('cfg-webhook-on-error')?.checked,
      },
      server: { port: 5555, log_buffer_max: 500, heartbeat_sec: 2 },
    },
    prompt: $('cfg-prompt').value,
  };
}

async function saveSettings() {
  const status = $('settings-status');
  status.textContent = t('settings.saving');
  status.className = '';
  try {
    const body = readSettingsForm();
    const current = await (await fetch('/config')).json();
    body.config.defaults.people = current.config.defaults.people;
    body.config.whisper.timeout_sec = current.config.whisper.timeout_sec;
    body.config.server = current.config.server;
    body.config.connectors = current.config.connectors;

    const res = await fetch('/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (data.ok) {
      status.textContent = t('settings.saved');
      status.className = 'ok';
      // Refresh cache so onProviderChange() reads fresh values after save
      if (_cachedSettingsCfg) {
        _cachedSettingsCfg = body.config;
      }
    } else {
      status.textContent = '✗ ' + (data.error || 'error');
      status.className = 'err';
    }
  } catch (e) {
    status.textContent = '✗ ' + e.message;
    status.className = 'err';
  }
}

async function resetSettings() {
  // Resets ONLY config values (not the prompt — prompt has its own preset buttons)
  if (!confirm(t('settings.reset_confirm'))) return;
  const status = $('settings-status');
  status.textContent = t('settings.resetting');
  status.className = '';
  try {
    const res = await fetch('/config/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ what: 'config' }),
    });
    const data = await res.json();
    if (data.ok) {
      fillSettingsForm(data.config, data.prompt);
      status.textContent = t('settings.restored');
      status.className = 'ok';
    }
  } catch (e) {
    status.textContent = '✗ ' + e.message;
    status.className = 'err';
  }
}

async function loadPromptPreset(lang) {
  const langLabel = t('lang.' + lang);
  if (!confirm(t('settings.prompt_preset_confirm', { lang: langLabel }))) return;
  const status = $('settings-status');
  status.textContent = t('settings.resetting');
  status.className = '';
  try {
    const res = await fetch('/config/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ what: 'prompt', lang }),
    });
    const data = await res.json();
    if (data.ok) {
      $('cfg-prompt').value = data.prompt;
      status.textContent = t('settings.prompt_loaded', { lang: langLabel });
      status.className = 'ok';
    }
  } catch (e) {
    status.textContent = '✗ ' + e.message;
    status.className = 'err';
  }
}

// ── Guard against accidental tab close ────────────────────
window.addEventListener('beforeunload', (e) => {
  if (activelyProcessing) {
    e.preventDefault();
    e.returnValue = '';
    return '';
  }
});

// ── Init ──────────────────────────────────────────────────
window.addEventListener('load', async () => {
  // 1. Set initial language (must happen BEFORE rendering dynamic content)
  await setLang(detectInitialLang());
  checkSingleTab();

  // 2. Load people defaults and active provider from server config
  try {
    const res = await fetch('/config');
    const data = await res.json();
    const people = data.config?.defaults?.people;
    if (Array.isArray(people) && people.length > 0) {
      renderPeople(people);
    } else {
      renderPeople(DEFAULT_PEOPLE_FALLBACK);
    }
    // Set activeProviderName before first updateStartEnabled() so the Start
    // button checks the right provider's connection status from the start
    activeProviderName = data.config?.ai?.provider || 'anthropic';
    if (data.config) _cachedSettingsCfg = data.config;
  } catch {
    renderPeople(DEFAULT_PEOPLE_FALLBACK);
  }

  // 3. Initial Start button state
  updateStartEnabled();

  // 4. Restore processing state if anything is running on server
  await restoreState();

  // 5. Check for interrupted batch and show resume banner (skip if already processing)
  if (!activelyProcessing) await checkBatchState();

  // 6. Start polling metrics + one-time system info
  fetchSysinfo();
  pollMetrics();
  setInterval(pollMetrics, 3000);
});

// ── Batch resume ──────────────────────────────────────────
let _batchStateData = null;

async function checkBatchState() {
  try {
    const data = await fetch('/batch-state').then(r => r.json());
    if (!data || !data.config) return;
    _batchStateData = data;
    const banner = $('resume-banner');
    const text = $('resume-banner-text');
    const processed = data.processed || 0;
    const total = data.total || '?';
    const cost = `$${(data.cost_usd || 0).toFixed(2)}`;
    text.textContent = t('resume.banner', { processed, total, cost });
    banner.style.display = 'flex';
  } catch { /* no state or network error — stay silent */ }
}

function resumeBatch() {
  if (!_batchStateData) return;
  const s = _batchStateData;
  $('resume-banner').style.display = 'none';
  // _batchStateData cleared only after /start confirms success —
  // if start fails, banner is restored so the user can retry resume.
  const cfg = s.config;
  // Restore form fields from saved config
  // Restore path / multi-file selection from saved config
  selectionId = cfg.selection_id;
  if (cfg.paths && cfg.paths.length > 1) {
    $('path').value = '';
    selectedPaths = cfg.paths;
    showMultiFileInfo(cfg.paths);
  } else {
    selectedPaths = null;
    if (cfg.path) $('path').value = cfg.path;
  }
  if (cfg.interval) $('interval').value = cfg.interval;
  if (cfg.context !== undefined) $('context').value = cfg.context || '';
  $('analyze_images').checked  = !!cfg.analyze_images;
  $('transcribe').checked      = !!cfg.transcribe;
  $('overwrite').checked       = !!cfg.overwrite;
  $('generate_summary').checked = cfg.generate_summary !== false;
  if (cfg.whisper_model) $('whisper_model').value = cfg.whisper_model;
  onTranscribeChange();
  if (!selectedPaths) loadPathInfo();
  // Start with resume offset — pass saved people/files directly so they
  // aren't rebuilt from the form (which may not be fully restored yet)
  startProcessing({
    people:            cfg.people ?? getPeopleString(),
    files:             Array.isArray(cfg.files) ? cfg.files : [],
    budget_usd:        cfg.budget_usd ?? null,
    resume_from_index:    s.next_index,
    resume_next_filepath: s.next_filepath ?? null,
    resume_processed:     s.processed,
    resume_skipped:       s.skipped,
    resume_errors:        s.errors,
    resume_cost_usd:      s.cost_usd ?? 0,
  }, {
    onSuccess: () => { _batchStateData = null; },
    onError:   () => { $('resume-banner').style.display = 'flex'; },
  });
}

async function discardBatch() {
  _batchStateData = null;
  $('resume-banner').style.display = 'none';
  await fetch('/batch-state/discard', { method: 'POST' });
}

