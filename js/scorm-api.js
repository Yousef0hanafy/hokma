/**
 * SCORM 1.2 API Wrapper
 * ----------------------
 * Lightweight wrapper that locates the LMS-provided API object (searching up
 * the parent/window.opener chain per the SCORM 1.2 spec), then exposes a
 * small Promise-free synchronous API.
 *
 * When no LMS is present (e.g., previewing from file:// or a static host),
 * the wrapper silently degrades to a no-op + localStorage persistence so the
 * course remains fully functional in standalone mode.
 */
(function (global) {
  'use strict';

  const SCORM = {
    api: null,
    initialized: false,
    isStandalone: false,
  };

  const MAX_SEARCH_DEPTH = 10;

  function findAPIInWindow(win) {
    let depth = 0;
    while (win && win.API == null && win.parent && win.parent !== win && depth < MAX_SEARCH_DEPTH) {
      depth++;
      win = win.parent;
    }
    return win ? win.API : null;
  }

  function findAPI() {
    let api = findAPIInWindow(global.window);
    if (!api && global.window.opener && typeof global.window.opener !== 'undefined') {
      api = findAPIInWindow(global.window.opener);
    }
    return api;
  }

  function init() {
    SCORM.api = findAPI();
    if (!SCORM.api) {
      SCORM.isStandalone = true;
      console.info('[SCORM] No LMS API found — running in standalone mode. Progress will be saved to localStorage.');
      return false;
    }
    const result = SCORM.api.LMSInitialize('');
    if (result === 'true' || result === true) {
      SCORM.initialized = true;
      console.info('[SCORM] LMSInitialize succeeded.');
      return true;
    }
    console.warn('[SCORM] LMSInitialize failed.');
    return false;
  }

  function get(key) {
    if (SCORM.isStandalone || !SCORM.api) return getLocal(key);
    return SCORM.api.LMSGetValue(key);
  }

  function set(key, value) {
    if (SCORM.isStandalone || !SCORM.api) { setLocal(key, value); return true; }
    return SCORM.api.LMSSetValue(key, String(value));
  }

  function commit() {
    if (SCORM.isStandalone || !SCORM.api) { flushLocal(); return true; }
    return SCORM.api.LMSCommit('');
  }

  function finish() {
    if (SCORM.isStandalone || !SCORM.api) { flushLocal(); return true; }
    if (!SCORM.initialized) return true;
    const r = SCORM.api.LMSFinish('');
    SCORM.initialized = false;
    return r;
  }

  // ---------- LocalStorage fallback (standalone mode) ----------
  const LS_KEY = 'scorm_local_state_v1';
  let localCache = {};
  try { localCache = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) { localCache = {}; }
  let dirty = false;

  function getLocal(key) {
    return localCache[key] !== undefined ? localCache[key] : '';
  }
  function setLocal(key, value) {
    localCache[key] = String(value);
    dirty = true;
  }
  function flushLocal() {
    if (!dirty) return;
    try { localStorage.setItem(LS_KEY, JSON.stringify(localCache)); } catch (e) {}
    dirty = false;
  }

  // ---------- High-level helpers ----------
  function getStatus() {
    return get('cmi.core.lesson_status') || 'not attempted';
  }
  function setStatus(status) {
    set('cmi.core.lesson_status', status);
    commit();
  }
  function getScore() {
    const raw = get('cmi.core.score.raw');
    return raw === '' ? null : parseInt(raw, 10);
  }
  function setScore(raw, min, max) {
    set('cmi.core.score.raw', raw);
    if (min !== undefined) set('cmi.core.score.min', min);
    if (max !== undefined) set('cmi.core.score.max', max);
    commit();
  }
  function getSessionTime() {
    return get('cmi.core.session_time');
  }
  function setSessionTime(hhmmss) {
    set('cmi.core.session_time', hhmmss);
  }
  function getSuspendData() {
    return get('cmi.suspend_data');
  }
  function setSuspendData(json) {
    // SCORM 1.2 limit: 4096 chars
    const s = typeof json === 'string' ? json : JSON.stringify(json);
    if (s.length > 4096) console.warn('[SCORM] suspend_data exceeds 4096 chars; truncation may occur.');
    set('cmi.suspend_data', s);
    commit();
  }
  function getStudentName() {
    return get('cmi.core.student_name') || '';
  }

  // ---------- Session time tracker ----------
  const sessionStart = Date.now();
  function formatSessionTime() {
    const elapsed = Math.floor((Date.now() - sessionStart) / 1000);
    const h = Math.floor(elapsed / 3600);
    const m = Math.floor((elapsed % 3600) / 60);
    const s = elapsed % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  // Auto-commit session time every 60s
  setInterval(() => {
    if (SCORM.initialized || SCORM.isStandalone) {
      setSessionTime(formatSessionTime());
      commit();
    }
  }, 60000);

  // Persist on unload
  global.addEventListener('beforeunload', () => {
    setSessionTime(formatSessionTime());
    finish();
  });

  // Public API
  global.ScormApi = {
    init,
    get, set, commit, finish,
    getStatus, setStatus,
    getScore, setScore,
    getSuspendData, setSuspendData,
    getStudentName,
    formatSessionTime,
    isStandalone: () => SCORM.isStandalone,
  };
})(window);
