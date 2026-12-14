#!/usr/bin/env node
// Builds the whole extension into one user script (dist/sc-enhancer.user.js)
// for browsers that run user scripts but not extensions: Safari on iPhone/iPad
// through the free "Userscripts" app, or Tampermonkey / Violentmonkey anywhere.
//
// A shim stands in for the extension APIs: chrome.storage.local on GM storage,
// runtime.sendMessage routed to the background code in the same page, LAN
// calls (StreaMonitor) through GM_xmlhttpRequest, extension pages opened as
// in-site views.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

const header = `// ==UserScript==
// @name         SC Enhancer
// @namespace    sc-enhancer
// @version      ${manifest.version}
// @description  ${manifest.description}
// @match        *://*.stripchat.com/*
// @run-at       document-start
// @inject-into  page
// @connect      *
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addValueChangeListener
// @noframes
// ==/UserScript==
`;

const shim = `
// ---------- extension API shim (user script build) ----------
(() => {
  'use strict';
  if (globalThis.chrome && globalThis.chrome.runtime && globalThis.chrome.runtime.id) return; // a real extension is loaded: do nothing
  const G = typeof GM !== 'undefined' ? GM : null;
  const hasGM = !!(G && G.getValue && G.setValue) || (typeof GM_getValue === 'function' && typeof GM_setValue === 'function');
  const rawGet = async k => {
    if (G && G.getValue) return G.getValue(k);
    if (typeof GM_getValue === 'function') return GM_getValue(k);
    try { const v = localStorage.getItem(k); return v == null ? undefined : v; } catch (e) { return undefined; }
  };
  const rawSet = async (k, v) => {
    if (G && G.setValue) return G.setValue(k, v);
    if (typeof GM_setValue === 'function') return GM_setValue(k, v);
    try { localStorage.setItem(k, v); } catch (e) {}
  };
  const parse = v => { if (v === undefined || v === null) return undefined; try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (e) { return undefined; } };
  const changeListeners = [];
  const storage = {
    local: {
      async get(key) {
        const keys = Array.isArray(key) ? key : typeof key === 'string' ? [key] : Object.keys(key || {});
        const out = {};
        for (const k of keys) { const v = parse(await rawGet('sce:' + k)); if (v !== undefined) out[k] = v; }
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const k of Object.keys(obj)) {
          const old = parse(await rawGet('sce:' + k));
          await rawSet('sce:' + k, JSON.stringify(obj[k]));
          changes[k] = { oldValue: old, newValue: obj[k] };
        }
        for (const fn of changeListeners) { try { fn(changes, 'local'); } catch (e) {} }
      },
    },
    onChanged: { addListener(fn) { changeListeners.push(fn); } },
  };
  // other tabs' writes (when the script manager offers value change events)
  if (typeof GM_addValueChangeListener === 'function') {
    for (const k of ['settings', 'counter', 'lottery', 'lotteryEvent', 'notifsReadAt', 'streamon']) {
      try { GM_addValueChangeListener('sce:' + k, (name, oldV, newV, remote) => { if (!remote) return; const ch = {}; ch[k] = { oldValue: parse(oldV), newValue: parse(newV) }; for (const fn of changeListeners) { try { fn(ch, 'local'); } catch (e) {} } }); } catch (e) {}
    }
  }
  const msgListeners = [];
  const runtime = {
    id: 'userscript',
    lastError: null,
    getURL: p => '',
    onMessage: { addListener(fn) { msgListeners.push(fn); } },
    sendMessage(msg, cb) {
      const SCE = globalThis.SCE;
      // extension pages become in-site views
      if (msg && msg.type === 'openFinderTab' && SCE && SCE.ui) { SCE.ui.openFinder(); cb && cb({}); return; }
      if (msg && msg.type === 'openPerformerTab' && SCE && SCE.ui) { SCE.ui.openPerformer(msg.modelId, msg.name); cb && cb({}); return; }
      let answered = false;
      const respond = r => { if (!answered) { answered = true; cb && cb(r); } };
      for (const fn of msgListeners) {
        try { const keep = fn(msg, { tab: null }, respond); if (keep !== true) { /* synchronous handler */ } } catch (e) { respond({ ok: false, status: 0, error: 'shim ' + e.message }); }
      }
      if (!msgListeners.length) respond(undefined);
    },
  };
  const tabs = {
    query: async () => [],
    update: async () => ({}),
    create: async ({ url }) => { try { window.open(url, '_blank', 'noopener'); } catch (e) {} return {}; },
  };
  globalThis.chrome = { storage, runtime, tabs, action: { onClicked: { addListener() {} } } };
  // LAN calls: an https page may not fetch plain http; the script manager may
  const gmx = (G && G.xmlHttpRequest) || (typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null);
  if (gmx) {
    globalThis.__sceNetFetch = (url, init = {}) => new Promise(resolve => {
      let done = false;
      const finish = r => { if (!done) { done = true; resolve(r); } };
      const like = (status, text) => ({ ok: status >= 200 && status < 300, status, text: async () => text || '', json: async () => JSON.parse(text || 'null') });
      try {
        gmx({
          method: init.method || 'GET', url, headers: init.headers || {}, data: init.body, timeout: 8000, anonymous: true,
          onload: r => finish(like(r.status, r.responseText)),
          onerror: () => finish(Promise.reject(new Error('unreachable'))),
          ontimeout: () => finish(Promise.reject(Object.assign(new Error('timeout'), { name: 'AbortError' }))),
        });
      } catch (e) { finish(Promise.reject(e)); }
    });
  }
  if (!hasGM) console.warn('[SCE] user script build: no GM storage, settings live in localStorage of this site only');
})();
`;

// page.js runs in the page world as an extension; as a user script everything
// shares one world, which is fine: the bridge is window.postMessage either way.
const files = ['src/page.js', 'src/store.js', 'src/media.js', 'src/browse.js', 'src/video.js', 'vendor/hls.min.js',
  'src/mouflon.js', 'src/streamon.js', 'src/performer.js', 'src/player.js', 'src/ui.js', 'src/inline.js', 'src/content.js', 'src/background.js'];
let out = header + shim;
for (const f of files) {
  const src = read(f);
  out += `\n// ---------- ${f} ----------\n`;
  out += f.endsWith('hls.min.js') ? src + '\n' : `(() => {\n${src}\n})();\n`;
}
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
const target = path.join(dist, 'sc-enhancer.user.js');
fs.writeFileSync(target, out);
console.log(`wrote ${path.relative(process.cwd(), target)} (${(out.length / 1024).toFixed(0)} KB)`);
