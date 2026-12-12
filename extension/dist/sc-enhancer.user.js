// ==UserScript==
// @name         SC Enhancer
// @namespace    sc-enhancer
// @version      0.2.0
// @description  A better Stripchat: token counter, giveaway auto-claim, DM media gallery, bot remover, auto-reload.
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
    for (const k of ['settings', 'counter', 'lottery', 'streamon']) {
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

// ---------- src/page.js ----------
(() => {
// SC Enhancer — page-world script (runs in the site's own JS context at document_start).
//
// This is the ONLY place that touches fetch / XMLHttpRequest / WebSocket. It observes
// the site's API traffic, rewrites the one response we want changed (/apps), and
// forwards plain data to the extension script (src/content.js) over postMessage.
// It has no access to extension APIs; settings arrive mirrored in localStorage.
(() => {
  'use strict';
  if (window.__sceHooked) return;
  window.__sceHooked = true;

  const TAG = '__sce';
  const post = (type, data) => {
    try { window.postMessage({ [TAG]: 'page', type, data }, location.origin); } catch (e) {}
  };

  // ---------- settings (mirrored by the extension script) ----------
  const DEFAULT_BLOCKED = ['welcome-bot', 'announcement-bot', 'tip-reaction-bot'];
  let cfg = {};
  try { cfg = JSON.parse(localStorage.getItem('sce:settings')) || {}; } catch (e) {}
  const blockOn = () => cfg.blockApps !== false;
  const blockedApps = () => Array.isArray(cfg.blockedApps) ? cfg.blockedApps : DEFAULT_BLOCKED;
  const blockedExts = () => Array.isArray(cfg.blockedExtensions) ? cfg.blockedExtensions : [];
  const trackingOff = () => cfg.blockTracking !== false;

  // Third-party analytics the site loads, answered locally and never sent. The
  // site's own first-party calls are left alone: blocking them can leave the
  // session half-initialised and make later writes fail with 401.
  const TRACK_RE = /(?:^|[/.])(?:amplitude\.com|metrics\.doppiostreams\.com|moengage\.com|google-analytics\.com|googletagmanager\.com|hotjar\.com|sentry\.io)\//;
  let tracked = 0, trackedTimer = 0;
  function noteTracked() {
    tracked++;
    if (!trackedTimer) trackedTimer = setTimeout(() => { trackedTimer = 0; post('tracked', { n: tracked }); tracked = 0; }, 2000);
  }

  // ---------- session (memory only — never persisted, never sent to the extension) ----------
  const session = { meId: null, csrf: null, frontVersion: null, auth: null }; // auth = the site's own "authorization" header value

  // ---------- url matching ----------
  const API_RE = /\/api\/front\//;
  const R = {
    initial: /\/api\/front\/v\d+\/config\/initial-dynamic/,
    apps: /\/api\/front\/models\/\d+\/apps(\?|$)/,
    chat: /\/api\/front\/v2\/models\/(\d+)\/chat(\?|$)/,
    cam: /\/api\/front\/v2\/models\/(\d+)\/cam(\?|$)/,
    members: /\/api\/front\/models\/(\d+)\/members(\?|$)/,
    knights: /\/api\/front\/models\/(\d+)\/knights(\?|$)/,
    tipMenu: /\/api\/front\/v2\/models\/(\d+)\/tip-menu\/settings(\?|$)/,
    broadcast: /\/api\/front\/v2\/broadcasts\/(\d+)(\?|$)/,
    ext: /\/api\/v1\/stream\/\d+\/extensions(\?|$)/,
    conv: /\/api\/front\/v2\/users\/(\d+)\/conversations\/(\d+)(\?|$)/,
    convList: /\/api\/front\/v\d+\/users\/(\d+)\/conversations(\?|$)/,
    convRead: /\/api\/front\/users\/(\d+)\/conversations\/read(\?|$)/,
    counters: /\/api\/front\/v\d+\/users\/(\d+)\/notifications\/counters(\?|$)/,
    notifs: /\/api\/front\/v\d+\/users\/(\d+)\/notifications(\?|$)/,
    notifAny: /\/api\/front\/(?:v\d+\/)?users\/\d+\/notifications\b/,
    promo: /\/api\/front\/(?:v\d+\/)?purchase\/(?:digest\/config|promo-config)/,
    hlsMaster: /edge-hls\.doppiocdn\.[a-z]+\/hls\/[^/]+\/master\/[^?]+\.m3u8/,
    // Every way the site hands out a list of models: the grid, its pager, the
    // by-id hydration a category page uses for its other strips, the related
    // row under a player, and the hub's blocks.
    modelList: /\/api\/front\/(?:v\d+\/)?models(?:\/get-list|\/list|\/\d+\/related)?(\?|$)/,
    modelPost: /\/api\/front\/models\/get-list(\?|$)/,
    lottery: /\/api\/front\/v2\/lottery(\?|$)/,
    lotteryEntry: /\/api\/front\/v2\/lottery\/(\d+)\/users\/(\d+)(\?|$)/,
    lotteryPrize: /\/api\/front\/v2\/lottery\/users\/\d+\/prize(\?|$)/,
    tips: /\/(?:conversations|models)\/(\d+)\/(?:kiiroo\/)?tips(\?|$)/,
    // endpoints the site only ever calls with the logged-in user's own id
    anyUser: /\/api\/front\/(?:v\d+\/)?users\/(\d+)\/(?:conversations|favorites|notifications|fanClubs|media-counters|activity|telemetry)\b/,
  };

  function setMe(id) {
    if (id == null || String(session.meId) === String(id)) return;
    session.meId = id;
    post('me', { id: String(id), username: '', tokens: null });
  }

  // The site sends csrf fields in every state-changing request body. We keep the
  // latest set in memory so our own lottery calls look exactly like the site's.
  function noteRequest(url, method, body, frontVersion, auth) {
    try {
      if (frontVersion) session.frontVersion = frontVersion;
      if (auth) session.auth = auth;
      const m = String(url).match(R.anyUser);
      if (m && !session.meId) setMe(Number(m[1]));
      if (method === 'POST' && typeof body === 'string' && R.chat.test(String(url))) noteSent(body);
      // Marking the inbox read makes the site echo "this conversation was read"
      // back to us; see dropOwnReadEcho below.
      if (method !== 'GET' && R.convRead.test(String(url))) markedReadAt = Date.now();
      // reading or clearing the bell in this tab: the other tabs never hear
      // about it, so tell them ourselves
      if (method !== 'GET' && R.notifAny.test(String(url))) post('notifsRead', { at: Date.now() });
      if (typeof body === 'string' && body.charCodeAt(0) === 123 && body.includes('csrfToken')) {
        const b = JSON.parse(body);
        if (b.csrfToken) {
          session.csrf = {
            csrfToken: b.csrfToken,
            csrfTimestamp: b.csrfTimestamp,
            csrfNotifyTimestamp: b.csrfNotifyTimestamp,
          };
        }
      }
    } catch (e) {}
  }

  // ---------- response handling ----------
  function filterApps(data) {
    if (!data || !Array.isArray(data.apps)) return data;
    post('appsSeen', data.apps.filter(a => a && a.name).map(a => ({
      name: a.name, title: a.title || a.name, category: a.category || '',
    })));
    if (!blockOn()) return data;
    const blocked = blockedApps();
    const all = !!cfg.blockAllApps;
    const before = data.apps.length;
    data.apps = data.apps.filter(a => !(all || blocked.includes(a && a.name)));
    data.apps.forEach((a, i) => { a.id = i + 1; });
    if (before !== data.apps.length) post('appsBlocked', { removed: before - data.apps.length });
    return data;
  }

  // ---------- repeated-message filter ----------
  // Rooms get flooded by the same line pasted over and over (by the model's
  // auto-poster or by users). The first copy is shown; identical copies from the
  // same sender inside the time window are dropped before the site sees them.
  const spamSeen = new Map(); // room|sender|text -> { id, t }
  let spamHidden = 0, spamTimer = 0;
  const normText = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // Lines this tab just sent. The site echoes them back through the chat list
  // and the socket, and they must never be taken for someone's repeat — not even
  // before we have learned our own user id, and not when you say the same thing
  // twice on purpose.
  const justSent = new Map();
  function noteSent(body) {
    try {
      const b = JSON.parse(body);
      for (const v of Object.values(b)) {
        if (typeof v !== 'string' || v.length < 2) continue;
        const t = normText(v);
        if (t) justSent.set(t, Date.now());
      }
      if (justSent.size > 50) for (const [k, t] of justSent) if (Date.now() - t > 120000) justSent.delete(k);
    } catch (e) {}
  }
  const wasJustSent = text => {
    const t = justSent.get(text);
    return t != null && Date.now() - t < 120000;
  };

  function isSpam(m) {
    if (cfg.spamFilter === false) return false;
    if (!m || m.type !== 'text' || !m.details || typeof m.details.body !== 'string') return false;
    const u = m.userData || {};
    if (session.meId != null && String(u.id) === String(session.meId)) return false;
    if (wasJustSent(normText(m.details.body))) return false;
    if (cfg.spamScope === 'model' && !u.isModel) return false;
    const text = normText(m.details.body);
    if (text.length < (Number(cfg.spamMinLength) || 12)) return false; // "hi", "lol" are not spam
    const key = m.modelId + '|' + u.id + '|' + text;
    const t = Date.parse(m.createdAt) || Date.now();
    const windowMs = (Number(cfg.spamWindowMin) || 10) * 60000;
    const rec = spamSeen.get(key);
    if (rec) {
      if (String(rec.id) === String(m.id)) return false;          // the copy we let through, seen again
      if (Math.abs(t - rec.t) < windowMs) return true;            // a repeat
    }
    spamSeen.set(key, { id: m.id, t });
    if (spamSeen.size > 3000) { let n = 0; for (const k of spamSeen.keys()) { spamSeen.delete(k); if (++n >= 1000) break; } }
    return false;
  }
  function noteSpam(n) {
    spamHidden += n;
    if (!spamTimer) spamTimer = setTimeout(() => { spamTimer = 0; post('spam', { n: spamHidden }); spamHidden = 0; }, 1500);
  }
  function filterChat(data) {
    if (!data || !Array.isArray(data.messages) || cfg.spamFilter === false) return data;
    const before = data.messages.length;
    // judge oldest first so the earliest copy is the one that stays
    const order = data.messages.slice().sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const drop = new Set();
    for (const m of order) if (isSpam(m)) drop.add(m);
    if (drop.size) { data.messages = data.messages.filter(m => !drop.has(m)); noteSpam(before - data.messages.length); }
    return data;
  }

  // ---------- the inbox ----------
  // A model's bulk advertising goes out to everyone at once and the site marks
  // it `kind: "massMessage"`; a line written to you is a `privateMessage`.
  const isMass = c => !!(c && c.message && c.message.kind === 'massMessage');
  // Conversations that have never held a word either way — only bulk adverts.
  // The extension side works this out from each history and tells us here.
  let adsOnly = new Set();
  const isAdsOnly = c => isMass(c) && adsOnly.has(String(c.counterpartId));
  let unreadMass = 0; // from the last list we saw, to keep the badge honest while hiding
  function filterConversations(data) {
    if (!data || !Array.isArray(data.conversations)) return data;
    const mass = data.conversations.filter(cfg.hideMassOnlyTalk ? isAdsOnly : isMass);
    unreadMass = mass.reduce((n, c) => n + (Number(c.unread) || 0), 0);
    post('inbox', {
      total: data.conversations.length,
      items: data.conversations.map(c => ({
        peerId: String(c.counterpartId), unread: Number(c.unread) || 0, mass: isMass(c),
        at: (c.message && c.message.createdAt) || '', body: String((c.message && c.message.body) || '').slice(0, 80),
      })),
    });
    if (!cfg.hideMassMessages) return data;
    const hide = cfg.hideMassOnlyTalk ? isAdsOnly : isMass;
    if (mass.length) data.conversations = data.conversations.filter(c => !hide(c));
    return data;
  }
  // Inside a conversation the same adverts sit between the real lines, photo
  // ones included. They are *not* taken out of the response: the site walks a
  // thread with two cursors (beforeMessageId and beforeMassMessageId), so a
  // shortened page would strand "load older" and lock the conversation. The
  // ids go to the extension instead, which hides the drawn messages.
  function noteThread(data) {
    if (!data || !Array.isArray(data.messages)) return;
    const mass = data.messages.filter(m => m && m.kind === 'massMessage');
    if (mass.length) post('massMsgs', mass.map(m => ({ id: String(m.id), body: String(m.body || '').slice(0, 120) })));
  }

  // While the bulk ones are hidden they must not keep the unread badge lit.
  function filterCounters(data) {
    if (!data || typeof data !== 'object') return data;
    if (cfg.hideMassMessages && typeof data.unreadPrivateMessagesCount === 'number') {
      data.unreadPrivateMessagesCount = Math.max(0, data.unreadPrivateMessagesCount - unreadMass);
      if (!data.unreadPrivateMessagesCount) data.hasUnreadConversation = false;
    }
    if (typeof data.unreadCount === 'number') {
      // notifications we hide must not keep the bell lit, and a tab that just
      // read them tells the others, which the site itself never does
      const left = Math.max(0, data.unreadCount - hiddenNotifs - notifsReadElsewhere);
      // The badge is polled on its own; which notifications are hidden is only
      // known from the list, which the site fetches only when the bell opens.
      // So when the badge still claims unread we have not seen the list for,
      // the list is fetched here, quietly, to learn whether those are the empty
      // or hidden kind — and the next poll then shows the honest count.
      if (left > 0 && Date.now() - notifsKnownAt > 15000) reconcileNotifs();
      data.unreadCount = left;
    }
    if (cfg.onlyPeopleNotifications && typeof data.unreadNewsCount === 'number') data.unreadNewsCount = 0;
    return data;
  }
  // another tab marked the bell read; until the server agrees, keep it clear here
  let notifsReadElsewhere = 0;
  let lastNotifIds = [];
  let notifsKnownAt = 0;          // when we last saw the real list
  let notifReconciling = false;
  // Fetch the notification list ourselves so the badge can be corrected without
  // the bell ever being opened. Debounced by notifsKnownAt at the call site.
  async function reconcileNotifs() {
    if (notifReconciling || session.meId == null) return;
    notifReconciling = true;
    try {
      const r = await apiCall('GET', `/api/front/v2/users/${session.meId}/notifications?limit=40`);
      if (r.ok && r.data && Array.isArray(r.data.notifications)) {
        const unread = r.data.notifications.filter(n => n && !n.isRead);
        hiddenNotifs = unread.filter(n => !notifKept(n)).length;
        notifsKnownAt = Date.now();
      }
    } catch (e) {}
    notifReconciling = false;
  }
  // The site only learns about a notification disappearing through its own
  // socket, which is why a second tab keeps the badge lit until it is
  // reloaded. It subscribes to `notificationDeleted#<me>`, so the same message
  // is handed to it here, carrying the ids this tab knows are gone.
  function notifsClearedElsewhere(count) {
    notifsReadElsewhere = Math.max(notifsReadElsewhere, Number(count) || lastNotifIds.length || 1);
    if (session.meId == null || !lastNotifIds.length) return;
    for (const id of lastNotifIds) {
      const frame = JSON.stringify({ push: { channel: `notificationDeleted#${session.meId}`,
        pub: { data: { additionalData: {}, id, notificationId: id, recordId: id } } } });
      for (const deliver of sockets) deliver(frame);
    }
    lastNotifIds = [];
  }

  // The site's own purchase promos (banners, modals, "limited offer" strips).
  function filterPromos(data) {
    if (!cfg.hidePromos || !data || typeof data !== 'object') return data;
    for (const k of ['activePromoCampaigns', 'promoCampaigns']) if (Array.isArray(data[k])) data[k] = [];
    if (data.promo && typeof data.promo === 'object') data.promo = { code: null, campaign: null, isUsedByUser: null, isActive: false };
    if (data.options && typeof data.options === 'object') filterPromos(data.options);
    if (typeof data.hasPromoExpired === 'boolean') data.hasPromoExpired = true;
    return data;
  }

  // ---------- names and friends, picked up in passing ----------
  // Several answers carry user objects. Collecting id → name from them saves
  // asking for each one, and the friendship records say who you are friends with.
  const knownNames = new Map();
  function harvestNames(v, depth) {
    if (!v || typeof v !== 'object' || depth > 4) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) harvestNames(x, depth + 1); return; }
    if (v.id != null && typeof v.username === 'string' && v.username) {
      const id = String(v.id);
      if (!knownNames.has(id)) {
        knownNames.set(id, v.username);
        post('names', [{ id, name: v.username, gone: !!v.isDeleted, blocked: !!v.isBlocked }]);
      }
    }
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (x && typeof x === 'object') harvestNames(x, depth + 1);
    }
  }
  // Say in the console what was taken out of a list and what was asked for, so
  // it is plain whether the filters are doing anything at all.
  const SAY = 'color:#7fd1ff;font-weight:700', PLAIN = 'color:inherit;font-weight:400';
  function logFilter(url, before, after) {
    try {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
      const a = allModels(before), b = allModels(after);
      const keep = new Set(b), gone = {};
      for (const m of a) if (!keep.has(m)) { const g = (m && m.gender) || '?'; gone[g] = (gone[g] || 0) + 1; }
      // kept for our own panel, where no console setting can hide it
      post('filterLog', { path, before: a.length, after: b.length, gone, at: Date.now() });
      if (!cfg.logFilters) return;
      // A line that says something was hidden goes out as a warning, because
      // Edge hides the "Info" level by default and greys the level picker out
      // while its message sidebar is open. The quiet ones stay at info.
      if (a.length === b.length) {
        console.info(`%c[SCE]%c ${path} — ${a.length} models, none hidden`, SAY, PLAIN);
      } else {
        console.warn(`[SCE] ${path} — ${a.length} → ${b.length}, hidden: ` +
          Object.entries(gone).map(([k, n]) => `${n} ${k}`).join(', '));
      }
    } catch (e) {}
  }
  function logAsk(url, tags) {
    try {
      post('filterLog', { path: String(url).split('?')[0].replace(/^https?:\/\/[^/]+/, ''), ask: tags.slice(), at: Date.now() });
      if (!cfg.logFilters) return;
      console.warn(`[SCE] asking ${String(url).split('?')[0].replace(/^https?:\/\/[^/]+/, '')} for ` +
        `${tags.join(' / ')} (ages ${cfg.minAge || 'any'}–${cfg.maxAge || 'any'})`);
    } catch (e) {}
  }

  // Some things the site tucks at a different depth from one answer to the next.
  function deepFind(root, key, depth) {
    if (!root || typeof root !== 'object' || depth < 0) return null;
    if (!Array.isArray(root) && root[key] && typeof root[key] === 'object') return root[key];
    for (const k of Object.keys(root)) {
      const v = root[k];
      if (v && typeof v === 'object') {
        const hit = deepFind(v, key, depth - 1);
        if (hit) return hit;
      }
    }
    return null;
  }

  // Every card the site draws already carries the address of the live stream
  // behind it, so a peek at a room costs no request of its own.
  const knownStreams = new Map();
  function noteStreams(list) {
    const fresh = [];
    for (const m of list) {
      if (!m || !m.isLive || typeof m.username !== 'string' || !m.username) continue;
      const src = typeof m.hlsPlaylist === 'string' ? m.hlsPlaylist : '';
      if (!src) continue;
      const key = m.username.toLowerCase();
      if (knownStreams.get(key) === src) continue;
      if (knownStreams.size > 900) knownStreams.clear();
      knownStreams.set(key, src);
      fresh.push({ name: key, hls: src });
    }
    if (fresh.length) post('streams', fresh);
  }
  function noteFriends(data) {
    if (!data || !Array.isArray(data.friendships) || session.meId == null) return;
    const me = String(session.meId);
    const ids = [];
    for (const f of data.friendships) {
      if (!f || f.isDeleted) continue;
      const other = String(f.inviterId) === me ? String(f.inviteeId) : String(f.inviterId);
      if (other && other !== me) ids.push({ id: other, status: String(f.status || '') });
    }
    if (ids.length) post('friends', ids);
  }

  // ---------- always the best picture ----------
  // The master playlist offers every size and the player picks one by itself,
  // which on a good line still means starting small. Leaving only the largest
  // variant in it takes the choice away.
  function bestVariantOnly(text) {
    if (typeof text !== 'string' || text.indexOf('#EXT-X-STREAM-INF') === -1) return text;
    const lines = text.split('\n');
    const head = [];
    const variants = [];
    let cur = null;
    for (const line of lines) {
      if (line.startsWith('#EXT-X-STREAM-INF')) {
        const res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
        const bw = /BANDWIDTH=(\d+)/.exec(line);
        cur = { score: res ? Number(res[1]) * Number(res[2]) : (bw ? Number(bw[1]) : 0), lines: [line] };
        variants.push(cur);
      } else if (cur) {
        cur.lines.push(line);
        if (line.trim() && !line.startsWith('#')) cur = null; // the URI closes the block
      } else head.push(line);
    }
    if (variants.length < 2) return text;
    let best = variants[0];
    for (const v of variants) if (v.score > best.score) best = v;
    return head.concat(best.lines).join('\n');
  }

  // ---------- notifications ----------
  // The list mixes what people did (a model invited you as a friend, made you a
  // knight, joined your fan club) with the site talking to itself. Only the
  // first kind is kept when the switch is on; every type seen is reported, so
  // the settings can list them.
  const PEOPLE_NOTIF = /friend|knight|fan|follow|subscri|gift|tip|message|birthday/i;
  const seenNotifTypes = new Set();
  // A notification that renders nothing: the site still counts it towards the
  // bell, so it lights for something you can never see or clear. Deleted ones,
  // typeless ones, and ones whose body/sender the site never filled.
  function notifEmpty(n) {
    if (!n || typeof n !== 'object') return true;
    if (n.isDeleted) return true;
    if (!n.type) return true;
    const hasBody = (Array.isArray(n.payload) ? n.payload.length : n.payload && typeof n.payload === 'object' && Object.keys(n.payload).length) ||
      n.recordId != null || (n.offlineTip && Object.keys(n.offlineTip).length);
    return !hasBody;
  }
  function notifKept(n) {
    if (notifEmpty(n)) return false;
    const type = String((n && n.type) || '');
    const blocked = cfg.blockedNotifTypes || [];
    if (blocked.includes(type)) return false;
    if (!cfg.onlyPeopleNotifications) return true;
    return PEOPLE_NOTIF.test(type);
  }
  let hiddenNotifs = 0; // how many the last list dropped, to keep the badge honest
  function filterNotifications(data) {
    if (!data || !Array.isArray(data.notifications)) return data;
    const fresh = [];
    for (const n of data.notifications) {
      const t = String((n && n.type) || '');
      if (t && !seenNotifTypes.has(t)) { seenNotifTypes.add(t); fresh.push(t); }
    }
    if (fresh.length) post('notifTypes', fresh);
    harvestNames(data.users, 1);
    noteFriends(data);
    lastNotifIds = data.notifications.filter(n => n && !n.isRead).map(n => n.id).filter(x => x != null).slice(0, 40);
    // empty/invalid ones are always dropped, even with no filter on, since they
    // show as a blank card and light the bell for nothing
    const anyFilter = cfg.onlyPeopleNotifications || (cfg.blockedNotifTypes || []).length;
    const keep = data.notifications.filter(notifKept);
    hiddenNotifs = data.notifications.filter(n => !notifKept(n) && !n.isRead).length;
    notifsKnownAt = Date.now();
    if (!anyFilter && hiddenNotifs === 0) return data; // nothing to change
    data.notifications = keep;
    if (Array.isArray(data.news) && cfg.onlyPeopleNotifications) data.news = []; // site announcements
    return data;
  }

  // ---------- the model lists the site shows you ----------
  // "Related" and "Featured" are its pick, in its order. With the switch on,
  // the people you know come first: friends, then favourites, then the rest in
  // the order the site sent them.
  // What you never want to see. The site tags each model with a gender/type
  // ("females", "males", "couples", "trans", "femaleMale" …) and an age; both
  // are matched here, so the grids, the related lists and the finder agree.
  const seenGenders = new Set();
  // The home page answers with `models`; the hub answers with `blocks`, each
  // holding its own `models`. Both are walked here so one rule covers the lot.
  function eachModelList(data, fn) {
    if (!data || typeof data !== 'object') return data;
    let changed = false;
    const apply = obj => {
      if (!obj || !Array.isArray(obj.models)) return obj;
      const out = fn(obj.models);
      if (out === obj.models) return obj;
      changed = true;
      return Object.assign({}, obj, { models: out });
    };
    let next = apply(data);
    if (Array.isArray(data.blocks)) {
      const blocks = data.blocks.map(apply);
      if (blocks.some((b, i) => b !== data.blocks[i])) { changed = true; next = Object.assign({}, next, { blocks }); }
    }
    return changed ? next : data;
  }
  const allModels = data => {
    const out = [];
    if (data && Array.isArray(data.models)) out.push(...data.models);
    if (data && Array.isArray(data.blocks)) for (const b of data.blocks) if (b && Array.isArray(b.models)) out.push(...b.models);
    return out;
  };

  // Some list bodies now arrive with the whole body base64-encoded instead of
  // plain JSON — /models/{id}/related does, the main grid still does not.
  // Read either form and hand back a serialiser that writes the reply the same
  // way it came in, so the site decodes what we return exactly as it would its
  // own. UTF-8 is kept intact (usernames and topics carry emoji), which a bare
  // atob/btoa round trip would mangle.
  function b64ToStr(t) {
    const bin = atob(t.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function strToB64(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  // → { data, wrap } or null. wrap(obj) re-serialises obj in the body's form.
  function parseListText(text) {
    const t = (text || '').trim();
    if (!t) return null;
    if (t[0] === '{' || t[0] === '[') {
      try { return { data: JSON.parse(t), wrap: o => JSON.stringify(o) }; } catch (e) { return null; }
    }
    if (/^[A-Za-z0-9+/=\s]+$/.test(t)) {
      try { return { data: JSON.parse(b64ToStr(t)), wrap: o => strToB64(JSON.stringify(o)) }; } catch (e) { return null; }
    }
    return null;
  }

  function filterModels(data) {
    const everything = allModels(data);
    if (!everything.length) return data;
    const fresh = [];
    for (const m of everything) {
      const g = String((m && (m.gender || m.broadcastGender)) || '');
      if (g && !seenGenders.has(g)) { seenGenders.add(g); fresh.push(g); }
    }
    if (fresh.length) post('genders', fresh);
    const blocked = cfg.blockGenders || [];
    const min = Number(cfg.minAge) || 0, max = Number(cfg.maxAge) || 0;
    if (!blocked.length && !min && !max) return data;
    const ok = m => {
      if (!m) return false;
      for (const k of ['gender', 'broadcastGender']) {
        const v = String(m[k] || '');
        if (v && blocked.includes(v)) return false;
      }
      // No list the site serves carries an age, so the age ask rides on the
      // request instead (withAgeTags). Where one is given it is honoured.
      const age = Number(m.age) || 0;
      if (age) { if (min && age < min) return false; if (max && age > max) return false; }
      return true;
    };
    const out = eachModelList(data, list => {
      const keep = list.filter(ok);
      return keep.length === list.length ? list : keep;
    });
    // a row of the hub that lost everything should not stay as an empty strip
    if (out !== data && Array.isArray(out.blocks)) {
      const blocks = out.blocks.filter(b => !b || !Array.isArray(b.models) || b.models.length);
      if (blocks.length !== out.blocks.length) return Object.assign({}, out, { blocks });
    }
    return out;
  }

  let friendIds = new Set();
  function reorderModels(data) {
    if (!cfg.friendsFirst) return data;
    const rank = m => {
      const id = String((m && (m.id || m.modelId)) || '');
      if (friendIds.has(id)) return 0;
      if (m && m.isInFavorites) return 1;
      return 2;
    };
    return eachModelList(data, list => {
      if (list.length < 2) return list;
      const idx = new Map(list.map((m, i) => [m, i]));
      const sorted = list.slice().sort((a, b) => rank(a) - rank(b) || idx.get(a) - idx.get(b));
      for (let i = 0; i < sorted.length; i++) if (sorted[i] !== list[i]) return sorted;
      return list;
    });
  }

  // Room extensions (toy controls, games) come from a separate endpoint.
  function filterExtensions(data) {
    if (!data || !Array.isArray(data.extensions)) return data;
    const key = x => x.slug || x.id;
    post('extsSeen', data.extensions.filter(x => x && key(x)).map(x => ({
      slug: key(x), name: x.name || key(x), type: String(x.type || '').replace('EXTENSION_TYPE_', ''),
    })));
    const blocked = blockedExts();
    const all = !!cfg.blockAllExtensions;
    if (all || blocked.length) data.extensions = data.extensions.filter(x => !(all || blocked.includes(key(x))));
    return data;
  }

  function tipFromMessage(m) {
    if (!m || m.type !== 'tip' || !m.details) return null;
    const amount = Number(m.details.amount);
    if (!(amount > 0)) return null;
    const u = m.userData || {};
    return {
      id: String(m.id),
      modelId: String(m.modelId),
      amount,
      userId: u.id != null ? String(u.id) : '',
      username: m.details.isAnonymous ? '' : (u.username || ''),
      at: m.createdAt || '',
    };
  }

  function handleChatMessages(list) {
    const tips = [], chatters = [];
    for (const m of list) {
      const t = tipFromMessage(m);
      if (t) tips.push(t);
      const u = m && m.userData;
      if (u && u.id != null && u.username && !u.isModel && !u.isAdmin && !u.isSupport &&
          (m.type === 'text' || m.type === 'tip')) {
        chatters.push({ modelId: String(m.modelId), id: String(u.id), username: u.username, at: m.createdAt || '' });
      }
    }
    if (tips.length) post('tips', tips);
    if (chatters.length) post('chatters', chatters);
  }

  // Look (shallowly) for "my user object with a tokens field" in any API payload,
  // so balance changes are picked up wherever the site happens to return them.
  function scanBalance(v, depth) {
    if (!v || typeof v !== 'object' || depth < 0 || session.meId == null) return;
    if (Array.isArray(v)) return;
    if (typeof v.tokens === 'number' && v.id != null && String(v.id) === String(session.meId)) {
      post('balance', { tokens: v.tokens });
      return;
    }
    for (const k in v) {
      const c = v[k];
      if (c && typeof c === 'object') scanBalance(c, depth - 1);
    }
  }

  // Called for every JSON API response. `req` = { url, method, body }.
  function observe(req, data) {
    try {
      const url = req.url;
      if (R.initial.test(url)) {
        const d = (data && data.initialDynamic) || data || {};
        if (d.jwtToken && !session.auth) session.auth = d.jwtToken; // the site sends it bare in "authorization"
        if (d.csrfToken) {
          session.csrf = {
            csrfToken: d.csrfToken,
            csrfTimestamp: d.csrfTimestamp,
            csrfNotifyTimestamp: d.csrfNotifyTimestamp,
          };
        }
        const u = d.user;
        if (u && u.id != null) {
          setMe(u.id);
          post('me', {
            id: String(u.id),
            username: u.username || '',
            tokens: typeof u.tokens === 'number' ? u.tokens : null,
            locale: u.locale || '',
          });
        }
        return;
      }
      let m;
      if ((m = url.match(R.chat))) {
        if (data && Array.isArray(data.messages)) handleChatMessages(data.messages);
        return;
      }
      if ((m = url.match(R.cam))) {
        const u = data && data.user && data.user.user;
        post('model', { id: m[1], username: (u && u.username) || '' });
        // DRM noticed from here on belongs to this room. Another room starts
        // clean; the first keeps anything noticed before its data came in.
        if (roomId !== m[1]) { if (roomId) drm = null; roomUser = ''; }
        roomId = m[1];
        if (u && u.username) roomUser = u.username;
        if (drm && drm.on && roomUser) post('drmSeen', { username: roomUser });
        const cam = (data && data.cam) || {};
        post('room', {
          modelId: m[1],
          drm,
          // privateMode: "" when nothing is on; private / exclusive / p2p / spy otherwise. own: it is *my* show.
          // cam.show is the current or last show record: mode, createdAt, endedAt (null while running), details.rates
          streamName: String(cam.streamName || ''),
          // While a show of yours is running the site hands out a stream name of
          // your own, good until it expires. That is the private, the exclusive,
          // the group or the spy picture.
          userStreamName: String(cam.userStreamName || ''),
          userStreamUntil: Number(cam.userStreamNameExpiration) || 0,
          // What she is actually sending, when she broadcasts in VR: one wide
          // fish-eye picture with the two eyes packed side by side, and the
          // angles it covers. The feed's own name is built out of this.
          vr: (() => {
            const s = deepFind(data, 'vrCameraSettings', 5);
            const on = !!(u && u.isVr);
            if (!on && !s) return null;
            const num = (v, dflt) => { const n = Number(v); return Number.isFinite(n) ? n : dflt; };
            return {
              on,
              packing: String((s && s.stereoPacking) || 'LR').toUpperCase(),
              format: String((s && s.frameFormat) || 'FISHEYE').toUpperCase(),
              hAngle: num(s && s.horizontalAngle, 180),
              vAngle: num(s && s.verticalAngle, 180),
              tilt: num(s && s.verticalTilt, 0),
              centerY: num(s && s.fisheyeCenterY, 0),
              known: !!s,
            };
          })(),
          show: { mode: typeof cam.privateMode === 'string' ? cam.privateMode : '', own: !!cam.isOwnShow, status: cam.streamStatus || '',
            rec: cam.show && typeof cam.show === 'object' ? { id: cam.show.id, mode: cam.show.mode || '', createdAt: cam.show.createdAt || '', endedAt: cam.show.endedAt || null,
              type: cam.show.details && cam.show.details[cam.show.mode] && cam.show.details[cam.show.mode].type || '' } : null },
          rates: (() => { const r = (cam.show && cam.show.details && cam.show.details.rates) || (u || {}); const out = {};
            for (const k of ['privateRate', 'spyRate', 'p2pRate', 'p2pVoiceRate', 'groupRate', 'ticketRate']) if (typeof r[k] === 'number') out[k] = r[k]; return out; })(),
          // what the site tells about her private shows (the public cam call carries all of this)
          privates: u ? {
            doPrivate: !!u.doPrivate, doP2p: !!u.doP2p, doSpy: !!u.doSpy,
            privateMinDuration: u.privateMinDuration || 0, p2pMinDuration: u.p2pMinDuration || 0,          // minutes
            privateMinimum: u.privateMinimum || 0, p2pMinimum: u.p2pMinimum || 0, spyMinimum: u.spyMinimum || 0, p2pVoiceMinimum: u.p2pVoiceMinimum || 0, // tokens needed to start
            ratingPrivate: Number(u.ratingPrivate) || 0, ratingPrivateUsers: u.ratingPrivateUsers || 0,
            privateActivities: Array.isArray(u.privateActivities) ? u.privateActivities : [],
            exclusivePrivateActivities: Array.isArray(u.exclusivePrivateActivities) ? u.exclusivePrivateActivities : [],
            sellsPrivateRecordings: !!u.isStorePrivateRecordings, sellsPublicRecordings: !!u.isStorePublicRecordings, publicRecordingsRate: u.publicRecordingsRate || 0,
            groupShowAnnouncement: cam.groupShowAnnouncement && typeof cam.groupShowAnnouncement === 'object' ? { topic: cam.groupShowAnnouncement.topic || '', rate: cam.groupShowAnnouncement.rate || 0, startAt: cam.groupShowAnnouncement.startAt || '' } : null,
            groupShowUsersCount: cam.groupShowUsersCount || 0, hasGroupShowReservation: !!cam.hasGroupShowReservation,
            trialSpyAvailable: !!cam.trialSpySessionAvailable,
            lastShow: cam.show && typeof cam.show === 'object' ? { mode: cam.show.mode || '', createdAt: cam.show.createdAt || '', endedAt: cam.show.endedAt || null, endBy: cam.show.endBy || '',
              topic: (cam.show.details && cam.show.details.groupShow && cam.show.details.groupShow.topic) || '' } : null,
          } : null,
          goal: cam.goal || null,
          // Age. The site never carries an exact age in its lists and often not
          // here either — kendall_coxx comes back age 0, birthDate null, with no
          // hide toggle set, because she simply never entered a date. What it
          // does carry is the age band she is tagged under, the same public
          // handle the age chips use, so a range is shown even when the exact
          // year is absent. An exact age is shown only when the server sends one.
          age: (() => {
            const exact = Number(u && u.age) || 0;
            // age/birthDate sit on data.user.user (u); the age-band tag sits a
            // level up on data.user.tags, so look there first.
            const tagSrc = (data && data.user && Array.isArray(data.user.tags) && data.user.tags)
              || (u && Array.isArray(u.tags) && u.tags) || [];
            const tags = tagSrc.map(String);
            const slug = tags.find(t => /^age(Teen|Young|Milf|Mature|Old)$/.test(t)) || '';
            const band = AGE_TAGS.find(([t]) => t === slug);
            if (!exact && !band) return null;
            return { exact, band: slug, lo: band ? band[1] : 0, hi: band ? band[2] : 0, hidden: !!(u && u.isAgeHidden) };
          })(),
          topic: typeof cam.topic === 'string' ? cam.topic : '',
          kingThreshold: (cam.kingSettings && cam.kingSettings.becomeKingThreshold) || 0,
          king: cam.kingInfo ? { name: cam.kingInfo.kingUsername || '', amount: cam.kingInfo.kingAmount || 0, mine: cam.kingInfo.selfAmount || 0 } : null,
        });
        return;
      }
      if ((m = url.match(R.knights))) {
        if (data && Array.isArray(data.userIds)) post('room', { modelId: m[1], knights: data.userIds.map(String) });
        return;
      }
      if ((m = url.match(R.members))) {
        if (data) post('room', { modelId: m[1], audience: {
          members: Array.isArray(data.members) ? data.members.length : 0,
          guests: data.guests || 0, spies: data.spies || 0, invisibles: data.invisibles || 0,
          greens: data.greens || 0, golds: data.golds || 0, regulars: data.regulars || 0,
        }, viewers: (Array.isArray(data.members) ? data.members : []).filter(x => x && x.user).map(x => {
          const u = x.user, rk = u.userRanking || {};
          return {
            id: String(u.id), username: u.username || '',
            level: rk.level || 0, league: rk.league || '',
            status: u.isUltimate ? 'Ultimate' : u.isGreen ? 'Green' : u.isExGreen ? 'Ex-green' : u.isRegular ? 'Regular' : 'Grey',
            staff: u.isAdmin || u.isSupport ? 'Staff' : u.isModel ? 'Model' : u.isStudio ? 'Studio' : '',
            vr: !!u.hasVrDevice,
            fanTier: x.fanClubTier || '', fanMonths: x.fanClubNumberMonthsOfSubscribed || 0,
          };
        }) });
        return;
      }
      if ((m = url.match(R.tipMenu))) {
        if (data && Array.isArray(data.settings)) post('room', { modelId: m[1], tipMenu: data.settings
          .filter(x => x && x.activity && Number(x.price) > 0)
          .map(x => ({ activity: String(x.activity), price: Number(x.price), full: Number(x.fullPrice) || Number(x.price) })) });
        return;
      }
      if ((m = url.match(R.broadcast))) {
        const it = data && data.item, st = it && it.settings;
        if (it && st) post('room', { modelId: String(it.modelId), stream: {
          width: st.width || 0, height: st.height || 0, fps: st.fps || 0, bad: !!it.isBadStream, mobile: !!it.isMobile,
        } });
        return;
      }
      if ((m = url.match(R.conv))) {
        setMe(Number(m[1]));
        noteThread(data);
        post('conversation', { url, userId: m[1], peerId: m[2], data });
        return;
      }
      if ((m = url.match(R.lotteryEntry))) {
        const u = data && data.user;
        post('lotteryEntry', { lotteryId: m[1], entered: req.method === 'POST' || !!u,
          isWinner: !!(u && u.isWinner), claimed: !!(u && u.isClaimedPrize) });
        return;
      }
      if (R.lottery.test(url)) {
        if (data && data.id != null) post('lottery', data);
        return;
      }
      if (req.method === 'POST' && (m = url.match(R.tips))) {
        let amount = 0;
        try { amount = Number(JSON.parse(req.body).amount) || 0; } catch (e) {}
        if (amount > 0) post('tipSent', { amount, modelId: m[1] });
        scanBalance(data, 3);
        return;
      }
      scanBalance(data, 3);
    } catch (e) {}
  }

  // The grids have no age in their answers, but the site itself filters by age
  // tags, so the ask is put into the request instead — the same thing its own
  // age chips do, which keeps paging and counts honest.
  // The site's own age chips, with the spans its labels imply. They are the
  // only handle on age there is, so a span is a band, not an exact year.
  const AGE_TAGS = [['ageTeen', 18, 21], ['ageYoung', 22, 29], ['ageMilf', 30, 39], ['ageMature', 40, 49], ['ageOld', 50, 99]];
  // A band is asked for only when the whole of it is inside your range, so a
  // range ending at 30 does not drag in the milf band and everyone up to 39
  // with it. If nothing fits that way, the bands your range touches are used
  // instead, since some answer is better than none.
  const ageTags = () => {
    const min = Number(cfg.minAge) || 0, max = Number(cfg.maxAge) || 0;
    if (!min && !max) return null;
    const inside = AGE_TAGS.filter(([, lo, hi]) => (!min || lo >= min) && (!max || hi <= max));
    const touching = AGE_TAGS.filter(([, lo, hi]) => (!min || hi >= min) && (!max || lo <= max));
    const want = (inside.length ? inside : touching).map(([t]) => t);
    return want.length && want.length < AGE_TAGS.length ? want : null;
  };
  // Groups are AND-ed and their members OR-ed, so our band goes in as one
  // group of its own and leaves the user's own chips alone.
  function mergeAgeGroup(groups, want) {
    const kept = (Array.isArray(groups) ? groups : []).filter(g => Array.isArray(g) && g.length);
    if (kept.some(g => g.some(t => /^age/.test(String(t))))) return null; // the user picked ages himself
    return kept.concat([want]);
  }
  function withAgeTags(url) {
    const want = ageTags();
    if (!want) return url;
    try {
      const u = new URL(url, location.href);
      if (!/\/api\/front\/(?:v\d+\/)?models$/.test(u.pathname)) return url;
      let groups = [];
      try { groups = JSON.parse(u.searchParams.get('filterGroupTags') || '[]'); } catch (e) { groups = []; }
      const next = mergeAgeGroup(groups, want);
      if (!next) return url;
      u.searchParams.set('filterGroupTags', JSON.stringify(next));
      logAsk(url, want);
      return u.href;
    } catch (e) { return url; }
  }
  // The pager asks with a JSON body instead of a query, same field inside.
  function withAgeBody(body) {
    const want = ageTags();
    if (!want || typeof body !== 'string' || !body) return body;
    try {
      const o = JSON.parse(body);
      if (!o || typeof o !== 'object') return body;
      const next = mergeAgeGroup(o.filterGroupTags, want);
      if (!next) return body;
      o.filterGroupTags = next;
      logAsk('/api/front/models/get-list', want);
      return JSON.stringify(o);
    } catch (e) { return body; }
  }

  const sameOriginish = url => {
    try { return /(^|\.)stripchat\.com$/.test(new URL(url, location.href).hostname); }
    catch (e) { return false; }
  };

  // ---------- DRM (Encrypted Media Extensions) ----------
  // The player can now play a stream under DRM — ClearKey, Widevine, PlayReady
  // or FairPlay, with licences from drm.doppiocdn.com. The room data carries no
  // flag for it, so it is noticed where it actually happens: a key session
  // asking for or receiving a licence, or the video reporting encrypted media.
  // Those happen only on a protected stream. Asking the browser which key
  // systems it supports, which the player may do up front, does not count.
  let roomId = '', roomUser = '';
  let drm = null; // { on, keySystem, via } for the room in roomId
  let grantedKs = ''; // the key system the browser last granted the page
  const ksName = ks => {
    const s = String(ks || '');
    return /clearkey/i.test(s) ? 'ClearKey' : /widevine/i.test(s) ? 'Widevine' : /playready/i.test(s) ? 'PlayReady'
      : /fps|fairplay/i.test(s) ? 'FairPlay' : s;
  };
  function noteDrm(via, ks) {
    const keySystem = ksName(ks || grantedKs);
    // already known, and nothing new learned about which system it is
    if (drm && drm.on && (!keySystem || drm.keySystem === keySystem)) return;
    drm = { on: true, keySystem, via };
    if (roomId) post('room', { modelId: roomId, drm });
    if (roomUser) post('drmSeen', { username: roomUser });
    try { console.warn(`[SCE] DRM-protected stream${keySystem ? ' (' + keySystem + ')' : ''}${roomUser ? ' — ' + roomUser : ''}, noticed via ${via}`); } catch (e) {}
  }
  try {
    const rmksa = navigator.requestMediaKeySystemAccess;
    if (typeof rmksa === 'function') {
      navigator.requestMediaKeySystemAccess = function () {
        const p = rmksa.apply(this, arguments);
        // only remembers what was granted: a probe is not protection
        Promise.resolve(p).then(acc => { if (acc && acc.keySystem) grantedKs = acc.keySystem; }, () => {});
        return p;
      };
    }
  } catch (e) {}
  try {
    // carry the key system from the access, to its keys, to each session
    const KSA = window.MediaKeySystemAccess && MediaKeySystemAccess.prototype;
    const cmk = KSA && KSA.createMediaKeys;
    if (cmk) KSA.createMediaKeys = function () {
      const ks = this.keySystem;
      return cmk.apply(this, arguments).then(mk => { try { if (mk) mk.__sceKs = ks; } catch (e) {} return mk; });
    };
    const MK = window.MediaKeys && MediaKeys.prototype;
    const cs = MK && MK.createSession;
    if (cs) MK.createSession = function () {
      const s = cs.apply(this, arguments);
      try { if (s) s.__sceKs = this.__sceKs; } catch (e) {}
      return s;
    };
    const MS = window.MediaKeySession && MediaKeySession.prototype;
    for (const name of ['generateRequest', 'update']) {
      const fn = MS && MS[name];
      if (fn) MS[name] = function () {
        noteDrm(name === 'update' ? 'licence applied' : 'licence request', this.__sceKs);
        return fn.apply(this, arguments);
      };
    }
  } catch (e) {}
  // Encrypted media on a video. These events do not bubble, so they are taken
  // in the capture phase. The hover preview plays someone else's stream, so it
  // is left out; the VR feed is the same room, so it counts.
  try {
    const VIA = { encrypted: 'encrypted media', waitingforkey: 'waiting for a key', webkitneedkey: 'FairPlay key request' };
    for (const t of Object.keys(VIA)) window.addEventListener(t, ev => {
      const v = ev && ev.target;
      if (v && v.classList && v.classList.contains('sce-hoverfeed')) return;
      noteDrm(VIA[t]);
    }, true);
  } catch (e) {}

  // ---------- fetch ----------
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    let reqUrl = '', method = 'GET', body = null;
    try {
      reqUrl = typeof input === 'string' ? input : (input && input.url) || String(input);
      method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      body = init && typeof init.body === 'string' ? init.body : null;
      if (API_RE.test(reqUrl) && sameOriginish(reqUrl)) {
        const h = (init && init.headers) || (input && input.headers);
        const pick = name => {
          if (!h) return null;
          if (typeof h.get === 'function') return h.get(name);
          for (const k in h) if (k.toLowerCase() === name) return h[k];
          return null;
        };
        noteRequest(reqUrl, method, body, pick('front-version'), pick('authorization'));
      }
      if (trackingOff() && TRACK_RE.test(reqUrl)) {
        noteTracked();
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      }
    } catch (e) {}

    // the age ask travels with the request
    let callArgs = arguments;
    try {
      if (reqUrl && sameOriginish(reqUrl)) {
        if (method === 'GET' && typeof input === 'string') {
          const tagged = withAgeTags(reqUrl);
          if (tagged !== reqUrl) { reqUrl = tagged; callArgs = [tagged, init]; }
        } else if (method === 'POST' && body && R.modelPost.test(reqUrl)) {
          const next = withAgeBody(body);
          if (next !== body) { body = next; callArgs = [input, Object.assign({}, init, { body: next })]; }
        }
      }
    } catch (e) {}
    const res = await origFetch.apply(this, callArgs);

    try {
      const url = res.url || reqUrl;
      if (!sameOriginish(url) || !res.ok) return res;
      const ct = res.headers.get('content-type') || '';
      if (cfg.maxQuality && R.hlsMaster.test(url)) {
        const text = await res.clone().text();
        const out = bestVariantOnly(text);
        if (out === text) return res;
        const r2 = new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
        try { Object.defineProperty(r2, 'url', { value: res.url }); } catch (e) {}
        return r2;
      }
      if (!ct.includes('json')) return res;

      if (R.ext.test(url)) {
        const data = filterExtensions(await res.clone().json());
        const out = new Response(JSON.stringify(data), {
          status: res.status, statusText: res.statusText, headers: res.headers,
        });
        try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) {}
        return out;
      }
      if (!API_RE.test(url)) return res;

      if (R.chat.test(url) && method === 'GET' && cfg.spamFilter !== false) {
        const raw = await res.clone().json();
        observe({ url, method, body }, raw);              // counters see everything
        const out = new Response(JSON.stringify(filterChat(raw)), {
          status: res.status, statusText: res.statusText, headers: res.headers,
        });
        try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) {}
        return out;
      }
      if (R.modelList.test(url)) {
        const parsed = parseListText(await res.clone().text());
        if (!parsed || !parsed.data || typeof parsed.data !== 'object') return res;
        const raw = parsed.data;
        const everything = allModels(raw);
        harvestNames(everything, 1);
        noteStreams(everything);
        const data = reorderModels(filterModels(raw));
        logFilter(url, raw, data);
        if (data === raw) return res;
        const out = new Response(parsed.wrap(data), { status: res.status, statusText: res.statusText, headers: res.headers });
        try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) {}
        return out;
      }
      if (R.convList.test(url) || R.counters.test(url) || R.notifs.test(url) || R.promo.test(url)) {
        const raw = await res.clone().json();
        const data = R.convList.test(url) ? filterConversations(raw)
          : R.counters.test(url) ? filterCounters(raw)
          : R.notifs.test(url) ? filterNotifications(raw) : filterPromos(raw);

        const out = new Response(JSON.stringify(data), {
          status: res.status, statusText: res.statusText, headers: res.headers,
        });
        try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) {}
        return out;
      }
      if (R.apps.test(url)) {
        const data = filterApps(await res.clone().json());
        const out = new Response(JSON.stringify(data), {
          status: res.status, statusText: res.statusText, headers: res.headers,
        });
        try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) {}
        return out;
      }
      res.clone().json().then(d => observe({ url, method, body }, d)).catch(() => {});
    } catch (e) {}
    return res;
  };

  // ---------- XMLHttpRequest ----------
  const XP = XMLHttpRequest.prototype;
  const xOpen = XP.open, xSend = XP.send, xSetHeader = XP.setRequestHeader;
  const dText = Object.getOwnPropertyDescriptor(XP, 'responseText');
  const dResp = Object.getOwnPropertyDescriptor(XP, 'response');

  // Serve a filtered payload from the instance's own getters, so the site's
  // handlers see the patched data no matter when they were attached.
  function patchJsonXhr(xhr, transform) {
    // cache: undefined = not worked out yet, null = leave the reply alone,
    // { obj, text } = the filtered payload as an object and in the body's own
    // form (plain JSON, or base64 when that is how it arrived).
    let cache;
    const compute = () => {
      try {
        if (xhr.responseType === 'json') {
          const raw = dResp.get.call(xhr);
          if (!raw || typeof raw !== 'object') return null;
          const t = transform(raw);
          return t == null ? null : { obj: t, text: JSON.stringify(t) };
        }
        const parsed = parseListText(dText.get.call(xhr));
        if (!parsed || !parsed.data || typeof parsed.data !== 'object') return null;
        const t = transform(parsed.data);
        return t == null ? null : { obj: t, text: parsed.wrap(t) };
      } catch (e) { return null; }
    };
    const patched = () => {
      if (xhr.readyState !== 4) return null;
      if (cache === undefined) cache = compute();
      return cache;
    };
    const textual = () => xhr.responseType === '' || xhr.responseType === 'text';
    try {
      Object.defineProperty(xhr, 'responseText', {
        configurable: true,
        get() {
          const p = textual() ? patched() : null;
          return p ? p.text : dText.get.call(xhr);
        },
      });
      Object.defineProperty(xhr, 'response', {
        configurable: true,
        get() {
          const p = (textual() || xhr.responseType === 'json') ? patched() : null;
          if (!p) return dResp.get.call(xhr);
          return xhr.responseType === 'json' ? p.obj : p.text;
        },
      });
    } catch (e) {}
  }

  XP.open = function (method, url) {
    if (String(method || 'GET').toUpperCase() === 'GET' && sameOriginish(String(url))) {
      const tagged = withAgeTags(String(url));
      if (tagged !== String(url)) { url = tagged; arguments[1] = tagged; }
    }
    this.__sce = { method: String(method || 'GET').toUpperCase(), url: String(url), fv: null, auth: null };
    try {
      if (trackingOff() && TRACK_RE.test(String(url))) {
        noteTracked();
        const args = Array.prototype.slice.call(arguments);
        args[0] = 'GET'; args[1] = 'data:application/json,{}';
        this.__sce = null;
        return xOpen.apply(this, args);
      }
    } catch (e) {}
    return xOpen.apply(this, arguments);
  };
  XP.setRequestHeader = function (name, value) {
    try {
      if (this.__sce && String(name).toLowerCase() === 'front-version') this.__sce.fv = value;
      if (this.__sce && String(name).toLowerCase() === 'authorization') this.__sce.auth = value;
    } catch (e) {}
    return xSetHeader.apply(this, arguments);
  };
  XP.send = function (body) {
    const meta = this.__sce;
    try {
      if (meta && API_RE.test(meta.url) && sameOriginish(meta.url)) {
        const b = typeof body === 'string' ? body : null;
        noteRequest(meta.url, meta.method, b, meta.fv, meta.auth);
        if (b && meta.method === 'POST' && R.modelPost.test(meta.url)) {
          const next = withAgeBody(b);
          if (next !== b) { body = next; arguments[0] = next; }
        }
        if (R.apps.test(meta.url)) patchJsonXhr(this, raw => (Array.isArray(raw.apps) ? filterApps(raw) : null));
        else if (R.convList.test(meta.url)) patchJsonXhr(this, raw => (Array.isArray(raw.conversations) ? filterConversations(raw) : null));
        else if (R.counters.test(meta.url)) patchJsonXhr(this, filterCounters);
        else if (R.notifs.test(meta.url)) patchJsonXhr(this, raw => (Array.isArray(raw.notifications) ? filterNotifications(raw) : null));
        else if (R.promo.test(meta.url)) patchJsonXhr(this, filterPromos);
        else if (R.modelList.test(meta.url)) patchJsonXhr(this, raw => {
          if (!Array.isArray(raw.models) && !Array.isArray(raw.blocks)) return null;
          const everything = allModels(raw);
          harvestNames(everything, 1);
          noteStreams(everything);
          const d = reorderModels(filterModels(raw));
          logFilter(meta.url, raw, d);
          return d === raw ? null : d;
        });
        this.addEventListener('load', () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            if (R.apps.test(meta.url) || R.convList.test(meta.url) || R.counters.test(meta.url) || R.notifs.test(meta.url) || R.promo.test(meta.url)) return;
            let data;
            if (this.responseType === 'json') data = this.response;
            else if (this.responseType === '' || this.responseType === 'text') {
              const t = this.responseText;
              if (!t || (t.charCodeAt(0) !== 123 && t.charCodeAt(0) !== 91)) return;
              data = JSON.parse(t);
            } else return;
            observe({ url: this.responseURL || meta.url, method: meta.method, body: b }, data);
          } catch (e) {}
        });
      }
    } catch (e) {}
    return xSend.apply(this, arguments);
  };

  // ---------- sendBeacon (analytics) ----------
  try {
    const origBeacon = navigator.sendBeacon;
    if (origBeacon) {
      navigator.sendBeacon = function (url) {
        try { if (trackingOff() && TRACK_RE.test(String(url))) { noteTracked(); return true; } } catch (e) {}
        return origBeacon.apply(this, arguments);
      };
    }
  } catch (e) {}

  // ---------- WebSocket (Centrifugo pushes: live chat, lottery changes) ----------
  function onSocketMessage(ev) {
    if (typeof ev.data !== 'string' || ev.data.indexOf('"push"') === -1) return;
    for (const line of ev.data.split('\n')) {
      let d;
      try { d = JSON.parse(line); } catch (e) { continue; }
      const push = d && d.push;
      if (!push || typeof push.channel !== 'string') continue;
      const ch = push.channel;
      const data = push.pub && push.pub.data;
      if (!data) continue;
      try {
        if (ch.startsWith('newChatMessage@')) {
          const msg = data.message && data.message.type ? data.message : data;
          handleChatMessages([msg]);
        } else if (ch.startsWith('goalChanged@')) {
          // push shape not verified: accept only something that looks like the goal object
          const g = data.goal && typeof data.goal === 'object' ? data.goal : data;
          if (typeof g.goal === 'number' && typeof g.left === 'number') post('room', { modelId: ch.split('@')[1], goal: g });
        } else if (ch.startsWith('userJwtChanged#')) {
          // the account token rotates; take the new one if the push carries it
          const t = typeof data.jwtToken === 'string' ? data.jwtToken : typeof data.token === 'string' ? data.token : null;
          if (t) session.auth = t;
        } else if (ch.startsWith('newPrivateMessageReceived#')) {
          // a line written to you, not the bulk advertising
          const msg = (data.message && data.message.id != null) ? data.message : data;
          if (msg && msg.kind !== 'massMessage') {
            const u = msg.userData || msg.user || {};
            post('dm', { peerId: String(msg.senderId || u.id || ''), name: String(u.username || ''),
              body: String(msg.body || '').slice(0, 140), type: String(msg.type || 'text') });
          }
        } else if (ch.startsWith('newNotification#')) {
          const n = (data.notification && data.notification.type) ? data.notification : data;
          const u = n.userData || n.user || {};
          post('notif', { type: String(n.type || ''), name: String(u.username || ''), userId: String(u.id || n.userId || '') });
        } else if (ch.startsWith('lotteryChanged')) {
          post('lotteryChanged', null);
        } else if (/^(privateStarted|privateEnded|spyChanged|groupShow|showStarted|showEnded|privateShow)/.test(ch)) {
          // private / exclusive / spy / group show state. Shapes vary, so only
          // the primitive fields travel; the extension side reads what it finds.
          const flat = {};
          const take = (o, prefix) => { for (const k of Object.keys(o || {})) { const v = o[k]; if (v == null || typeof v === 'function') continue;
            if (typeof v === 'object') { if (!prefix && !Array.isArray(v)) take(v, k + '.'); } else flat[prefix + k] = v; } };
          take(data, '');
          post('showPush', { channel: ch, data: flat });
        } else if (session.meId != null && ch.endsWith('#' + session.meId) &&
                   /tokens|purchase/i.test(ch)) {
          // Shape of these pushes is not verified; only trust an explicit numeric balance.
          const t = typeof data.tokens === 'number' ? data.tokens
            : (data.user && typeof data.user.tokens === 'number' ? data.user.tokens : null);
          if (t != null) post('balance', { tokens: t });
        }
      } catch (e) {}
    }
  }

  // When you mark the inbox read, the site sends itself "conversation N was
  // read" over the socket, and its own handler ticks every message in that
  // conversation — including the ones you wrote, so they look like the model
  // has seen them. She has not; the next refresh from the server puts it back.
  // The echo tells this tab only what it just did, so it is dropped.
  let markedReadAt = 0;
  const isOwnReadEcho = push => {
    if (!push || typeof push.channel !== 'string' || !push.channel.startsWith('privateMessagesRead@')) return false;
    if (Date.now() - markedReadAt > 20000) return false;
    const me = session.meId == null ? null : String(session.meId);
    const m = push.channel.match(/^privateMessagesRead@(\d+)(?:#(\d+))?/);
    return !!m && (me == null || m[1] === me); // the channel for my own inbox
  };

  // Returns the frame text with the lines we hide removed: the same string when
  // nothing changed, or null when every line of the frame was dropped.
  const filtered = new WeakMap(); // event -> result (the filter is stateful: run once per frame)
  function filterFrame(ev) {
    if (filtered.has(ev)) return filtered.get(ev);
    let out = ev.data;
    try {
      // a new advert arriving: tell the extension its id so the drawn message
      // can be hidden. The frame itself is left alone — the site counts on it.
      if (cfg.hideMassInThread && typeof out === 'string' && out.indexOf('newMassMessageReceived#') !== -1) {
        for (const line of out.split('\n')) {
          if (line.indexOf('newMassMessageReceived#') === -1) continue;
          try {
            const d = JSON.parse(line);
            const msg = d && d.push && d.push.pub && d.push.pub.data && (d.push.pub.data.message || d.push.pub.data);
            if (msg && msg.id != null) post('massMsgs', [{ id: String(msg.id), body: String(msg.body || '').slice(0, 120) }]);
          } catch (e) {}
        }
      }
      const spamOn = cfg.spamFilter !== false && typeof out === 'string' && out.indexOf('newChatMessage@') !== -1;
      const readEcho = typeof out === 'string' && out.indexOf('privateMessagesRead@') !== -1 && Date.now() - markedReadAt <= 20000;
      if (spamOn || readEcho) {
        const keep = [];
        let dropped = 0, echoes = 0;
        for (const line of out.split('\n')) {
          let d = null;
          try { d = JSON.parse(line); } catch (e) {}
          const push = d && d.push;
          if (push && typeof push.channel === 'string' && push.channel.startsWith('newChatMessage@') && push.pub && push.pub.data) {
            const data = push.pub.data;
            const msg = data.message && data.message.type ? data.message : data;
            if (spamOn && isSpam(msg)) { dropped++; continue; }
          } else if (isOwnReadEcho(push)) { echoes++; continue; }
          keep.push(line);
        }
        if (dropped) noteSpam(dropped);
        if (dropped || echoes) out = keep.length ? keep.join('\n') : null;
      }
    } catch (e) { out = ev.data; }
    filtered.set(ev, out);
    return out;
  }

  const sockets = new Set(); // one "deliver(text)" function per live site socket
  // The site re-reads a room's apps when it is told they changed. Saying so
  // ourselves makes a new app/extension choice apply without reloading.
  function refreshApps(modelId) {
    if (!/^\d+$/.test(String(modelId))) return;
    const frame = JSON.stringify({ push: { channel: `modelAppUpdated@${modelId}`, pub: { data: { additionalData: {}, modelId: Number(modelId) } } } });
    for (const deliver of sockets) deliver(frame);
  }

  // Make the site's own message handlers receive the filtered frame.
  function guardSocket(ws) {
    const add = ws.addEventListener.bind(ws), remove = ws.removeEventListener.bind(ws);
    const wrapped = new WeakMap();
    const wrap = fn => {
      if (typeof fn !== 'function') return fn;
      let w = wrapped.get(fn);
      if (!w) {
        w = function (ev) {
          const data = filterFrame(ev);
          if (data === null) return undefined;
          if (data === ev.data) return fn.call(this, ev);
          return fn.call(this, new MessageEvent('message', { data, origin: ev.origin, lastEventId: ev.lastEventId }));
        };
        wrapped.set(fn, w);
      }
      return w;
    };
    ws.addEventListener = (type, fn, opts) => add(type, type === 'message' ? wrap(fn) : fn, opts);
    ws.removeEventListener = (type, fn, opts) => remove(type, type === 'message' ? wrap(fn) : fn, opts);
    const listeners = new Set();
    const addWrapped = ws.addEventListener;
    ws.addEventListener = (type, fn, opts) => { if (type === 'message' && typeof fn === 'function') listeners.add(fn); return addWrapped(type, fn, opts); };
    // hand a locally made frame to the site's handlers (used to make it re-read room apps)
    sockets.add(text => {
      const ev = new MessageEvent('message', { data: text });
      filtered.set(ev, text);
      if (user) { try { user.call(ws, ev); } catch (e) {} }
      for (const fn of listeners) { try { fn.call(ws, ev); } catch (e) {} }
    });
    let user = null, current = null;
    Object.defineProperty(ws, 'onmessage', {
      configurable: true,
      get() { return user; },
      set(fn) {
        if (current) remove('message', current);
        user = typeof fn === 'function' ? fn : null;
        current = user ? wrap(user) : null;
        if (current) add('message', current);
      },
    });
  }

  const OrigWS = window.WebSocket;
  if (OrigWS) {
    window.WebSocket = new Proxy(OrigWS, {
      construct(target, args) {
        const ws = new target(...args);
        try {
          if (/\/connection\/websocket/.test(String(args[0]))) {
            ws.addEventListener('message', onSocketMessage); // our observer sees the untouched frame
            guardSocket(ws);
          }
        } catch (e) {}
        return ws;
      },
    });
  }

  // ---------- commands from the extension script ----------
  const uniq = () => {
    let s = '';
    while (s.length < 16) s += Math.random().toString(36).slice(2);
    return s.slice(0, 16);
  };

  // The site tags every API call with its release version. Taken from the
  // site's own requests, else from the "release_version" comment in the page.
  function frontVersion() {
    if (session.frontVersion) return session.frontVersion;
    try {
      for (const n of document.body ? document.body.childNodes : []) {
        if (n.nodeType === 8) { const m = n.nodeValue.match(/release_version:\s*([\d.]+)/); if (m) return (session.frontVersion = m[1]); }
      }
    } catch (e) {}
    return null;
  }

  async function apiCall(method, path, extra) {
    const headers = { Accept: '*/*' };
    const fv = frontVersion();
    if (fv) headers['front-version'] = fv;
    if (session.auth) headers.authorization = session.auth;
    const opts = { method, credentials: 'include', headers };
    if (method !== 'GET') {
      if (!session.csrf) return { ok: false, status: 0, error: 'no csrf token yet (reload the page)' };
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(Object.assign({}, extra, session.csrf, { uniq: uniq() }));
    }
    try {
      const res = await origFetch.call(window, path, opts);
      let data = null;
      try { data = await res.json(); } catch (e) {}
      const error = !res.ok && data && typeof data === 'object' ? String(data.error || data.message || (data.errors && JSON.stringify(data.errors)) || '').slice(0, 120) : '';
      return { ok: res.ok, status: res.status, data, error: error || (res.ok ? '' : `HTTP ${res.status}`) };
    } catch (e) {
      return { ok: false, status: 0, error: 'network' };
    }
  }

  async function lotteryPoll() {
    const r = await apiCall('GET', '/api/front/v2/lottery');
    if (!r.ok || !r.data || r.data.id == null) return;
    post('lottery', r.data);
    if (session.meId != null) {
      const e = await apiCall('GET', `/api/front/v2/lottery/${r.data.id}/users/${session.meId}`);
      const u = e.ok && e.data && e.data.user;
      // 200 with a user: entered; any other definite answer (404, 403, 401 …): not entered yet.
      // Auto-enter waits for exactly this "not entered"; a network failure says nothing.
      if (e.status > 0) post('lotteryEntry', { lotteryId: String(r.data.id), entered: !!u, isWinner: !!(u && u.isWinner), claimed: !!(u && u.isClaimedPrize) });
    }
  }

  async function lotteryEnter(lotteryId) {
    if (session.meId == null) return post('lotteryResult', { action: 'enter', lotteryId, ok: false, error: 'no-user' });
    const r = await apiCall('POST', `/api/front/v2/lottery/${lotteryId}/users/${session.meId}`);
    const u = r.data && r.data.user;
    post('lotteryResult', { action: 'enter', lotteryId, ok: r.ok, status: r.status, error: r.error || '',
      isWinner: !!(u && u.isWinner), claimed: !!(u && u.isClaimedPrize) });
  }

  // Account language. The site redirects stripchat.com to the locale's subdomain
  // (it. → ita.) while the account locale is not "en", so the locale is changed
  // the same way the site's language menu does it.
  async function setLocale(locale) {
    if (session.meId == null || !/^[a-z]{2}$/.test(String(locale))) return post('localeResult', { ok: false, error: 'no-user' });
    const r = await apiCall('POST', `/api/front/users/${session.meId}`, { locale: String(locale) });
    post('localeResult', { ok: r.ok, status: r.status, error: r.error || '', locale });
  }

  async function lotteryClaim(lotteryId) {
    if (session.meId == null) return post('lotteryResult', { action: 'claim', lotteryId, ok: false, error: 'no-user' });
    const r = await apiCall('PUT', `/api/front/v2/lottery/users/${session.meId}/prize`);
    if (r.ok) scanBalance(r.data, 3);
    post('lotteryResult', { action: 'claim', lotteryId, ok: r.ok, status: r.status, error: r.error || '' });
  }

  // ---------- inbox commands ----------
  const slim = c => ({
    peerId: String(c.counterpartId), unread: Number(c.unread) || 0, mass: isMass(c),
    at: (c.message && c.message.createdAt) || '', body: String((c.message && c.message.body) || '').slice(0, 80),
  });
  async function inboxScan(max) {
    if (session.meId == null) return post('inboxResult', { action: 'scan', ok: false, error: 'no-user' });
    const items = [];
    const cap = Math.min(Number(max) || 200, 600);
    for (let offset = 0; offset < cap; offset += 40) {
      const r = await apiCall('GET', `/api/front/v2/users/${session.meId}/conversations?offset=${offset}`);
      if (!r.ok || !r.data || !Array.isArray(r.data.conversations)) {
        if (!offset) return post('inboxResult', { action: 'scan', ok: false, status: r.status, error: r.error || 'no list' });
        break;
      }
      for (const c of r.data.conversations) items.push(slim(c));
      if (r.data.conversations.length < 40) break;
    }
    post('inboxResult', { action: 'scan', ok: true, items });
  }
  // The site's own "mark everything read" call; it clears the whole inbox.
  async function inboxMarkAll() {
    if (session.meId == null) return post('inboxResult', { action: 'markAll', ok: false, error: 'no-user' });
    const r = await apiCall('PATCH', `/api/front/users/${session.meId}/conversations/read`);
    if (r.ok) markedReadAt = Date.now();
    post('inboxResult', { action: 'markAll', ok: r.ok, status: r.status, error: r.error || '' });
  }
  // Reading one conversation, the way opening it in the messenger does.
  async function inboxOpen(peerId) {
    if (session.meId == null || !/^\d+$/.test(String(peerId))) return post('inboxResult', { action: 'open', peerId, ok: false, error: 'no-user' });
    markedReadAt = Date.now();
    const r = await apiCall('GET', `/api/front/v2/users/${session.meId}/conversations/${peerId}?limit=1`);
    post('inboxResult', { action: 'open', peerId: String(peerId), ok: r.ok, status: r.status, error: r.error || '' });
  }

  // Does this conversation hold anything but bulk adverts? One word either way
  // (hers or yours) makes it a real conversation.
  async function inboxHistory(peerId) {
    if (session.meId == null || !/^\d+$/.test(String(peerId))) return post('inboxResult', { action: 'history', peerId, ok: false, error: 'no-user' });
    markedReadAt = Date.now();
    const r = await apiCall('GET', `/api/front/v2/users/${session.meId}/conversations/${peerId}?limit=50`);
    const d = r.data || {};
    const msgs = Array.isArray(d.messages) ? d.messages
      : Array.isArray(d.conversation && d.conversation.messages) ? d.conversation.messages : [];
    const talk = msgs.some(m => m && m.kind && m.kind !== 'massMessage');
    // the conversation list has no names in it; the history does
    let name = '';
    const whose = m => (m && (m.userData || m.user || m.sender)) || null;
    for (const m of msgs) {
      const u = whose(m);
      if (u && u.username && String(m.senderId || u.id) === String(peerId)) { name = String(u.username); break; }
    }
    if (!name) for (const k of ['user', 'counterpart', 'peer']) {
      const u = d[k] && (d[k].user || d[k]);
      if (u && u.username) { name = String(u.username); break; }
    }
    post('inboxResult', { action: 'history', peerId: String(peerId), ok: r.ok, status: r.status, talk, name, count: msgs.length });
  }
  // Is she still broadcasting, and when was she last on? One call covers every
  // model in the list.
  async function inboxStatus(ids) {
    const list = (ids || []).map(String).filter(x => /^\d+$/.test(x)).slice(0, 200);
    if (!list.length) return post('inboxResult', { action: 'status', ok: false, error: 'no ids' });
    const r = await apiCall('GET', `/api/front/v1/broadcasts?modelIds=${list.join(',')}`);
    const items = (r.data && r.data.items) || {};
    const out = {};
    for (const [id, v] of Object.entries(items)) {
      if (!v || typeof v !== 'object') continue;
      out[id] = { live: !!v.isLive, status: String(v.status || ''), at: Number(v.statusChangedAt) || 0 };
    }
    post('inboxResult', { action: 'status', ok: r.ok, status: r.status, items: out });
  }

  // Removing a conversation. Nothing calls this on its own: the panel asks first.
  async function inboxDelete(peerId) {
    if (session.meId == null || !/^\d+$/.test(String(peerId))) return post('inboxResult', { action: 'delete', peerId, ok: false, error: 'no-user' });
    const r = await apiCall('DELETE', `/api/front/v2/users/${session.meId}/conversations/${peerId}`);
    post('inboxResult', { action: 'delete', peerId: String(peerId), ok: r.ok, status: r.status, error: r.error || '' });
  }

  // Knight moderation: the same calls the site makes after its confirm popup.
  async function moderate(action, modelId, userId) {
    if (!/^\d+$/.test(modelId) || !/^\d+$/.test(userId)) return;
    const path = `/api/front/users/${modelId}/bans/users/${userId}`;
    const r = action === 'mute' ? await apiCall('PUT', path, { type: 'mute' }) : await apiCall('DELETE', path);
    post('modResult', { action, modelId, userId, ok: r.ok, status: r.status, error: r.error || '' });
  }

  window.addEventListener('message', ev => {
    if (ev.source !== window || !ev.data || ev.data[TAG] !== 'ext') return;
    const { type, data } = ev.data;
    if (type === 'mute' || type === 'unmute') return void moderate(type, String(data.modelId), String(data.userId));
    if (type === 'refreshApps') return void refreshApps(data && data.modelId);
    if (type === 'setLocale') return void setLocale(data && data.locale);
    if (type === 'settings') cfg = data || {};
    else if (type === 'lotteryPoll') lotteryPoll();
    else if (type === 'lotteryEnter') lotteryEnter(String(data.lotteryId));
    else if (type === 'lotteryClaim') lotteryClaim(String(data.lotteryId));
    else if (type === 'inboxScan') inboxScan(data && data.max);
    else if (type === 'inboxMarkAll') inboxMarkAll();
    else if (type === 'inboxOpen') inboxOpen(data && data.peerId);
    else if (type === 'inboxHistory') inboxHistory(data && data.peerId);
    else if (type === 'inboxStatus') inboxStatus(data && data.ids);
    else if (type === 'inboxDelete') inboxDelete(data && data.peerId);
    else if (type === 'inboxAdsOnly') adsOnly = new Set((data && data.ids) || []);
    else if (type === 'notifsCleared') notifsClearedElsewhere(data && data.count);
    else if (type === 'friendIds') friendIds = new Set((data && data.ids) || []);
  });

  post('ready', null);
})();

})();

// ---------- src/store.js ----------
(() => {
// SC Enhancer — shared namespace, settings and the persistent token counter.
// Runs in the extension's isolated world. Everything here survives page reloads
// (chrome.storage.local) until the user clears it or "auto-clear on load" is on.
(() => {
  'use strict';
  const ext = globalThis.browser || globalThis.chrome;
  const SCE = (globalThis.SCE = { ext });

  // ---------- tiny event bus ----------
  const listeners = new Map();
  SCE.on = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
  };
  SCE.emit = (name, data) => {
    const set = listeners.get(name);
    if (set) for (const fn of set) { try { fn(data); } catch (e) { console.error('[SCE]', e); } }
  };

  // ---------- bridge to the page-world script ----------
  SCE.toPage = (type, data) => {
    try { window.postMessage({ __sce: 'ext', type, data }, location.origin); } catch (e) {}
  };

  // ---------- storage helpers ----------
  const get = async key => {
    try { return (await ext.storage.local.get(key))[key]; } catch (e) { return undefined; }
  };
  const set = async (key, value) => {
    try { await ext.storage.local.set({ [key]: value }); } catch (e) {}
  };
  SCE.storage = { get, set };

  // ---------- settings ----------
  SCE.DEFAULTS = {
    blockApps: true,
    blockedApps: ['welcome-bot', 'announcement-bot', 'tip-reaction-bot'],
    blockAllApps: false,         // hide every room app, known or not
    hideChatAppCards: true,      // "Choose your way to play" / "Control interactive sex toy" cards in chat
    hideChatToyLines: true,      // "Medium vibration 6s by …" lines
    hideChatGoalCards: false,    // goal progress cards
    hideChatMenuAnnounce: false, // "tip menu" announcement rows
    hideChatStreaks: true,       // tip streaks, achievements, level-ups, game cards
    hideLotteryBanner: false,    // giveaway banner under the chat
    blockedExtensions: [],       // room extensions (toy controls, games) by slug
    blockAllExtensions: false,
    blockTracking: true,         // answer the site's telemetry/analytics calls locally
    spamFilter: true,            // drop repeated chat messages
    spamScope: 'all',            // 'all' senders or only the 'model'
    spamWindowMin: 10,           // a line may reappear after this many minutes
    videoHud: true,              // stream health readout + controls on the player
    videoAutoRecover: true,      // nudge a frozen player back to the live edge, escalate to a stream restart
    videoReloadLastResort: true, // after ~75 s without data, reload the page
    videoFilter: { b: 100, c: 100, s: 100 }, // brightness / contrast / saturation, percent
    blur: false,                 // privacy mode: blur all pictures and video
    blurPeek: true,              // reveal what the pointer is over
    blurOnLeave: false,          // blur automatically whenever the window loses focus
    blurAmount: 24,
    favAlerts: true,             // say when a favorite goes live
    forceEnglish: true,         // leave language subdomains for the English site
    budgetUsd: 0,               // warn when spending since the counter started passes this (0 = off)
    knightSkipConfirm: true,     // press "Mute" on the site's confirm popup for you
    autoReload: true,
    counter: true,
    autoClearOnLoad: false,
    lotteryAutoClaim: true,
    lotteryAutoEnter: true,
    lotteryBackground: true,  // keep entering / claiming from the extension itself, with no Stripchat tab open
    mediaAutoLoad: true,
    hideMassMessages: true,   // keep bulk advertising out of the inbox list entirely
    hideMassOnlyTalk: true,   // …but keep anyone you have actually talked with
    hideMassInThread: false,  // and drop the adverts sitting inside a conversation
    markMassRead: false,      // and/or mark it read so it stops lighting the badge
    hidePromos: true,         // the site's own "Go Ultimate" and upsell banners
    hideWatermark: true,      // the Stripchat logo laid over the stream
    onlyPeopleNotifications: true, // bell: keep friendship / knight / fan, drop the site's own
    blockedNotifTypes: [],    // individual notification types switched off
    syncNotifsAcrossTabs: true,
    blockGenders: [],        // model types never to show (trans, males, couples …)
    minAge: 0, maxAge: 0,    // 0 = no limit on that end
    logFilters: true,        // say in the console what each list had taken out of it
    friendsFirst: true,      // friends, then favourites, at the top of every list
    hideRelated: false,      // the "Related" / "Featured" strips under the player
    maxQuality: true,        // leave only the largest size in the playlist
    ownPlayer: true,         // our controls on the room's own picture
    vrLookDefault: false,    // open a VR room already unwrapped
    vrTakeover: true,        // the room's VR button opens our own view, not the site's notice
    hoverPreview: true,      // a card plays its live stream while the pointer rests on it
    privateTimer: true,      // the counter on the player during a private show
    dmAlerts: true,          // say when someone writes to you, or invites you
    translate: false,        // translate what people write, on this computer
    translateTo: 'en',
    dockSide: 'right',
    showUsd: true,       // show money instead of token amounts in our own UI
    tokenUsd: 0.05,      // what one token is worth to the model (payout)
    tokenCostUsd: 0.10,  // what one token costs you (packages run €9.99 ≈ 86 tk … €1,999.99 ≈ 24,100 tk)
    tokenView: 'payout', // 'payout' (model side, $0.05) or 'cost' (what you pay)
    convertSite: true,   // also rewrite token amounts in the site's own pages
    shares: {},          // modelId -> { name, studio, pct }: the local list of performers and what they keep of the payout
    showShares: true,    // show that cut next to amounts on the site and in our UI
  };

  // ---------- amount formatting ----------
  const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
  SCE.fmt = {
    tk: n => `${nf.format(n)} tk`,
    rate: () => (SCE.settings.tokenView === 'cost' ? Number(SCE.settings.tokenCostUsd) || 0.10 : Number(SCE.settings.tokenUsd) || 0.05),
    usd: n => {
      const v = n * SCE.fmt.rate();
      return '$' + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },
    // primary / secondary representation of a token amount
    amt: n => (SCE.settings.showUsd ? SCE.fmt.usd(n) : SCE.fmt.tk(n)),
    alt: n => (SCE.settings.showUsd ? SCE.fmt.tk(n) : SCE.fmt.usd(n)),
    // plain dollars at a given per-token rate (payout side unless told otherwise)
    dollars: (n, rate) => '$' + (n * (rate == null ? Number(SCE.settings.tokenUsd) || 0.05 : rate))
      .toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    // what the performer herself keeps of n tokens: "$1.10" (studio model), or
    // null when she keeps the whole payout (independent) and there is nothing
    // separate to show
    cut: (n, modelId) => {
      const sh = SCE.share(modelId);
      return sh && sh.studio ? SCE.fmt.dollars(n * sh.pct / 100) : null;
    },
    // what she keeps, always: the payout for an independent model
    kept: (n, modelId) => SCE.fmt.cut(n, modelId) || SCE.fmt.dollars(n),
    // one performer's part of n tokens (split rooms)
    part: (n, pct) => SCE.fmt.dollars(n * pct / 100),
    // "$2.75 → $1.10" for a studio model, else the normal amount
    withCut: (n, modelId) => {
      const c = SCE.settings.showShares && SCE.fmt.cut(n, modelId);
      return c ? `${SCE.fmt.usd(n)} → ${c}` : SCE.fmt.usd(n);
    },
  };
  // What the performer keeps of the payout. The site has already taken its
  // part; an independent model keeps the rest (100 %), a studio model only the
  // share her studio leaves her (she tells you; typically 40–60 %). The local
  // list of performers (settings.shares) holds { name, studio, pct }.
  // Unknown models count as independent.
  // A room's payout can go to one person (independent: 100 %), to her and her
  // studio (studio: she keeps pct %), or to several performers who share one
  // account (split: a list of { name, pct }); whatever the parts leave is the
  // studio's / other's. Stored as { name, mode, parts }.
  // Entry shape: { name, mode: 'independent' | 'studio', pct (she keeps, studio
  // mode), people: [{ name, pct, on }] }. `people` are the others who share the
  // room; each takes her percent of the payout while switched on, and gives it
  // back to the account holder (the root) when switched off.
  const clampPct = v => Math.max(0, Math.min(100, Number(v) || 0));
  SCE.share = modelId => {
    const s = modelId != null && SCE.settings.shares && SCE.settings.shares[String(modelId)];
    if (!s) return { pct: 100, name: '', studio: false, tracked: false, mode: 'independent', parts: [], people: [], studioPct: 0, rootPct: 100 };
    const mode = s.mode === 'studio' ? 'studio' : 'independent';
    const toPerformers = mode === 'studio' ? (clampPct(s.pct) || 50) : 100;
    const people = (Array.isArray(s.people) ? s.people : []).map(p => ({ name: String(p.name || ''), pct: clampPct(p.pct), on: p.on !== false }));
    const others = people.filter(p => p.on && p.pct > 0);
    const rootPct = Math.max(0, toPerformers - others.reduce((a, p) => a + p.pct, 0));
    const parts = [{ name: s.name || '', pct: rootPct, root: true }].concat(others);
    return { pct: toPerformers, name: s.name || '', studio: toPerformers < 100, tracked: true, mode, parts, people, studioPct: 100 - toPerformers, rootPct, split: others.length > 0 };
  };
  // studio: true with a pct < 100 marks a studio model; false marks her independent.
  SCE.setShare = (modelId, name, pct, studio) => SCE.setShareEntry(modelId, { name: name || undefined, mode: studio ? 'studio' : 'independent', pct: studio ? clampPct(pct) || 50 : 100 });
  // merge fields into the entry ({ name, mode, pct, people })
  SCE.setShareEntry = (modelId, patch) => {
    const shares = Object.assign({}, SCE.settings.shares);
    const cur = shares[String(modelId)] || { name: '', mode: 'independent', pct: 100, people: [] };
    const next = Object.assign({}, cur, patch);
    if (!next.name) next.name = cur.name || '';
    next.people = (next.people || []).map(p => ({ name: String(p.name || ''), pct: clampPct(p.pct), on: p.on !== false }));
    shares[String(modelId)] = next;
    return SCE.setSetting('shares', shares);
  };
  SCE.forgetShare = modelId => {
    const shares = Object.assign({}, SCE.settings.shares);
    delete shares[String(modelId)];
    return SCE.setSetting('shares', shares);
  };
  SCE.settings = Object.assign({}, SCE.DEFAULTS);

  function mirrorSettings() {
    // The page-world script can't read extension storage, so it gets a copy.
    const s = SCE.settings;
    const pub = {
      blockApps: s.blockApps, blockedApps: s.blockedApps, blockAllApps: s.blockAllApps,
      blockedExtensions: s.blockedExtensions, blockAllExtensions: s.blockAllExtensions,
      blockTracking: s.blockTracking,
      spamFilter: s.spamFilter, spamScope: s.spamScope, spamWindowMin: s.spamWindowMin,
      hideMassMessages: s.hideMassMessages, hideMassOnlyTalk: s.hideMassOnlyTalk, hideMassInThread: s.hideMassInThread,
      onlyPeopleNotifications: s.onlyPeopleNotifications, blockedNotifTypes: s.blockedNotifTypes,
      hidePromos: s.hidePromos, maxQuality: s.maxQuality,
      blockGenders: s.blockGenders, minAge: s.minAge, maxAge: s.maxAge, friendsFirst: s.friendsFirst,
    };
    try { localStorage.setItem('sce:settings', JSON.stringify(pub)); } catch (e) {}
    SCE.toPage('settings', pub);
  }

  SCE.setSetting = async (key, value) => {
    SCE.settings[key] = value;
    mirrorSettings();
    await set('settings', SCE.settings);
    SCE.emit('settings', SCE.settings);
  };

  // ---------- token counter ----------
  const emptyCounter = keep => ({
    since: Date.now(),
    balance: keep ? keep.balance : null,
    balanceEstimated: keep ? !!keep.balanceEstimated : false,
    spentTips: 0,     // tips I sent (seen as successful tip requests)
    spentShows: 0,    // balance drops while in a private / exclusive / spy show (per-minute charges)
    spentOther: 0,    // balance drops not explained by tips or shows (media, …)
    added: 0,         // balance increases (purchases, prizes, gifts)
    models: {},       // modelId -> { name, room, count, mine, tippers: {uid: {n, a}}, seen: [msgId],
                      //              showTokens, showSec, shows: [{type, start, end, tokens, rate}]      (shows with me)
                      //              away: {type, start, rate} | null, awaySec, awayEst, awaySpyEst,
                      //              privates: [{type, start, end, rate, est, spyEst}] }                  (her shows with others, estimated)
    show: null,       // the show I am in right now: { modelId, type, start, rate, tokens }
    log: [],          // recent events, newest first
  });
  SCE.counter = emptyCounter();

  const SEEN_MAX = 400, LOG_MAX = 60, TIPPERS_MAX = 150;

  function modelRec(c, id) {
    return c.models[id] || (c.models[id] = { name: SCE.modelNames[id] || '', room: 0, count: 0, mine: 0, tippers: {}, seen: [] });
  }
  function pushLog(c, entry) {
    c.log.unshift(Object.assign({ t: Date.now() }, entry));
    if (c.log.length > LOG_MAX) c.log.length = LOG_MAX;
  }

  // Mutations are queued and applied against the freshest stored copy, so two
  // tabs open at once don't overwrite each other's numbers.
  let queue = [], flushTimer = null, flushing = false;
  function mutate(fn) {
    queue.push(fn);
    if (!flushTimer) flushTimer = setTimeout(flush, 200);
  }
  async function flush() {
    flushTimer = null;
    if (flushing) { flushTimer = setTimeout(flush, 100); return; }
    flushing = true;
    const batch = queue; queue = [];
    try {
      const c = (await get('counter')) || SCE.counter || emptyCounter();
      for (const fn of batch) { try { fn(c); } catch (e) { console.error('[SCE]', e); } }
      SCE.counter = c;
      await set('counter', c);
      SCE.emit('counter', c);
    } finally { flushing = false; }
  }

  SCE.count = {
    // Authoritative balance reading from the site.
    balance(tokens, me) {
      if (!SCE.settings.counter || typeof tokens !== 'number') return;
      mutate(c => {
        if (typeof c.balance === 'number') {
          const delta = c.balance - tokens;
          if (delta > 0 && c.show) {
            // in a show: the drop is the per-minute charge
            c.spentShows = (c.spentShows || 0) + delta;
            c.show.tokens = (c.show.tokens || 0) + delta;
            const m = modelRec(c, c.show.modelId);
            m.showTokens = (m.showTokens || 0) + delta;
            pushLog(c, { kind: 'show', amount: delta, modelId: String(c.show.modelId), showType: c.show.type });
          } else if (delta > 0) { c.spentOther += delta; pushLog(c, { kind: 'other', amount: delta }); }
          else if (delta < 0) { c.added += -delta; pushLog(c, { kind: 'added', amount: -delta }); }
        }
        c.balance = tokens;
        c.balanceEstimated = false;
        if (me) c.me = me;
      });
    },
    // I sent a tip (the site's tip request succeeded).
    tipSent(amount, modelId) {
      if (!SCE.settings.counter || !(amount > 0)) return;
      mutate(c => {
        c.spentTips += amount;
        if (typeof c.balance === 'number') { c.balance = Math.max(0, c.balance - amount); c.balanceEstimated = true; }
        pushLog(c, { kind: 'tip', amount, modelId: String(modelId) });
      });
    },
    // Tip messages seen in a room's chat (anyone's, including mine).
    roomTips(tips, myId) {
      if (!SCE.settings.counter || !tips.length) return;
      mutate(c => {
        for (const t of tips) {
          let m = c.models[t.modelId] || { seen: [] };
          // chat history replays older tips: only count what happened since the counter started
          const at = Date.parse(t.at);
          if (at && at < c.since) continue;
          if (m.seen.includes(t.id)) continue;
          m = modelRec(c, t.modelId);
          m.seen.push(t.id);
          if (m.seen.length > SEEN_MAX) m.seen.splice(0, m.seen.length - SEEN_MAX);
          m.room += t.amount;
          m.count += 1;
          if (myId && t.userId === String(myId)) m.mine += t.amount;
          const key = t.username ? (t.userId || t.username) : 'anon';
          const tp = m.tippers[key] || (m.tippers[key] = { n: t.username || 'Anonymous', a: 0 });
          tp.a += t.amount;
          const keys = Object.keys(m.tippers);
          if (keys.length > TIPPERS_MAX) {
            keys.sort((a, b) => m.tippers[a].a - m.tippers[b].a);
            for (const k of keys.slice(0, keys.length - TIPPERS_MAX)) delete m.tippers[k];
          }
        }
      });
    },
    modelName(id, name) {
      if (!name) return;
      const cur = SCE.counter.models[id];
      if (cur && cur.name === name) return;
      if (!cur) { SCE.modelNames[id] = name; return; }
      mutate(c => { if (c.models[id]) c.models[id].name = name; });
    },
    // A private / exclusive / p2p / spy show with me started (or its type changed).
    showStart(modelId, type, rate) {
      if (!SCE.settings.counter) return;
      mutate(c => {
        if (c.show && String(c.show.modelId) === String(modelId)) { c.show.type = type || c.show.type; if (rate) c.show.rate = rate; return; }
        if (c.show) endShow(c);
        c.show = { modelId: String(modelId), type: type || 'private', start: Date.now(), rate: rate || 0, tokens: 0 };
        pushLog(c, { kind: 'showStart', amount: 0, modelId: String(modelId), showType: c.show.type });
      });
    },
    showEnd(modelId) {
      mutate(c => { if (c.show && (!modelId || String(c.show.modelId) === String(modelId))) endShow(c); });
    },
    // The model went private / exclusive / cam2cam with someone else. Her
    // earnings from it are estimated: minutes × the room's rate, plus what
    // spies pay meanwhile (spies × spy rate, sampled by the ticker).
    awayStart(modelId, type, rate) {
      if (!SCE.settings.counter) return;
      mutate(c => {
        const m = modelRec(c, modelId);
        if (m.away) { m.away.type = type || m.away.type; if (rate) m.away.rate = rate; return; }
        m.away = { type: type || 'private', start: Date.now(), rate: rate || 0, spyEst: 0 };
        pushLog(c, { kind: 'awayStart', amount: 0, modelId: String(modelId), showType: m.away.type });
      });
    },
    awaySpy(modelId, tokens) { // spy income accrued since the last call (tokens)
      if (!(tokens > 0)) return;
      mutate(c => { const m = c.models[modelId]; if (m && m.away) m.away.spyEst = (m.away.spyEst || 0) + tokens; });
    },
    awayEnd(modelId) {
      mutate(c => {
        const m = c.models[modelId];
        if (!m || !m.away) return;
        const a = m.away;
        const sec = Math.max(0, Math.round((Date.now() - a.start) / 1000));
        const est = a.rate ? Math.ceil(sec / 60) * a.rate : 0;
        m.awaySec = (m.awaySec || 0) + sec;
        m.awayEst = (m.awayEst || 0) + est;
        m.awaySpyEst = (m.awaySpyEst || 0) + Math.round(a.spyEst || 0);
        m.privates = (m.privates || []).concat({ type: a.type, start: a.start, end: Date.now(), rate: a.rate, est, spyEst: Math.round(a.spyEst || 0) }).slice(-20);
        pushLog(c, { kind: 'awayEnd', amount: est + Math.round(a.spyEst || 0), modelId: String(modelId), showType: a.type, sec });
        m.away = null;
      });
    },
    clear() {
      queue = [];
      mutate(c => {
        const fresh = emptyCounter(c);
        for (const k of Object.keys(c)) delete c[k];
        Object.assign(c, fresh);
      });
    },
  };
  function endShow(c) {
    const s = c.show;
    if (!s) return;
    const m = modelRec(c, s.modelId);
    const sec = Math.max(0, Math.round((Date.now() - s.start) / 1000));
    m.showSec = (m.showSec || 0) + sec;
    m.showTokens = m.showTokens || 0;
    m.shows = (m.shows || []).concat({ type: s.type, start: s.start, end: Date.now(), tokens: s.tokens || 0, rate: s.rate || 0 }).slice(-10);
    pushLog(c, { kind: 'showEnd', amount: s.tokens || 0, modelId: String(s.modelId), showType: s.type, sec });
    c.show = null;
  }
  // seconds in the current show so far
  SCE.showElapsed = () => (SCE.counter.show ? Math.max(0, Math.round((Date.now() - SCE.counter.show.start) / 1000)) : 0);
  // her current show with someone else, with the running estimate
  SCE.away = modelId => {
    const m = SCE.counter.models[modelId];
    if (!m || !m.away) return null;
    const sec = Math.max(0, Math.round((Date.now() - m.away.start) / 1000));
    const est = m.away.rate ? Math.ceil(sec / 60) * m.away.rate : 0;
    return { type: m.away.type, rate: m.away.rate, sec, est, spyEst: Math.round(m.away.spyEst || 0) };
  };
  SCE.fmt.clock = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(s).padStart(2, '0'); };
  SCE.fmt.showName = t => ({ private: 'Private', exclusive: 'Exclusive private', p2p: 'Cam2cam', spy: 'Spy', group: 'Group show' })[t] || 'Show';
  // what the current show has cost: charges seen so far, or minutes × rate until the first charge lands
  SCE.showCost = () => {
    const s = SCE.counter.show;
    if (!s) return { tokens: 0, estimated: false };
    if (s.tokens > 0) return { tokens: s.tokens, estimated: false };
    return { tokens: s.rate ? Math.max(1, Math.ceil(SCE.showElapsed() / 60)) * s.rate : 0, estimated: true };
  };
  SCE.modelNames = {}; // names for models we haven't counted anything for yet

  // ---------- load ----------
  SCE.ready = (async () => {
    const [s, c, bg] = await Promise.all([get('settings'), get('counter'), get('bgLottery')]);
    if (s) Object.assign(SCE.settings, s);
    SCE.bgLottery = bg || null;
    // settings saved by earlier builds: giveaway auto-enter used to default to off
    if (!s || !(s.v >= 2)) { SCE.settings.lotteryAutoEnter = true; SCE.settings.v = 2; await set('settings', SCE.settings); }
    // v3–v5: shares entries moved from { pct } / { studio, pct } / { mode, parts } to { mode, pct, people }
    if (!(SCE.settings.v >= 5)) {
      for (const sh of Object.values(SCE.settings.shares || {})) {
        if (!sh || Array.isArray(sh.people)) continue;
        if (Array.isArray(sh.parts)) {
          const sum = sh.parts.reduce((a, p) => a + clampPct(p.pct), 0);
          sh.mode = sum < 100 && sh.mode !== 'split' ? 'studio' : (sum < 100 ? 'studio' : 'independent');
          sh.pct = sum < 100 ? sum : 100;
          sh.people = sh.parts.slice(1).map(p => ({ name: p.name || '', pct: clampPct(p.pct), on: true }));
          delete sh.parts;
        } else {
          const studio = sh.studio != null ? !!sh.studio : (sh.pct > 0 && sh.pct < 100);
          sh.mode = studio ? 'studio' : 'independent';
          sh.pct = studio ? clampPct(sh.pct) : 100;
          sh.people = [];
          delete sh.studio;
        }
      }
      SCE.settings.v = 5; await set('settings', SCE.settings);
    }
    mirrorSettings();
    if (c) SCE.counter = c;
    if (SCE.settings.autoClearOnLoad && window.top === window) SCE.count.clear();
  })();

  try {
    ext.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.counter && changes.counter.newValue && !flushing) {
        SCE.counter = changes.counter.newValue;
        SCE.emit('counter', SCE.counter);
      }
      if (changes.settings && changes.settings.newValue) {
        Object.assign(SCE.settings, changes.settings.newValue);
        mirrorSettings();
        SCE.emit('settings', SCE.settings);
      }
      if (changes.lottery && changes.lottery.newValue) SCE.emit('lotteryStore', changes.lottery.newValue);
      if (changes.notifsReadAt && changes.notifsReadAt.newValue) SCE.emit('notifsRead', changes.notifsReadAt.newValue);
      if (changes.bgLottery && changes.bgLottery.newValue) { SCE.bgLottery = changes.bgLottery.newValue; SCE.emit('lottery'); }
    });
  } catch (e) {}
})();

})();

// ---------- src/media.js ----------
(() => {
// SC Enhancer — DM conversation media catalog (data only; the gallery UI lives in ui.js).
// Collects every photo/video of a conversation, crawls older history on demand,
// and remembers the catalog per conversation in the page's localStorage (same
// keys as the old userscript, so previously crawled chats are still there).
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const state = {
    items: new Map(),     // key -> normalized media item
    userId: null,
    peerId: null,
    apiOrigin: location.origin,
    cursorPrivate: null,  // smallest private-message id seen
    cursorMass: null,     // smallest mass-message id seen
    loading: false,
    crawling: false,
    done: false,          // reached the first message
    pages: 0,
    note: '',
  };
  let stopRequested = false;
  const changed = () => SCE.emit('media', state);

  // ---------- normalization ----------
  function collectUrls(obj, out) {
    if (!obj || typeof obj !== 'object') return out;
    for (const k in obj) {
      const v = obj[k];
      if (typeof v === 'string' && /^https?:\/\//.test(v)) out.push({ key: k, url: v });
      else if (v && typeof v === 'object') collectUrls(v, out);
    }
    return out;
  }
  function pick(urls, wants) {
    for (const w of wants) {
      const hit = urls.find(u => u.key.toLowerCase().includes(w));
      if (hit) return hit.url;
    }
    return '';
  }
  function urlPath(u) {
    try { const x = new URL(u, location.href); return x.origin + x.pathname; }
    catch (e) { return String(u || '').split('?')[0]; }
  }
  // Models often resend the same file in a new message, so identity is the
  // media path (signed query stripped), not the message id.
  function sig(it) {
    const p = urlPath(it.stream || it.full || it.thumb || it.trailer || '');
    return p ? it.type + '|' + p : it.type + '|' + (it.duration || '') + '|' + (it.title || '');
  }
  function normVideo(v) {
    const thumb = v.coverUrl || (Array.isArray(v.coverUrls) && v.coverUrls[0]) ||
      v.microCoverUrl || v.fullCoverUrl || '';
    const trailer = v.trailerUrl || '';
    const stream = v.videoUrl || v.hlsUrl || v.mp4Url || v.url || '';
    return {
      type: 'video', thumb, trailer, stream, full: stream || trailer || thumb,
      isHls: /\.m3u8(\?|$)/i.test(stream), duration: v.duration || null,
      title: v.title || '', bought: !!(v.isBought || v.isPurchased),
    };
  }
  function normPhoto(p) {
    const thumb = p.urlPreview || p.urlThumb || p.urlThumbMicro || '';
    return {
      type: 'photo', thumb, trailer: '', stream: '', full: p.url || p.urlPreview || thumb,
      isHls: false, duration: null, title: '', bought: !!p.isBought,
    };
  }
  function extractItems(m) {
    const media = m.media;
    if (!media || !media.type) return [];
    const base = {
      msgId: m.id, createdAt: m.createdAt, access: media.accessMode, cost: media.cost,
      fromMe: !!m.senderId && String(m.senderId) === String(state.userId),
    };
    const msgBought = !!media.boughtAt;
    const parts = [];
    const add = (n, subId) => {
      const item = Object.assign({ key: `${m.id}:${subId}` }, base, n, { bought: n.bought || msgBought });
      item.sig = sig(item);
      parts.push(item);
    };
    if (media.type === 'mixed' && Array.isArray(media.mixed)) {
      media.mixed.forEach((s, i) => {
        const isVid = s.type === 'video' || s.videoUrl || s.trailerUrl || s.duration != null;
        add(isVid ? normVideo(s) : normPhoto(s), s.id || i);
      });
    } else if (media.type === 'video' && media.video) {
      add(normVideo(media.video), media.video.id || 'v');
    } else if (media.type === 'photo' && media.photo) {
      add(normPhoto(media.photo), media.photo.id || 'p');
    } else {
      const urls = collectUrls(media, []);
      if (urls.length) {
        add({
          type: media.type === 'video' ? 'video' : 'photo',
          thumb: pick(urls, ['preview', 'thumb', 'cover', 'micro']),
          trailer: '', stream: '', isHls: false, duration: null, title: '',
          full: pick(urls.filter(u => !/thumb|micro|preview|cover/i.test(u.key)), ['url', 'mp4', 'video', 'src']),
          bought: false,
        }, 'x');
      }
    }
    return parts;
  }

  // ---------- persistence ----------
  const cacheKey = () => `sc-media:${state.userId}:${state.peerId}`;
  let saveTimer;
  function saveCache() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        if (!state.userId || !state.peerId) return;
        localStorage.setItem(cacheKey(), JSON.stringify({
          v: 1, cursorPrivate: state.cursorPrivate, cursorMass: state.cursorMass,
          done: state.done, savedAt: Date.now(), items: [...state.items.values()],
        }));
      } catch (e) { /* quota — the catalog simply won't persist */ }
    }, 400);
  }
  function loadCache() {
    try {
      const p = JSON.parse(localStorage.getItem(cacheKey()));
      if (!p || !Array.isArray(p.items)) return;
      for (const it of p.items) {
        if (!it.type && it.kind) it.type = it.kind; // old userscript format
        if (!it.sig) it.sig = sig(it);
        if (!state.items.has(it.key)) state.items.set(it.key, it);
      }
      const min = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));
      state.cursorPrivate = min(state.cursorPrivate, p.cursorPrivate);
      state.cursorMass = min(state.cursorMass, p.cursorMass);
      state.done = !!p.done;
    } catch (e) {}
  }

  function reset(keepIds) {
    state.items.clear();
    state.cursorPrivate = state.cursorMass = null;
    state.done = false; state.pages = 0; state.note = '';
    if (!keepIds) state.userId = state.peerId = null;
  }

  function setConversation(userId, peerId, url) {
    const same = state.userId === userId && state.peerId === peerId;
    if (!same) {
      stopRequested = true; // abort a crawl of the previous conversation
      reset(false);
      state.userId = userId; state.peerId = peerId;
      loadCache();
    }
    try { state.apiOrigin = new URL(url, location.href).origin; } catch (e) {}
  }

  function ingest(data) {
    if (!data || !Array.isArray(data.messages)) return 0;
    let added = 0;
    for (const m of data.messages) {
      if (m.kind === 'massMessage') state.cursorMass = state.cursorMass == null ? m.id : Math.min(state.cursorMass, m.id);
      else state.cursorPrivate = state.cursorPrivate == null ? m.id : Math.min(state.cursorPrivate, m.id);
      for (const it of extractItems(m)) {
        if (!state.items.has(it.key)) { state.items.set(it.key, it); added++; }
      }
    }
    if (added) saveCache();
    return added;
  }

  // ---------- crawling older history ----------
  // Returns new item count, or -1 on a retryable failure. "done" is only ever
  // set by a well-formed empty page, never by an error.
  async function loadPage() {
    if (state.loading || state.done || !state.userId || !state.peerId) return 0;
    state.loading = true; changed();
    const convo = cacheKey();
    const p = new URLSearchParams();
    if (state.cursorPrivate != null) p.set('beforeMessageId', state.cursorPrivate);
    if (state.cursorMass != null) p.set('beforeMassMessageId', state.cursorMass);
    p.set('uniq', Math.random().toString(36).slice(2, 12));
    const url = `${state.apiOrigin}/api/front/v2/users/${state.userId}/conversations/${state.peerId}?${p}`;
    const before = { p: state.cursorPrivate, m: state.cursorMass };
    try {
      const res = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
      if (convo !== cacheKey()) return 0; // conversation switched mid-request
      if (!res.ok) { state.note = `Server answered ${res.status}, backing off`; return -1; }
      const d = await res.json();
      if (!d || !Array.isArray(d.messages)) { state.note = 'Unexpected response, retrying'; return -1; }
      const added = ingest(d);
      state.pages++; state.note = '';
      const stuck = before.p === state.cursorPrivate && before.m === state.cursorMass;
      if (d.messages.length === 0 || stuck) { state.done = true; saveCache(); }
      return added;
    } catch (e) {
      state.note = 'Network error, retrying';
      return -1;
    } finally {
      state.loading = false; changed();
    }
  }

  async function loadAll() {
    if (state.crawling) return;
    state.crawling = true; stopRequested = false;
    let errors = 0, backoff = 800;
    try {
      while (!state.done && !stopRequested) {
        const r = await loadPage();
        if (r < 0) {
          if (++errors >= 8) { state.note = 'Paused after repeated errors. Press Load all to resume.'; break; }
          await sleep(backoff);
          backoff = Math.min(backoff * 2, 20000);
          continue;
        }
        errors = 0; backoff = 800;
        await sleep(220); // be gentle on the server
      }
    } finally {
      state.crawling = false; changed();
    }
  }

  SCE.media = {
    state,
    urlPath,
    onConversation({ url, userId, peerId, data }) {
      setConversation(String(userId), String(peerId), url);
      ingest(data);
      changed();
    },
    loadAll,
    resume() { state.done = false; state.note = ''; return loadAll(); },
    stop() { stopRequested = true; },
    forget() {
      try { localStorage.removeItem(cacheKey()); } catch (e) {}
      stopRequested = true;
      reset(true);
      changed();
    },
    // items for display: filtered, newest first, optionally de-duplicated
    list({ filter = 'all', dedupe = true } = {}) {
      let arr = [...state.items.values()];
      if (filter === 'trailer') arr = arr.filter(it => it.type === 'video' && !it.stream && it.trailer); // locked videos the site sent a trailer for
      else if (filter !== 'all') arr = arr.filter(it => it.type === filter);
      arr.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      if (!dedupe) return { items: arr, hidden: 0 };
      const seen = new Set(), out = [];
      for (const it of arr) {
        if (seen.has(it.sig)) continue;
        seen.add(it.sig); out.push(it);
      }
      return { items: out, hidden: arr.length - out.length };
    },
    downloadUrl(it) {
      return it.type === 'photo' ? (it.full || it.thumb || '') : (it.stream || it.trailer || '');
    },
    fileName(it) {
      const url = SCE.media.downloadUrl(it);
      let ext = (urlPath(url).match(/\.([a-z0-9]{2,4})$/i) || [])[1];
      if (!ext) ext = it.type === 'photo' ? 'jpg' : (it.isHls ? 'm3u8' : 'mp4');
      const stamp = (it.createdAt || '').slice(0, 19).replace(/[:T]/g, '-') || it.msgId || 'media';
      const t = (it.title || '').replace(/[^\w-]+/g, '_').slice(0, 40);
      return `sc_${it.type}_${stamp}${t ? '_' + t : ''}.${ext}`;
    },
  };
})();

})();

// ---------- src/browse.js ----------
(() => {
// SC Enhancer — model finder (data only). Pulls the live model list from the
// site's own listing endpoint and filters/sorts it locally, so filters can be
// combined freely (new only + country + price + name, …).
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // '' on the site itself; 'https://stripchat.com' when running as the extension's own tab
  const api = path => (SCE.site || '') + path;
  const GET = url => fetch(api(url), { credentials: 'include', headers: { Accept: 'application/json' } });
  const PAGE = 60;
  const MAX = 1000; // the site caps a listing at 1000 results

  const state = {
    category: 'girls',
    newOnly: false,
    tags: {},            // picker id -> chosen site tag ('' = any), sent to the server
    pickers: [],         // [{ id, label, options: [{ tag, label, live }] }] built from the site's tag list
    search: { query: '', results: [], loading: false, note: '' }, // site search, includes offline models
    models: new Map(),   // id -> model
    total: 0,            // models online in this category (site-reported)
    loading: false,
    loadedAt: 0,
    note: '',
  };
  let runId = 0;
  const changed = () => SCE.emit('browse', state);

  function slim(m) {
    return {
      id: m.id,
      username: m.username || (m.user && m.user.username) || '',
      thumb: m.previewUrlThumbSmall || m.previewUrlThumbBig || m.previewUrl || m.snapshotUrl || m.avatarUrl || '',
      avatar: m.avatarUrl || '',
      hls: m.hlsPlaylist || (m.streamName ? SCE.mouflon.masterUrl(m.streamName) : ''), // live preview source
      stream: m.streamName || '',
      country: m.country || '',
      status: m.status || '',
      viewers: m.viewersCount || 0,
      privateRate: m.privateRate || 0,
      spyRate: m.spyRate || 0,
      isNew: !!m.isNew,
      isHd: !!m.isHd,
      isVr: !!m.isVr,
      isMobile: !!m.isMobile,
      isLovense: !!m.isLovense,
      isFav: !!m.isInFavorites,
      doPrivate: !!m.doPrivate,
      topic: m.groupShowTopic || '',
      since: m.statusChangedAt || '',
    };
  }

  // newOnly asks the site for its "new models" tag, so the result is every new
  // model online, not just the new ones that happen to rank in the top 1000.
  async function load(category, newOnly) {
    const my = ++runId;
    if (category) state.category = category;
    if (newOnly != null) state.newOnly = !!newOnly;
    state.models.clear();
    state.loading = true; state.note = ''; state.total = 0;
    changed();
    try {
      for (let offset = 0; offset < MAX; offset += PAGE) {
        const q = new URLSearchParams({
          limit: PAGE, offset, primaryTag: state.category, sortBy: 'stripRanking',
          removeShows: 'false', userRole: 'user',
        });
        // one group per picker: groups are combined (Colombian AND age), while
        // several tags inside one group are alternatives (Teen OR Young)
        const groups = Object.values(state.tags)
          .map(v => (Array.isArray(v) ? v : [v]).filter(Boolean))
          .filter(g => g.length);
        if (state.newOnly) groups.push(['autoTagNew']);
        if (groups.length) {
          q.set('filterGroupTags', JSON.stringify(groups));
          q.set('parentTag', groups[0][0]);
        }
        const res = await GET(`/api/front/models?${q}`);
        if (my !== runId) return;
        if (!res.ok) { state.note = `Server answered ${res.status}. Showing what loaded.`; break; }
        const d = await res.json();
        if (my !== runId) return;
        const list = (d && d.models) || [];
        if (!state.sampleKeys && list[0]) state.sampleKeys = Object.keys(list[0]).slice(0, 80);
        for (const m of list) if (m && m.id != null) state.models.set(m.id, slim(m));
        state.total = d.totalCount || state.total;
        changed();
        if (list.length < PAGE) break;
        await sleep(150);
      }
      state.loadedAt = Date.now();
    } catch (e) {
      state.note = 'Network error. Showing what loaded.';
    } finally {
      if (my === runId) { state.loading = false; changed(); }
    }
  }

  const SORTS = {
    viewers: (a, b) => b.viewers - a.viewers,
    quiet: (a, b) => a.viewers - b.viewers,
    recent: (a, b) => String(b.since).localeCompare(String(a.since)),
    cheap: (a, b) => (a.privateRate || 1e9) - (b.privateRate || 1e9),
    name: (a, b) => a.username.localeCompare(b.username),
  };

  // f = { q, newOnly, favOnly, hd, mobile, lovense, status, country, maxRate, sort }
  function list(f) {
    const q = (f.q || '').trim().toLowerCase();
    let arr = [...state.models.values()].filter(m => {
      if (q && !m.username.toLowerCase().includes(q)) return false;
      if (f.favOnly && !m.isFav) return false;
      if (f.hd && !m.isHd) return false;
      if (f.lovense && !m.isLovense) return false;
      if (f.mobile === 'no' && m.isMobile) return false;
      if (f.mobile === 'only' && !m.isMobile) return false;
      if (f.status && f.status !== 'any' && m.status !== f.status) return false;
      if (f.country && m.country !== f.country) return false;
      if (f.maxRate && m.privateRate > f.maxRate) return false;
      return true;
    });
    arr.sort(SORTS[f.sort] || SORTS.viewers);
    return arr;
  }

  function countries() {
    const n = new Map();
    for (const m of state.models.values()) if (m.country) n.set(m.country, (n.get(m.country) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }

  // ---------- tag pickers (country/language, age, ethnicity, body, hair) ----------
  const PICKERS = [
    ['language', 'Country / language', /^tagLanguage/],
    ['age', 'Age', /^age/],
    ['ethnicity', 'Ethnicity', /^ethnicity/],
    ['bodyType', 'Body type', /^bodyType/],
    ['hairColor', 'Hair', /^hairColor/],
  ];
  const human = (tag, prefix) => tag.replace(prefix, '').replace(/([a-z])([A-Z])/g, '$1 $2') || tag;
  // the site's age buckets, youngest first; the listing carries no exact ages
  const AGE_ORDER = ['ageTeen', 'ageYoung', 'ageMilf', 'ageMature', 'ageOld'];
  const AGE_LABEL = { ageTeen: '18–19', ageYoung: '20s', ageMilf: '30s', ageMature: '40s', ageOld: '50+' };
  SCE.browseAgeLabel = t => AGE_LABEL[t] || human(t, /^age/);

  let tagsFor = '';
  async function loadTags() {
    if (tagsFor === state.category) return;
    const cat = state.category;
    try {
      const q = new URLSearchParams({ primaryTag: cat, withMixedTags: 'false', isTagBasedWl: 'false' });
      const res = await GET(`/api/front/models/liveTags?${q}`);
      if (!res.ok) return;
      const d = await res.json();
      const details = (d && d.liveTagDetails) || {};
      const ids = Object.keys(details).filter(k => !k.includes('-'));
      state.pickers = PICKERS.map(([id, label, re]) => ({
        id, label,
        options: ids.filter(k => re.test(k))
          .map(k => ({ tag: k, label: human(k, re), live: (details[k] && details[k].modelsLive) || 0 }))
          .filter(o => o.live > 0)
          .sort((a, b) => (id === 'language' ? b.live - a.live : id === 'age' ? AGE_ORDER.indexOf(a.tag) - AGE_ORDER.indexOf(b.tag) : 0)),
      })).filter(p => p.options.length);
      tagsFor = cat;
      changed();
    } catch (e) {}
  }

  function setTag(pickerId, tag) {
    state.tags[pickerId] = tag || '';
    return load();
  }
  // add/remove one alternative inside a picker (used for the age range)
  function toggleTag(pickerId, tag) {
    const cur = Array.isArray(state.tags[pickerId]) ? state.tags[pickerId].slice() : (state.tags[pickerId] ? [state.tags[pickerId]] : []);
    const i = cur.indexOf(tag);
    if (i >= 0) cur.splice(i, 1); else cur.push(tag);
    state.tags[pickerId] = cur;
    return load();
  }

  // ---------- site search (finds offline models too) ----------
  // The response shape is not pinned down by the HAR, so every object with a
  // username anywhere in it is taken as a model.
  function collectModels(v, out, depth) {
    if (!v || typeof v !== 'object' || depth > 6) return out;
    if (Array.isArray(v)) { for (const x of v) collectModels(x, out, depth + 1); return out; }
    if (typeof v.username === 'string' && v.id != null) { out.push(v); return out; }
    for (const k in v) collectModels(v[k], out, depth + 1);
    return out;
  }
  let searchRun = 0;
  async function search(query) {
    const my = ++searchRun;
    const q = String(query || '').trim();
    state.search = { query: q, results: [], loading: !!q, note: '' };
    changed();
    if (!q) return;
    try {
      const found = new Map();
      const p = new URLSearchParams({ query: q, limit: 60, primaryTag: state.category });
      const res = await GET(`/api/front/v5/models/search/group/all?${p}`);
      if (my !== searchRun) return;
      // the site also returns "related" models; keep the ones that carry the words typed
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const matches = m => { const u = String(m.username || '').toLowerCase(); return words.every(w => u.includes(w)); };
      if (res.ok) for (const m of collectModels(await res.json(), [], 0)) if (matches(m)) found.set(m.id, m);
      else state.search.note = `Search answered ${res.status}`;
      // exact username as well, in case the search index misses it
      if (/^[A-Za-z0-9_-]{3,}$/.test(q)) {
        const r2 = await GET(`/api/front/users/user-ids/${encodeURIComponent(q)}`);
        if (my !== searchRun) return;
        if (r2.ok) {
          const d = await r2.json();
          if (d && d.id != null && !found.has(d.id)) found.set(d.id, { id: d.id, username: q, isLive: false, status: 'off' });
        }
      }
      if (my !== searchRun) return;
      state.search.results = [...found.values()].map(m => {
        const online = !!(m.isLive || m.isOnline || (m.status && m.status !== 'off' && m.status !== 'idle'));
        // an offline room's last snapshot is often black; the avatar is the better picture
        const thumb = online ? (m.previewUrlThumbSmall || m.snapshotUrl || m.avatarUrl || '') : (m.avatarUrl || m.previewUrlThumbSmall || '');
        return Object.assign(slim(m), { online, thumb });
      });
    } catch (e) {
      if (my === searchRun) state.search.note = 'Search failed';
    } finally {
      if (my === searchRun) { state.search.loading = false; changed(); }
    }
  }

  // ---------- tip menu search ----------
  // Menus are fetched per model (the site has no cross-model search), a few at
  // a time, cached for the session. Filtering happens as they arrive.
  const menus = new Map();      // id -> [{ activity, price }] | null (none / failed)
  const menuQueue = [];
  let menuWorkers = 0, menuLoaded = 0;
  state.menuProgress = { done: 0, total: 0 };
  async function menuWorker() {
    menuWorkers++;
    try {
      while (menuQueue.length) {
        const id = menuQueue.shift();
        if (menus.has(id)) continue;
        try {
          const res = await GET(`/api/front/v2/models/${id}/tip-menu/settings`);
          const d = res.ok ? await res.json() : null;
          menus.set(id, d && Array.isArray(d.settings)
            ? d.settings.filter(x => x && x.activity).map(x => ({ activity: String(x.activity), price: Number(x.price) || 0 })) : null);
        } catch (e) { menus.set(id, null); }
        menuLoaded++;
        state.menuProgress.done = menuLoaded;
        if (menuLoaded % 5 === 0 || !menuQueue.length) changed();
        await sleep(120);
      }
    } finally { menuWorkers--; }
  }
  function wantMenus(ids) {
    let added = 0;
    for (const id of ids) if (!menus.has(id) && !menuQueue.includes(id)) { menuQueue.push(id); added++; }
    if (added) state.menuProgress.total += added;
    while (menuWorkers < 4 && menuQueue.length) menuWorker();
  }
  // returns the first menu line matching the words, or undefined while unknown, or null when none
  function menuMatch(id, q) {
    if (!menus.has(id)) return undefined;
    const list = menus.get(id);
    if (!list) return null;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = list.find(x => words.every(w => x.activity.toLowerCase().includes(w)));
    return hit || null;
  }

  SCE.browse = { state, load, list, countries, loadTags, setTag, toggleTag, search, wantMenus, menuMatch, menus };
})();

})();

// ---------- src/video.js ----------
(() => {
// SC Enhancer — video enhancer. Watches the main player and shows, like YouTube's
// "stats for nerds", whether the stream is actually alive: receiving data,
// buffering, stalled or frozen. Adds the controls the site's player lacks:
// jump to live, speed, picture-in-picture, screenshot and picture adjustments.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return;

  const V = (SCE.video = {
    el: null,          // the video element being watched
    stats: null,       // latest reading (see read())
    expanded: false,   // full stats table open
  });

  // ---------- network: media segments arriving ----------
  // Stream segments are plain HTTP downloads; the Performance timeline tells us
  // when each one landed and how big it was, which gives a real bitrate.
  const SEG_RE = /\.(m4s|ts|mp4|m4v|m4a|aac|cmfv|cmfa)(\?|$)|\/(media|edge)-hls\b|doppiocdn/i;
  const segs = []; // { t, bytes }
  let lastSegAt = 0;
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!SEG_RE.test(e.name) || /\.(jpe?g|png|webp|gif|css|js)(\?|$)/i.test(e.name)) continue;
        if (/\.m3u8(\?|$)/i.test(e.name)) continue; // playlists are not media
        const bytes = e.transferSize || e.encodedBodySize || 0;
        const t = performance.timeOrigin + e.responseEnd;
        segs.push({ t, bytes });
        lastSegAt = Math.max(lastSegAt, t);
      }
      const cut = Date.now() - 30000;
      while (segs.length && segs[0].t < cut) segs.shift();
    }).observe({ type: 'resource', buffered: false });
  } catch (e) {}

  // ---------- finding the player ----------
  function pick() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width < 240 || r.height < 135 || r.bottom < 0 || r.top > innerHeight) continue;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  }

  // ---------- reading the player ----------
  let prev = null; // previous tick: { t, time, frames, bufEnd }
  let frozenSince = 0, noDataSince = 0, lastProgressAt = 0, recoveredAt = 0, warnedDead = false;

  function read(v) {
    const now = Date.now();
    const time = v.currentTime;
    let bufEnd = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= time + 0.25 && v.buffered.end(i) >= time) bufEnd = v.buffered.end(i);
    }
    if (!bufEnd && v.buffered.length) bufEnd = v.buffered.end(v.buffered.length - 1);
    const liveEdge = v.seekable.length ? v.seekable.end(v.seekable.length - 1) : bufEnd;
    const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
    const frames = q ? q.totalVideoFrames : 0;

    let fps = 0, moving = true, bufGrew = false;
    if (prev) {
      const dt = (now - prev.t) / 1000;
      if (dt > 0) fps = Math.max(0, (frames - prev.frames) / dt);
      moving = Math.abs(time - prev.time) > 0.05;
      bufGrew = bufEnd > prev.bufEnd + 0.01;
    }
    prev = { t: now, time, frames, bufEnd };

    // data flow: either the buffer grew or a segment landed recently
    if (bufGrew || (lastSegAt && now - lastSegAt < 1500)) lastProgressAt = now;
    if (!lastProgressAt) lastProgressAt = now;
    const sinceData = (now - lastProgressAt) / 1000;
    noDataSince = sinceData > 4 ? (noDataSince || now) : 0;

    if (!v.paused && !moving) frozenSince = frozenSince || now; else frozenSince = 0;
    const frozenFor = frozenSince ? (now - frozenSince) / 1000 : 0;

    const recent = segs.filter(s => s.t > now - 10000);
    const bytes = recent.reduce((a, s) => a + s.bytes, 0);
    const kbps = recent.length && bytes ? Math.round((bytes * 8) / 10 / 1000) : 0;

    const hasMedia = v.readyState > 0 || v.buffered.length > 0;
    let state, tone;
    if (!hasMedia) { state = 'Connecting'; tone = 'warn'; }
    else if (v.paused) { state = 'Paused'; tone = 'idle'; }
    else if (frozenFor > 2 && sinceData > 4) { state = 'No data'; tone = 'bad'; }
    else if (frozenFor > 2) { state = 'Stalled'; tone = 'bad'; }
    else if (v.readyState < 3) { state = 'Buffering'; tone = 'warn'; }
    else if (sinceData > 6) { state = 'Playing from buffer'; tone = 'warn'; }
    else { state = 'Live'; tone = 'good'; }

    return {
      state, tone,
      width: v.videoWidth, height: v.videoHeight,
      fps: Math.round(fps),
      dropped: q ? q.droppedVideoFrames : 0,
      frames,
      buffer: Math.max(0, bufEnd - time),
      behind: Math.max(0, liveEdge - time),
      sinceData, frozenFor, kbps,
      segments: recent.length,
      rate: v.playbackRate,
      volume: v.muted ? 0 : Math.round(v.volume * 100),
      readyState: v.readyState, networkState: v.networkState,
    };
  }

  // ---------- actions ----------
  const liveEdgeOf = v => (v.seekable.length ? v.seekable.end(v.seekable.length - 1)
    : v.buffered.length ? v.buffered.end(v.buffered.length - 1) : v.currentTime);

  V.toLive = () => {
    const v = V.el; if (!v) return;
    try { v.currentTime = Math.max(0, liveEdgeOf(v) - 0.5); v.playbackRate = 1; v.play().catch(() => {}); } catch (e) {}
  };
  const SPEEDS = [1, 1.25, 1.5, 2, 0.5, 0.75];
  V.cycleSpeed = () => {
    const v = V.el; if (!v) return;
    const i = SPEEDS.indexOf(v.playbackRate);
    v.playbackRate = SPEEDS[(i + 1) % SPEEDS.length];
    tick();
  };
  V.pip = async () => {
    const v = V.el; if (!v) return;
    try {
      if (document.pictureInPictureElement) return void (await document.exitPictureInPicture());
      v.removeAttribute('disablepictureinpicture');
      await v.requestPictureInPicture();
    } catch (e) { SCE.toast('Picture-in-picture is not available for this player.', 'bad'); }
  };
  V.shot = () => {
    const v = V.el; if (!v || !v.videoWidth) return;
    try {
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      c.toBlob(blob => {
        if (!blob) return SCE.toast('This stream does not allow screenshots.', 'bad');
        const name = (SCE.modelNames[SCE.currentModelId] || 'stream').replace(/[^\w-]+/g, '_');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sc_${name}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        SCE.toast('Screenshot saved');
      }, 'image/png');
    } catch (e) { SCE.toast('This stream does not allow screenshots.', 'bad'); }
  };
  V.applyFilter = () => {
    const v = V.el; if (!v) return;
    const f = SCE.settings.videoFilter || {};
    const b = f.b || 100, c = f.c || 100, s = f.s || 100;
    v.style.filter = (b === 100 && c === 100 && s === 100) ? '' : `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
  };

  // ---------- recovery ----------
  // Escalating, so the page is never reloaded for a hiccup:
  //   level 0  (no data ≥ 8 s)   play() + jump to the live edge
  //   level 1  (≥ 16 s)          toggle the site's low-latency switch (re-opens the stream)
  //   level 2  (≥ 26 s)          re-pick "Auto" quality in the site's menu (new player session)
  //   level 3  (≥ 40 s)          fire the online / visibility events the site reconnects on
  //   level 4  (≥ 75 s)          reload the page (only if "reload as last resort" is on)
  let level = 0, levelAt = 0, deadSince = 0;
  const clickIf = sel => { const b = document.querySelector(sel); if (b) { b.click(); return true; } return false; };
  const RECOVERY = [
    { after: 8, name: 'nudging the player', run: v => { try { v.currentTime = Math.max(0, liveEdgeOf(v) - 0.5); v.play().catch(() => {}); } catch (e) {} } },
    { after: 16, name: 'reopening the stream', run: () => {
      const b = document.querySelector('.player-low-latency-button, .player-low-latency-toggler');
      if (b) { b.click(); setTimeout(() => b.click(), 1200); return true; }
      return false; } },
    { after: 26, name: 'restarting the player', run: () => {
      if (!clickIf('.player-resolution, button[title*="Quality" i]')) return false;
      setTimeout(() => { clickIf('.player-resolution-tooltip__auto-resolution button, .player-resolution-tooltip__auto-resolution') || clickIf('.player-resolution-tooltip__button--resolution'); }, 400);
      setTimeout(() => clickIf('.player-resolution'), 1400); // close the menu again
      return true; } },
    { after: 40, name: 'asking the site to reconnect', run: () => {
      try { window.dispatchEvent(new Event('offline')); setTimeout(() => window.dispatchEvent(new Event('online')), 300); } catch (e) {}
      try { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); } catch (e) {}
      return true; } },
    { after: 75, name: 'reloading the page', run: () => {
      if (!SCE.settings.videoReloadLastResort) return false;
      try { sessionStorage.setItem('sce:streamReload', String(Date.now())); } catch (e) {}
      location.reload(); return true; } },
  ];
  function recoverDead(v, st) {
    const now = Date.now();
    const dead = st.state === 'No data' || (st.state === 'Stalled' && st.frozenFor > 6);
    if (!dead) { if (deadSince && level > 0) SCE.toast('Stream is back.', 'good'); deadSince = 0; level = 0; return; }
    if (!deadSince) deadSince = now;
    const deadFor = (now - deadSince) / 1000;
    const step = RECOVERY[level];
    if (!step || deadFor < step.after || now - levelAt < 3000) return;
    levelAt = now;
    level++;
    let did = false;
    try { did = step.run(v) !== false; } catch (e) {}
    if (did && level > 1) SCE.toast(`Stream dead for ${Math.round(deadFor)} s, ${step.name}…`);
  }

  function recover(v, st) {
    if (!SCE.settings.videoAutoRecover) return;
    recoverDead(v, st);
    const now = Date.now();
    // frozen although there is media ahead: skip forward over the gap
    if (st.frozenFor > 5 && st.buffer > 1 && now - recoveredAt > 8000) {
      recoveredAt = now;
      try { v.currentTime = Math.max(v.currentTime + 0.3, liveEdgeOf(v) - 0.5); v.play().catch(() => {}); } catch (e) {}
      return;
    }
    // drifted far behind the live edge (after a long pause or a hiccup)
    if (!v.paused && st.behind > 20 && v.seekable.length && now - recoveredAt > 15000) {
      recoveredAt = now;
      V.toLive();
    }
    if (st.state === 'No data' && st.sinceData > 20 && !warnedDead) {
      warnedDead = true;
      SCE.toast('The stream stopped sending data. The model may be offline or the connection dropped.', 'bad');
    }
    if (st.state === 'Live') warnedDead = false;
  }

  // ---------- loop ----------
  function tick() {
    if (!SCE.settings.videoHud) {
      if (V.el) { V.el = null; V.stats = null; SCE.emit('video'); }
      return;
    }
    const v = pick();
    if (v !== V.el) {
      V.el = v; prev = null; frozenSince = noDataSince = 0; lastProgressAt = 0; warnedDead = false;
      deadSince = 0; level = 0; // a new player element: start the escalation over
      if (v) V.applyFilter();
    }
    if (!v) { if (V.stats) { V.stats = null; SCE.emit('video'); } return; }
    V.stats = read(v);
    recover(v, V.stats);
    SCE.emit('video');
  }

  SCE.ready.then(() => {
    setInterval(tick, 1000);
    SCE.on('settings', () => V.applyFilter());
  });
})();

})();

// ---------- vendor/hls.min.js ----------
!function t(e){var r,i;r=this,i=function(){"use strict";function r(t,e){var r=Object.keys(t);if(Object.getOwnPropertySymbols){var i=Object.getOwnPropertySymbols(t);e&&(i=i.filter((function(e){return Object.getOwnPropertyDescriptor(t,e).enumerable}))),r.push.apply(r,i)}return r}function i(t){for(var e=1;e<arguments.length;e++){var i=null!=arguments[e]?arguments[e]:{};e%2?r(Object(i),!0).forEach((function(e){var r,a,s;r=t,a=e,s=i[e],(a=n(a))in r?Object.defineProperty(r,a,{value:s,enumerable:!0,configurable:!0,writable:!0}):r[a]=s})):Object.getOwnPropertyDescriptors?Object.defineProperties(t,Object.getOwnPropertyDescriptors(i)):r(Object(i)).forEach((function(e){Object.defineProperty(t,e,Object.getOwnPropertyDescriptor(i,e))}))}return t}function n(t){var e=function(t,e){if("object"!=typeof t||!t)return t;var r=t[Symbol.toPrimitive];if(void 0!==r){var i=r.call(t,e||"default");if("object"!=typeof i)return i;throw new TypeError("@@toPrimitive must return a primitive value.")}return("string"===e?String:Number)(t)}(t,"string");return"symbol"==typeof e?e:String(e)}function a(t,e){for(var r=0;r<e.length;r++){var i=e[r];i.enumerable=i.enumerable||!1,i.configurable=!0,"value"in i&&(i.writable=!0),Object.defineProperty(t,n(i.key),i)}}function s(t,e,r){return e&&a(t.prototype,e),r&&a(t,r),Object.defineProperty(t,"prototype",{writable:!1}),t}function o(){return o=Object.assign?Object.assign.bind():function(t){for(var e=1;e<arguments.length;e++){var r=arguments[e];for(var i in r)Object.prototype.hasOwnProperty.call(r,i)&&(t[i]=r[i])}return t},o.apply(this,arguments)}function l(t,e){t.prototype=Object.create(e.prototype),t.prototype.constructor=t,h(t,e)}function u(t){return u=Object.setPrototypeOf?Object.getPrototypeOf.bind():function(t){return t.__proto__||Object.getPrototypeOf(t)},u(t)}function h(t,e){return h=Object.setPrototypeOf?Object.setPrototypeOf.bind():function(t,e){return t.__proto__=e,t},h(t,e)}function d(t,e,r){return d=function(){if("undefined"==typeof Reflect||!Reflect.construct)return!1;if(Reflect.construct.sham)return!1;if("function"==typeof Proxy)return!0;try{return Boolean.prototype.valueOf.call(Reflect.construct(Boolean,[],(function(){}))),!0}catch(t){return!1}}()?Reflect.construct.bind():function(t,e,r){var i=[null];i.push.apply(i,e);var n=new(Function.bind.apply(t,i));return r&&h(n,r.prototype),n},d.apply(null,arguments)}function c(t){var e="function"==typeof Map?new Map:void 0;return c=function(t){if(null===t||!function(t){try{return-1!==Function.toString.call(t).indexOf("[native code]")}catch(e){return"function"==typeof t}}(t))return t;if("function"!=typeof t)throw new TypeError("Super expression must either be null or a function");if(void 0!==e){if(e.has(t))return e.get(t);e.set(t,r)}function r(){return d(t,arguments,u(this).constructor)}return r.prototype=Object.create(t.prototype,{constructor:{value:r,enumerable:!1,writable:!0,configurable:!0}}),h(r,t)},c(t)}function f(t,e){(null==e||e>t.length)&&(e=t.length);for(var r=0,i=new Array(e);r<e;r++)i[r]=t[r];return i}function g(t,e){var r="undefined"!=typeof Symbol&&t[Symbol.iterator]||t["@@iterator"];if(r)return(r=r.call(t)).next.bind(r);if(Array.isArray(t)||(r=function(t,e){if(t){if("string"==typeof t)return f(t,e);var r=Object.prototype.toString.call(t).slice(8,-1);return"Object"===r&&t.constructor&&(r=t.constructor.name),"Map"===r||"Set"===r?Array.from(t):"Arguments"===r||/^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(r)?f(t,e):void 0}}(t))||e&&t&&"number"==typeof t.length){r&&(t=r);var i=0;return function(){return i>=t.length?{done:!0}:{done:!1,value:t[i++]}}}throw new TypeError("Invalid attempt to iterate non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.")}function v(t){return t&&t.__esModule&&Object.prototype.hasOwnProperty.call(t,"default")?t.default:t}var m={exports:{}};!function(t,e){var r,i,n,a,s;r=/^(?=((?:[a-zA-Z0-9+\-.]+:)?))\1(?=((?:\/\/[^\/?#]*)?))\2(?=((?:(?:[^?#\/]*\/)*[^;?#\/]*)?))\3((?:;[^?#]*)?)(\?[^#]*)?(#[^]*)?$/,i=/^(?=([^\/?#]*))\1([^]*)$/,n=/(?:\/|^)\.(?=\/)/g,a=/(?:\/|^)\.\.\/(?!\.\.\/)[^\/]*(?=\/)/g,s={buildAbsoluteURL:function(t,e,r){if(r=r||{},t=t.trim(),!(e=e.trim())){if(!r.alwaysNormalize)return t;var n=s.parseURL(t);if(!n)throw new Error("Error trying to parse base URL.");return n.path=s.normalizePath(n.path),s.buildURLFromParts(n)}var a=s.parseURL(e);if(!a)throw new Error("Error trying to parse relative URL.");if(a.scheme)return r.alwaysNormalize?(a.path=s.normalizePath(a.path),s.buildURLFromParts(a)):e;var o=s.parseURL(t);if(!o)throw new Error("Error trying to parse base URL.");if(!o.netLoc&&o.path&&"/"!==o.path[0]){var l=i.exec(o.path);o.netLoc=l[1],o.path=l[2]}o.netLoc&&!o.path&&(o.path="/");var u={scheme:o.scheme,netLoc:a.netLoc,path:null,params:a.params,query:a.query,fragment:a.fragment};if(!a.netLoc&&(u.netLoc=o.netLoc,"/"!==a.path[0]))if(a.path){var h=o.path,d=h.substring(0,h.lastIndexOf("/")+1)+a.path;u.path=s.normalizePath(d)}else u.path=o.path,a.params||(u.params=o.params,a.query||(u.query=o.query));return null===u.path&&(u.path=r.alwaysNormalize?s.normalizePath(a.path):a.path),s.buildURLFromParts(u)},parseURL:function(t){var e=r.exec(t);return e?{scheme:e[1]||"",netLoc:e[2]||"",path:e[3]||"",params:e[4]||"",query:e[5]||"",fragment:e[6]||""}:null},normalizePath:function(t){for(t=t.split("").reverse().join("").replace(n,"");t.length!==(t=t.replace(a,"")).length;);return t.split("").reverse().join("")},buildURLFromParts:function(t){return t.scheme+t.netLoc+t.path+t.params+t.query+t.fragment}},t.exports=s}(m);var p=m.exports,y=Number.isFinite||function(t){return"number"==typeof t&&isFinite(t)},E=Number.isSafeInteger||function(t){return"number"==typeof t&&Math.abs(t)<=T},T=Number.MAX_SAFE_INTEGER||9007199254740991,S=function(t){return t.MEDIA_ATTACHING="hlsMediaAttaching",t.MEDIA_ATTACHED="hlsMediaAttached",t.MEDIA_DETACHING="hlsMediaDetaching",t.MEDIA_DETACHED="hlsMediaDetached",t.BUFFER_RESET="hlsBufferReset",t.BUFFER_CODECS="hlsBufferCodecs",t.BUFFER_CREATED="hlsBufferCreated",t.BUFFER_APPENDING="hlsBufferAppending",t.BUFFER_APPENDED="hlsBufferAppended",t.BUFFER_EOS="hlsBufferEos",t.BUFFER_FLUSHING="hlsBufferFlushing",t.BUFFER_FLUSHED="hlsBufferFlushed",t.MANIFEST_LOADING="hlsManifestLoading",t.MANIFEST_LOADED="hlsManifestLoaded",t.MANIFEST_PARSED="hlsManifestParsed",t.LEVEL_SWITCHING="hlsLevelSwitching",t.LEVEL_SWITCHED="hlsLevelSwitched",t.LEVEL_LOADING="hlsLevelLoading",t.LEVEL_LOADED="hlsLevelLoaded",t.LEVEL_UPDATED="hlsLevelUpdated",t.LEVEL_PTS_UPDATED="hlsLevelPtsUpdated",t.LEVELS_UPDATED="hlsLevelsUpdated",t.AUDIO_TRACKS_UPDATED="hlsAudioTracksUpdated",t.AUDIO_TRACK_SWITCHING="hlsAudioTrackSwitching",t.AUDIO_TRACK_SWITCHED="hlsAudioTrackSwitched",t.AUDIO_TRACK_LOADING="hlsAudioTrackLoading",t.AUDIO_TRACK_LOADED="hlsAudioTrackLoaded",t.SUBTITLE_TRACKS_UPDATED="hlsSubtitleTracksUpdated",t.SUBTITLE_TRACKS_CLEARED="hlsSubtitleTracksCleared",t.SUBTITLE_TRACK_SWITCH="hlsSubtitleTrackSwitch",t.SUBTITLE_TRACK_LOADING="hlsSubtitleTrackLoading",t.SUBTITLE_TRACK_LOADED="hlsSubtitleTrackLoaded",t.SUBTITLE_FRAG_PROCESSED="hlsSubtitleFragProcessed",t.CUES_PARSED="hlsCuesParsed",t.NON_NATIVE_TEXT_TRACKS_FOUND="hlsNonNativeTextTracksFound",t.INIT_PTS_FOUND="hlsInitPtsFound",t.FRAG_LOADING="hlsFragLoading",t.FRAG_LOAD_EMERGENCY_ABORTED="hlsFragLoadEmergencyAborted",t.FRAG_LOADED="hlsFragLoaded",t.FRAG_DECRYPTED="hlsFragDecrypted",t.FRAG_PARSING_INIT_SEGMENT="hlsFragParsingInitSegment",t.FRAG_PARSING_USERDATA="hlsFragParsingUserdata",t.FRAG_PARSING_METADATA="hlsFragParsingMetadata",t.FRAG_PARSED="hlsFragParsed",t.FRAG_BUFFERED="hlsFragBuffered",t.FRAG_CHANGED="hlsFragChanged",t.FPS_DROP="hlsFpsDrop",t.FPS_DROP_LEVEL_CAPPING="hlsFpsDropLevelCapping",t.MAX_AUTO_LEVEL_UPDATED="hlsMaxAutoLevelUpdated",t.ERROR="hlsError",t.DESTROYING="hlsDestroying",t.KEY_LOADING="hlsKeyLoading",t.KEY_LOADED="hlsKeyLoaded",t.LIVE_BACK_BUFFER_REACHED="hlsLiveBackBufferReached",t.BACK_BUFFER_REACHED="hlsBackBufferReached",t.STEERING_MANIFEST_LOADED="hlsSteeringManifestLoaded",t}({}),L=function(t){return t.NETWORK_ERROR="networkError",t.MEDIA_ERROR="mediaError",t.KEY_SYSTEM_ERROR="keySystemError",t.MUX_ERROR="muxError",t.OTHER_ERROR="otherError",t}({}),A=function(t){return t.KEY_SYSTEM_NO_KEYS="keySystemNoKeys",t.KEY_SYSTEM_NO_ACCESS="keySystemNoAccess",t.KEY_SYSTEM_NO_SESSION="keySystemNoSession",t.KEY_SYSTEM_NO_CONFIGURED_LICENSE="keySystemNoConfiguredLicense",t.KEY_SYSTEM_LICENSE_REQUEST_FAILED="keySystemLicenseRequestFailed",t.KEY_SYSTEM_SERVER_CERTIFICATE_REQUEST_FAILED="keySystemServerCertificateRequestFailed",t.KEY_SYSTEM_SERVER_CERTIFICATE_UPDATE_FAILED="keySystemServerCertificateUpdateFailed",t.KEY_SYSTEM_SESSION_UPDATE_FAILED="keySystemSessionUpdateFailed",t.KEY_SYSTEM_STATUS_OUTPUT_RESTRICTED="keySystemStatusOutputRestricted",t.KEY_SYSTEM_STATUS_INTERNAL_ERROR="keySystemStatusInternalError",t.MANIFEST_LOAD_ERROR="manifestLoadError",t.MANIFEST_LOAD_TIMEOUT="manifestLoadTimeOut",t.MANIFEST_PARSING_ERROR="manifestParsingError",t.MANIFEST_INCOMPATIBLE_CODECS_ERROR="manifestIncompatibleCodecsError",t.LEVEL_EMPTY_ERROR="levelEmptyError",t.LEVEL_LOAD_ERROR="levelLoadError",t.LEVEL_LOAD_TIMEOUT="levelLoadTimeOut",t.LEVEL_PARSING_ERROR="levelParsingError",t.LEVEL_SWITCH_ERROR="levelSwitchError",t.AUDIO_TRACK_LOAD_ERROR="audioTrackLoadError",t.AUDIO_TRACK_LOAD_TIMEOUT="audioTrackLoadTimeOut",t.SUBTITLE_LOAD_ERROR="subtitleTrackLoadError",t.SUBTITLE_TRACK_LOAD_TIMEOUT="subtitleTrackLoadTimeOut",t.FRAG_LOAD_ERROR="fragLoadError",t.FRAG_LOAD_TIMEOUT="fragLoadTimeOut",t.FRAG_DECRYPT_ERROR="fragDecryptError",t.FRAG_PARSING_ERROR="fragParsingError",t.FRAG_GAP="fragGap",t.REMUX_ALLOC_ERROR="remuxAllocError",t.KEY_LOAD_ERROR="keyLoadError",t.KEY_LOAD_TIMEOUT="keyLoadTimeOut",t.BUFFER_ADD_CODEC_ERROR="bufferAddCodecError",t.BUFFER_INCOMPATIBLE_CODECS_ERROR="bufferIncompatibleCodecsError",t.BUFFER_APPEND_ERROR="bufferAppendError",t.BUFFER_APPENDING_ERROR="bufferAppendingError",t.BUFFER_STALLED_ERROR="bufferStalledError",t.BUFFER_FULL_ERROR="bufferFullError",t.BUFFER_SEEK_OVER_HOLE="bufferSeekOverHole",t.BUFFER_NUDGE_ON_STALL="bufferNudgeOnStall",t.INTERNAL_EXCEPTION="internalException",t.INTERNAL_ABORTED="aborted",t.UNKNOWN="unknown",t}({}),R=function(){},b={trace:R,debug:R,log:R,warn:R,info:R,error:R},k=b;function D(t){for(var e=arguments.length,r=new Array(e>1?e-1:0),i=1;i<e;i++)r[i-1]=arguments[i];r.forEach((function(e){k[e]=t[e]?t[e].bind(t):function(t){var e=self.console[t];return e?e.bind(self.console,"["+t+"] >"):R}(e)}))}function I(t,e){if("object"==typeof console&&!0===t||"object"==typeof t){D(t,"debug","log","info","warn","error");try{k.log('Debug logs enabled for "'+e+'" in hls.js version 1.5.17')}catch(t){k=b}}else k=b}var w=k,C=/^(\d+)x(\d+)$/,_=/(.+?)=(".*?"|.*?)(?:,|$)/g,x=function(){function t(e){"string"==typeof e&&(e=t.parseAttrList(e)),o(this,e)}var e=t.prototype;return e.decimalInteger=function(t){var e=parseInt(this[t],10);return e>Number.MAX_SAFE_INTEGER?1/0:e},e.hexadecimalInteger=function(t){if(this[t]){var e=(this[t]||"0x").slice(2);e=(1&e.length?"0":"")+e;for(var r=new Uint8Array(e.length/2),i=0;i<e.length/2;i++)r[i]=parseInt(e.slice(2*i,2*i+2),16);return r}return null},e.hexadecimalIntegerAsNumber=function(t){var e=parseInt(this[t],16);return e>Number.MAX_SAFE_INTEGER?1/0:e},e.decimalFloatingPoint=function(t){return parseFloat(this[t])},e.optionalFloat=function(t,e){var r=this[t];return r?parseFloat(r):e},e.enumeratedString=function(t){return this[t]},e.bool=function(t){return"YES"===this[t]},e.decimalResolution=function(t){var e=C.exec(this[t]);if(null!==e)return{width:parseInt(e[1],10),height:parseInt(e[2],10)}},t.parseAttrList=function(t){var e,r={};for(_.lastIndex=0;null!==(e=_.exec(t));){var i=e[2];0===i.indexOf('"')&&i.lastIndexOf('"')===i.length-1&&(i=i.slice(1,-1)),r[e[1].trim()]=i}return r},s(t,[{key:"clientAttrs",get:function(){return Object.keys(this).filter((function(t){return"X-"===t.substring(0,2)}))}}]),t}();function P(t){return"SCTE35-OUT"===t||"SCTE35-IN"===t}var F=function(){function t(t,e){if(this.attr=void 0,this._startDate=void 0,this._endDate=void 0,this._badValueForSameId=void 0,e){var r=e.attr;for(var i in r)if(Object.prototype.hasOwnProperty.call(t,i)&&t[i]!==r[i]){w.warn('DATERANGE tag attribute: "'+i+'" does not match for tags with ID: "'+t.ID+'"'),this._badValueForSameId=i;break}t=o(new x({}),r,t)}if(this.attr=t,this._startDate=new Date(t["START-DATE"]),"END-DATE"in this.attr){var n=new Date(this.attr["END-DATE"]);y(n.getTime())&&(this._endDate=n)}}return s(t,[{key:"id",get:function(){return this.attr.ID}},{key:"class",get:function(){return this.attr.CLASS}},{key:"startDate",get:function(){return this._startDate}},{key:"endDate",get:function(){if(this._endDate)return this._endDate;var t=this.duration;return null!==t?new Date(this._startDate.getTime()+1e3*t):null}},{key:"duration",get:function(){if("DURATION"in this.attr){var t=this.attr.decimalFloatingPoint("DURATION");if(y(t))return t}else if(this._endDate)return(this._endDate.getTime()-this._startDate.getTime())/1e3;return null}},{key:"plannedDuration",get:function(){return"PLANNED-DURATION"in this.attr?this.attr.decimalFloatingPoint("PLANNED-DURATION"):null}},{key:"endOnNext",get:function(){return this.attr.bool("END-ON-NEXT")}},{key:"isValid",get:function(){return!!this.id&&!this._badValueForSameId&&y(this.startDate.getTime())&&(null===this.duration||this.duration>=0)&&(!this.endOnNext||!!this.class)}}]),t}(),M=function(){this.aborted=!1,this.loaded=0,this.retry=0,this.total=0,this.chunkCount=0,this.bwEstimate=0,this.loading={start:0,first:0,end:0},this.parsing={start:0,end:0},this.buffering={start:0,first:0,end:0}},O="audio",N="video",U="audiovideo",B=function(){function t(t){var e;this._byteRange=null,this._url=null,this.baseurl=void 0,this.relurl=void 0,this.elementaryStreams=((e={})[O]=null,e[N]=null,e[U]=null,e),this.baseurl=t}return t.prototype.setByteRange=function(t,e){var r,i=t.split("@",2);r=1===i.length?(null==e?void 0:e.byteRangeEndOffset)||0:parseInt(i[1]),this._byteRange=[r,parseInt(i[0])+r]},s(t,[{key:"byteRange",get:function(){return this._byteRange?this._byteRange:[]}},{key:"byteRangeStartOffset",get:function(){return this.byteRange[0]}},{key:"byteRangeEndOffset",get:function(){return this.byteRange[1]}},{key:"url",get:function(){return!this._url&&this.baseurl&&this.relurl&&(this._url=p.buildAbsoluteURL(this.baseurl,this.relurl,{alwaysNormalize:!0})),this._url||""},set:function(t){this._url=t}}]),t}(),G=function(t){function e(e,r){var i;return(i=t.call(this,r)||this)._decryptdata=null,i.rawProgramDateTime=null,i.programDateTime=null,i.tagList=[],i.duration=0,i.sn=0,i.levelkeys=void 0,i.type=void 0,i.loader=null,i.keyLoader=null,i.level=-1,i.cc=0,i.startPTS=void 0,i.endPTS=void 0,i.startDTS=void 0,i.endDTS=void 0,i.start=0,i.deltaPTS=void 0,i.maxStartPTS=void 0,i.minEndPTS=void 0,i.stats=new M,i.data=void 0,i.bitrateTest=!1,i.title=null,i.initSegment=null,i.endList=void 0,i.gap=void 0,i.urlId=0,i.type=e,i}l(e,t);var r=e.prototype;return r.setKeyFormat=function(t){if(this.levelkeys){var e=this.levelkeys[t];e&&!this._decryptdata&&(this._decryptdata=e.getDecryptData(this.sn))}},r.abortRequests=function(){var t,e;null==(t=this.loader)||t.abort(),null==(e=this.keyLoader)||e.abort()},r.setElementaryStreamInfo=function(t,e,r,i,n,a){void 0===a&&(a=!1);var s=this.elementaryStreams,o=s[t];o?(o.startPTS=Math.min(o.startPTS,e),o.endPTS=Math.max(o.endPTS,r),o.startDTS=Math.min(o.startDTS,i),o.endDTS=Math.max(o.endDTS,n)):s[t]={startPTS:e,endPTS:r,startDTS:i,endDTS:n,partial:a}},r.clearElementaryStreamInfo=function(){var t=this.elementaryStreams;t[O]=null,t[N]=null,t[U]=null},s(e,[{key:"decryptdata",get:function(){if(!this.levelkeys&&!this._decryptdata)return null;if(!this._decryptdata&&this.levelkeys&&!this.levelkeys.NONE){var t=this.levelkeys.identity;if(t)this._decryptdata=t.getDecryptData(this.sn);else{var e=Object.keys(this.levelkeys);if(1===e.length)return this._decryptdata=this.levelkeys[e[0]].getDecryptData(this.sn)}}return this._decryptdata}},{key:"end",get:function(){return this.start+this.duration}},{key:"endProgramDateTime",get:function(){if(null===this.programDateTime)return null;if(!y(this.programDateTime))return null;var t=y(this.duration)?this.duration:0;return this.programDateTime+1e3*t}},{key:"encrypted",get:function(){var t;if(null!=(t=this._decryptdata)&&t.encrypted)return!0;if(this.levelkeys){var e=Object.keys(this.levelkeys),r=e.length;if(r>1||1===r&&this.levelkeys[e[0]].encrypted)return!0}return!1}}]),e}(B),K=function(t){function e(e,r,i,n,a){var s;(s=t.call(this,i)||this).fragOffset=0,s.duration=0,s.gap=!1,s.independent=!1,s.relurl=void 0,s.fragment=void 0,s.index=void 0,s.stats=new M,s.duration=e.decimalFloatingPoint("DURATION"),s.gap=e.bool("GAP"),s.independent=e.bool("INDEPENDENT"),s.relurl=e.enumeratedString("URI"),s.fragment=r,s.index=n;var o=e.enumeratedString("BYTERANGE");return o&&s.setByteRange(o,a),a&&(s.fragOffset=a.fragOffset+a.duration),s}return l(e,t),s(e,[{key:"start",get:function(){return this.fragment.start+this.fragOffset}},{key:"end",get:function(){return this.start+this.duration}},{key:"loaded",get:function(){var t=this.elementaryStreams;return!!(t.audio||t.video||t.audiovideo)}}]),e}(B),H=function(){function t(t){this.PTSKnown=!1,this.alignedSliding=!1,this.averagetargetduration=void 0,this.endCC=0,this.endSN=0,this.fragments=void 0,this.fragmentHint=void 0,this.partList=null,this.dateRanges=void 0,this.live=!0,this.ageHeader=0,this.advancedDateTime=void 0,this.updated=!0,this.advanced=!0,this.availabilityDelay=void 0,this.misses=0,this.startCC=0,this.startSN=0,this.startTimeOffset=null,this.targetduration=0,this.totalduration=0,this.type=null,this.url=void 0,this.m3u8="",this.version=null,this.canBlockReload=!1,this.canSkipUntil=0,this.canSkipDateRanges=!1,this.skippedSegments=0,this.recentlyRemovedDateranges=void 0,this.partHoldBack=0,this.holdBack=0,this.partTarget=0,this.preloadHint=void 0,this.renditionReports=void 0,this.tuneInGoal=0,this.deltaUpdateFailed=void 0,this.driftStartTime=0,this.driftEndTime=0,this.driftStart=0,this.driftEnd=0,this.encryptedFragments=void 0,this.playlistParsingError=null,this.variableList=null,this.hasVariableRefs=!1,this.fragments=[],this.encryptedFragments=[],this.dateRanges={},this.url=t}return t.prototype.reloaded=function(t){if(!t)return this.advanced=!0,void(this.updated=!0);var e=this.lastPartSn-t.lastPartSn,r=this.lastPartIndex-t.lastPartIndex;this.updated=this.endSN!==t.endSN||!!r||!!e||!this.live,this.advanced=this.endSN>t.endSN||e>0||0===e&&r>0,this.updated||this.advanced?this.misses=Math.floor(.6*t.misses):this.misses=t.misses+1,this.availabilityDelay=t.availabilityDelay},s(t,[{key:"hasProgramDateTime",get:function(){return!!this.fragments.length&&y(this.fragments[this.fragments.length-1].programDateTime)}},{key:"levelTargetDuration",get:function(){return this.averagetargetduration||this.targetduration||10}},{key:"drift",get:function(){var t=this.driftEndTime-this.driftStartTime;return t>0?1e3*(this.driftEnd-this.driftStart)/t:1}},{key:"edge",get:function(){return this.partEnd||this.fragmentEnd}},{key:"partEnd",get:function(){var t;return null!=(t=this.partList)&&t.length?this.partList[this.partList.length-1].end:this.fragmentEnd}},{key:"fragmentEnd",get:function(){var t;return null!=(t=this.fragments)&&t.length?this.fragments[this.fragments.length-1].end:0}},{key:"age",get:function(){return this.advancedDateTime?Math.max(Date.now()-this.advancedDateTime,0)/1e3:0}},{key:"lastPartIndex",get:function(){var t;return null!=(t=this.partList)&&t.length?this.partList[this.partList.length-1].index:-1}},{key:"lastPartSn",get:function(){var t;return null!=(t=this.partList)&&t.length?this.partList[this.partList.length-1].fragment.sn:this.endSN}}]),t}();function V(t){return Uint8Array.from(atob(t),(function(t){return t.charCodeAt(0)}))}function Y(t){var e,r,i=t.split(":"),n=null;if("data"===i[0]&&2===i.length){var a=i[1].split(";"),s=a[a.length-1].split(",");if(2===s.length){var o="base64"===s[0],l=s[1];o?(a.splice(-1,1),n=V(l)):(e=W(l).subarray(0,16),(r=new Uint8Array(16)).set(e,16-e.length),n=r)}}return n}function W(t){return Uint8Array.from(unescape(encodeURIComponent(t)),(function(t){return t.charCodeAt(0)}))}var j="undefined"!=typeof self?self:void 0,q={CLEARKEY:"org.w3.clearkey",FAIRPLAY:"com.apple.fps",PLAYREADY:"com.microsoft.playready",WIDEVINE:"com.widevine.alpha"},X="org.w3.clearkey",z="com.apple.streamingkeydelivery",Q="com.microsoft.playready",J="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed";function $(t){switch(t){case z:return q.FAIRPLAY;case Q:return q.PLAYREADY;case J:return q.WIDEVINE;case X:return q.CLEARKEY}}var Z="1077efecc0b24d02ace33c1e52e2fb4b",tt="e2719d58a985b3c9781ab030af78d30e",et="9a04f07998404286ab92e65be0885f95",rt="edef8ba979d64acea3c827dcd51d21ed";function it(t){return t===rt?q.WIDEVINE:t===et?q.PLAYREADY:t===Z||t===tt?q.CLEARKEY:void 0}function nt(t){switch(t){case q.FAIRPLAY:return z;case q.PLAYREADY:return Q;case q.WIDEVINE:return J;case q.CLEARKEY:return X}}function at(t){var e=t.drmSystems,r=t.widevineLicenseUrl,i=e?[q.FAIRPLAY,q.WIDEVINE,q.PLAYREADY,q.CLEARKEY].filter((function(t){return!!e[t]})):[];return!i[q.WIDEVINE]&&r&&i.push(q.WIDEVINE),i}var st,ot=null!=j&&null!=(st=j.navigator)&&st.requestMediaKeySystemAccess?self.navigator.requestMediaKeySystemAccess.bind(self.navigator):null;function lt(t,e,r){return Uint8Array.prototype.slice?t.slice(e,r):new Uint8Array(Array.prototype.slice.call(t,e,r))}var ut,ht=function(t,e){return e+10<=t.length&&73===t[e]&&68===t[e+1]&&51===t[e+2]&&t[e+3]<255&&t[e+4]<255&&t[e+6]<128&&t[e+7]<128&&t[e+8]<128&&t[e+9]<128},dt=function(t,e){return e+10<=t.length&&51===t[e]&&68===t[e+1]&&73===t[e+2]&&t[e+3]<255&&t[e+4]<255&&t[e+6]<128&&t[e+7]<128&&t[e+8]<128&&t[e+9]<128},ct=function(t,e){for(var r=e,i=0;ht(t,e);)i+=10,i+=ft(t,e+6),dt(t,e+10)&&(i+=10),e+=i;if(i>0)return t.subarray(r,r+i)},ft=function(t,e){var r=0;return r=(127&t[e])<<21,r|=(127&t[e+1])<<14,r|=(127&t[e+2])<<7,r|=127&t[e+3]},gt=function(t,e){return ht(t,e)&&ft(t,e+6)+10<=t.length-e},vt=function(t){for(var e=yt(t),r=0;r<e.length;r++){var i=e[r];if(mt(i))return At(i)}},mt=function(t){return t&&"PRIV"===t.key&&"com.apple.streaming.transportStreamTimestamp"===t.info},pt=function(t){var e=String.fromCharCode(t[0],t[1],t[2],t[3]),r=ft(t,4);return{type:e,size:r,data:t.subarray(10,10+r)}},yt=function(t){for(var e=0,r=[];ht(t,e);){for(var i=ft(t,e+6),n=(e+=10)+i;e+8<n;){var a=pt(t.subarray(e)),s=Et(a);s&&r.push(s),e+=a.size+10}dt(t,e)&&(e+=10)}return r},Et=function(t){return"PRIV"===t.type?Tt(t):"W"===t.type[0]?Lt(t):St(t)},Tt=function(t){if(!(t.size<2)){var e=Rt(t.data,!0),r=new Uint8Array(t.data.subarray(e.length+1));return{key:t.type,info:e,data:r.buffer}}},St=function(t){if(!(t.size<2)){if("TXXX"===t.type){var e=1,r=Rt(t.data.subarray(e),!0);e+=r.length+1;var i=Rt(t.data.subarray(e));return{key:t.type,info:r,data:i}}var n=Rt(t.data.subarray(1));return{key:t.type,data:n}}},Lt=function(t){if("WXXX"===t.type){if(t.size<2)return;var e=1,r=Rt(t.data.subarray(e),!0);e+=r.length+1;var i=Rt(t.data.subarray(e));return{key:t.type,info:r,data:i}}var n=Rt(t.data);return{key:t.type,data:n}},At=function(t){if(8===t.data.byteLength){var e=new Uint8Array(t.data),r=1&e[3],i=(e[4]<<23)+(e[5]<<15)+(e[6]<<7)+e[7];return i/=45,r&&(i+=47721858.84),Math.round(i)}},Rt=function(t,e){void 0===e&&(e=!1);var r=bt();if(r){var i=r.decode(t);if(e){var n=i.indexOf("\0");return-1!==n?i.substring(0,n):i}return i.replace(/\0/g,"")}for(var a,s,o,l=t.length,u="",h=0;h<l;){if(0===(a=t[h++])&&e)return u;if(0!==a&&3!==a)switch(a>>4){case 0:case 1:case 2:case 3:case 4:case 5:case 6:case 7:u+=String.fromCharCode(a);break;case 12:case 13:s=t[h++],u+=String.fromCharCode((31&a)<<6|63&s);break;case 14:s=t[h++],o=t[h++],u+=String.fromCharCode((15&a)<<12|(63&s)<<6|(63&o)<<0)}}return u};function bt(){if(!navigator.userAgent.includes("PlayStation 4"))return ut||void 0===self.TextDecoder||(ut=new self.TextDecoder("utf-8")),ut}var kt={hexDump:function(t){for(var e="",r=0;r<t.length;r++){var i=t[r].toString(16);i.length<2&&(i="0"+i),e+=i}return e}},Dt=Math.pow(2,32)-1,It=[].push,wt={video:1,audio:2,id3:3,text:4};function Ct(t){return String.fromCharCode.apply(null,t)}function _t(t,e){var r=t[e]<<8|t[e+1];return r<0?65536+r:r}function xt(t,e){var r=Ft(t,e);return r<0?4294967296+r:r}function Pt(t,e){var r=xt(t,e);return r*=Math.pow(2,32),r+=xt(t,e+4)}function Ft(t,e){return t[e]<<24|t[e+1]<<16|t[e+2]<<8|t[e+3]}function Mt(t,e,r){t[e]=r>>24,t[e+1]=r>>16&255,t[e+2]=r>>8&255,t[e+3]=255&r}function Ot(t,e){var r=[];if(!e.length)return r;for(var i=t.byteLength,n=0;n<i;){var a=xt(t,n),s=a>1?n+a:i;if(Ct(t.subarray(n+4,n+8))===e[0])if(1===e.length)r.push(t.subarray(n+8,s));else{var o=Ot(t.subarray(n+8,s),e.slice(1));o.length&&It.apply(r,o)}n=s}return r}function Nt(t){var e=[],r=t[0],i=8,n=xt(t,i);i+=4;var a=0,s=0;0===r?(a=xt(t,i),s=xt(t,i+4),i+=8):(a=Pt(t,i),s=Pt(t,i+8),i+=16),i+=2;var o=t.length+s,l=_t(t,i);i+=2;for(var u=0;u<l;u++){var h=i,d=xt(t,h);h+=4;var c=2147483647&d;if(1==(2147483648&d)>>>31)return w.warn("SIDX has hierarchical references (not supported)"),null;var f=xt(t,h);h+=4,e.push({referenceSize:c,subsegmentDuration:f,info:{duration:f/n,start:o,end:o+c-1}}),o+=c,i=h+=4}return{earliestPresentationTime:a,timescale:n,version:r,referencesCount:l,references:e}}function Ut(t){for(var e=[],r=Ot(t,["moov","trak"]),n=0;n<r.length;n++){var a=r[n],s=Ot(a,["tkhd"])[0];if(s){var o=s[0],l=xt(s,0===o?12:20),u=Ot(a,["mdia","mdhd"])[0];if(u){var h=xt(u,0===(o=u[0])?12:20),d=Ot(a,["mdia","hdlr"])[0];if(d){var c=Ct(d.subarray(8,12)),f={soun:O,vide:N}[c];if(f){var g=Bt(Ot(a,["mdia","minf","stbl","stsd"])[0]);e[l]={timescale:h,type:f},e[f]=i({timescale:h,id:l},g)}}}}}return Ot(t,["moov","mvex","trex"]).forEach((function(t){var r=xt(t,4),i=e[r];i&&(i.default={duration:xt(t,12),flags:xt(t,20)})})),e}function Bt(t){var e=t.subarray(8),r=e.subarray(86),i=Ct(e.subarray(4,8)),n=i,a="enca"===i||"encv"===i;if(a){var s=Ot(e,[i])[0];Ot(s.subarray("enca"===i?28:78),["sinf"]).forEach((function(t){var e=Ot(t,["schm"])[0];if(e){var r=Ct(e.subarray(4,8));if("cbcs"===r||"cenc"===r){var i=Ot(t,["frma"])[0];i&&(n=Ct(i))}}}))}switch(n){case"avc1":case"avc2":case"avc3":case"avc4":var o=Ot(r,["avcC"])[0];n+="."+Kt(o[1])+Kt(o[2])+Kt(o[3]);break;case"mp4a":var l=Ot(e,[i])[0],u=Ot(l.subarray(28),["esds"])[0];if(u&&u.length>12){var h=4;if(3!==u[h++])break;h=Gt(u,h),h+=2;var d=u[h++];if(128&d&&(h+=2),64&d&&(h+=u[h++]),4!==u[h++])break;h=Gt(u,h);var c=u[h++];if(64!==c)break;if(n+="."+Kt(c),h+=12,5!==u[h++])break;h=Gt(u,h);var f=u[h++],g=(248&f)>>3;31===g&&(g+=1+((7&f)<<3)+((224&u[h])>>5)),n+="."+g}break;case"hvc1":case"hev1":var v=Ot(r,["hvcC"])[0],m=v[1],p=["","A","B","C"][m>>6],y=31&m,E=xt(v,2),T=(32&m)>>5?"H":"L",S=v[12],L=v.subarray(6,12);n+="."+p+y,n+="."+E.toString(16).toUpperCase(),n+="."+T+S;for(var A="",R=L.length;R--;){var b=L[R];(b||A)&&(A="."+b.toString(16).toUpperCase()+A)}n+=A;break;case"dvh1":case"dvhe":var k=Ot(r,["dvcC"])[0],D=k[2]>>1&127,I=k[2]<<5&32|k[3]>>3&31;n+="."+Ht(D)+"."+Ht(I);break;case"vp09":var w=Ot(r,["vpcC"])[0],C=w[4],_=w[5],x=w[6]>>4&15;n+="."+Ht(C)+"."+Ht(_)+"."+Ht(x);break;case"av01":var P=Ot(r,["av1C"])[0],F=P[1]>>>5,M=31&P[1],O=P[2]>>>7?"H":"M",N=(64&P[2])>>6,U=(32&P[2])>>5,B=2===F&&N?U?12:10:N?10:8,G=(16&P[2])>>4,K=(8&P[2])>>3,H=(4&P[2])>>2,V=3&P[2];n+="."+F+"."+Ht(M)+O+"."+Ht(B)+"."+G+"."+K+H+V+"."+Ht(1)+"."+Ht(1)+"."+Ht(1)+".0"}return{codec:n,encrypted:a}}function Gt(t,e){for(var r=e+5;128&t[e++]&&e<r;);return e}function Kt(t){return("0"+t.toString(16).toUpperCase()).slice(-2)}function Ht(t){return(t<10?"0":"")+t}function Vt(t){var e=Ot(t,["schm"])[0];if(e){var r=Ct(e.subarray(4,8));if("cbcs"===r||"cenc"===r)return Ot(t,["schi","tenc"])[0]}return null}function Yt(t){var e=xt(t,0),r=8;1&e&&(r+=4),4&e&&(r+=4);for(var i=0,n=xt(t,4),a=0;a<n;a++)256&e&&(i+=xt(t,r),r+=4),512&e&&(r+=4),1024&e&&(r+=4),2048&e&&(r+=4);return i}function Wt(t,e){var r=new Uint8Array(t.length+e.length);return r.set(t),r.set(e,t.length),r}function jt(t,e){var r=[],i=e.samples,n=e.timescale,a=e.id,s=!1;return Ot(i,["moof"]).map((function(o){var l=o.byteOffset-8;Ot(o,["traf"]).map((function(o){var u=Ot(o,["tfdt"]).map((function(t){var e=t[0],r=xt(t,4);return 1===e&&(r*=Math.pow(2,32),r+=xt(t,8)),r/n}))[0];return void 0!==u&&(t=u),Ot(o,["tfhd"]).map((function(u){var h=xt(u,4),d=16777215&xt(u,0),c=0,f=0!=(16&d),g=0,v=0!=(32&d),m=8;h===a&&(0!=(1&d)&&(m+=8),0!=(2&d)&&(m+=4),0!=(8&d)&&(c=xt(u,m),m+=4),f&&(g=xt(u,m),m+=4),v&&(m+=4),"video"===e.type&&(s=function(t){if(!t)return!1;var e=t.indexOf("."),r=e<0?t:t.substring(0,e);return"hvc1"===r||"hev1"===r||"dvh1"===r||"dvhe"===r}(e.codec)),Ot(o,["trun"]).map((function(a){var o=a[0],u=16777215&xt(a,0),h=0!=(1&u),d=0,f=0!=(4&u),v=0!=(256&u),m=0,p=0!=(512&u),y=0,E=0!=(1024&u),T=0!=(2048&u),S=0,L=xt(a,4),A=8;h&&(d=xt(a,A),A+=4),f&&(A+=4);for(var R=d+l,b=0;b<L;b++){if(v?(m=xt(a,A),A+=4):m=c,p?(y=xt(a,A),A+=4):y=g,E&&(A+=4),T&&(S=0===o?xt(a,A):Ft(a,A),A+=4),e.type===N)for(var k=0;k<y;){var D=xt(i,R);qt(s,i[R+=4])&&Xt(i.subarray(R,R+D),s?2:1,t+S/n,r),R+=D,k+=D+4}t+=m/n}})))}))}))})),r}function qt(t,e){if(t){var r=e>>1&63;return 39===r||40===r}return 6==(31&e)}function Xt(t,e,r,i){var n=zt(t),a=0;a+=e;for(var s=0,o=0,l=0;a<n.length;){s=0;do{if(a>=n.length)break;s+=l=n[a++]}while(255===l);o=0;do{if(a>=n.length)break;o+=l=n[a++]}while(255===l);var u=n.length-a,h=a;if(o<u)a+=o;else if(o>u){w.error("Malformed SEI payload. "+o+" is too small, only "+u+" bytes left to parse.");break}if(4===s){if(181===n[h++]){var d=_t(n,h);if(h+=2,49===d){var c=xt(n,h);if(h+=4,1195456820===c){var f=n[h++];if(3===f){var g=n[h++],v=64&g,m=v?2+3*(31&g):0,p=new Uint8Array(m);if(v){p[0]=g;for(var y=1;y<m;y++)p[y]=n[h++]}i.push({type:f,payloadType:s,pts:r,bytes:p})}}}}}else if(5===s&&o>16){for(var E=[],T=0;T<16;T++){var S=n[h++].toString(16);E.push(1==S.length?"0"+S:S),3!==T&&5!==T&&7!==T&&9!==T||E.push("-")}for(var L=o-16,A=new Uint8Array(L),R=0;R<L;R++)A[R]=n[h++];i.push({payloadType:s,pts:r,uuid:E.join(""),userData:Rt(A),userDataBytes:A})}}}function zt(t){for(var e=t.byteLength,r=[],i=1;i<e-2;)0===t[i]&&0===t[i+1]&&3===t[i+2]?(r.push(i+2),i+=2):i++;if(0===r.length)return t;var n=e-r.length,a=new Uint8Array(n),s=0;for(i=0;i<n;s++,i++)s===r[0]&&(s++,r.shift()),a[i]=t[s];return a}function Qt(t,e,r){if(16!==t.byteLength)throw new RangeError("Invalid system id");var i,n,a;if(e){i=1,n=new Uint8Array(16*e.length);for(var s=0;s<e.length;s++){var o=e[s];if(16!==o.byteLength)throw new RangeError("Invalid key");n.set(o,16*s)}}else i=0,n=new Uint8Array;i>0?(a=new Uint8Array(4),e.length>0&&new DataView(a.buffer).setUint32(0,e.length,!1)):a=new Uint8Array;var l=new Uint8Array(4);return r&&r.byteLength>0&&new DataView(l.buffer).setUint32(0,r.byteLength,!1),function(t){for(var e=arguments.length,r=new Array(e>1?e-1:0),i=1;i<e;i++)r[i-1]=arguments[i];for(var n=r.length,a=8,s=n;s--;)a+=r[s].byteLength;var o=new Uint8Array(a);for(o[0]=a>>24&255,o[1]=a>>16&255,o[2]=a>>8&255,o[3]=255&a,o.set(t,4),s=0,a=8;s<n;s++)o.set(r[s],a),a+=r[s].byteLength;return o}([112,115,115,104],new Uint8Array([i,0,0,0]),t,a,n,l,r||new Uint8Array)}function Jt(t){var e=t.getUint32(0),r=t.byteOffset,i=t.byteLength;if(i<e)return{offset:r,size:i};if(1886614376!==t.getUint32(4))return{offset:r,size:e};var n=t.getUint32(8)>>>24;if(0!==n&&1!==n)return{offset:r,size:e};var a=t.buffer,s=kt.hexDump(new Uint8Array(a,r+12,16)),o=t.getUint32(28),l=null,u=null;if(0===n){if(e-32<o||o<22)return{offset:r,size:e};u=new Uint8Array(a,r+32,o)}else if(1===n){if(!o||i<r+32+16*o+16)return{offset:r,size:e};l=[];for(var h=0;h<o;h++)l.push(new Uint8Array(a,r+32+16*h,16))}return{version:n,systemId:s,kids:l,data:u,offset:r,size:e}}var $t={},Zt=function(){function t(t,e,r,i,n){void 0===i&&(i=[1]),void 0===n&&(n=null),this.uri=void 0,this.method=void 0,this.keyFormat=void 0,this.keyFormatVersions=void 0,this.encrypted=void 0,this.isCommonEncryption=void 0,this.iv=null,this.key=null,this.keyId=null,this.pssh=null,this.method=t,this.uri=e,this.keyFormat=r,this.keyFormatVersions=i,this.iv=n,this.encrypted=!!t&&"NONE"!==t,this.isCommonEncryption=this.encrypted&&"AES-128"!==t}t.clearKeyUriToKeyIdMap=function(){$t={}};var e=t.prototype;return e.isSupported=function(){if(this.method){if("AES-128"===this.method||"NONE"===this.method)return!0;if("identity"===this.keyFormat)return"SAMPLE-AES"===this.method;switch(this.keyFormat){case z:case J:case Q:case X:return-1!==["ISO-23001-7","SAMPLE-AES","SAMPLE-AES-CENC","SAMPLE-AES-CTR"].indexOf(this.method)}}return!1},e.getDecryptData=function(e){if(!this.encrypted||!this.uri)return null;if("AES-128"===this.method&&this.uri&&!this.iv){"number"!=typeof e&&("AES-128"!==this.method||this.iv||w.warn('missing IV for initialization segment with method="'+this.method+'" - compliance issue'),e=0);var r=function(t){for(var e=new Uint8Array(16),r=12;r<16;r++)e[r]=t>>8*(15-r)&255;return e}(e);return new t(this.method,this.uri,"identity",this.keyFormatVersions,r)}var i=Y(this.uri);if(i)switch(this.keyFormat){case J:this.pssh=i,i.length>=22&&(this.keyId=i.subarray(i.length-22,i.length-6));break;case Q:var n=new Uint8Array([154,4,240,121,152,64,66,134,171,146,230,91,224,136,95,149]);this.pssh=Qt(n,null,i);var a=new Uint16Array(i.buffer,i.byteOffset,i.byteLength/2),s=String.fromCharCode.apply(null,Array.from(a)),o=s.substring(s.indexOf("<"),s.length),l=(new DOMParser).parseFromString(o,"text/xml").getElementsByTagName("KID")[0];if(l){var u=l.childNodes[0]?l.childNodes[0].nodeValue:l.getAttribute("VALUE");if(u){var h=V(u).subarray(0,16);!function(t){var e=function(t,e,r){var i=t[e];t[e]=t[r],t[r]=i};e(t,0,3),e(t,1,2),e(t,4,5),e(t,6,7)}(h),this.keyId=h}}break;default:var d=i.subarray(0,16);if(16!==d.length){var c=new Uint8Array(16);c.set(d,16-d.length),d=c}this.keyId=d}if(!this.keyId||16!==this.keyId.byteLength){var f=$t[this.uri];if(!f){var g=Object.keys($t).length%Number.MAX_SAFE_INTEGER;f=new Uint8Array(16),new DataView(f.buffer,12,4).setUint32(0,g),$t[this.uri]=f}this.keyId=f}return this},t}(),te=/\{\$([a-zA-Z0-9-_]+)\}/g;function ee(t){return te.test(t)}function re(t,e,r){if(null!==t.variableList||t.hasVariableRefs)for(var i=r.length;i--;){var n=r[i],a=e[n];a&&(e[n]=ie(t,a))}}function ie(t,e){if(null!==t.variableList||t.hasVariableRefs){var r=t.variableList;return e.replace(te,(function(e){var i=e.substring(2,e.length-1),n=null==r?void 0:r[i];return void 0===n?(t.playlistParsingError||(t.playlistParsingError=new Error('Missing preceding EXT-X-DEFINE tag for Variable Reference: "'+i+'"')),e):n}))}return e}function ne(t,e,r){var i,n,a=t.variableList;if(a||(t.variableList=a={}),"QUERYPARAM"in e){i=e.QUERYPARAM;try{var s=new self.URL(r).searchParams;if(!s.has(i))throw new Error('"'+i+'" does not match any query parameter in URI: "'+r+'"');n=s.get(i)}catch(e){t.playlistParsingError||(t.playlistParsingError=new Error("EXT-X-DEFINE QUERYPARAM: "+e.message))}}else i=e.NAME,n=e.VALUE;i in a?t.playlistParsingError||(t.playlistParsingError=new Error('EXT-X-DEFINE duplicate Variable Name declarations: "'+i+'"')):a[i]=n||""}function ae(t,e,r){var i=e.IMPORT;if(r&&i in r){var n=t.variableList;n||(t.variableList=n={}),n[i]=r[i]}else t.playlistParsingError||(t.playlistParsingError=new Error('EXT-X-DEFINE IMPORT attribute not found in Multivariant Playlist: "'+i+'"'))}function se(t){if(void 0===t&&(t=!0),"undefined"!=typeof self)return(t||!self.MediaSource)&&self.ManagedMediaSource||self.MediaSource||self.WebKitMediaSource}var oe={audio:{a3ds:1,"ac-3":.95,"ac-4":1,alac:.9,alaw:1,dra1:1,"dts+":1,"dts-":1,dtsc:1,dtse:1,dtsh:1,"ec-3":.9,enca:1,fLaC:.9,flac:.9,FLAC:.9,g719:1,g726:1,m4ae:1,mha1:1,mha2:1,mhm1:1,mhm2:1,mlpa:1,mp4a:1,"raw ":1,Opus:1,opus:1,samr:1,sawb:1,sawp:1,sevc:1,sqcp:1,ssmv:1,twos:1,ulaw:1},video:{avc1:1,avc2:1,avc3:1,avc4:1,avcp:1,av01:.8,drac:1,dva1:1,dvav:1,dvh1:.7,dvhe:.7,encv:1,hev1:.75,hvc1:.75,mjp2:1,mp4v:1,mvc1:1,mvc2:1,mvc3:1,mvc4:1,resv:1,rv60:1,s263:1,svc1:1,svc2:1,"vc-1":1,vp08:1,vp09:.9},text:{stpp:1,wvtt:1}};function le(t,e,r){return void 0===r&&(r=!0),!t.split(",").some((function(t){return!ue(t,e,r)}))}function ue(t,e,r){var i;void 0===r&&(r=!0);var n=se(r);return null!=(i=null==n?void 0:n.isTypeSupported(he(t,e)))&&i}function he(t,e){return e+'/mp4;codecs="'+t+'"'}function de(t){if(t){var e=t.substring(0,4);return oe.video[e]}return 2}function ce(t){return t.split(",").reduce((function(t,e){var r=oe.video[e];return r?(2*r+t)/(t?3:2):(oe.audio[e]+t)/(t?2:1)}),0)}var fe={},ge=/flac|opus/i;function ve(t,e){return void 0===e&&(e=!0),t.replace(ge,(function(t){return function(t,e){if(void 0===e&&(e=!0),fe[t])return fe[t];for(var r={flac:["flac","fLaC","FLAC"],opus:["opus","Opus"]}[t],i=0;i<r.length;i++)if(ue(r[i],"audio",e))return fe[t]=r[i],r[i];return t}(t.toLowerCase(),e)}))}function me(t,e){return t&&"mp4a"!==t?t:e?e.split(",")[0]:e}var pe=/#EXT-X-STREAM-INF:([^\r\n]*)(?:[\r\n](?:#[^\r\n]*)?)*([^\r\n]+)|#EXT-X-(SESSION-DATA|SESSION-KEY|DEFINE|CONTENT-STEERING|START):([^\r\n]*)[\r\n]+/g,ye=/#EXT-X-MEDIA:(.*)/g,Ee=/^#EXT(?:INF|-X-TARGETDURATION):/m,Te=new RegExp([/#EXTINF:\s*(\d*(?:\.\d+)?)(?:,(.*)\s+)?/.source,/(?!#) *(\S[^\r\n]*)/.source,/#EXT-X-BYTERANGE:*(.+)/.source,/#EXT-X-PROGRAM-DATE-TIME:(.+)/.source,/#.*/.source].join("|"),"g"),Se=new RegExp([/#(EXTM3U)/.source,/#EXT-X-(DATERANGE|DEFINE|KEY|MAP|PART|PART-INF|PLAYLIST-TYPE|PRELOAD-HINT|RENDITION-REPORT|SERVER-CONTROL|SKIP|START):(.+)/.source,/#EXT-X-(BITRATE|DISCONTINUITY-SEQUENCE|MEDIA-SEQUENCE|TARGETDURATION|VERSION): *(\d+)/.source,/#EXT-X-(DISCONTINUITY|ENDLIST|GAP|INDEPENDENT-SEGMENTS)/.source,/(#)([^:]*):(.*)/.source,/(#)(.*)(?:.*)\r?\n?/.source].join("|")),Le=function(){function t(){}return t.findGroup=function(t,e){for(var r=0;r<t.length;r++){var i=t[r];if(i.id===e)return i}},t.resolve=function(t,e){return p.buildAbsoluteURL(e,t,{alwaysNormalize:!0})},t.isMediaPlaylist=function(t){return Ee.test(t)},t.parseMasterPlaylist=function(e,r){var i,n={contentSteering:null,levels:[],playlistParsingError:null,sessionData:null,sessionKeys:null,startTimeOffset:null,variableList:null,hasVariableRefs:ee(e)},a=[];for(pe.lastIndex=0;null!=(i=pe.exec(e));)if(i[1]){var s,o=new x(i[1]);re(n,o,["CODECS","SUPPLEMENTAL-CODECS","ALLOWED-CPC","PATHWAY-ID","STABLE-VARIANT-ID","AUDIO","VIDEO","SUBTITLES","CLOSED-CAPTIONS","NAME"]);var l=ie(n,i[2]),u={attrs:o,bitrate:o.decimalInteger("BANDWIDTH")||o.decimalInteger("AVERAGE-BANDWIDTH"),name:o.NAME,url:t.resolve(l,r)},h=o.decimalResolution("RESOLUTION");h&&(u.width=h.width,u.height=h.height),be(o.CODECS,u),null!=(s=u.unknownCodecs)&&s.length||a.push(u),n.levels.push(u)}else if(i[3]){var d=i[3],c=i[4];switch(d){case"SESSION-DATA":var f=new x(c);re(n,f,["DATA-ID","LANGUAGE","VALUE","URI"]);var g=f["DATA-ID"];g&&(null===n.sessionData&&(n.sessionData={}),n.sessionData[g]=f);break;case"SESSION-KEY":var v=Ae(c,r,n);v.encrypted&&v.isSupported()?(null===n.sessionKeys&&(n.sessionKeys=[]),n.sessionKeys.push(v)):w.warn('[Keys] Ignoring invalid EXT-X-SESSION-KEY tag: "'+c+'"');break;case"DEFINE":var m=new x(c);re(n,m,["NAME","VALUE","QUERYPARAM"]),ne(n,m,r);break;case"CONTENT-STEERING":var p=new x(c);re(n,p,["SERVER-URI","PATHWAY-ID"]),n.contentSteering={uri:t.resolve(p["SERVER-URI"],r),pathwayId:p["PATHWAY-ID"]||"."};break;case"START":n.startTimeOffset=Re(c)}}var y=a.length>0&&a.length<n.levels.length;return n.levels=y?a:n.levels,0===n.levels.length&&(n.playlistParsingError=new Error("no levels found in manifest")),n},t.parseMasterPlaylistMedia=function(e,r,i){var n,a={},s=i.levels,o={AUDIO:s.map((function(t){return{id:t.attrs.AUDIO,audioCodec:t.audioCodec}})),SUBTITLES:s.map((function(t){return{id:t.attrs.SUBTITLES,textCodec:t.textCodec}})),"CLOSED-CAPTIONS":[]},l=0;for(ye.lastIndex=0;null!==(n=ye.exec(e));){var u=new x(n[1]),h=u.TYPE;if(h){var d=o[h],c=a[h]||[];a[h]=c,re(i,u,["URI","GROUP-ID","LANGUAGE","ASSOC-LANGUAGE","STABLE-RENDITION-ID","NAME","INSTREAM-ID","CHARACTERISTICS","CHANNELS"]);var f=u.LANGUAGE,g=u["ASSOC-LANGUAGE"],v=u.CHANNELS,m=u.CHARACTERISTICS,p=u["INSTREAM-ID"],y={attrs:u,bitrate:0,id:l++,groupId:u["GROUP-ID"]||"",name:u.NAME||f||"",type:h,default:u.bool("DEFAULT"),autoselect:u.bool("AUTOSELECT"),forced:u.bool("FORCED"),lang:f,url:u.URI?t.resolve(u.URI,r):""};if(g&&(y.assocLang=g),v&&(y.channels=v),m&&(y.characteristics=m),p&&(y.instreamId=p),null!=d&&d.length){var E=t.findGroup(d,y.groupId)||d[0];ke(y,E,"audioCodec"),ke(y,E,"textCodec")}c.push(y)}}return a},t.parseLevelPlaylist=function(t,e,r,i,n,a){var s,l,u,h=new H(e),d=h.fragments,c=null,f=0,g=0,v=0,m=0,p=null,E=new G(i,e),T=-1,S=!1,L=null;for(Te.lastIndex=0,h.m3u8=t,h.hasVariableRefs=ee(t);null!==(s=Te.exec(t));){S&&(S=!1,(E=new G(i,e)).start=v,E.sn=f,E.cc=m,E.level=r,c&&(E.initSegment=c,E.rawProgramDateTime=c.rawProgramDateTime,c.rawProgramDateTime=null,L&&(E.setByteRange(L),L=null)));var A=s[1];if(A){E.duration=parseFloat(A);var R=(" "+s[2]).slice(1);E.title=R||null,E.tagList.push(R?["INF",A,R]:["INF",A])}else if(s[3]){if(y(E.duration)){E.start=v,u&&we(E,u,h),E.sn=f,E.level=r,E.cc=m,d.push(E);var b=(" "+s[3]).slice(1);E.relurl=ie(h,b),De(E,p),p=E,v+=E.duration,f++,g=0,S=!0}}else if(s[4]){var k=(" "+s[4]).slice(1);p?E.setByteRange(k,p):E.setByteRange(k)}else if(s[5])E.rawProgramDateTime=(" "+s[5]).slice(1),E.tagList.push(["PROGRAM-DATE-TIME",E.rawProgramDateTime]),-1===T&&(T=d.length);else{if(!(s=s[0].match(Se))){w.warn("No matches on slow regex match for level playlist!");continue}for(l=1;l<s.length&&void 0===s[l];l++);var D=(" "+s[l]).slice(1),I=(" "+s[l+1]).slice(1),C=s[l+2]?(" "+s[l+2]).slice(1):"";switch(D){case"PLAYLIST-TYPE":h.type=I.toUpperCase();break;case"MEDIA-SEQUENCE":f=h.startSN=parseInt(I);break;case"SKIP":var _=new x(I);re(h,_,["RECENTLY-REMOVED-DATERANGES"]);var P=_.decimalInteger("SKIPPED-SEGMENTS");if(y(P)){h.skippedSegments=P;for(var M=P;M--;)d.unshift(null);f+=P}var O=_.enumeratedString("RECENTLY-REMOVED-DATERANGES");O&&(h.recentlyRemovedDateranges=O.split("\t"));break;case"TARGETDURATION":h.targetduration=Math.max(parseInt(I),1);break;case"VERSION":h.version=parseInt(I);break;case"INDEPENDENT-SEGMENTS":case"EXTM3U":break;case"ENDLIST":h.live=!1;break;case"#":(I||C)&&E.tagList.push(C?[I,C]:[I]);break;case"DISCONTINUITY":m++,E.tagList.push(["DIS"]);break;case"GAP":E.gap=!0,E.tagList.push([D]);break;case"BITRATE":E.tagList.push([D,I]);break;case"DATERANGE":var N=new x(I);re(h,N,["ID","CLASS","START-DATE","END-DATE","SCTE35-CMD","SCTE35-OUT","SCTE35-IN"]),re(h,N,N.clientAttrs);var U=new F(N,h.dateRanges[N.ID]);U.isValid||h.skippedSegments?h.dateRanges[U.id]=U:w.warn('Ignoring invalid DATERANGE tag: "'+I+'"'),E.tagList.push(["EXT-X-DATERANGE",I]);break;case"DEFINE":var B=new x(I);re(h,B,["NAME","VALUE","IMPORT","QUERYPARAM"]),"IMPORT"in B?ae(h,B,a):ne(h,B,e);break;case"DISCONTINUITY-SEQUENCE":m=parseInt(I);break;case"KEY":var V=Ae(I,e,h);if(V.isSupported()){if("NONE"===V.method){u=void 0;break}u||(u={}),u[V.keyFormat]&&(u=o({},u)),u[V.keyFormat]=V}else w.warn('[Keys] Ignoring invalid EXT-X-KEY tag: "'+I+'"');break;case"START":h.startTimeOffset=Re(I);break;case"MAP":var Y=new x(I);if(re(h,Y,["BYTERANGE","URI"]),E.duration){var W=new G(i,e);Ie(W,Y,r,u),c=W,E.initSegment=c,c.rawProgramDateTime&&!E.rawProgramDateTime&&(E.rawProgramDateTime=c.rawProgramDateTime)}else{var j=E.byteRangeEndOffset;if(j){var q=E.byteRangeStartOffset;L=j-q+"@"+q}else L=null;Ie(E,Y,r,u),c=E,S=!0}break;case"SERVER-CONTROL":var X=new x(I);h.canBlockReload=X.bool("CAN-BLOCK-RELOAD"),h.canSkipUntil=X.optionalFloat("CAN-SKIP-UNTIL",0),h.canSkipDateRanges=h.canSkipUntil>0&&X.bool("CAN-SKIP-DATERANGES"),h.partHoldBack=X.optionalFloat("PART-HOLD-BACK",0),h.holdBack=X.optionalFloat("HOLD-BACK",0);break;case"PART-INF":var z=new x(I);h.partTarget=z.decimalFloatingPoint("PART-TARGET");break;case"PART":var Q=h.partList;Q||(Q=h.partList=[]);var J=g>0?Q[Q.length-1]:void 0,$=g++,Z=new x(I);re(h,Z,["BYTERANGE","URI"]);var tt=new K(Z,E,e,$,J);Q.push(tt),E.duration+=tt.duration;break;case"PRELOAD-HINT":var et=new x(I);re(h,et,["URI"]),h.preloadHint=et;break;case"RENDITION-REPORT":var rt=new x(I);re(h,rt,["URI"]),h.renditionReports=h.renditionReports||[],h.renditionReports.push(rt);break;default:w.warn("line parsed but not handled: "+s)}}}p&&!p.relurl?(d.pop(),v-=p.duration,h.partList&&(h.fragmentHint=p)):h.partList&&(De(E,p),E.cc=m,h.fragmentHint=E,u&&we(E,u,h));var it=d.length,nt=d[0],at=d[it-1];if((v+=h.skippedSegments*h.targetduration)>0&&it&&at){h.averagetargetduration=v/it;var st=at.sn;h.endSN="initSegment"!==st?st:0,h.live||(at.endList=!0),nt&&(h.startCC=nt.cc)}else h.endSN=0,h.startCC=0;return h.fragmentHint&&(v+=h.fragmentHint.duration),h.totalduration=v,h.endCC=m,T>0&&function(t,e){for(var r=t[e],i=e;i--;){var n=t[i];if(!n)return;n.programDateTime=r.programDateTime-1e3*n.duration,r=n}}(d,T),h},t}();function Ae(t,e,r){var i,n,a=new x(t);re(r,a,["KEYFORMAT","KEYFORMATVERSIONS","URI","IV","URI"]);var s=null!=(i=a.METHOD)?i:"",o=a.URI,l=a.hexadecimalInteger("IV"),u=a.KEYFORMATVERSIONS,h=null!=(n=a.KEYFORMAT)?n:"identity";o&&a.IV&&!l&&w.error("Invalid IV: "+a.IV);var d=o?Le.resolve(o,e):"",c=(u||"1").split("/").map(Number).filter(Number.isFinite);return new Zt(s,d,h,c,l)}function Re(t){var e=new x(t).decimalFloatingPoint("TIME-OFFSET");return y(e)?e:null}function be(t,e){var r=(t||"").split(/[ ,]+/).filter((function(t){return t}));["video","audio","text"].forEach((function(t){var i=r.filter((function(e){return function(t,e){var r=oe[e];return!!r&&!!r[t.slice(0,4)]}(e,t)}));i.length&&(e[t+"Codec"]=i.join(","),r=r.filter((function(t){return-1===i.indexOf(t)})))})),e.unknownCodecs=r}function ke(t,e,r){var i=e[r];i&&(t[r]=i)}function De(t,e){t.rawProgramDateTime?t.programDateTime=Date.parse(t.rawProgramDateTime):null!=e&&e.programDateTime&&(t.programDateTime=e.endProgramDateTime),y(t.programDateTime)||(t.programDateTime=null,t.rawProgramDateTime=null)}function Ie(t,e,r,i){t.relurl=e.URI,e.BYTERANGE&&t.setByteRange(e.BYTERANGE),t.level=r,t.sn="initSegment",i&&(t.levelkeys=i),t.initSegment=null}function we(t,e,r){t.levelkeys=e;var i=r.encryptedFragments;i.length&&i[i.length-1].levelkeys===e||!Object.keys(e).some((function(t){return e[t].isCommonEncryption}))||i.push(t)}var Ce="manifest",_e="level",xe="audioTrack",Pe="subtitleTrack",Fe="main",Me="audio",Oe="subtitle";function Ne(t){switch(t.type){case xe:return Me;case Pe:return Oe;default:return Fe}}function Ue(t,e){var r=t.url;return void 0!==r&&0!==r.indexOf("data:")||(r=e.url),r}var Be=function(){function t(t){this.hls=void 0,this.loaders=Object.create(null),this.variableList=null,this.hls=t,this.registerListeners()}var e=t.prototype;return e.startLoad=function(t){},e.stopLoad=function(){this.destroyInternalLoaders()},e.registerListeners=function(){var t=this.hls;t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.LEVEL_LOADING,this.onLevelLoading,this),t.on(S.AUDIO_TRACK_LOADING,this.onAudioTrackLoading,this),t.on(S.SUBTITLE_TRACK_LOADING,this.onSubtitleTrackLoading,this)},e.unregisterListeners=function(){var t=this.hls;t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.LEVEL_LOADING,this.onLevelLoading,this),t.off(S.AUDIO_TRACK_LOADING,this.onAudioTrackLoading,this),t.off(S.SUBTITLE_TRACK_LOADING,this.onSubtitleTrackLoading,this)},e.createInternalLoader=function(t){var e=this.hls.config,r=e.pLoader,i=e.loader,n=new(r||i)(e);return this.loaders[t.type]=n,n},e.getInternalLoader=function(t){return this.loaders[t.type]},e.resetInternalLoader=function(t){this.loaders[t]&&delete this.loaders[t]},e.destroyInternalLoaders=function(){for(var t in this.loaders){var e=this.loaders[t];e&&e.destroy(),this.resetInternalLoader(t)}},e.destroy=function(){this.variableList=null,this.unregisterListeners(),this.destroyInternalLoaders()},e.onManifestLoading=function(t,e){var r=e.url;this.variableList=null,this.load({id:null,level:0,responseType:"text",type:Ce,url:r,deliveryDirectives:null})},e.onLevelLoading=function(t,e){var r=e.id,i=e.level,n=e.pathwayId,a=e.url,s=e.deliveryDirectives;this.load({id:r,level:i,pathwayId:n,responseType:"text",type:_e,url:a,deliveryDirectives:s})},e.onAudioTrackLoading=function(t,e){var r=e.id,i=e.groupId,n=e.url,a=e.deliveryDirectives;this.load({id:r,groupId:i,level:null,responseType:"text",type:xe,url:n,deliveryDirectives:a})},e.onSubtitleTrackLoading=function(t,e){var r=e.id,i=e.groupId,n=e.url,a=e.deliveryDirectives;this.load({id:r,groupId:i,level:null,responseType:"text",type:Pe,url:n,deliveryDirectives:a})},e.load=function(t){var e,r,i,n=this,a=this.hls.config,s=this.getInternalLoader(t);if(s){var l=s.context;if(l&&l.url===t.url&&l.level===t.level)return void w.trace("[playlist-loader]: playlist request ongoing");w.log("[playlist-loader]: aborting previous loader for type: "+t.type),s.abort()}if(r=t.type===Ce?a.manifestLoadPolicy.default:o({},a.playlistLoadPolicy.default,{timeoutRetry:null,errorRetry:null}),s=this.createInternalLoader(t),y(null==(e=t.deliveryDirectives)?void 0:e.part)&&(t.type===_e&&null!==t.level?i=this.hls.levels[t.level].details:t.type===xe&&null!==t.id?i=this.hls.audioTracks[t.id].details:t.type===Pe&&null!==t.id&&(i=this.hls.subtitleTracks[t.id].details),i)){var u=i.partTarget,h=i.targetduration;if(u&&h){var d=1e3*Math.max(3*u,.8*h);r=o({},r,{maxTimeToFirstByteMs:Math.min(d,r.maxTimeToFirstByteMs),maxLoadTimeMs:Math.min(d,r.maxTimeToFirstByteMs)})}}var c=r.errorRetry||r.timeoutRetry||{},f={loadPolicy:r,timeout:r.maxLoadTimeMs,maxRetry:c.maxNumRetry||0,retryDelay:c.retryDelayMs||0,maxRetryDelay:c.maxRetryDelayMs||0},g={onSuccess:function(t,e,r,i){var a=n.getInternalLoader(r);n.resetInternalLoader(r.type);var s=t.data;0===s.indexOf("#EXTM3U")?(e.parsing.start=performance.now(),Le.isMediaPlaylist(s)?n.handleTrackOrLevelPlaylist(t,e,r,i||null,a):n.handleMasterPlaylist(t,e,r,i)):n.handleManifestParsingError(t,r,new Error("no EXTM3U delimiter"),i||null,e)},onError:function(t,e,r,i){n.handleNetworkError(e,r,!1,t,i)},onTimeout:function(t,e,r){n.handleNetworkError(e,r,!0,void 0,t)}};s.load(t,f,g)},e.handleMasterPlaylist=function(t,e,r,i){var n=this.hls,a=t.data,s=Ue(t,r),o=Le.parseMasterPlaylist(a,s);if(o.playlistParsingError)this.handleManifestParsingError(t,r,o.playlistParsingError,i,e);else{var l=o.contentSteering,u=o.levels,h=o.sessionData,d=o.sessionKeys,c=o.startTimeOffset,f=o.variableList;this.variableList=f;var g=Le.parseMasterPlaylistMedia(a,s,o),v=g.AUDIO,m=void 0===v?[]:v,p=g.SUBTITLES,y=g["CLOSED-CAPTIONS"];m.length&&(m.some((function(t){return!t.url}))||!u[0].audioCodec||u[0].attrs.AUDIO||(w.log("[playlist-loader]: audio codec signaled in quality level, but no embedded audio track signaled, create one"),m.unshift({type:"main",name:"main",groupId:"main",default:!1,autoselect:!1,forced:!1,id:-1,attrs:new x({}),bitrate:0,url:""}))),n.trigger(S.MANIFEST_LOADED,{levels:u,audioTracks:m,subtitles:p,captions:y,contentSteering:l,url:s,stats:e,networkDetails:i,sessionData:h,sessionKeys:d,startTimeOffset:c,variableList:f})}},e.handleTrackOrLevelPlaylist=function(t,e,r,i,n){var a=this.hls,s=r.id,o=r.level,l=r.type,u=Ue(t,r),h=y(o)?o:y(s)?s:0,d=Ne(r),c=Le.parseLevelPlaylist(t.data,u,h,d,0,this.variableList);if(l===Ce){var f={attrs:new x({}),bitrate:0,details:c,name:"",url:u};a.trigger(S.MANIFEST_LOADED,{levels:[f],audioTracks:[],url:u,stats:e,networkDetails:i,sessionData:null,sessionKeys:null,contentSteering:null,startTimeOffset:null,variableList:null})}e.parsing.end=performance.now(),r.levelDetails=c,this.handlePlaylistLoaded(c,t,e,r,i,n)},e.handleManifestParsingError=function(t,e,r,i,n){this.hls.trigger(S.ERROR,{type:L.NETWORK_ERROR,details:A.MANIFEST_PARSING_ERROR,fatal:e.type===Ce,url:t.url,err:r,error:r,reason:r.message,response:t,context:e,networkDetails:i,stats:n})},e.handleNetworkError=function(t,e,r,n,a){void 0===r&&(r=!1);var s="A network "+(r?"timeout":"error"+(n?" (status "+n.code+")":""))+" occurred while loading "+t.type;t.type===_e?s+=": "+t.level+" id: "+t.id:t.type!==xe&&t.type!==Pe||(s+=" id: "+t.id+' group-id: "'+t.groupId+'"');var o=new Error(s);w.warn("[playlist-loader]: "+s);var l=A.UNKNOWN,u=!1,h=this.getInternalLoader(t);switch(t.type){case Ce:l=r?A.MANIFEST_LOAD_TIMEOUT:A.MANIFEST_LOAD_ERROR,u=!0;break;case _e:l=r?A.LEVEL_LOAD_TIMEOUT:A.LEVEL_LOAD_ERROR,u=!1;break;case xe:l=r?A.AUDIO_TRACK_LOAD_TIMEOUT:A.AUDIO_TRACK_LOAD_ERROR,u=!1;break;case Pe:l=r?A.SUBTITLE_TRACK_LOAD_TIMEOUT:A.SUBTITLE_LOAD_ERROR,u=!1}h&&this.resetInternalLoader(t.type);var d={type:L.NETWORK_ERROR,details:l,fatal:u,url:t.url,loader:h,context:t,error:o,networkDetails:e,stats:a};if(n){var c=(null==e?void 0:e.url)||t.url;d.response=i({url:c,data:void 0},n)}this.hls.trigger(S.ERROR,d)},e.handlePlaylistLoaded=function(t,e,r,i,n,a){var s=this.hls,o=i.type,l=i.level,u=i.id,h=i.groupId,d=i.deliveryDirectives,c=Ue(e,i),f=Ne(i),g="number"==typeof i.level&&f===Fe?l:void 0;if(t.fragments.length){t.targetduration||(t.playlistParsingError=new Error("Missing Target Duration"));var v=t.playlistParsingError;if(v)s.trigger(S.ERROR,{type:L.NETWORK_ERROR,details:A.LEVEL_PARSING_ERROR,fatal:!1,url:c,error:v,reason:v.message,response:e,context:i,level:g,parent:f,networkDetails:n,stats:r});else switch(t.live&&a&&(a.getCacheAge&&(t.ageHeader=a.getCacheAge()||0),a.getCacheAge&&!isNaN(t.ageHeader)||(t.ageHeader=0)),o){case Ce:case _e:s.trigger(S.LEVEL_LOADED,{details:t,level:g||0,id:u||0,stats:r,networkDetails:n,deliveryDirectives:d});break;case xe:s.trigger(S.AUDIO_TRACK_LOADED,{details:t,id:u||0,groupId:h||"",stats:r,networkDetails:n,deliveryDirectives:d});break;case Pe:s.trigger(S.SUBTITLE_TRACK_LOADED,{details:t,id:u||0,groupId:h||"",stats:r,networkDetails:n,deliveryDirectives:d})}}else{var m=new Error("No Segments found in Playlist");s.trigger(S.ERROR,{type:L.NETWORK_ERROR,details:A.LEVEL_EMPTY_ERROR,fatal:!1,url:c,error:m,reason:m.message,response:e,context:i,level:g,parent:f,networkDetails:n,stats:r})}},t}();function Ge(t,e){var r;try{r=new Event("addtrack")}catch(t){(r=document.createEvent("Event")).initEvent("addtrack",!1,!1)}r.track=t,e.dispatchEvent(r)}function Ke(t,e){var r=t.mode;if("disabled"===r&&(t.mode="hidden"),t.cues&&!t.cues.getCueById(e.id))try{if(t.addCue(e),!t.cues.getCueById(e.id))throw new Error("addCue is failed for: "+e)}catch(r){w.debug("[texttrack-utils]: "+r);try{var i=new self.TextTrackCue(e.startTime,e.endTime,e.text);i.id=e.id,t.addCue(i)}catch(t){w.debug("[texttrack-utils]: Legacy TextTrackCue fallback failed: "+t)}}"disabled"===r&&(t.mode=r)}function He(t){var e=t.mode;if("disabled"===e&&(t.mode="hidden"),t.cues)for(var r=t.cues.length;r--;)t.removeCue(t.cues[r]);"disabled"===e&&(t.mode=e)}function Ve(t,e,r,i){var n=t.mode;if("disabled"===n&&(t.mode="hidden"),t.cues&&t.cues.length>0)for(var a=function(t,e,r){var i=[],n=function(t,e){if(e<t[0].startTime)return 0;var r=t.length-1;if(e>t[r].endTime)return-1;for(var i=0,n=r;i<=n;){var a=Math.floor((n+i)/2);if(e<t[a].startTime)n=a-1;else{if(!(e>t[a].startTime&&i<r))return a;i=a+1}}return t[i].startTime-e<e-t[n].startTime?i:n}(t,e);if(n>-1)for(var a=n,s=t.length;a<s;a++){var o=t[a];if(o.startTime>=e&&o.endTime<=r)i.push(o);else if(o.startTime>r)return i}return i}(t.cues,e,r),s=0;s<a.length;s++)i&&!i(a[s])||t.removeCue(a[s]);"disabled"===n&&(t.mode=n)}function Ye(t){for(var e=[],r=0;r<t.length;r++){var i=t[r];"subtitles"!==i.kind&&"captions"!==i.kind||!i.label||e.push(t[r])}return e}var We="org.id3",je="com.apple.quicktime.HLS",qe="https://aomedia.org/emsg/ID3";function Xe(){if("undefined"!=typeof self)return self.VTTCue||self.TextTrackCue}function ze(t,e,r,n,a){var s=new t(e,r,"");try{s.value=n,a&&(s.type=a)}catch(o){s=new t(e,r,JSON.stringify(a?i({type:a},n):n))}return s}var Qe=function(){var t=Xe();try{t&&new t(0,Number.POSITIVE_INFINITY,"")}catch(t){return Number.MAX_VALUE}return Number.POSITIVE_INFINITY}();function Je(t,e){return t.getTime()/1e3-e}var $e=function(){function t(t){this.hls=void 0,this.id3Track=null,this.media=null,this.dateRangeCuesAppended={},this.hls=t,this._registerListeners()}var e=t.prototype;return e.destroy=function(){this._unregisterListeners(),this.id3Track=null,this.media=null,this.dateRangeCuesAppended={},this.hls=null},e._registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.FRAG_PARSING_METADATA,this.onFragParsingMetadata,this),t.on(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.on(S.LEVEL_UPDATED,this.onLevelUpdated,this)},e._unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.FRAG_PARSING_METADATA,this.onFragParsingMetadata,this),t.off(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.off(S.LEVEL_UPDATED,this.onLevelUpdated,this)},e.onMediaAttached=function(t,e){this.media=e.media},e.onMediaDetaching=function(){this.id3Track&&(He(this.id3Track),this.id3Track=null,this.media=null,this.dateRangeCuesAppended={})},e.onManifestLoading=function(){this.dateRangeCuesAppended={}},e.createTrack=function(t){var e=this.getID3Track(t.textTracks);return e.mode="hidden",e},e.getID3Track=function(t){if(this.media){for(var e=0;e<t.length;e++){var r=t[e];if("metadata"===r.kind&&"id3"===r.label)return Ge(r,this.media),r}return this.media.addTextTrack("metadata","id3")}},e.onFragParsingMetadata=function(t,e){if(this.media){var r=this.hls.config,i=r.enableEmsgMetadataCues,n=r.enableID3MetadataCues;if(i||n){var a=e.samples;this.id3Track||(this.id3Track=this.createTrack(this.media));var s=Xe();if(s)for(var o=0;o<a.length;o++){var l=a[o].type;if((l!==qe||i)&&n){var u=yt(a[o].data);if(u){var h=a[o].pts,d=h+a[o].duration;d>Qe&&(d=Qe),d-h<=0&&(d=h+.25);for(var c=0;c<u.length;c++){var f=u[c];if(!mt(f)){this.updateId3CueEnds(h,l);var g=ze(s,h,d,f,l);g&&this.id3Track.addCue(g)}}}}}}}},e.updateId3CueEnds=function(t,e){var r,i=null==(r=this.id3Track)?void 0:r.cues;if(i)for(var n=i.length;n--;){var a=i[n];a.type===e&&a.startTime<t&&a.endTime===Qe&&(a.endTime=t)}},e.onBufferFlushing=function(t,e){var r=e.startOffset,i=e.endOffset,n=e.type,a=this.id3Track,s=this.hls;if(s){var o=s.config,l=o.enableEmsgMetadataCues,u=o.enableID3MetadataCues;a&&(l||u)&&Ve(a,r,i,"audio"===n?function(t){return t.type===We&&u}:"video"===n?function(t){return t.type===qe&&l}:function(t){return t.type===We&&u||t.type===qe&&l})}},e.onLevelUpdated=function(t,e){var r=this,i=e.details;if(this.media&&i.hasProgramDateTime&&this.hls.config.enableDateRangeMetadataCues){var n=this.dateRangeCuesAppended,a=this.id3Track,s=i.dateRanges,o=Object.keys(s);if(a)for(var l=Object.keys(n).filter((function(t){return!o.includes(t)})),u=function(){var t=l[h];Object.keys(n[t].cues).forEach((function(e){a.removeCue(n[t].cues[e])})),delete n[t]},h=l.length;h--;)u();var d=i.fragments[i.fragments.length-1];if(0!==o.length&&y(null==d?void 0:d.programDateTime)){this.id3Track||(this.id3Track=this.createTrack(this.media));for(var c=d.programDateTime/1e3-d.start,f=Xe(),g=function(){var t=o[v],e=s[t],i=Je(e.startDate,c),a=n[t],l=(null==a?void 0:a.cues)||{},u=(null==a?void 0:a.durationKnown)||!1,h=Qe,d=e.endDate;if(d)h=Je(d,c),u=!0;else if(e.endOnNext&&!u){var g=o.reduce((function(t,r){if(r!==e.id){var i=s[r];if(i.class===e.class&&i.startDate>e.startDate&&(!t||e.startDate<t.startDate))return i}return t}),null);g&&(h=Je(g.startDate,c),u=!0)}for(var m,p,y=Object.keys(e.attr),E=0;E<y.length;E++){var T=y[E];if("ID"!==(p=T)&&"CLASS"!==p&&"START-DATE"!==p&&"DURATION"!==p&&"END-DATE"!==p&&"END-ON-NEXT"!==p){var S=l[T];if(S)u&&!a.durationKnown&&(S.endTime=h);else if(f){var L=e.attr[T];P(T)&&(m=L,L=Uint8Array.from(m.replace(/^0x/,"").replace(/([\da-fA-F]{2}) ?/g,"0x$1 ").replace(/ +$/,"").split(" ")).buffer);var A=ze(f,i,h,{key:T,data:L},je);A&&(A.id=t,r.id3Track.addCue(A),l[T]=A)}}}n[t]={cues:l,dateRange:e,durationKnown:u}},v=0;v<o.length;v++)g()}}},t}(),Ze=function(){function t(t){var e=this;this.hls=void 0,this.config=void 0,this.media=null,this.levelDetails=null,this.currentTime=0,this.stallCount=0,this._latency=null,this.timeupdateHandler=function(){return e.timeupdate()},this.hls=t,this.config=t.config,this.registerListeners()}var e=t.prototype;return e.destroy=function(){this.unregisterListeners(),this.onMediaDetaching(),this.levelDetails=null,this.hls=this.timeupdateHandler=null},e.registerListeners=function(){this.hls.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),this.hls.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),this.hls.on(S.MANIFEST_LOADING,this.onManifestLoading,this),this.hls.on(S.LEVEL_UPDATED,this.onLevelUpdated,this),this.hls.on(S.ERROR,this.onError,this)},e.unregisterListeners=function(){this.hls.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),this.hls.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),this.hls.off(S.MANIFEST_LOADING,this.onManifestLoading,this),this.hls.off(S.LEVEL_UPDATED,this.onLevelUpdated,this),this.hls.off(S.ERROR,this.onError,this)},e.onMediaAttached=function(t,e){this.media=e.media,this.media.addEventListener("timeupdate",this.timeupdateHandler)},e.onMediaDetaching=function(){this.media&&(this.media.removeEventListener("timeupdate",this.timeupdateHandler),this.media=null)},e.onManifestLoading=function(){this.levelDetails=null,this._latency=null,this.stallCount=0},e.onLevelUpdated=function(t,e){var r=e.details;this.levelDetails=r,r.advanced&&this.timeupdate(),!r.live&&this.media&&this.media.removeEventListener("timeupdate",this.timeupdateHandler)},e.onError=function(t,e){var r;e.details===A.BUFFER_STALLED_ERROR&&(this.stallCount++,null!=(r=this.levelDetails)&&r.live&&w.warn("[playback-rate-controller]: Stall detected, adjusting target latency"))},e.timeupdate=function(){var t=this.media,e=this.levelDetails;if(t&&e){this.currentTime=t.currentTime;var r=this.computeLatency();if(null!==r){this._latency=r;var i=this.config,n=i.lowLatencyMode,a=i.maxLiveSyncPlaybackRate;if(n&&1!==a&&e.live){var s=this.targetLatency;if(null!==s){var o=r-s;if(o<Math.min(this.maxLatency,s+e.targetduration)&&o>.05&&this.forwardBufferLength>1){var l=Math.min(2,Math.max(1,a)),u=Math.round(2/(1+Math.exp(-.75*o-this.edgeStalled))*20)/20;t.playbackRate=Math.min(l,Math.max(1,u))}else 1!==t.playbackRate&&0!==t.playbackRate&&(t.playbackRate=1)}}}}},e.estimateLiveEdge=function(){var t=this.levelDetails;return null===t?null:t.edge+t.age},e.computeLatency=function(){var t=this.estimateLiveEdge();return null===t?null:t-this.currentTime},s(t,[{key:"latency",get:function(){return this._latency||0}},{key:"maxLatency",get:function(){var t=this.config,e=this.levelDetails;return void 0!==t.liveMaxLatencyDuration?t.liveMaxLatencyDuration:e?t.liveMaxLatencyDurationCount*e.targetduration:0}},{key:"targetLatency",get:function(){var t=this.levelDetails;if(null===t)return null;var e=t.holdBack,r=t.partHoldBack,i=t.targetduration,n=this.config,a=n.liveSyncDuration,s=n.liveSyncDurationCount,o=n.lowLatencyMode,l=this.hls.userConfig,u=o&&r||e;(l.liveSyncDuration||l.liveSyncDurationCount||0===u)&&(u=void 0!==a?a:s*i);var h=i;return u+Math.min(1*this.stallCount,h)}},{key:"liveSyncPosition",get:function(){var t=this.estimateLiveEdge(),e=this.targetLatency,r=this.levelDetails;if(null===t||null===e||null===r)return null;var i=r.edge,n=t-e-this.edgeStalled,a=i-r.totalduration,s=i-(this.config.lowLatencyMode&&r.partTarget||r.targetduration);return Math.min(Math.max(a,n),s)}},{key:"drift",get:function(){var t=this.levelDetails;return null===t?1:t.drift}},{key:"edgeStalled",get:function(){var t=this.levelDetails;if(null===t)return 0;var e=3*(this.config.lowLatencyMode&&t.partTarget||t.targetduration);return Math.max(t.age-e,0)}},{key:"forwardBufferLength",get:function(){var t=this.media,e=this.levelDetails;if(!t||!e)return 0;var r=t.buffered.length;return(r?t.buffered.end(r-1):e.edge)-this.currentTime}}]),t}(),tr=["NONE","TYPE-0","TYPE-1",null],er=["SDR","PQ","HLG"],rr="",ir="YES",nr="v2";function ar(t){var e=t.canSkipUntil,r=t.canSkipDateRanges,i=t.age;return e&&i<e/2?r?nr:ir:rr}var sr=function(){function t(t,e,r){this.msn=void 0,this.part=void 0,this.skip=void 0,this.msn=t,this.part=e,this.skip=r}return t.prototype.addDirectives=function(t){var e=new self.URL(t);return void 0!==this.msn&&e.searchParams.set("_HLS_msn",this.msn.toString()),void 0!==this.part&&e.searchParams.set("_HLS_part",this.part.toString()),this.skip&&e.searchParams.set("_HLS_skip",this.skip),e.href},t}(),or=function(){function t(t){this._attrs=void 0,this.audioCodec=void 0,this.bitrate=void 0,this.codecSet=void 0,this.url=void 0,this.frameRate=void 0,this.height=void 0,this.id=void 0,this.name=void 0,this.videoCodec=void 0,this.width=void 0,this.details=void 0,this.fragmentError=0,this.loadError=0,this.loaded=void 0,this.realBitrate=0,this.supportedPromise=void 0,this.supportedResult=void 0,this._avgBitrate=0,this._audioGroups=void 0,this._subtitleGroups=void 0,this._urlId=0,this.url=[t.url],this._attrs=[t.attrs],this.bitrate=t.bitrate,t.details&&(this.details=t.details),this.id=t.id||0,this.name=t.name,this.width=t.width||0,this.height=t.height||0,this.frameRate=t.attrs.optionalFloat("FRAME-RATE",0),this._avgBitrate=t.attrs.decimalInteger("AVERAGE-BANDWIDTH"),this.audioCodec=t.audioCodec,this.videoCodec=t.videoCodec,this.codecSet=[t.videoCodec,t.audioCodec].filter((function(t){return!!t})).map((function(t){return t.substring(0,4)})).join(","),this.addGroupId("audio",t.attrs.AUDIO),this.addGroupId("text",t.attrs.SUBTITLES)}var e=t.prototype;return e.hasAudioGroup=function(t){return lr(this._audioGroups,t)},e.hasSubtitleGroup=function(t){return lr(this._subtitleGroups,t)},e.addGroupId=function(t,e){if(e)if("audio"===t){var r=this._audioGroups;r||(r=this._audioGroups=[]),-1===r.indexOf(e)&&r.push(e)}else if("text"===t){var i=this._subtitleGroups;i||(i=this._subtitleGroups=[]),-1===i.indexOf(e)&&i.push(e)}},e.addFallback=function(){},s(t,[{key:"maxBitrate",get:function(){return Math.max(this.realBitrate,this.bitrate)}},{key:"averageBitrate",get:function(){return this._avgBitrate||this.realBitrate||this.bitrate}},{key:"attrs",get:function(){return this._attrs[0]}},{key:"codecs",get:function(){return this.attrs.CODECS||""}},{key:"pathwayId",get:function(){return this.attrs["PATHWAY-ID"]||"."}},{key:"videoRange",get:function(){return this.attrs["VIDEO-RANGE"]||"SDR"}},{key:"score",get:function(){return this.attrs.optionalFloat("SCORE",0)}},{key:"uri",get:function(){return this.url[0]||""}},{key:"audioGroups",get:function(){return this._audioGroups}},{key:"subtitleGroups",get:function(){return this._subtitleGroups}},{key:"urlId",get:function(){return 0},set:function(t){}},{key:"audioGroupIds",get:function(){return this.audioGroups?[this.audioGroupId]:void 0}},{key:"textGroupIds",get:function(){return this.subtitleGroups?[this.textGroupId]:void 0}},{key:"audioGroupId",get:function(){var t;return null==(t=this.audioGroups)?void 0:t[0]}},{key:"textGroupId",get:function(){var t;return null==(t=this.subtitleGroups)?void 0:t[0]}}]),t}();function lr(t,e){return!(!e||!t)&&-1!==t.indexOf(e)}function ur(t,e){var r=e.startPTS;if(y(r)){var i,n=0;e.sn>t.sn?(n=r-t.start,i=t):(n=t.start-r,i=e),i.duration!==n&&(i.duration=n)}else e.sn>t.sn?t.cc===e.cc&&t.minEndPTS?e.start=t.start+(t.minEndPTS-t.start):e.start=t.start+t.duration:e.start=Math.max(t.start-e.duration,0)}function hr(t,e,r,i,n,a){i-r<=0&&(w.warn("Fragment should have a positive duration",e),i=r+e.duration,a=n+e.duration);var s=r,o=i,l=e.startPTS,u=e.endPTS;if(y(l)){var h=Math.abs(l-r);y(e.deltaPTS)?e.deltaPTS=Math.max(h,e.deltaPTS):e.deltaPTS=h,s=Math.max(r,l),r=Math.min(r,l),n=Math.min(n,e.startDTS),o=Math.min(i,u),i=Math.max(i,u),a=Math.max(a,e.endDTS)}var d=r-e.start;0!==e.start&&(e.start=r),e.duration=i-e.start,e.startPTS=r,e.maxStartPTS=s,e.startDTS=n,e.endPTS=i,e.minEndPTS=o,e.endDTS=a;var c,f=e.sn;if(!t||f<t.startSN||f>t.endSN)return 0;var g=f-t.startSN,v=t.fragments;for(v[g]=e,c=g;c>0;c--)ur(v[c],v[c-1]);for(c=g;c<v.length-1;c++)ur(v[c],v[c+1]);return t.fragmentHint&&ur(v[v.length-1],t.fragmentHint),t.PTSKnown=t.alignedSliding=!0,d}function dr(t,e){for(var r=null,i=t.fragments,n=i.length-1;n>=0;n--){var a=i[n].initSegment;if(a){r=a;break}}t.fragmentHint&&delete t.fragmentHint.endPTS;var s,l,u,h,d,c=0;if(function(t,e,r){for(var i=e.skippedSegments,n=Math.max(t.startSN,e.startSN)-e.startSN,a=(t.fragmentHint?1:0)+(i?e.endSN:Math.min(t.endSN,e.endSN))-e.startSN,s=e.startSN-t.startSN,o=e.fragmentHint?e.fragments.concat(e.fragmentHint):e.fragments,l=t.fragmentHint?t.fragments.concat(t.fragmentHint):t.fragments,u=n;u<=a;u++){var h=l[s+u],d=o[u];i&&!d&&u<i&&(d=e.fragments[u]=h),h&&d&&r(h,d)}}(t,e,(function(t,i){t.relurl&&(c=t.cc-i.cc),y(t.startPTS)&&y(t.endPTS)&&(i.start=i.startPTS=t.startPTS,i.startDTS=t.startDTS,i.maxStartPTS=t.maxStartPTS,i.endPTS=t.endPTS,i.endDTS=t.endDTS,i.minEndPTS=t.minEndPTS,i.duration=t.endPTS-t.startPTS,i.duration&&(s=i),e.PTSKnown=e.alignedSliding=!0),i.elementaryStreams=t.elementaryStreams,i.loader=t.loader,i.stats=t.stats,t.initSegment&&(i.initSegment=t.initSegment,r=t.initSegment)})),r&&(e.fragmentHint?e.fragments.concat(e.fragmentHint):e.fragments).forEach((function(t){var e;!t||t.initSegment&&t.initSegment.relurl!==(null==(e=r)?void 0:e.relurl)||(t.initSegment=r)})),e.skippedSegments)if(e.deltaUpdateFailed=e.fragments.some((function(t){return!t})),e.deltaUpdateFailed){w.warn("[level-helper] Previous playlist missing segments skipped in delta playlist");for(var f=e.skippedSegments;f--;)e.fragments.shift();e.startSN=e.fragments[0].sn,e.startCC=e.fragments[0].cc}else e.canSkipDateRanges&&(e.dateRanges=(l=t.dateRanges,u=e.dateRanges,h=e.recentlyRemovedDateranges,d=o({},l),h&&h.forEach((function(t){delete d[t]})),Object.keys(u).forEach((function(t){var e=new F(u[t].attr,d[t]);e.isValid?d[t]=e:w.warn('Ignoring invalid Playlist Delta Update DATERANGE tag: "'+JSON.stringify(u[t].attr)+'"')})),d));var g=e.fragments;if(c){w.warn("discontinuity sliding from playlist, take drift into account");for(var v=0;v<g.length;v++)g[v].cc+=c}e.skippedSegments&&(e.startCC=e.fragments[0].cc),function(t,e,r){if(t&&e)for(var i=0,n=0,a=t.length;n<=a;n++){var s=t[n],o=e[n+i];s&&o&&s.index===o.index&&s.fragment.sn===o.fragment.sn?r(s,o):i--}}(t.partList,e.partList,(function(t,e){e.elementaryStreams=t.elementaryStreams,e.stats=t.stats})),s?hr(e,s,s.startPTS,s.endPTS,s.startDTS,s.endDTS):cr(t,e),g.length&&(e.totalduration=e.edge-g[0].start),e.driftStartTime=t.driftStartTime,e.driftStart=t.driftStart;var m=e.advancedDateTime;if(e.advanced&&m){var p=e.edge;e.driftStart||(e.driftStartTime=m,e.driftStart=p),e.driftEndTime=m,e.driftEnd=p}else e.driftEndTime=t.driftEndTime,e.driftEnd=t.driftEnd,e.advancedDateTime=t.advancedDateTime}function cr(t,e){var r=e.startSN+e.skippedSegments-t.startSN,i=t.fragments;r<0||r>=i.length||fr(e,i[r].start)}function fr(t,e){if(e){for(var r=t.fragments,i=t.skippedSegments;i<r.length;i++)r[i].start+=e;t.fragmentHint&&(t.fragmentHint.start+=e)}}function gr(t,e,r){var i;return null!=t&&t.details?vr(null==(i=t.details)?void 0:i.partList,e,r):null}function vr(t,e,r){if(t)for(var i=t.length;i--;){var n=t[i];if(n.index===r&&n.fragment.sn===e)return n}return null}function mr(t){t.forEach((function(t,e){var r=t.details;null!=r&&r.fragments&&r.fragments.forEach((function(t){t.level=e}))}))}function pr(t){switch(t.details){case A.FRAG_LOAD_TIMEOUT:case A.KEY_LOAD_TIMEOUT:case A.LEVEL_LOAD_TIMEOUT:case A.MANIFEST_LOAD_TIMEOUT:return!0}return!1}function yr(t,e){var r=pr(e);return t.default[(r?"timeout":"error")+"Retry"]}function Er(t,e){var r="linear"===t.backoff?1:Math.pow(2,e);return Math.min(r*t.retryDelayMs,t.maxRetryDelayMs)}function Tr(t){return i(i({},t),{errorRetry:null,timeoutRetry:null})}function Sr(t,e,r,i){if(!t)return!1;var n=null==i?void 0:i.code,a=e<t.maxNumRetry&&(function(t){return 0===t&&!1===navigator.onLine||!!t&&(t<400||t>499)}(n)||!!r);return t.shouldRetry?t.shouldRetry(t,e,r,i,a):a}var Lr=function(t,e){for(var r=0,i=t.length-1,n=null,a=null;r<=i;){var s=e(a=t[n=(r+i)/2|0]);if(s>0)r=n+1;else{if(!(s<0))return a;i=n-1}}return null};function Ar(t,e,r,i,n){void 0===r&&(r=0),void 0===i&&(i=0),void 0===n&&(n=.005);var a=null;if(t){a=e[t.sn-e[0].sn+1]||null;var s=t.endDTS-r;s>0&&s<15e-7&&(r+=15e-7)}else 0===r&&0===e[0].start&&(a=e[0]);if(a&&((!t||t.level===a.level)&&0===Rr(r,i,a)||function(t,e,r){if(e&&0===e.start&&e.level<t.level&&(e.endPTS||0)>0){var i=e.tagList.reduce((function(t,e){return"INF"===e[0]&&(t+=parseFloat(e[1])),t}),r);return t.start<=i}return!1}(a,t,Math.min(n,i))))return a;var o=Lr(e,Rr.bind(null,r,i));return!o||o===t&&a?a:o}function Rr(t,e,r){if(void 0===t&&(t=0),void 0===e&&(e=0),r.start<=t&&r.start+r.duration>t)return 0;var i=Math.min(e,r.duration+(r.deltaPTS?r.deltaPTS:0));return r.start+r.duration-i<=t?1:r.start-i>t&&r.start?-1:0}function br(t,e,r){var i=1e3*Math.min(e,r.duration+(r.deltaPTS?r.deltaPTS:0));return(r.endProgramDateTime||0)-i>t}var kr=0,Dr=2,Ir=3,wr=5,Cr=0,_r=1,xr=2,Pr=function(){function t(t){this.hls=void 0,this.playlistError=0,this.penalizedRenditions={},this.log=void 0,this.warn=void 0,this.error=void 0,this.hls=t,this.log=w.log.bind(w,"[info]:"),this.warn=w.warn.bind(w,"[warning]:"),this.error=w.error.bind(w,"[error]:"),this.registerListeners()}var e=t.prototype;return e.registerListeners=function(){var t=this.hls;t.on(S.ERROR,this.onError,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.LEVEL_UPDATED,this.onLevelUpdated,this)},e.unregisterListeners=function(){var t=this.hls;t&&(t.off(S.ERROR,this.onError,this),t.off(S.ERROR,this.onErrorOut,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.LEVEL_UPDATED,this.onLevelUpdated,this))},e.destroy=function(){this.unregisterListeners(),this.hls=null,this.penalizedRenditions={}},e.startLoad=function(t){},e.stopLoad=function(){this.playlistError=0},e.getVariantLevelIndex=function(t){return(null==t?void 0:t.type)===Fe?t.level:this.hls.loadLevel},e.onManifestLoading=function(){this.playlistError=0,this.penalizedRenditions={}},e.onLevelUpdated=function(){this.playlistError=0},e.onError=function(t,e){var r,i;if(!e.fatal){var n=this.hls,a=e.context;switch(e.details){case A.FRAG_LOAD_ERROR:case A.FRAG_LOAD_TIMEOUT:case A.KEY_LOAD_ERROR:case A.KEY_LOAD_TIMEOUT:return void(e.errorAction=this.getFragRetryOrSwitchAction(e));case A.FRAG_PARSING_ERROR:if(null!=(r=e.frag)&&r.gap)return void(e.errorAction={action:kr,flags:Cr});case A.FRAG_GAP:case A.FRAG_DECRYPT_ERROR:return e.errorAction=this.getFragRetryOrSwitchAction(e),void(e.errorAction.action=Dr);case A.LEVEL_EMPTY_ERROR:case A.LEVEL_PARSING_ERROR:var s,o,l=e.parent===Fe?e.level:n.loadLevel;return void(e.details===A.LEVEL_EMPTY_ERROR&&null!=(s=e.context)&&null!=(o=s.levelDetails)&&o.live?e.errorAction=this.getPlaylistRetryOrSwitchAction(e,l):(e.levelRetry=!1,e.errorAction=this.getLevelSwitchAction(e,l)));case A.LEVEL_LOAD_ERROR:case A.LEVEL_LOAD_TIMEOUT:return void("number"==typeof(null==a?void 0:a.level)&&(e.errorAction=this.getPlaylistRetryOrSwitchAction(e,a.level)));case A.AUDIO_TRACK_LOAD_ERROR:case A.AUDIO_TRACK_LOAD_TIMEOUT:case A.SUBTITLE_LOAD_ERROR:case A.SUBTITLE_TRACK_LOAD_TIMEOUT:if(a){var u=n.levels[n.loadLevel];if(u&&(a.type===xe&&u.hasAudioGroup(a.groupId)||a.type===Pe&&u.hasSubtitleGroup(a.groupId)))return e.errorAction=this.getPlaylistRetryOrSwitchAction(e,n.loadLevel),e.errorAction.action=Dr,void(e.errorAction.flags=_r)}return;case A.KEY_SYSTEM_STATUS_OUTPUT_RESTRICTED:var h=n.levels[n.loadLevel],d=null==h?void 0:h.attrs["HDCP-LEVEL"];return void(d?e.errorAction={action:Dr,flags:xr,hdcpLevel:d}:this.keySystemError(e));case A.BUFFER_ADD_CODEC_ERROR:case A.REMUX_ALLOC_ERROR:case A.BUFFER_APPEND_ERROR:return void(e.errorAction=this.getLevelSwitchAction(e,null!=(i=e.level)?i:n.loadLevel));case A.INTERNAL_EXCEPTION:case A.BUFFER_APPENDING_ERROR:case A.BUFFER_FULL_ERROR:case A.LEVEL_SWITCH_ERROR:case A.BUFFER_STALLED_ERROR:case A.BUFFER_SEEK_OVER_HOLE:case A.BUFFER_NUDGE_ON_STALL:return void(e.errorAction={action:kr,flags:Cr})}e.type===L.KEY_SYSTEM_ERROR&&this.keySystemError(e)}},e.keySystemError=function(t){var e=this.getVariantLevelIndex(t.frag);t.levelRetry=!1,t.errorAction=this.getLevelSwitchAction(t,e)},e.getPlaylistRetryOrSwitchAction=function(t,e){var r=yr(this.hls.config.playlistLoadPolicy,t),i=this.playlistError++;if(Sr(r,i,pr(t),t.response))return{action:wr,flags:Cr,retryConfig:r,retryCount:i};var n=this.getLevelSwitchAction(t,e);return r&&(n.retryConfig=r,n.retryCount=i),n},e.getFragRetryOrSwitchAction=function(t){var e=this.hls,r=this.getVariantLevelIndex(t.frag),i=e.levels[r],n=e.config,a=n.fragLoadPolicy,s=n.keyLoadPolicy,o=yr(t.details.startsWith("key")?s:a,t),l=e.levels.reduce((function(t,e){return t+e.fragmentError}),0);if(i&&(t.details!==A.FRAG_GAP&&i.fragmentError++,Sr(o,l,pr(t),t.response)))return{action:wr,flags:Cr,retryConfig:o,retryCount:l};var u=this.getLevelSwitchAction(t,r);return o&&(u.retryConfig=o,u.retryCount=l),u},e.getLevelSwitchAction=function(t,e){var r=this.hls;null==e&&(e=r.loadLevel);var i=this.hls.levels[e];if(i){var n,a,s=t.details;i.loadError++,s===A.BUFFER_APPEND_ERROR&&i.fragmentError++;var o=-1,l=r.levels,u=r.loadLevel,h=r.minAutoLevel,d=r.maxAutoLevel;r.autoLevelEnabled||(r.loadLevel=-1);for(var c,f=null==(n=t.frag)?void 0:n.type,g=(f===Me&&s===A.FRAG_PARSING_ERROR||"audio"===t.sourceBufferName&&(s===A.BUFFER_ADD_CODEC_ERROR||s===A.BUFFER_APPEND_ERROR))&&l.some((function(t){var e=t.audioCodec;return i.audioCodec!==e})),v="video"===t.sourceBufferName&&(s===A.BUFFER_ADD_CODEC_ERROR||s===A.BUFFER_APPEND_ERROR)&&l.some((function(t){var e=t.codecSet,r=t.audioCodec;return i.codecSet!==e&&i.audioCodec===r})),m=null!=(a=t.context)?a:{},p=m.type,y=m.groupId,E=function(){var e=(T+u)%l.length;if(e!==u&&e>=h&&e<=d&&0===l[e].loadError){var r,n,a=l[e];if(s===A.FRAG_GAP&&f===Fe&&t.frag){var c=l[e].details;if(c){var m=Ar(t.frag,c.fragments,t.frag.start);if(null!=m&&m.gap)return 0}}else{if(p===xe&&a.hasAudioGroup(y)||p===Pe&&a.hasSubtitleGroup(y))return 0;if(f===Me&&null!=(r=i.audioGroups)&&r.some((function(t){return a.hasAudioGroup(t)}))||f===Oe&&null!=(n=i.subtitleGroups)&&n.some((function(t){return a.hasSubtitleGroup(t)}))||g&&i.audioCodec===a.audioCodec||!g&&i.audioCodec!==a.audioCodec||v&&i.codecSet===a.codecSet)return 0}return o=e,1}},T=l.length;T--&&(0===(c=E())||1!==c););if(o>-1&&r.loadLevel!==o)return t.levelRetry=!0,this.playlistError=0,{action:Dr,flags:Cr,nextAutoLevel:o}}return{action:Dr,flags:_r}},e.onErrorOut=function(t,e){var r;switch(null==(r=e.errorAction)?void 0:r.action){case kr:break;case Dr:this.sendAlternateToPenaltyBox(e),e.errorAction.resolved||e.details===A.FRAG_GAP?/MediaSource readyState: ended/.test(e.error.message)&&(this.warn('MediaSource ended after "'+e.sourceBufferName+'" sourceBuffer append error. Attempting to recover from media error.'),this.hls.recoverMediaError()):e.fatal=!0}e.fatal&&this.hls.stopLoad()},e.sendAlternateToPenaltyBox=function(t){var e=this.hls,r=t.errorAction;if(r){var i=r.flags,n=r.hdcpLevel,a=r.nextAutoLevel;switch(i){case Cr:this.switchLevel(t,a);break;case xr:n&&(e.maxHdcpLevel=tr[tr.indexOf(n)-1],r.resolved=!0),this.warn('Restricting playback to HDCP-LEVEL of "'+e.maxHdcpLevel+'" or lower')}r.resolved||this.switchLevel(t,a)}},e.switchLevel=function(t,e){void 0!==e&&t.errorAction&&(this.warn("switching to level "+e+" after "+t.details),this.hls.nextAutoLevel=e,t.errorAction.resolved=!0,this.hls.nextLoadLevel=this.hls.nextAutoLevel)},t}(),Fr=function(){function t(t,e){this.hls=void 0,this.timer=-1,this.requestScheduled=-1,this.canLoad=!1,this.log=void 0,this.warn=void 0,this.log=w.log.bind(w,e+":"),this.warn=w.warn.bind(w,e+":"),this.hls=t}var e=t.prototype;return e.destroy=function(){this.clearTimer(),this.hls=this.log=this.warn=null},e.clearTimer=function(){-1!==this.timer&&(self.clearTimeout(this.timer),this.timer=-1)},e.startLoad=function(){this.canLoad=!0,this.requestScheduled=-1,this.loadPlaylist()},e.stopLoad=function(){this.canLoad=!1,this.clearTimer()},e.switchParams=function(t,e,r){var i=null==e?void 0:e.renditionReports;if(i){for(var n=-1,a=0;a<i.length;a++){var s=i[a],o=void 0;try{o=new self.URL(s.URI,e.url).href}catch(t){w.warn("Could not construct new URL for Rendition Report: "+t),o=s.URI||""}if(o===t){n=a;break}o===t.substring(0,o.length)&&(n=a)}if(-1!==n){var l=i[n],u=parseInt(l["LAST-MSN"])||(null==e?void 0:e.lastPartSn),h=parseInt(l["LAST-PART"])||(null==e?void 0:e.lastPartIndex);if(this.hls.config.lowLatencyMode){var d=Math.min(e.age-e.partTarget,e.targetduration);h>=0&&d>e.partTarget&&(h+=1)}var c=r&&ar(r);return new sr(u,h>=0?h:void 0,c)}}},e.loadPlaylist=function(t){-1===this.requestScheduled&&(this.requestScheduled=self.performance.now())},e.shouldLoadPlaylist=function(t){return this.canLoad&&!!t&&!!t.url&&(!t.details||t.details.live)},e.shouldReloadPlaylist=function(t){return-1===this.timer&&-1===this.requestScheduled&&this.shouldLoadPlaylist(t)},e.playlistLoaded=function(t,e,r){var i=this,n=e.details,a=e.stats,s=self.performance.now(),o=a.loading.first?Math.max(0,s-a.loading.first):0;if(n.advancedDateTime=Date.now()-o,n.live||null!=r&&r.live){if(n.reloaded(r),r&&this.log("live playlist "+t+" "+(n.advanced?"REFRESHED "+n.lastPartSn+"-"+n.lastPartIndex:n.updated?"UPDATED":"MISSED")),r&&n.fragments.length>0&&dr(r,n),!this.canLoad||!n.live)return;var l,u=void 0,h=void 0;if(n.canBlockReload&&n.endSN&&n.advanced){var d=this.hls.config.lowLatencyMode,c=n.lastPartSn,f=n.endSN,g=n.lastPartIndex,v=c===f;-1!==g?(u=v?f+1:c,h=v?d?0:g:g+1):u=f+1;var m=n.age,p=m+n.ageHeader,y=Math.min(p-n.partTarget,1.5*n.targetduration);if(y>0){if(r&&y>r.tuneInGoal)this.warn("CDN Tune-in goal increased from: "+r.tuneInGoal+" to: "+y+" with playlist age: "+n.age),y=0;else{var E=Math.floor(y/n.targetduration);u+=E,void 0!==h&&(h+=Math.round(y%n.targetduration/n.partTarget)),this.log("CDN Tune-in age: "+n.ageHeader+"s last advanced "+m.toFixed(2)+"s goal: "+y+" skip sn "+E+" to part "+h)}n.tuneInGoal=y}if(l=this.getDeliveryDirectives(n,e.deliveryDirectives,u,h),d||!v)return void this.loadPlaylist(l)}else(n.canBlockReload||n.canSkipUntil)&&(l=this.getDeliveryDirectives(n,e.deliveryDirectives,u,h));var T=this.hls.mainForwardBufferInfo,S=T?T.end-T.len:0,L=function(t,e){void 0===e&&(e=1/0);var r=1e3*t.targetduration;if(t.updated){var i=t.fragments;if(i.length&&4*r>e){var n=1e3*i[i.length-1].duration;n<r&&(r=n)}}else r/=2;return Math.round(r)}(n,1e3*(n.edge-S));n.updated&&s>this.requestScheduled+L&&(this.requestScheduled=a.loading.start),void 0!==u&&n.canBlockReload?this.requestScheduled=a.loading.first+L-(1e3*n.partTarget||1e3):-1===this.requestScheduled||this.requestScheduled+L<s?this.requestScheduled=s:this.requestScheduled-s<=0&&(this.requestScheduled+=L);var A=this.requestScheduled-s;A=Math.max(0,A),this.log("reload live playlist "+t+" in "+Math.round(A)+" ms"),this.timer=self.setTimeout((function(){return i.loadPlaylist(l)}),A)}else this.clearTimer()},e.getDeliveryDirectives=function(t,e,r,i){var n=ar(t);return null!=e&&e.skip&&t.deltaUpdateFailed&&(r=e.msn,i=e.part,n=rr),new sr(r,i,n)},e.checkRetry=function(t){var e=this,r=t.details,i=pr(t),n=t.errorAction,a=n||{},s=a.action,o=a.retryCount,l=void 0===o?0:o,u=a.retryConfig,h=!!n&&!!u&&(s===wr||!n.resolved&&s===Dr);if(h){var d;if(this.requestScheduled=-1,l>=u.maxNumRetry)return!1;if(i&&null!=(d=t.context)&&d.deliveryDirectives)this.warn("Retrying playlist loading "+(l+1)+"/"+u.maxNumRetry+' after "'+r+'" without delivery-directives'),this.loadPlaylist();else{var c=Er(u,l);this.timer=self.setTimeout((function(){return e.loadPlaylist()}),c),this.warn("Retrying playlist loading "+(l+1)+"/"+u.maxNumRetry+' after "'+r+'" in '+c+"ms")}t.levelRetry=!0,n.resolved=!0}return h},t}(),Mr=function(){function t(t,e,r){void 0===e&&(e=0),void 0===r&&(r=0),this.halfLife=void 0,this.alpha_=void 0,this.estimate_=void 0,this.totalWeight_=void 0,this.halfLife=t,this.alpha_=t?Math.exp(Math.log(.5)/t):0,this.estimate_=e,this.totalWeight_=r}var e=t.prototype;return e.sample=function(t,e){var r=Math.pow(this.alpha_,t);this.estimate_=e*(1-r)+r*this.estimate_,this.totalWeight_+=t},e.getTotalWeight=function(){return this.totalWeight_},e.getEstimate=function(){if(this.alpha_){var t=1-Math.pow(this.alpha_,this.totalWeight_);if(t)return this.estimate_/t}return this.estimate_},t}(),Or=function(){function t(t,e,r,i){void 0===i&&(i=100),this.defaultEstimate_=void 0,this.minWeight_=void 0,this.minDelayMs_=void 0,this.slow_=void 0,this.fast_=void 0,this.defaultTTFB_=void 0,this.ttfb_=void 0,this.defaultEstimate_=r,this.minWeight_=.001,this.minDelayMs_=50,this.slow_=new Mr(t),this.fast_=new Mr(e),this.defaultTTFB_=i,this.ttfb_=new Mr(t)}var e=t.prototype;return e.update=function(t,e){var r=this.slow_,i=this.fast_,n=this.ttfb_;r.halfLife!==t&&(this.slow_=new Mr(t,r.getEstimate(),r.getTotalWeight())),i.halfLife!==e&&(this.fast_=new Mr(e,i.getEstimate(),i.getTotalWeight())),n.halfLife!==t&&(this.ttfb_=new Mr(t,n.getEstimate(),n.getTotalWeight()))},e.sample=function(t,e){var r=(t=Math.max(t,this.minDelayMs_))/1e3,i=8*e/r;this.fast_.sample(r,i),this.slow_.sample(r,i)},e.sampleTTFB=function(t){var e=t/1e3,r=Math.sqrt(2)*Math.exp(-Math.pow(e,2)/2);this.ttfb_.sample(r,Math.max(t,5))},e.canEstimate=function(){return this.fast_.getTotalWeight()>=this.minWeight_},e.getEstimate=function(){return this.canEstimate()?Math.min(this.fast_.getEstimate(),this.slow_.getEstimate()):this.defaultEstimate_},e.getEstimateTTFB=function(){return this.ttfb_.getTotalWeight()>=this.minWeight_?this.ttfb_.getEstimate():this.defaultTTFB_},e.destroy=function(){},t}(),Nr={supported:!0,configurations:[],decodingInfoResults:[{supported:!0,powerEfficient:!0,smooth:!0}]},Ur={};function Br(t,e,r){var n=t.videoCodec,a=t.audioCodec;if(!n||!a||!r)return Promise.resolve(Nr);var s={width:t.width,height:t.height,bitrate:Math.ceil(Math.max(.9*t.bitrate,t.averageBitrate)),framerate:t.frameRate||30},o=t.videoRange;"SDR"!==o&&(s.transferFunction=o.toLowerCase());var l=n.split(",").map((function(t){return{type:"media-source",video:i(i({},s),{},{contentType:he(t,"video")})}}));return a&&t.audioGroups&&t.audioGroups.forEach((function(t){var r;t&&(null==(r=e.groups[t])||r.tracks.forEach((function(e){if(e.groupId===t){var r=e.channels||"",i=parseFloat(r);y(i)&&i>2&&l.push.apply(l,a.split(",").map((function(t){return{type:"media-source",audio:{contentType:he(t,"audio"),channels:""+i}}})))}})))})),Promise.all(l.map((function(t){var e=function(t){var e=t.audio,r=t.video,i=r||e;if(i){var n=i.contentType.split('"')[1];if(r)return"r"+r.height+"x"+r.width+"f"+Math.ceil(r.framerate)+(r.transferFunction||"sd")+"_"+n+"_"+Math.ceil(r.bitrate/1e5);if(e)return"c"+e.channels+(e.spatialRendering?"s":"n")+"_"+n}return""}(t);return Ur[e]||(Ur[e]=r.decodingInfo(t))}))).then((function(t){return{supported:!t.some((function(t){return!t.supported})),configurations:l,decodingInfoResults:t}})).catch((function(t){return{supported:!1,configurations:l,decodingInfoResults:[],error:t}}))}function Gr(t,e){var r=!1,i=[];return t&&(r="SDR"!==t,i=[t]),e&&(i=e.allowedVideoRanges||er.slice(0),i=(r=void 0!==e.preferHDR?e.preferHDR:function(){if("function"==typeof matchMedia){var t=matchMedia("(dynamic-range: high)"),e=matchMedia("bad query");if(t.media!==e.media)return!0===t.matches}return!1}())?i.filter((function(t){return"SDR"!==t})):["SDR"]),{preferHDR:r,allowedVideoRanges:i}}function Kr(t,e){w.log('[abr] start candidates with "'+t+'" ignored because '+e)}function Hr(t,e,r){if("attrs"in t){var i=e.indexOf(t);if(-1!==i)return i}for(var n=0;n<e.length;n++)if(Vr(t,e[n],r))return n;return-1}function Vr(t,e,r){var i=t.groupId,n=t.name,a=t.lang,s=t.assocLang,o=t.characteristics,l=t.default,u=t.forced;return(void 0===i||e.groupId===i)&&(void 0===n||e.name===n)&&(void 0===a||e.lang===a)&&(void 0===a||e.assocLang===s)&&(void 0===l||e.default===l)&&(void 0===u||e.forced===u)&&(void 0===o||function(t,e){void 0===e&&(e="");var r=t.split(","),i=e.split(",");return r.length===i.length&&!r.some((function(t){return-1===i.indexOf(t)}))}(o,e.characteristics))&&(void 0===r||r(t,e))}function Yr(t,e){var r=t.audioCodec,i=t.channels;return!(void 0!==r&&(e.audioCodec||"").substring(0,4)!==r.substring(0,4)||void 0!==i&&i!==(e.channels||"2"))}function Wr(t,e,r){for(var i=e;i>-1;i--)if(r(t[i]))return i;for(var n=e+1;n<t.length;n++)if(r(t[n]))return n;return-1}var jr=function(){function t(t){var e=this;this.hls=void 0,this.lastLevelLoadSec=0,this.lastLoadedFragLevel=-1,this.firstSelection=-1,this._nextAutoLevel=-1,this.nextAutoLevelKey="",this.audioTracksByGroup=null,this.codecTiers=null,this.timer=-1,this.fragCurrent=null,this.partCurrent=null,this.bitrateTestDelay=0,this.bwEstimator=void 0,this._abandonRulesCheck=function(){var t=e.fragCurrent,r=e.partCurrent,i=e.hls,n=i.autoLevelEnabled,a=i.media;if(t&&a){var s=performance.now(),o=r?r.stats:t.stats,l=r?r.duration:t.duration,u=s-o.loading.start,h=i.minAutoLevel;if(o.aborted||o.loaded&&o.loaded===o.total||t.level<=h)return e.clearTimer(),void(e._nextAutoLevel=-1);if(n&&!a.paused&&a.playbackRate&&a.readyState){var d=i.mainForwardBufferInfo;if(null!==d){var c=e.bwEstimator.getEstimateTTFB(),f=Math.abs(a.playbackRate);if(!(u<=Math.max(c,l/(2*f)*1e3))){var g=d.len/f,v=o.loading.first?o.loading.first-o.loading.start:-1,m=o.loaded&&v>-1,p=e.getBwEstimate(),E=i.levels,T=E[t.level],L=o.total||Math.max(o.loaded,Math.round(l*T.averageBitrate/8)),A=m?u-v:u;A<1&&m&&(A=Math.min(u,8*o.loaded/p));var R=m?1e3*o.loaded/A:0,b=R?(L-o.loaded)/R:8*L/p+c/1e3;if(!(b<=g)){var k,D=R?8*R:p,I=Number.POSITIVE_INFINITY;for(k=t.level-1;k>h;k--){var C=E[k].maxBitrate;if((I=e.getTimeToLoadFrag(c/1e3,D,l*C,!E[k].details))<g)break}if(!(I>=b||I>10*l)){i.nextLoadLevel=i.nextAutoLevel=k,m?e.bwEstimator.sample(u-Math.min(c,v),o.loaded):e.bwEstimator.sampleTTFB(u);var _=E[k].maxBitrate;e.getBwEstimate()*e.hls.config.abrBandWidthUpFactor>_&&e.resetEstimator(_),e.clearTimer(),w.warn("[abr] Fragment "+t.sn+(r?" part "+r.index:"")+" of level "+t.level+" is loading too slowly;\n      Time to underbuffer: "+g.toFixed(3)+" s\n      Estimated load time for current fragment: "+b.toFixed(3)+" s\n      Estimated load time for down switch fragment: "+I.toFixed(3)+" s\n      TTFB estimate: "+(0|v)+" ms\n      Current BW estimate: "+(y(p)?0|p:"Unknown")+" bps\n      New BW estimate: "+(0|e.getBwEstimate())+" bps\n      Switching to level "+k+" @ "+(0|_)+" bps"),i.trigger(S.FRAG_LOAD_EMERGENCY_ABORTED,{frag:t,part:r,stats:o})}}}}}}},this.hls=t,this.bwEstimator=this.initEstimator(),this.registerListeners()}var e=t.prototype;return e.resetEstimator=function(t){t&&(w.log("setting initial bwe to "+t),this.hls.config.abrEwmaDefaultEstimate=t),this.firstSelection=-1,this.bwEstimator=this.initEstimator()},e.initEstimator=function(){var t=this.hls.config;return new Or(t.abrEwmaSlowVoD,t.abrEwmaFastVoD,t.abrEwmaDefaultEstimate)},e.registerListeners=function(){var t=this.hls;t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.FRAG_LOADING,this.onFragLoading,this),t.on(S.FRAG_LOADED,this.onFragLoaded,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this),t.on(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.on(S.LEVEL_LOADED,this.onLevelLoaded,this),t.on(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.on(S.MAX_AUTO_LEVEL_UPDATED,this.onMaxAutoLevelUpdated,this),t.on(S.ERROR,this.onError,this)},e.unregisterListeners=function(){var t=this.hls;t&&(t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.FRAG_LOADING,this.onFragLoading,this),t.off(S.FRAG_LOADED,this.onFragLoaded,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this),t.off(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.off(S.LEVEL_LOADED,this.onLevelLoaded,this),t.off(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.off(S.MAX_AUTO_LEVEL_UPDATED,this.onMaxAutoLevelUpdated,this),t.off(S.ERROR,this.onError,this))},e.destroy=function(){this.unregisterListeners(),this.clearTimer(),this.hls=this._abandonRulesCheck=null,this.fragCurrent=this.partCurrent=null},e.onManifestLoading=function(t,e){this.lastLoadedFragLevel=-1,this.firstSelection=-1,this.lastLevelLoadSec=0,this.fragCurrent=this.partCurrent=null,this.onLevelsUpdated(),this.clearTimer()},e.onLevelsUpdated=function(){this.lastLoadedFragLevel>-1&&this.fragCurrent&&(this.lastLoadedFragLevel=this.fragCurrent.level),this._nextAutoLevel=-1,this.onMaxAutoLevelUpdated(),this.codecTiers=null,this.audioTracksByGroup=null},e.onMaxAutoLevelUpdated=function(){this.firstSelection=-1,this.nextAutoLevelKey=""},e.onFragLoading=function(t,e){var r,i=e.frag;this.ignoreFragment(i)||(i.bitrateTest||(this.fragCurrent=i,this.partCurrent=null!=(r=e.part)?r:null),this.clearTimer(),this.timer=self.setInterval(this._abandonRulesCheck,100))},e.onLevelSwitching=function(t,e){this.clearTimer()},e.onError=function(t,e){if(!e.fatal)switch(e.details){case A.BUFFER_ADD_CODEC_ERROR:case A.BUFFER_APPEND_ERROR:this.lastLoadedFragLevel=-1,this.firstSelection=-1;break;case A.FRAG_LOAD_TIMEOUT:var r=e.frag,i=this.fragCurrent,n=this.partCurrent;if(r&&i&&r.sn===i.sn&&r.level===i.level){var a=performance.now(),s=n?n.stats:r.stats,o=a-s.loading.start,l=s.loading.first?s.loading.first-s.loading.start:-1;if(s.loaded&&l>-1){var u=this.bwEstimator.getEstimateTTFB();this.bwEstimator.sample(o-Math.min(u,l),s.loaded)}else this.bwEstimator.sampleTTFB(o)}}},e.getTimeToLoadFrag=function(t,e,r,i){return t+r/e+(i?this.lastLevelLoadSec:0)},e.onLevelLoaded=function(t,e){var r=this.hls.config,i=e.stats.loading,n=i.end-i.start;y(n)&&(this.lastLevelLoadSec=n/1e3),e.details.live?this.bwEstimator.update(r.abrEwmaSlowLive,r.abrEwmaFastLive):this.bwEstimator.update(r.abrEwmaSlowVoD,r.abrEwmaFastVoD)},e.onFragLoaded=function(t,e){var r=e.frag,i=e.part,n=i?i.stats:r.stats;if(r.type===Fe&&this.bwEstimator.sampleTTFB(n.loading.first-n.loading.start),!this.ignoreFragment(r)){if(this.clearTimer(),r.level===this._nextAutoLevel&&(this._nextAutoLevel=-1),this.firstSelection=-1,this.hls.config.abrMaxWithRealBitrate){var a=i?i.duration:r.duration,s=this.hls.levels[r.level],o=(s.loaded?s.loaded.bytes:0)+n.loaded,l=(s.loaded?s.loaded.duration:0)+a;s.loaded={bytes:o,duration:l},s.realBitrate=Math.round(8*o/l)}if(r.bitrateTest){var u={stats:n,frag:r,part:i,id:r.type};this.onFragBuffered(S.FRAG_BUFFERED,u),r.bitrateTest=!1}else this.lastLoadedFragLevel=r.level}},e.onFragBuffered=function(t,e){var r=e.frag,i=e.part,n=null!=i&&i.stats.loaded?i.stats:r.stats;if(!n.aborted&&!this.ignoreFragment(r)){var a=n.parsing.end-n.loading.start-Math.min(n.loading.first-n.loading.start,this.bwEstimator.getEstimateTTFB());this.bwEstimator.sample(a,n.loaded),n.bwEstimate=this.getBwEstimate(),r.bitrateTest?this.bitrateTestDelay=a/1e3:this.bitrateTestDelay=0}},e.ignoreFragment=function(t){return t.type!==Fe||"initSegment"===t.sn},e.clearTimer=function(){this.timer>-1&&(self.clearInterval(this.timer),this.timer=-1)},e.getAutoLevelKey=function(){return this.getBwEstimate()+"_"+this.getStarvationDelay().toFixed(2)},e.getNextABRAutoLevel=function(){var t=this.fragCurrent,e=this.partCurrent,r=this.hls,i=r.maxAutoLevel,n=r.config,a=r.minAutoLevel,s=e?e.duration:t?t.duration:0,o=this.getBwEstimate(),l=this.getStarvationDelay(),u=n.abrBandWidthFactor,h=n.abrBandWidthUpFactor;if(l){var d=this.findBestLevel(o,a,i,l,0,u,h);if(d>=0)return d}var c=s?Math.min(s,n.maxStarvationDelay):n.maxStarvationDelay;if(!l){var f=this.bitrateTestDelay;f&&(c=(s?Math.min(s,n.maxLoadingDelay):n.maxLoadingDelay)-f,w.info("[abr] bitrate test took "+Math.round(1e3*f)+"ms, set first fragment max fetchDuration to "+Math.round(1e3*c)+" ms"),u=h=1)}var g=this.findBestLevel(o,a,i,l,c,u,h);if(w.info("[abr] "+(l?"rebuffering expected":"buffer is empty")+", optimal quality level "+g),g>-1)return g;var v=r.levels[a],m=r.levels[r.loadLevel];return(null==v?void 0:v.bitrate)<(null==m?void 0:m.bitrate)?a:r.loadLevel},e.getStarvationDelay=function(){var t=this.hls,e=t.media;if(!e)return 1/0;var r=e&&0!==e.playbackRate?Math.abs(e.playbackRate):1,i=t.mainForwardBufferInfo;return(i?i.len:0)/r},e.getBwEstimate=function(){return this.bwEstimator.canEstimate()?this.bwEstimator.getEstimate():this.hls.config.abrEwmaDefaultEstimate},e.findBestLevel=function(t,e,r,i,n,a,s){var o,l=this,u=i+n,h=this.lastLoadedFragLevel,d=-1===h?this.hls.firstLevel:h,c=this.fragCurrent,f=this.partCurrent,g=this.hls,v=g.levels,m=g.allAudioTracks,p=g.loadLevel,E=g.config;if(1===v.length)return 0;var T,S=v[d],L=!(null==S||null==(o=S.details)||!o.live),A=-1===p||-1===h,R="SDR",b=(null==S?void 0:S.frameRate)||0,k=E.audioPreference,D=E.videoPreference,I=this.audioTracksByGroup||(this.audioTracksByGroup=function(t){return t.reduce((function(t,e){var r=t.groups[e.groupId];r||(r=t.groups[e.groupId]={tracks:[],channels:{2:0},hasDefault:!1,hasAutoSelect:!1}),r.tracks.push(e);var i=e.channels||"2";return r.channels[i]=(r.channels[i]||0)+1,r.hasDefault=r.hasDefault||e.default,r.hasAutoSelect=r.hasAutoSelect||e.autoselect,r.hasDefault&&(t.hasDefaultAudio=!0),r.hasAutoSelect&&(t.hasAutoSelectAudio=!0),t}),{hasDefaultAudio:!1,hasAutoSelectAudio:!1,groups:{}})}(m));if(A){if(-1!==this.firstSelection)return this.firstSelection;var C=this.codecTiers||(this.codecTiers=function(t,e,r,i){return t.slice(r,i+1).reduce((function(t,r){if(!r.codecSet)return t;var i=r.audioGroups,n=t[r.codecSet];n||(t[r.codecSet]=n={minBitrate:1/0,minHeight:1/0,minFramerate:1/0,maxScore:0,videoRanges:{SDR:0},channels:{2:0},hasDefaultAudio:!i,fragmentError:0}),n.minBitrate=Math.min(n.minBitrate,r.bitrate);var a=Math.min(r.height,r.width);return n.minHeight=Math.min(n.minHeight,a),n.minFramerate=Math.min(n.minFramerate,r.frameRate),n.maxScore=Math.max(n.maxScore,r.score),n.fragmentError+=r.fragmentError,n.videoRanges[r.videoRange]=(n.videoRanges[r.videoRange]||0)+1,i&&i.forEach((function(t){if(t){var r=e.groups[t];r&&(n.hasDefaultAudio=n.hasDefaultAudio||e.hasDefaultAudio?r.hasDefault:r.hasAutoSelect||!e.hasDefaultAudio&&!e.hasAutoSelectAudio,Object.keys(r.channels).forEach((function(t){n.channels[t]=(n.channels[t]||0)+r.channels[t]})))}})),t}),{})}(v,I,e,r)),_=function(t,e,r,i,n){for(var a=Object.keys(t),s=null==i?void 0:i.channels,o=null==i?void 0:i.audioCodec,l=s&&2===parseInt(s),u=!0,h=!1,d=1/0,c=1/0,f=1/0,g=0,v=[],m=Gr(e,n),p=m.preferHDR,E=m.allowedVideoRanges,T=function(){var e=t[a[S]];u=e.channels[2]>0,d=Math.min(d,e.minHeight),c=Math.min(c,e.minFramerate),f=Math.min(f,e.minBitrate);var r=E.filter((function(t){return e.videoRanges[t]>0}));r.length>0&&(h=!0,v=r)},S=a.length;S--;)T();d=y(d)?d:0,c=y(c)?c:0;var L=Math.max(1080,d),A=Math.max(30,c);return f=y(f)?f:r,r=Math.max(f,r),h||(e=void 0,v=[]),{codecSet:a.reduce((function(e,i){var n=t[i];if(i===e)return e;if(n.minBitrate>r)return Kr(i,"min bitrate of "+n.minBitrate+" > current estimate of "+r),e;if(!n.hasDefaultAudio)return Kr(i,"no renditions with default or auto-select sound found"),e;if(o&&i.indexOf(o.substring(0,4))%5!=0)return Kr(i,'audio codec preference "'+o+'" not found'),e;if(s&&!l){if(!n.channels[s])return Kr(i,"no renditions with "+s+" channel sound found (channels options: "+Object.keys(n.channels)+")"),e}else if((!o||l)&&u&&0===n.channels[2])return Kr(i,"no renditions with stereo sound found"),e;return n.minHeight>L?(Kr(i,"min resolution of "+n.minHeight+" > maximum of "+L),e):n.minFramerate>A?(Kr(i,"min framerate of "+n.minFramerate+" > maximum of "+A),e):v.some((function(t){return n.videoRanges[t]>0}))?n.maxScore<g?(Kr(i,"max score of "+n.maxScore+" < selected max of "+g),e):e&&(ce(i)>=ce(e)||n.fragmentError>t[e].fragmentError)?e:(g=n.maxScore,i):(Kr(i,"no variants with VIDEO-RANGE of "+JSON.stringify(v)+" found"),e)}),void 0),videoRanges:v,preferHDR:p,minFramerate:c,minBitrate:f}}(C,R,t,k,D),x=_.codecSet,P=_.videoRanges,F=_.minFramerate,M=_.minBitrate,O=_.preferHDR;T=x,R=O?P[P.length-1]:P[0],b=F,t=Math.max(t,M),w.log("[abr] picked start tier "+JSON.stringify(_))}else T=null==S?void 0:S.codecSet,R=null==S?void 0:S.videoRange;for(var N,U=f?f.duration:c?c.duration:0,B=this.bwEstimator.getEstimateTTFB()/1e3,G=[],K=function(){var e,o=v[H],c=H>d;if(!o)return 0;if(E.useMediaCapabilities&&!o.supportedResult&&!o.supportedPromise){var g=navigator.mediaCapabilities;"function"==typeof(null==g?void 0:g.decodingInfo)&&function(t,e,r,i,n,a){var s=t.audioCodec?t.audioGroups:null,o=null==a?void 0:a.audioCodec,l=null==a?void 0:a.channels,u=l?parseInt(l):o?1/0:2,h=null;if(null!=s&&s.length)try{h=1===s.length&&s[0]?e.groups[s[0]].channels:s.reduce((function(t,r){if(r){var i=e.groups[r];if(!i)throw new Error("Audio track group "+r+" not found");Object.keys(i.channels).forEach((function(e){t[e]=(t[e]||0)+i.channels[e]}))}return t}),{2:0})}catch(t){return!0}return void 0!==t.videoCodec&&(t.width>1920&&t.height>1088||t.height>1920&&t.width>1088||t.frameRate>Math.max(i,30)||"SDR"!==t.videoRange&&t.videoRange!==r||t.bitrate>Math.max(n,8e6))||!!h&&y(u)&&Object.keys(h).some((function(t){return parseInt(t)>u}))}(o,I,R,b,t,k)?(o.supportedPromise=Br(o,I,g),o.supportedPromise.then((function(t){if(l.hls){o.supportedResult=t;var e=l.hls.levels,r=e.indexOf(o);t.error?w.warn('[abr] MediaCapabilities decodingInfo error: "'+t.error+'" for level '+r+" "+JSON.stringify(t)):t.supported||(w.warn("[abr] Unsupported MediaCapabilities decodingInfo result for level "+r+" "+JSON.stringify(t)),r>-1&&e.length>1&&(w.log("[abr] Removing unsupported level "+r),l.hls.removeLevel(r)))}}))):o.supportedResult=Nr}if(T&&o.codecSet!==T||R&&o.videoRange!==R||c&&b>o.frameRate||!c&&b>0&&b<o.frameRate||o.supportedResult&&(null==(e=o.supportedResult.decodingInfoResults)||!e[0].smooth))return G.push(H),0;var m,D=o.details,C=(f?null==D?void 0:D.partTarget:null==D?void 0:D.averagetargetduration)||U;m=c?s*t:a*t;var _=U&&i>=2*U&&0===n?v[H].averageBitrate:v[H].maxBitrate,x=l.getTimeToLoadFrag(B,m,_*C,void 0===D);if(m>=_&&(H===h||0===o.loadError&&0===o.fragmentError)&&(x<=B||!y(x)||L&&!l.bitrateTestDelay||x<u)){var P=l.forcedAutoLevel;return H===p||-1!==P&&P===p||(G.length&&w.trace("[abr] Skipped level(s) "+G.join(",")+" of "+r+' max with CODECS and VIDEO-RANGE:"'+v[G[0]].codecs+'" '+v[G[0]].videoRange+'; not compatible with "'+S.codecs+'" '+R),w.info("[abr] switch candidate:"+d+"->"+H+" adjustedbw("+Math.round(m)+")-bitrate="+Math.round(m-_)+" ttfb:"+B.toFixed(1)+" avgDuration:"+C.toFixed(1)+" maxFetchDuration:"+u.toFixed(1)+" fetchDuration:"+x.toFixed(1)+" firstSelection:"+A+" codecSet:"+T+" videoRange:"+R+" hls.loadLevel:"+p)),A&&(l.firstSelection=H),{v:H}}},H=r;H>=e;H--)if(0!==(N=K())&&N)return N.v;return-1},s(t,[{key:"firstAutoLevel",get:function(){var t=this.hls,e=t.maxAutoLevel,r=t.minAutoLevel,i=this.getBwEstimate(),n=this.hls.config.maxStarvationDelay,a=this.findBestLevel(i,r,e,0,n,1,1);if(a>-1)return a;var s=this.hls.firstLevel,o=Math.min(Math.max(s,r),e);return w.warn("[abr] Could not find best starting auto level. Defaulting to first in playlist "+s+" clamped to "+o),o}},{key:"forcedAutoLevel",get:function(){return this.nextAutoLevelKey?-1:this._nextAutoLevel}},{key:"nextAutoLevel",get:function(){var t=this.forcedAutoLevel,e=this.bwEstimator.canEstimate(),r=this.lastLoadedFragLevel>-1;if(!(-1===t||e&&r&&this.nextAutoLevelKey!==this.getAutoLevelKey()))return t;var i=e&&r?this.getNextABRAutoLevel():this.firstAutoLevel;if(-1!==t){var n=this.hls.levels;if(n.length>Math.max(t,i)&&n[t].loadError<=n[i].loadError)return t}return this._nextAutoLevel=i,this.nextAutoLevelKey=this.getAutoLevelKey(),i},set:function(t){var e=this.hls,r=e.maxAutoLevel,i=e.minAutoLevel,n=Math.min(Math.max(t,i),r);this._nextAutoLevel!==n&&(this.nextAutoLevelKey="",this._nextAutoLevel=n)}}]),t}(),qr=function(){function t(){this._boundTick=void 0,this._tickTimer=null,this._tickInterval=null,this._tickCallCount=0,this._boundTick=this.tick.bind(this)}var e=t.prototype;return e.destroy=function(){this.onHandlerDestroying(),this.onHandlerDestroyed()},e.onHandlerDestroying=function(){this.clearNextTick(),this.clearInterval()},e.onHandlerDestroyed=function(){},e.hasInterval=function(){return!!this._tickInterval},e.hasNextTick=function(){return!!this._tickTimer},e.setInterval=function(t){return!this._tickInterval&&(this._tickCallCount=0,this._tickInterval=self.setInterval(this._boundTick,t),!0)},e.clearInterval=function(){return!!this._tickInterval&&(self.clearInterval(this._tickInterval),this._tickInterval=null,!0)},e.clearNextTick=function(){return!!this._tickTimer&&(self.clearTimeout(this._tickTimer),this._tickTimer=null,!0)},e.tick=function(){this._tickCallCount++,1===this._tickCallCount&&(this.doTick(),this._tickCallCount>1&&this.tickImmediate(),this._tickCallCount=0)},e.tickImmediate=function(){this.clearNextTick(),this._tickTimer=self.setTimeout(this._boundTick,0)},e.doTick=function(){},t}(),Xr="NOT_LOADED",zr="APPENDING",Qr="PARTIAL",Jr="OK",$r=function(){function t(t){this.activePartLists=Object.create(null),this.endListFragments=Object.create(null),this.fragments=Object.create(null),this.timeRanges=Object.create(null),this.bufferPadding=.2,this.hls=void 0,this.hasGaps=!1,this.hls=t,this._registerListeners()}var e=t.prototype;return e._registerListeners=function(){var t=this.hls;t.on(S.BUFFER_APPENDED,this.onBufferAppended,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this),t.on(S.FRAG_LOADED,this.onFragLoaded,this)},e._unregisterListeners=function(){var t=this.hls;t.off(S.BUFFER_APPENDED,this.onBufferAppended,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this),t.off(S.FRAG_LOADED,this.onFragLoaded,this)},e.destroy=function(){this._unregisterListeners(),this.fragments=this.activePartLists=this.endListFragments=this.timeRanges=null},e.getAppendedFrag=function(t,e){var r=this.activePartLists[e];if(r)for(var i=r.length;i--;){var n=r[i];if(!n)break;var a=n.end;if(n.start<=t&&null!==a&&t<=a)return n}return this.getBufferedFrag(t,e)},e.getBufferedFrag=function(t,e){for(var r=this.fragments,i=Object.keys(r),n=i.length;n--;){var a=r[i[n]];if((null==a?void 0:a.body.type)===e&&a.buffered){var s=a.body;if(s.start<=t&&t<=s.end)return s}}return null},e.detectEvictedFragments=function(t,e,r,i){var n=this;this.timeRanges&&(this.timeRanges[t]=e);var a=(null==i?void 0:i.fragment.sn)||-1;Object.keys(this.fragments).forEach((function(i){var s=n.fragments[i];if(s&&!(a>=s.body.sn))if(s.buffered||s.loaded){var o=s.range[t];o&&o.time.some((function(t){var r=!n.isTimeBuffered(t.startPTS,t.endPTS,e);return r&&n.removeFragment(s.body),r}))}else s.body.type===r&&n.removeFragment(s.body)}))},e.detectPartialFragments=function(t){var e=this,r=this.timeRanges,i=t.frag,n=t.part;if(r&&"initSegment"!==i.sn){var a=ti(i),s=this.fragments[a];if(!(!s||s.buffered&&i.gap)){var o=!i.relurl;Object.keys(r).forEach((function(t){var a=i.elementaryStreams[t];if(a){var l=r[t],u=o||!0===a.partial;s.range[t]=e.getBufferedTimes(i,n,u,l)}})),s.loaded=null,Object.keys(s.range).length?(s.buffered=!0,(s.body.endList=i.endList||s.body.endList)&&(this.endListFragments[s.body.type]=s),Zr(s)||this.removeParts(i.sn-1,i.type)):this.removeFragment(s.body)}}},e.removeParts=function(t,e){var r=this.activePartLists[e];r&&(this.activePartLists[e]=r.filter((function(e){return e.fragment.sn>=t})))},e.fragBuffered=function(t,e){var r=ti(t),i=this.fragments[r];!i&&e&&(i=this.fragments[r]={body:t,appendedPTS:null,loaded:null,buffered:!1,range:Object.create(null)},t.gap&&(this.hasGaps=!0)),i&&(i.loaded=null,i.buffered=!0)},e.getBufferedTimes=function(t,e,r,i){for(var n={time:[],partial:r},a=t.start,s=t.end,o=t.minEndPTS||s,l=t.maxStartPTS||a,u=0;u<i.length;u++){var h=i.start(u)-this.bufferPadding,d=i.end(u)+this.bufferPadding;if(l>=h&&o<=d){n.time.push({startPTS:Math.max(a,i.start(u)),endPTS:Math.min(s,i.end(u))});break}if(a<d&&s>h){var c=Math.max(a,i.start(u)),f=Math.min(s,i.end(u));f>c&&(n.partial=!0,n.time.push({startPTS:c,endPTS:f}))}else if(s<=h)break}return n},e.getPartialFragment=function(t){var e,r,i,n=null,a=0,s=this.bufferPadding,o=this.fragments;return Object.keys(o).forEach((function(l){var u=o[l];u&&Zr(u)&&(r=u.body.start-s,i=u.body.end+s,t>=r&&t<=i&&(e=Math.min(t-r,i-t),a<=e&&(n=u.body,a=e)))})),n},e.isEndListAppended=function(t){var e=this.endListFragments[t];return void 0!==e&&(e.buffered||Zr(e))},e.getState=function(t){var e=ti(t),r=this.fragments[e];return r?r.buffered?Zr(r)?Qr:Jr:zr:Xr},e.isTimeBuffered=function(t,e,r){for(var i,n,a=0;a<r.length;a++){if(i=r.start(a)-this.bufferPadding,n=r.end(a)+this.bufferPadding,t>=i&&e<=n)return!0;if(e<=i)return!1}return!1},e.onFragLoaded=function(t,e){var r=e.frag,i=e.part;if("initSegment"!==r.sn&&!r.bitrateTest){var n=i?null:e,a=ti(r);this.fragments[a]={body:r,appendedPTS:null,loaded:n,buffered:!1,range:Object.create(null)}}},e.onBufferAppended=function(t,e){var r=this,i=e.frag,n=e.part,a=e.timeRanges;if("initSegment"!==i.sn){var s=i.type;if(n){var o=this.activePartLists[s];o||(this.activePartLists[s]=o=[]),o.push(n)}this.timeRanges=a,Object.keys(a).forEach((function(t){var e=a[t];r.detectEvictedFragments(t,e,s,n)}))}},e.onFragBuffered=function(t,e){this.detectPartialFragments(e)},e.hasFragment=function(t){var e=ti(t);return!!this.fragments[e]},e.hasParts=function(t){var e;return!(null==(e=this.activePartLists[t])||!e.length)},e.removeFragmentsInRange=function(t,e,r,i,n){var a=this;i&&!this.hasGaps||Object.keys(this.fragments).forEach((function(s){var o=a.fragments[s];if(o){var l=o.body;l.type!==r||i&&!l.gap||l.start<e&&l.end>t&&(o.buffered||n)&&a.removeFragment(l)}}))},e.removeFragment=function(t){var e=ti(t);t.stats.loaded=0,t.clearElementaryStreamInfo();var r=this.activePartLists[t.type];if(r){var i=t.sn;this.activePartLists[t.type]=r.filter((function(t){return t.fragment.sn!==i}))}delete this.fragments[e],t.endList&&delete this.endListFragments[t.type]},e.removeAllFragments=function(){this.fragments=Object.create(null),this.endListFragments=Object.create(null),this.activePartLists=Object.create(null),this.hasGaps=!1},t}();function Zr(t){var e,r,i;return t.buffered&&(t.body.gap||(null==(e=t.range.video)?void 0:e.partial)||(null==(r=t.range.audio)?void 0:r.partial)||(null==(i=t.range.audiovideo)?void 0:i.partial))}function ti(t){return t.type+"_"+t.level+"_"+t.sn}var ei={length:0,start:function(){return 0},end:function(){return 0}},ri=function(){function t(){}return t.isBuffered=function(e,r){try{if(e)for(var i=t.getBuffered(e),n=0;n<i.length;n++)if(r>=i.start(n)&&r<=i.end(n))return!0}catch(t){}return!1},t.bufferInfo=function(e,r,i){try{if(e){var n,a=t.getBuffered(e),s=[];for(n=0;n<a.length;n++)s.push({start:a.start(n),end:a.end(n)});return this.bufferedInfo(s,r,i)}}catch(t){}return{len:0,start:r,end:r,nextStart:void 0}},t.bufferedInfo=function(t,e,r){e=Math.max(0,e),t.sort((function(t,e){var r=t.start-e.start;return r||e.end-t.end}));var i=[];if(r)for(var n=0;n<t.length;n++){var a=i.length;if(a){var s=i[a-1].end;t[n].start-s<r?t[n].end>s&&(i[a-1].end=t[n].end):i.push(t[n])}else i.push(t[n])}else i=t;for(var o,l=0,u=e,h=e,d=0;d<i.length;d++){var c=i[d].start,f=i[d].end;if(e+r>=c&&e<f)u=c,l=(h=f)-e;else if(e+r<c){o=c;break}}return{len:l,start:u||0,end:h||0,nextStart:o}},t.getBuffered=function(t){try{return t.buffered}catch(t){return w.log("failed to get media.buffered",t),ei}},t}(),ii=function(t,e,r,i,n,a){void 0===i&&(i=0),void 0===n&&(n=-1),void 0===a&&(a=!1),this.level=void 0,this.sn=void 0,this.part=void 0,this.id=void 0,this.size=void 0,this.partial=void 0,this.transmuxing={start:0,executeStart:0,executeEnd:0,end:0},this.buffering={audio:{start:0,executeStart:0,executeEnd:0,end:0},video:{start:0,executeStart:0,executeEnd:0,end:0},audiovideo:{start:0,executeStart:0,executeEnd:0,end:0}},this.level=t,this.sn=e,this.id=r,this.size=i,this.part=n,this.partial=a};function ni(t,e){for(var r=0,i=t.length;r<i;r++){var n;if((null==(n=t[r])?void 0:n.cc)===e)return t[r]}return null}function ai(t,e){if(t){var r=t.start+e;t.start=t.startPTS=r,t.endPTS=r+t.duration}}function si(t,e){for(var r=e.fragments,i=0,n=r.length;i<n;i++)ai(r[i],t);e.fragmentHint&&ai(e.fragmentHint,t),e.alignedSliding=!0}function oi(t,e,r){e&&(function(t,e,r){if(function(t,e,r){return!(!e||!(r.endCC>r.startCC||t&&t.cc<r.startCC))}(t,r,e)){var i=function(t,e){var r=t.fragments,i=e.fragments;if(i.length&&r.length){var n=ni(r,i[0].cc);if(n&&(!n||n.startPTS))return n;w.log("No frag in previous level to align on")}else w.log("No fragments to align")}(r,e);i&&y(i.start)&&(w.log("Adjusting PTS using last level due to CC increase within current level "+e.url),si(i.start,e))}}(t,r,e),!r.alignedSliding&&e&&li(r,e),r.alignedSliding||!e||r.skippedSegments||cr(e,r))}function li(t,e){if(t.hasProgramDateTime&&e.hasProgramDateTime){var r=t.fragments,i=e.fragments;if(r.length&&i.length){var n,a,s=Math.min(e.endCC,t.endCC);e.startCC<s&&t.startCC<s&&(n=ni(i,s),a=ni(r,s)),n&&a||(a=ni(r,(n=i[Math.floor(i.length/2)]).cc)||r[Math.floor(r.length/2)]);var o=n.programDateTime,l=a.programDateTime;o&&l&&si((l-o)/1e3-(a.start-n.start),t)}}}var ui=Math.pow(2,17),hi=function(){function t(t){this.config=void 0,this.loader=null,this.partLoadTimeout=-1,this.config=t}var e=t.prototype;return e.destroy=function(){this.loader&&(this.loader.destroy(),this.loader=null)},e.abort=function(){this.loader&&this.loader.abort()},e.load=function(t,e){var r=this,n=t.url;if(!n)return Promise.reject(new fi({type:L.NETWORK_ERROR,details:A.FRAG_LOAD_ERROR,fatal:!1,frag:t,error:new Error("Fragment does not have a "+(n?"part list":"url")),networkDetails:null}));this.abort();var a=this.config,s=a.fLoader,o=a.loader;return new Promise((function(l,u){if(r.loader&&r.loader.destroy(),t.gap){if(t.tagList.some((function(t){return"GAP"===t[0]})))return void u(ci(t));t.gap=!1}var h=r.loader=t.loader=s?new s(a):new o(a),d=di(t),c=Tr(a.fragLoadPolicy.default),f={loadPolicy:c,timeout:c.maxLoadTimeMs,maxRetry:0,retryDelay:0,maxRetryDelay:0,highWaterMark:"initSegment"===t.sn?1/0:ui};t.stats=h.stats,h.load(d,f,{onSuccess:function(e,i,n,a){r.resetLoader(t,h);var s=e.data;n.resetIV&&t.decryptdata&&(t.decryptdata.iv=new Uint8Array(s.slice(0,16)),s=s.slice(16)),l({frag:t,part:null,payload:s,networkDetails:a})},onError:function(e,a,s,o){r.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.FRAG_LOAD_ERROR,fatal:!1,frag:t,response:i({url:n,data:void 0},e),error:new Error("HTTP Error "+e.code+" "+e.text),networkDetails:s,stats:o}))},onAbort:function(e,i,n){r.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.INTERNAL_ABORTED,fatal:!1,frag:t,error:new Error("Aborted"),networkDetails:n,stats:e}))},onTimeout:function(e,i,n){r.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.FRAG_LOAD_TIMEOUT,fatal:!1,frag:t,error:new Error("Timeout after "+f.timeout+"ms"),networkDetails:n,stats:e}))},onProgress:function(r,i,n,a){e&&e({frag:t,part:null,payload:n,networkDetails:a})}})}))},e.loadPart=function(t,e,r){var n=this;this.abort();var a=this.config,s=a.fLoader,o=a.loader;return new Promise((function(l,u){if(n.loader&&n.loader.destroy(),t.gap||e.gap)u(ci(t,e));else{var h=n.loader=t.loader=s?new s(a):new o(a),d=di(t,e),c=Tr(a.fragLoadPolicy.default),f={loadPolicy:c,timeout:c.maxLoadTimeMs,maxRetry:0,retryDelay:0,maxRetryDelay:0,highWaterMark:ui};e.stats=h.stats,h.load(d,f,{onSuccess:function(i,a,s,o){n.resetLoader(t,h),n.updateStatsFromPart(t,e);var u={frag:t,part:e,payload:i.data,networkDetails:o};r(u),l(u)},onError:function(r,a,s,o){n.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.FRAG_LOAD_ERROR,fatal:!1,frag:t,part:e,response:i({url:d.url,data:void 0},r),error:new Error("HTTP Error "+r.code+" "+r.text),networkDetails:s,stats:o}))},onAbort:function(r,i,a){t.stats.aborted=e.stats.aborted,n.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.INTERNAL_ABORTED,fatal:!1,frag:t,part:e,error:new Error("Aborted"),networkDetails:a,stats:r}))},onTimeout:function(r,i,a){n.resetLoader(t,h),u(new fi({type:L.NETWORK_ERROR,details:A.FRAG_LOAD_TIMEOUT,fatal:!1,frag:t,part:e,error:new Error("Timeout after "+f.timeout+"ms"),networkDetails:a,stats:r}))}})}}))},e.updateStatsFromPart=function(t,e){var r=t.stats,i=e.stats,n=i.total;if(r.loaded+=i.loaded,n){var a=Math.round(t.duration/e.duration),s=Math.min(Math.round(r.loaded/n),a),o=(a-s)*Math.round(r.loaded/s);r.total=r.loaded+o}else r.total=Math.max(r.loaded,r.total);var l=r.loading,u=i.loading;l.start?l.first+=u.first-u.start:(l.start=u.start,l.first=u.first),l.end=u.end},e.resetLoader=function(t,e){t.loader=null,this.loader===e&&(self.clearTimeout(this.partLoadTimeout),this.loader=null),e.destroy()},t}();function di(t,e){void 0===e&&(e=null);var r=e||t,i={frag:t,part:e,responseType:"arraybuffer",url:r.url,headers:{},rangeStart:0,rangeEnd:0},n=r.byteRangeStartOffset,a=r.byteRangeEndOffset;if(y(n)&&y(a)){var s,o=n,l=a;if("initSegment"===t.sn&&"AES-128"===(null==(s=t.decryptdata)?void 0:s.method)){var u=a-n;u%16&&(l=a+(16-u%16)),0!==n&&(i.resetIV=!0,o=n-16)}i.rangeStart=o,i.rangeEnd=l}return i}function ci(t,e){var r=new Error("GAP "+(t.gap?"tag":"attribute")+" found"),i={type:L.MEDIA_ERROR,details:A.FRAG_GAP,fatal:!1,frag:t,error:r,networkDetails:null};return e&&(i.part=e),(e||t).stats.aborted=!0,new fi(i)}var fi=function(t){function e(e){var r;return(r=t.call(this,e.error.message)||this).data=void 0,r.data=e,r}return l(e,t),e}(c(Error)),gi=function(){function t(t,e){this.subtle=void 0,this.aesIV=void 0,this.subtle=t,this.aesIV=e}return t.prototype.decrypt=function(t,e){return this.subtle.decrypt({name:"AES-CBC",iv:this.aesIV},e,t)},t}(),vi=function(){function t(t,e){this.subtle=void 0,this.key=void 0,this.subtle=t,this.key=e}return t.prototype.expandKey=function(){return this.subtle.importKey("raw",this.key,{name:"AES-CBC"},!1,["encrypt","decrypt"])},t}(),mi=function(){function t(){this.rcon=[0,1,2,4,8,16,32,64,128,27,54],this.subMix=[new Uint32Array(256),new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)],this.invSubMix=[new Uint32Array(256),new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)],this.sBox=new Uint32Array(256),this.invSBox=new Uint32Array(256),this.key=new Uint32Array(0),this.ksRows=0,this.keySize=0,this.keySchedule=void 0,this.invKeySchedule=void 0,this.initTable()}var e=t.prototype;return e.uint8ArrayToUint32Array_=function(t){for(var e=new DataView(t),r=new Uint32Array(4),i=0;i<4;i++)r[i]=e.getUint32(4*i);return r},e.initTable=function(){var t=this.sBox,e=this.invSBox,r=this.subMix,i=r[0],n=r[1],a=r[2],s=r[3],o=this.invSubMix,l=o[0],u=o[1],h=o[2],d=o[3],c=new Uint32Array(256),f=0,g=0,v=0;for(v=0;v<256;v++)c[v]=v<128?v<<1:v<<1^283;for(v=0;v<256;v++){var m=g^g<<1^g<<2^g<<3^g<<4;m=m>>>8^255&m^99,t[f]=m,e[m]=f;var p=c[f],y=c[p],E=c[y],T=257*c[m]^16843008*m;i[f]=T<<24|T>>>8,n[f]=T<<16|T>>>16,a[f]=T<<8|T>>>24,s[f]=T,T=16843009*E^65537*y^257*p^16843008*f,l[m]=T<<24|T>>>8,u[m]=T<<16|T>>>16,h[m]=T<<8|T>>>24,d[m]=T,f?(f=p^c[c[c[E^p]]],g^=c[c[g]]):f=g=1}},e.expandKey=function(t){for(var e=this.uint8ArrayToUint32Array_(t),r=!0,i=0;i<e.length&&r;)r=e[i]===this.key[i],i++;if(!r){this.key=e;var n=this.keySize=e.length;if(4!==n&&6!==n&&8!==n)throw new Error("Invalid aes key size="+n);var a,s,o,l,u=this.ksRows=4*(n+6+1),h=this.keySchedule=new Uint32Array(u),d=this.invKeySchedule=new Uint32Array(u),c=this.sBox,f=this.rcon,g=this.invSubMix,v=g[0],m=g[1],p=g[2],y=g[3];for(a=0;a<u;a++)a<n?o=h[a]=e[a]:(l=o,a%n==0?(l=c[(l=l<<8|l>>>24)>>>24]<<24|c[l>>>16&255]<<16|c[l>>>8&255]<<8|c[255&l],l^=f[a/n|0]<<24):n>6&&a%n==4&&(l=c[l>>>24]<<24|c[l>>>16&255]<<16|c[l>>>8&255]<<8|c[255&l]),h[a]=o=(h[a-n]^l)>>>0);for(s=0;s<u;s++)a=u-s,l=3&s?h[a]:h[a-4],d[s]=s<4||a<=4?l:v[c[l>>>24]]^m[c[l>>>16&255]]^p[c[l>>>8&255]]^y[c[255&l]],d[s]=d[s]>>>0}},e.networkToHostOrderSwap=function(t){return t<<24|(65280&t)<<8|(16711680&t)>>8|t>>>24},e.decrypt=function(t,e,r){for(var i,n,a,s,o,l,u,h,d,c,f,g,v,m,p=this.keySize+6,y=this.invKeySchedule,E=this.invSBox,T=this.invSubMix,S=T[0],L=T[1],A=T[2],R=T[3],b=this.uint8ArrayToUint32Array_(r),k=b[0],D=b[1],I=b[2],w=b[3],C=new Int32Array(t),_=new Int32Array(C.length),x=this.networkToHostOrderSwap;e<C.length;){for(d=x(C[e]),c=x(C[e+1]),f=x(C[e+2]),g=x(C[e+3]),o=d^y[0],l=g^y[1],u=f^y[2],h=c^y[3],v=4,m=1;m<p;m++)i=S[o>>>24]^L[l>>16&255]^A[u>>8&255]^R[255&h]^y[v],n=S[l>>>24]^L[u>>16&255]^A[h>>8&255]^R[255&o]^y[v+1],a=S[u>>>24]^L[h>>16&255]^A[o>>8&255]^R[255&l]^y[v+2],s=S[h>>>24]^L[o>>16&255]^A[l>>8&255]^R[255&u]^y[v+3],o=i,l=n,u=a,h=s,v+=4;i=E[o>>>24]<<24^E[l>>16&255]<<16^E[u>>8&255]<<8^E[255&h]^y[v],n=E[l>>>24]<<24^E[u>>16&255]<<16^E[h>>8&255]<<8^E[255&o]^y[v+1],a=E[u>>>24]<<24^E[h>>16&255]<<16^E[o>>8&255]<<8^E[255&l]^y[v+2],s=E[h>>>24]<<24^E[o>>16&255]<<16^E[l>>8&255]<<8^E[255&u]^y[v+3],_[e]=x(i^k),_[e+1]=x(s^D),_[e+2]=x(a^I),_[e+3]=x(n^w),k=d,D=c,I=f,w=g,e+=4}return _.buffer},t}(),pi=function(){function t(t,e){var r=(void 0===e?{}:e).removePKCS7Padding,i=void 0===r||r;if(this.logEnabled=!0,this.removePKCS7Padding=void 0,this.subtle=null,this.softwareDecrypter=null,this.key=null,this.fastAesKey=null,this.remainderData=null,this.currentIV=null,this.currentResult=null,this.useSoftware=void 0,this.useSoftware=t.enableSoftwareAES,this.removePKCS7Padding=i,i)try{var n=self.crypto;n&&(this.subtle=n.subtle||n.webkitSubtle)}catch(t){}this.useSoftware=!this.subtle}var e=t.prototype;return e.destroy=function(){this.subtle=null,this.softwareDecrypter=null,this.key=null,this.fastAesKey=null,this.remainderData=null,this.currentIV=null,this.currentResult=null},e.isSync=function(){return this.useSoftware},e.flush=function(){var t=this.currentResult,e=this.remainderData;if(!t||e)return this.reset(),null;var r,i,n,a=new Uint8Array(t);return this.reset(),this.removePKCS7Padding?(i=(r=a).byteLength,(n=i&&new DataView(r.buffer).getUint8(i-1))?lt(r,0,i-n):r):a},e.reset=function(){this.currentResult=null,this.currentIV=null,this.remainderData=null,this.softwareDecrypter&&(this.softwareDecrypter=null)},e.decrypt=function(t,e,r){var i=this;return this.useSoftware?new Promise((function(n,a){i.softwareDecrypt(new Uint8Array(t),e,r);var s=i.flush();s?n(s.buffer):a(new Error("[softwareDecrypt] Failed to decrypt data"))})):this.webCryptoDecrypt(new Uint8Array(t),e,r)},e.softwareDecrypt=function(t,e,r){var i=this.currentIV,n=this.currentResult,a=this.remainderData;this.logOnce("JS AES decrypt"),a&&(t=Wt(a,t),this.remainderData=null);var s=this.getValidChunk(t);if(!s.length)return null;i&&(r=i);var o=this.softwareDecrypter;o||(o=this.softwareDecrypter=new mi),o.expandKey(e);var l=n;return this.currentResult=o.decrypt(s.buffer,0,r),this.currentIV=lt(s,-16).buffer,l||null},e.webCryptoDecrypt=function(t,e,r){var i=this;if(this.key!==e||!this.fastAesKey){if(!this.subtle)return Promise.resolve(this.onWebCryptoError(t,e,r));this.key=e,this.fastAesKey=new vi(this.subtle,e)}return this.fastAesKey.expandKey().then((function(e){return i.subtle?(i.logOnce("WebCrypto AES decrypt"),new gi(i.subtle,new Uint8Array(r)).decrypt(t.buffer,e)):Promise.reject(new Error("web crypto not initialized"))})).catch((function(n){return w.warn("[decrypter]: WebCrypto Error, disable WebCrypto API, "+n.name+": "+n.message),i.onWebCryptoError(t,e,r)}))},e.onWebCryptoError=function(t,e,r){this.useSoftware=!0,this.logEnabled=!0,this.softwareDecrypt(t,e,r);var i=this.flush();if(i)return i.buffer;throw new Error("WebCrypto and softwareDecrypt: failed to decrypt data")},e.getValidChunk=function(t){var e=t,r=t.length-t.length%16;return r!==t.length&&(e=lt(t,0,r),this.remainderData=lt(t,r)),e},e.logOnce=function(t){this.logEnabled&&(w.log("[decrypter]: "+t),this.logEnabled=!1)},t}(),yi=function(t){for(var e="",r=t.length,i=0;i<r;i++)e+="["+t.start(i).toFixed(3)+"-"+t.end(i).toFixed(3)+"]";return e},Ei="STOPPED",Ti="IDLE",Si="KEY_LOADING",Li="FRAG_LOADING",Ai="FRAG_LOADING_WAITING_RETRY",Ri="WAITING_TRACK",bi="PARSING",ki="PARSED",Di="ENDED",Ii="ERROR",wi="WAITING_INIT_PTS",Ci="WAITING_LEVEL",_i=function(t){function e(e,r,i,n,a){var s;return(s=t.call(this)||this).hls=void 0,s.fragPrevious=null,s.fragCurrent=null,s.fragmentTracker=void 0,s.transmuxer=null,s._state=Ei,s.playlistType=void 0,s.media=null,s.mediaBuffer=null,s.config=void 0,s.bitrateTest=!1,s.lastCurrentTime=0,s.nextLoadPosition=0,s.startPosition=0,s.startTimeOffset=null,s.loadedmetadata=!1,s.retryDate=0,s.levels=null,s.fragmentLoader=void 0,s.keyLoader=void 0,s.levelLastLoaded=null,s.startFragRequested=!1,s.decrypter=void 0,s.initPTS=[],s.onvseeking=null,s.onvended=null,s.logPrefix="",s.log=void 0,s.warn=void 0,s.playlistType=a,s.logPrefix=n,s.log=w.log.bind(w,n+":"),s.warn=w.warn.bind(w,n+":"),s.hls=e,s.fragmentLoader=new hi(e.config),s.keyLoader=i,s.fragmentTracker=r,s.config=e.config,s.decrypter=new pi(e.config),e.on(S.MANIFEST_LOADED,s.onManifestLoaded,function(t){if(void 0===t)throw new ReferenceError("this hasn't been initialised - super() hasn't been called");return t}(s)),s}l(e,t);var r=e.prototype;return r.doTick=function(){this.onTickEnd()},r.onTickEnd=function(){},r.startLoad=function(t){},r.stopLoad=function(){this.fragmentLoader.abort(),this.keyLoader.abort(this.playlistType);var t=this.fragCurrent;null!=t&&t.loader&&(t.abortRequests(),this.fragmentTracker.removeFragment(t)),this.resetTransmuxer(),this.fragCurrent=null,this.fragPrevious=null,this.clearInterval(),this.clearNextTick(),this.state=Ei},r._streamEnded=function(t,e){if(e.live||t.nextStart||!t.end||!this.media)return!1;var r=e.partList;if(null!=r&&r.length){var i=r[r.length-1];return ri.isBuffered(this.media,i.start+i.duration/2)}var n=e.fragments[e.fragments.length-1].type;return this.fragmentTracker.isEndListAppended(n)},r.getLevelDetails=function(){var t;if(this.levels&&null!==this.levelLastLoaded)return null==(t=this.levelLastLoaded)?void 0:t.details},r.onMediaAttached=function(t,e){var r=this.media=this.mediaBuffer=e.media;this.onvseeking=this.onMediaSeeking.bind(this),this.onvended=this.onMediaEnded.bind(this),r.addEventListener("seeking",this.onvseeking),r.addEventListener("ended",this.onvended);var i=this.config;this.levels&&i.autoStartLoad&&this.state===Ei&&this.startLoad(i.startPosition)},r.onMediaDetaching=function(){var t=this.media;null!=t&&t.ended&&(this.log("MSE detaching and video ended, reset startPosition"),this.startPosition=this.lastCurrentTime=0),t&&this.onvseeking&&this.onvended&&(t.removeEventListener("seeking",this.onvseeking),t.removeEventListener("ended",this.onvended),this.onvseeking=this.onvended=null),this.keyLoader&&this.keyLoader.detach(),this.media=this.mediaBuffer=null,this.loadedmetadata=!1,this.fragmentTracker.removeAllFragments(),this.stopLoad()},r.onMediaSeeking=function(){var t=this.config,e=this.fragCurrent,r=this.media,i=this.mediaBuffer,n=this.state,a=r?r.currentTime:0,s=ri.bufferInfo(i||r,a,t.maxBufferHole);if(this.log("media seeking to "+(y(a)?a.toFixed(3):a)+", state: "+n),this.state===Di)this.resetLoadingState();else if(e){var o=t.maxFragLookUpTolerance,l=e.start-o,u=e.start+e.duration+o;if(!s.len||u<s.start||l>s.end){var h=a>u;(a<l||h)&&(h&&e.loader&&(this.log("seeking outside of buffer while fragment load in progress, cancel fragment load"),e.abortRequests(),this.resetLoadingState()),this.fragPrevious=null)}}r&&(this.fragmentTracker.removeFragmentsInRange(a,1/0,this.playlistType,!0),this.lastCurrentTime=a),this.loadedmetadata||s.len||(this.nextLoadPosition=this.startPosition=a),this.tickImmediate()},r.onMediaEnded=function(){this.startPosition=this.lastCurrentTime=0},r.onManifestLoaded=function(t,e){this.startTimeOffset=e.startTimeOffset,this.initPTS=[]},r.onHandlerDestroying=function(){this.hls.off(S.MANIFEST_LOADED,this.onManifestLoaded,this),this.stopLoad(),t.prototype.onHandlerDestroying.call(this),this.hls=null},r.onHandlerDestroyed=function(){this.state=Ei,this.fragmentLoader&&this.fragmentLoader.destroy(),this.keyLoader&&this.keyLoader.destroy(),this.decrypter&&this.decrypter.destroy(),this.hls=this.log=this.warn=this.decrypter=this.keyLoader=this.fragmentLoader=this.fragmentTracker=null,t.prototype.onHandlerDestroyed.call(this)},r.loadFragment=function(t,e,r){this._loadFragForPlayback(t,e,r)},r._loadFragForPlayback=function(t,e,r){var i=this;this._doFragLoad(t,e,r,(function(e){if(i.fragContextChanged(t))return i.warn("Fragment "+t.sn+(e.part?" p: "+e.part.index:"")+" of level "+t.level+" was dropped during download."),void i.fragmentTracker.removeFragment(t);t.stats.chunkCount++,i._handleFragmentLoadProgress(e)})).then((function(e){if(e){var r=i.state;i.fragContextChanged(t)?(r===Li||!i.fragCurrent&&r===bi)&&(i.fragmentTracker.removeFragment(t),i.state=Ti):("payload"in e&&(i.log("Loaded fragment "+t.sn+" of level "+t.level),i.hls.trigger(S.FRAG_LOADED,e)),i._handleFragmentLoadComplete(e))}})).catch((function(e){i.state!==Ei&&i.state!==Ii&&(i.warn("Frag error: "+((null==e?void 0:e.message)||e)),i.resetFragmentLoading(t))}))},r.clearTrackerIfNeeded=function(t){var e,r=this.fragmentTracker;if(r.getState(t)===zr){var i=t.type,n=this.getFwdBufferInfo(this.mediaBuffer,i),a=Math.max(t.duration,n?n.len:this.config.maxBufferLength),s=this.backtrackFragment;(1==(s?t.sn-s.sn:0)||this.reduceMaxBufferLength(a,t.duration))&&r.removeFragment(t)}else 0===(null==(e=this.mediaBuffer)?void 0:e.buffered.length)?r.removeAllFragments():r.hasParts(t.type)&&(r.detectPartialFragments({frag:t,part:null,stats:t.stats,id:t.type}),r.getState(t)===Qr&&r.removeFragment(t))},r.checkLiveUpdate=function(t){if(t.updated&&!t.live){var e=t.fragments[t.fragments.length-1];this.fragmentTracker.detectPartialFragments({frag:e,part:null,stats:e.stats,id:e.type})}t.fragments[0]||(t.deltaUpdateFailed=!0)},r.flushMainBuffer=function(t,e,r){if(void 0===r&&(r=null),t-e){var i={startOffset:t,endOffset:e,type:r};this.hls.trigger(S.BUFFER_FLUSHING,i)}},r._loadInitSegment=function(t,e){var r=this;this._doFragLoad(t,e).then((function(e){if(!e||r.fragContextChanged(t)||!r.levels)throw new Error("init load aborted");return e})).then((function(e){var i=r.hls,n=e.payload,a=t.decryptdata;if(n&&n.byteLength>0&&null!=a&&a.key&&a.iv&&"AES-128"===a.method){var s=self.performance.now();return r.decrypter.decrypt(new Uint8Array(n),a.key.buffer,a.iv.buffer).catch((function(e){throw i.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_DECRYPT_ERROR,fatal:!1,error:e,reason:e.message,frag:t}),e})).then((function(n){var a=self.performance.now();return i.trigger(S.FRAG_DECRYPTED,{frag:t,payload:n,stats:{tstart:s,tdecrypt:a}}),e.payload=n,r.completeInitSegmentLoad(e)}))}return r.completeInitSegmentLoad(e)})).catch((function(e){r.state!==Ei&&r.state!==Ii&&(r.warn(e),r.resetFragmentLoading(t))}))},r.completeInitSegmentLoad=function(t){if(!this.levels)throw new Error("init load aborted, missing levels");var e=t.frag.stats;this.state=Ti,t.frag.data=new Uint8Array(t.payload),e.parsing.start=e.buffering.start=self.performance.now(),e.parsing.end=e.buffering.end=self.performance.now(),this.tick()},r.fragContextChanged=function(t){var e=this.fragCurrent;return!t||!e||t.sn!==e.sn||t.level!==e.level},r.fragBufferedComplete=function(t,e){var r,i,n,a,s=this.mediaBuffer?this.mediaBuffer:this.media;if(this.log("Buffered "+t.type+" sn: "+t.sn+(e?" part: "+e.index:"")+" of "+(this.playlistType===Fe?"level":"track")+" "+t.level+" (frag:["+(null!=(r=t.startPTS)?r:NaN).toFixed(3)+"-"+(null!=(i=t.endPTS)?i:NaN).toFixed(3)+"] > buffer:"+(s?yi(ri.getBuffered(s)):"(detached)")+")"),"initSegment"!==t.sn){var o;if(t.type!==Oe){var l=t.elementaryStreams;if(!Object.keys(l).some((function(t){return!!l[t]})))return void(this.state=Ti)}var u=null==(o=this.levels)?void 0:o[t.level];null!=u&&u.fragmentError&&(this.log("Resetting level fragment error count of "+u.fragmentError+" on frag buffered"),u.fragmentError=0)}this.state=Ti,s&&(!this.loadedmetadata&&t.type==Fe&&s.buffered.length&&(null==(n=this.fragCurrent)?void 0:n.sn)===(null==(a=this.fragPrevious)?void 0:a.sn)&&(this.loadedmetadata=!0,this.seekToStartPos()),this.tick())},r.seekToStartPos=function(){},r._handleFragmentLoadComplete=function(t){var e=this.transmuxer;if(e){var r=t.frag,i=t.part,n=t.partsLoaded,a=!n||0===n.length||n.some((function(t){return!t})),s=new ii(r.level,r.sn,r.stats.chunkCount+1,0,i?i.index:-1,!a);e.flush(s)}},r._handleFragmentLoadProgress=function(t){},r._doFragLoad=function(t,e,r,i){var n,a=this;void 0===r&&(r=null);var s=null==e?void 0:e.details;if(!this.levels||!s)throw new Error("frag load aborted, missing level"+(s?"":" detail")+"s");var o=null;if(!t.encrypted||null!=(n=t.decryptdata)&&n.key?!t.encrypted&&s.encryptedFragments.length&&this.keyLoader.loadClear(t,s.encryptedFragments):(this.log("Loading key for "+t.sn+" of ["+s.startSN+"-"+s.endSN+"], "+("[stream-controller]"===this.logPrefix?"level":"track")+" "+t.level),this.state=Si,this.fragCurrent=t,o=this.keyLoader.load(t).then((function(t){if(!a.fragContextChanged(t.frag))return a.hls.trigger(S.KEY_LOADED,t),a.state===Si&&(a.state=Ti),t})),this.hls.trigger(S.KEY_LOADING,{frag:t}),null===this.fragCurrent&&(o=Promise.reject(new Error("frag load aborted, context changed in KEY_LOADING")))),r=Math.max(t.start,r||0),this.config.lowLatencyMode&&"initSegment"!==t.sn){var l=s.partList;if(l&&i){r>t.end&&s.fragmentHint&&(t=s.fragmentHint);var u=this.getNextPart(l,t,r);if(u>-1){var h,d=l[u];return this.log("Loading part sn: "+t.sn+" p: "+d.index+" cc: "+t.cc+" of playlist ["+s.startSN+"-"+s.endSN+"] parts [0-"+u+"-"+(l.length-1)+"] "+("[stream-controller]"===this.logPrefix?"level":"track")+": "+t.level+", target: "+parseFloat(r.toFixed(3))),this.nextLoadPosition=d.start+d.duration,this.state=Li,h=o?o.then((function(r){return!r||a.fragContextChanged(r.frag)?null:a.doFragPartsLoad(t,d,e,i)})).catch((function(t){return a.handleFragLoadError(t)})):this.doFragPartsLoad(t,d,e,i).catch((function(t){return a.handleFragLoadError(t)})),this.hls.trigger(S.FRAG_LOADING,{frag:t,part:d,targetBufferTime:r}),null===this.fragCurrent?Promise.reject(new Error("frag load aborted, context changed in FRAG_LOADING parts")):h}if(!t.url||this.loadedEndOfParts(l,r))return Promise.resolve(null)}}this.log("Loading fragment "+t.sn+" cc: "+t.cc+" "+(s?"of ["+s.startSN+"-"+s.endSN+"] ":"")+("[stream-controller]"===this.logPrefix?"level":"track")+": "+t.level+", target: "+parseFloat(r.toFixed(3))),y(t.sn)&&!this.bitrateTest&&(this.nextLoadPosition=t.start+t.duration),this.state=Li;var c,f=this.config.progressive;return c=f&&o?o.then((function(e){return!e||a.fragContextChanged(null==e?void 0:e.frag)?null:a.fragmentLoader.load(t,i)})).catch((function(t){return a.handleFragLoadError(t)})):Promise.all([this.fragmentLoader.load(t,f?i:void 0),o]).then((function(t){var e=t[0];return!f&&e&&i&&i(e),e})).catch((function(t){return a.handleFragLoadError(t)})),this.hls.trigger(S.FRAG_LOADING,{frag:t,targetBufferTime:r}),null===this.fragCurrent?Promise.reject(new Error("frag load aborted, context changed in FRAG_LOADING")):c},r.doFragPartsLoad=function(t,e,r,i){var n=this;return new Promise((function(a,s){var o,l=[],u=null==(o=r.details)?void 0:o.partList;!function e(o){n.fragmentLoader.loadPart(t,o,i).then((function(i){l[o.index]=i;var s=i.part;n.hls.trigger(S.FRAG_LOADED,i);var h=gr(r,t.sn,o.index+1)||vr(u,t.sn,o.index+1);if(!h)return a({frag:t,part:s,partsLoaded:l});e(h)})).catch(s)}(e)}))},r.handleFragLoadError=function(t){if("data"in t){var e=t.data;t.data&&e.details===A.INTERNAL_ABORTED?this.handleFragLoadAborted(e.frag,e.part):this.hls.trigger(S.ERROR,e)}else this.hls.trigger(S.ERROR,{type:L.OTHER_ERROR,details:A.INTERNAL_EXCEPTION,err:t,error:t,fatal:!0});return null},r._handleTransmuxerFlush=function(t){var e=this.getCurrentContext(t);if(e&&this.state===bi){var r=e.frag,i=e.part,n=e.level,a=self.performance.now();r.stats.parsing.end=a,i&&(i.stats.parsing.end=a),this.updateLevelTiming(r,i,n,t.partial)}else this.fragCurrent||this.state===Ei||this.state===Ii||(this.state=Ti)},r.getCurrentContext=function(t){var e=this.levels,r=this.fragCurrent,i=t.level,n=t.sn,a=t.part;if(null==e||!e[i])return this.warn("Levels object was unset while buffering fragment "+n+" of level "+i+". The current chunk will not be buffered."),null;var s=e[i],o=a>-1?gr(s,n,a):null,l=o?o.fragment:function(t,e,r){if(null==t||!t.details)return null;var i=t.details,n=i.fragments[e-i.startSN];return n||((n=i.fragmentHint)&&n.sn===e?n:e<i.startSN&&r&&r.sn===e?r:null)}(s,n,r);return l?(r&&r!==l&&(l.stats=r.stats),{frag:l,part:o,level:s}):null},r.bufferFragmentData=function(t,e,r,i,n){var a;if(t&&this.state===bi){var s=t.data1,o=t.data2,l=s;if(s&&o&&(l=Wt(s,o)),null!=(a=l)&&a.length){var u={type:t.type,frag:e,part:r,chunkMeta:i,parent:e.type,data:l};if(this.hls.trigger(S.BUFFER_APPENDING,u),t.dropped&&t.independent&&!r){if(n)return;this.flushBufferGap(e)}}}},r.flushBufferGap=function(t){var e=this.media;if(e)if(ri.isBuffered(e,e.currentTime)){var r=e.currentTime,i=ri.bufferInfo(e,r,0),n=t.duration,a=Math.min(2*this.config.maxFragLookUpTolerance,.25*n),s=Math.max(Math.min(t.start-a,i.end-a),r+a);t.start-s>a&&this.flushMainBuffer(s,t.start)}else this.flushMainBuffer(0,t.start)},r.getFwdBufferInfo=function(t,e){var r=this.getLoadPosition();return y(r)?this.getFwdBufferInfoAtPos(t,r,e):null},r.getFwdBufferInfoAtPos=function(t,e,r){var i=this.config.maxBufferHole,n=ri.bufferInfo(t,e,i);if(0===n.len&&void 0!==n.nextStart){var a=this.fragmentTracker.getBufferedFrag(e,r);if(a&&n.nextStart<a.end)return ri.bufferInfo(t,e,Math.max(n.nextStart,i))}return n},r.getMaxBufferLength=function(t){var e,r=this.config;return e=t?Math.max(8*r.maxBufferSize/t,r.maxBufferLength):r.maxBufferLength,Math.min(e,r.maxMaxBufferLength)},r.reduceMaxBufferLength=function(t,e){var r=this.config,i=Math.max(Math.min(t-e,r.maxBufferLength),e),n=Math.max(t-3*e,r.maxMaxBufferLength/2,i);return n>=i&&(r.maxMaxBufferLength=n,this.warn("Reduce max buffer length to "+n+"s"),!0)},r.getAppendedFrag=function(t,e){var r=this.fragmentTracker.getAppendedFrag(t,Fe);return r&&"fragment"in r?r.fragment:r},r.getNextFragment=function(t,e){var r=e.fragments,i=r.length;if(!i)return null;var n,a=this.config,s=r[0].start;if(e.live){var o=a.initialLiveManifestSize;if(i<o)return this.warn("Not enough fragments to start playback (have: "+i+", need: "+o+")"),null;(!e.PTSKnown&&!this.startFragRequested&&-1===this.startPosition||t<s)&&(n=this.getInitialLiveFragment(e,r),this.startPosition=this.nextLoadPosition=n?this.hls.liveSyncPosition||n.start:t)}else t<=s&&(n=r[0]);if(!n){var l=a.lowLatencyMode?e.partEnd:e.fragmentEnd;n=this.getFragmentAtPosition(t,l,e)}return this.mapToInitFragWhenRequired(n)},r.isLoopLoading=function(t,e){var r=this.fragmentTracker.getState(t);return(r===Jr||r===Qr&&!!t.gap)&&this.nextLoadPosition>e},r.getNextFragmentLoopLoading=function(t,e,r,i,n){var a=t.gap,s=this.getNextFragment(this.nextLoadPosition,e);if(null===s)return s;if(t=s,a&&t&&!t.gap&&r.nextStart){var o=this.getFwdBufferInfoAtPos(this.mediaBuffer?this.mediaBuffer:this.media,r.nextStart,i);if(null!==o&&r.len+o.len>=n)return this.log('buffer full after gaps in "'+i+'" playlist starting at sn: '+t.sn),null}return t},r.mapToInitFragWhenRequired=function(t){return null==t||!t.initSegment||null!=t&&t.initSegment.data||this.bitrateTest?t:t.initSegment},r.getNextPart=function(t,e,r){for(var i=-1,n=!1,a=!0,s=0,o=t.length;s<o;s++){var l=t[s];if(a=a&&!l.independent,i>-1&&r<l.start)break;var u=l.loaded;u?i=-1:(n||l.independent||a)&&l.fragment===e&&(i=s),n=u}return i},r.loadedEndOfParts=function(t,e){var r=t[t.length-1];return r&&e>r.start&&r.loaded},r.getInitialLiveFragment=function(t,e){var r=this.fragPrevious,i=null;if(r){if(t.hasProgramDateTime&&(this.log("Live playlist, switching playlist, load frag with same PDT: "+r.programDateTime),i=function(t,e,r){if(null===e||!Array.isArray(t)||!t.length||!y(e))return null;if(e<(t[0].programDateTime||0))return null;if(e>=(t[t.length-1].endProgramDateTime||0))return null;r=r||0;for(var i=0;i<t.length;++i){var n=t[i];if(br(e,r,n))return n}return null}(e,r.endProgramDateTime,this.config.maxFragLookUpTolerance)),!i){var n=r.sn+1;if(n>=t.startSN&&n<=t.endSN){var a=e[n-t.startSN];r.cc===a.cc&&(i=a,this.log("Live playlist, switching playlist, load frag with next SN: "+i.sn))}i||(i=function(t,e){return Lr(t,(function(t){return t.cc<e?1:t.cc>e?-1:0}))}(e,r.cc),i&&this.log("Live playlist, switching playlist, load frag with same CC: "+i.sn))}}else{var s=this.hls.liveSyncPosition;null!==s&&(i=this.getFragmentAtPosition(s,this.bitrateTest?t.fragmentEnd:t.edge,t))}return i},r.getFragmentAtPosition=function(t,e,r){var i,n=this.config,a=this.fragPrevious,s=r.fragments,o=r.endSN,l=r.fragmentHint,u=n.maxFragLookUpTolerance,h=r.partList,d=!!(n.lowLatencyMode&&null!=h&&h.length&&l);if(d&&l&&!this.bitrateTest&&(s=s.concat(l),o=l.sn),i=t<e?Ar(a,s,t,t>e-u?0:u):s[s.length-1]){var c=i.sn-r.startSN,f=this.fragmentTracker.getState(i);if((f===Jr||f===Qr&&i.gap)&&(a=i),a&&i.sn===a.sn&&(!d||h[0].fragment.sn>i.sn)&&a&&i.level===a.level){var g=s[c+1];i=i.sn<o&&this.fragmentTracker.getState(g)!==Jr?g:null}}return i},r.synchronizeToLiveEdge=function(t){var e=this.config,r=this.media;if(r){var i=this.hls.liveSyncPosition,n=r.currentTime,a=t.fragments[0].start,s=t.edge,o=n>=a-e.maxFragLookUpTolerance&&n<=s;if(null!==i&&r.duration>i&&(n<i||!o)){var l=void 0!==e.liveMaxLatencyDuration?e.liveMaxLatencyDuration:e.liveMaxLatencyDurationCount*t.targetduration;(!o&&r.readyState<4||n<s-l)&&(this.loadedmetadata||(this.nextLoadPosition=i),r.readyState&&(this.warn("Playback: "+n.toFixed(3)+" is located too far from the end of live sliding playlist: "+s+", reset currentTime to : "+i.toFixed(3)),r.currentTime=i))}}},r.alignPlaylists=function(t,e,r){var i=t.fragments.length;if(!i)return this.warn("No fragments in live playlist"),0;var n=t.fragments[0].start,a=!e,s=t.alignedSliding&&y(n);if(a||!s&&!n){var o=this.fragPrevious;oi(o,r,t);var l=t.fragments[0].start;return this.log("Live playlist sliding: "+l.toFixed(2)+" start-sn: "+(e?e.startSN:"na")+"->"+t.startSN+" prev-sn: "+(o?o.sn:"na")+" fragments: "+i),l}return n},r.waitForCdnTuneIn=function(t){return t.live&&t.canBlockReload&&t.partTarget&&t.tuneInGoal>Math.max(t.partHoldBack,3*t.partTarget)},r.setStartPosition=function(t,e){var r=this.startPosition;if(r<e&&(r=-1),-1===r||-1===this.lastCurrentTime){var i=null!==this.startTimeOffset,n=i?this.startTimeOffset:t.startTimeOffset;null!==n&&y(n)?(r=e+n,n<0&&(r+=t.totalduration),r=Math.min(Math.max(e,r),e+t.totalduration),this.log("Start time offset "+n+" found in "+(i?"multivariant":"media")+" playlist, adjust startPosition to "+r),this.startPosition=r):t.live?r=this.hls.liveSyncPosition||e:this.startPosition=r=0,this.lastCurrentTime=r}this.nextLoadPosition=r},r.getLoadPosition=function(){var t=this.media,e=0;return this.loadedmetadata&&t?e=t.currentTime:this.nextLoadPosition&&(e=this.nextLoadPosition),e},r.handleFragLoadAborted=function(t,e){this.transmuxer&&"initSegment"!==t.sn&&t.stats.aborted&&(this.warn("Fragment "+t.sn+(e?" part "+e.index:"")+" of level "+t.level+" was aborted"),this.resetFragmentLoading(t))},r.resetFragmentLoading=function(t){this.fragCurrent&&(this.fragContextChanged(t)||this.state===Ai)||(this.state=Ti)},r.onFragmentOrKeyLoadError=function(t,e){if(e.chunkMeta&&!e.frag){var r=this.getCurrentContext(e.chunkMeta);r&&(e.frag=r.frag)}var i=e.frag;if(i&&i.type===t&&this.levels)if(this.fragContextChanged(i)){var n;this.warn("Frag load error must match current frag to retry "+i.url+" > "+(null==(n=this.fragCurrent)?void 0:n.url))}else{var a=e.details===A.FRAG_GAP;a&&this.fragmentTracker.fragBuffered(i,!0);var s=e.errorAction,o=s||{},l=o.action,u=o.retryCount,h=void 0===u?0:u,d=o.retryConfig;if(s&&l===wr&&d){this.resetStartWhenNotLoaded(this.levelLastLoaded);var c=Er(d,h);this.warn("Fragment "+i.sn+" of "+t+" "+i.level+" errored with "+e.details+", retrying loading "+(h+1)+"/"+d.maxNumRetry+" in "+c+"ms"),s.resolved=!0,this.retryDate=self.performance.now()+c,this.state=Ai}else if(d&&s){if(this.resetFragmentErrors(t),!(h<d.maxNumRetry))return void w.warn(e.details+" reached or exceeded max retry ("+h+")");a||l===Ir||(s.resolved=!0)}else(null==s?void 0:s.action)===Dr?this.state=Ci:this.state=Ii;this.tickImmediate()}},r.reduceLengthAndFlushBuffer=function(t){if(this.state===bi||this.state===ki){var e=t.frag,r=t.parent,i=this.getFwdBufferInfo(this.mediaBuffer,r),n=i&&i.len>.5;n&&this.reduceMaxBufferLength(i.len,(null==e?void 0:e.duration)||10);var a=!n;return a&&this.warn("Buffer full error while media.currentTime is not buffered, flush "+r+" buffer"),e&&(this.fragmentTracker.removeFragment(e),this.nextLoadPosition=e.start),this.resetLoadingState(),a}return!1},r.resetFragmentErrors=function(t){t===Me&&(this.fragCurrent=null),this.loadedmetadata||(this.startFragRequested=!1),this.state!==Ei&&(this.state=Ti)},r.afterBufferFlushed=function(t,e,r){if(t){var i=ri.getBuffered(t);this.fragmentTracker.detectEvictedFragments(e,i,r),this.state===Di&&this.resetLoadingState()}},r.resetLoadingState=function(){this.log("Reset loading state"),this.fragCurrent=null,this.fragPrevious=null,this.state=Ti},r.resetStartWhenNotLoaded=function(t){if(!this.loadedmetadata){this.startFragRequested=!1;var e=t?t.details:null;null!=e&&e.live?(this.startPosition=-1,this.setStartPosition(e,0),this.resetLoadingState()):this.nextLoadPosition=this.startPosition}},r.resetWhenMissingContext=function(t){this.warn("The loading context changed while buffering fragment "+t.sn+" of level "+t.level+". This chunk will not be buffered."),this.removeUnbufferedFrags(),this.resetStartWhenNotLoaded(this.levelLastLoaded),this.resetLoadingState()},r.removeUnbufferedFrags=function(t){void 0===t&&(t=0),this.fragmentTracker.removeFragmentsInRange(t,1/0,this.playlistType,!1,!0)},r.updateLevelTiming=function(t,e,r,i){var n,a=this,s=r.details;if(s){if(!Object.keys(t.elementaryStreams).reduce((function(e,n){var o=t.elementaryStreams[n];if(o){var l=o.endPTS-o.startPTS;if(l<=0)return a.warn("Could not parse fragment "+t.sn+" "+n+" duration reliably ("+l+")"),e||!1;var u=i?0:hr(s,t,o.startPTS,o.endPTS,o.startDTS,o.endDTS);return a.hls.trigger(S.LEVEL_PTS_UPDATED,{details:s,level:r,drift:u,type:n,frag:t,start:o.startPTS,end:o.endPTS}),!0}return e}),!1)&&null===(null==(n=this.transmuxer)?void 0:n.error)){var o=new Error("Found no media in fragment "+t.sn+" of level "+t.level+" resetting transmuxer to fallback to playlist timing");if(0===r.fragmentError&&(r.fragmentError++,t.gap=!0,this.fragmentTracker.removeFragment(t),this.fragmentTracker.fragBuffered(t,!0)),this.warn(o.message),this.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,fatal:!1,error:o,frag:t,reason:"Found no media in msn "+t.sn+' of level "'+r.url+'"'}),!this.hls)return;this.resetTransmuxer()}this.state=ki,this.hls.trigger(S.FRAG_PARSED,{frag:t,part:e})}else this.warn("level.details undefined")},r.resetTransmuxer=function(){this.transmuxer&&(this.transmuxer.destroy(),this.transmuxer=null)},r.recoverWorkerError=function(t){"demuxerWorker"===t.event&&(this.fragmentTracker.removeAllFragments(),this.resetTransmuxer(),this.resetStartWhenNotLoaded(this.levelLastLoaded),this.resetLoadingState())},s(e,[{key:"state",get:function(){return this._state},set:function(t){var e=this._state;e!==t&&(this._state=t,this.log(e+"->"+t))}}]),e}(qr),xi=function(){function t(){this.chunks=[],this.dataLength=0}var e=t.prototype;return e.push=function(t){this.chunks.push(t),this.dataLength+=t.length},e.flush=function(){var t,e=this.chunks,r=this.dataLength;return e.length?(t=1===e.length?e[0]:function(t,e){for(var r=new Uint8Array(e),i=0,n=0;n<t.length;n++){var a=t[n];r.set(a,i),i+=a.length}return r}(e,r),this.reset(),t):new Uint8Array(0)},e.reset=function(){this.chunks.length=0,this.dataLength=0},t}();function Pi(t,e){return void 0===t&&(t=""),void 0===e&&(e=9e4),{type:t,id:-1,pid:-1,inputTimeScale:e,sequenceNumber:-1,samples:[],dropped:0}}var Fi=function(){function t(){this._audioTrack=void 0,this._id3Track=void 0,this.frameIndex=0,this.cachedData=null,this.basePTS=null,this.initPTS=null,this.lastPTS=null}var e=t.prototype;return e.resetInitSegment=function(t,e,r,i){this._id3Track={type:"id3",id:3,pid:-1,inputTimeScale:9e4,sequenceNumber:0,samples:[],dropped:0}},e.resetTimeStamp=function(t){this.initPTS=t,this.resetContiguity()},e.resetContiguity=function(){this.basePTS=null,this.lastPTS=null,this.frameIndex=0},e.canParse=function(t,e){return!1},e.appendFrame=function(t,e,r){},e.demux=function(t,e){this.cachedData&&(t=Wt(this.cachedData,t),this.cachedData=null);var r,i=ct(t,0),n=i?i.length:0,a=this._audioTrack,s=this._id3Track,o=i?vt(i):void 0,l=t.length;for((null===this.basePTS||0===this.frameIndex&&y(o))&&(this.basePTS=Mi(o,e,this.initPTS),this.lastPTS=this.basePTS),null===this.lastPTS&&(this.lastPTS=this.basePTS),i&&i.length>0&&s.samples.push({pts:this.lastPTS,dts:this.lastPTS,data:i,type:We,duration:Number.POSITIVE_INFINITY});n<l;){if(this.canParse(t,n)){var u=this.appendFrame(a,t,n);u?(this.frameIndex++,this.lastPTS=u.sample.pts,r=n+=u.length):n=l}else gt(t,n)?(i=ct(t,n),s.samples.push({pts:this.lastPTS,dts:this.lastPTS,data:i,type:We,duration:Number.POSITIVE_INFINITY}),r=n+=i.length):n++;if(n===l&&r!==l){var h=lt(t,r);this.cachedData?this.cachedData=Wt(this.cachedData,h):this.cachedData=h}}return{audioTrack:a,videoTrack:Pi(),id3Track:s,textTrack:Pi()}},e.demuxSampleAes=function(t,e,r){return Promise.reject(new Error("["+this+"] This demuxer does not support Sample-AES decryption"))},e.flush=function(t){var e=this.cachedData;return e&&(this.cachedData=null,this.demux(e,0)),{audioTrack:this._audioTrack,videoTrack:Pi(),id3Track:this._id3Track,textTrack:Pi()}},e.destroy=function(){},t}(),Mi=function(t,e,r){return y(t)?90*t:9e4*e+(r?9e4*r.baseTime/r.timescale:0)};function Oi(t,e){return 255===t[e]&&240==(246&t[e+1])}function Ni(t,e){return 1&t[e+1]?7:9}function Ui(t,e){return(3&t[e+3])<<11|t[e+4]<<3|(224&t[e+5])>>>5}function Bi(t,e){return e+1<t.length&&Oi(t,e)}function Gi(t,e){if(Bi(t,e)){var r=Ni(t,e);if(e+r>=t.length)return!1;var i=Ui(t,e);if(i<=r)return!1;var n=e+i;return n===t.length||Bi(t,n)}return!1}function Ki(t,e,r,i,n){if(!t.samplerate){var a=function(t,e,r,i){var n,a,s,o,l=navigator.userAgent.toLowerCase(),u=i,h=[96e3,88200,64e3,48e3,44100,32e3,24e3,22050,16e3,12e3,11025,8e3,7350];n=1+((192&e[r+2])>>>6);var d=(60&e[r+2])>>>2;if(!(d>h.length-1))return s=(1&e[r+2])<<2,s|=(192&e[r+3])>>>6,w.log("manifest codec:"+i+", ADTS type:"+n+", samplingIndex:"+d),/firefox/i.test(l)?d>=6?(n=5,o=new Array(4),a=d-3):(n=2,o=new Array(2),a=d):-1!==l.indexOf("android")?(n=2,o=new Array(2),a=d):(n=5,o=new Array(4),i&&(-1!==i.indexOf("mp4a.40.29")||-1!==i.indexOf("mp4a.40.5"))||!i&&d>=6?a=d-3:((i&&-1!==i.indexOf("mp4a.40.2")&&(d>=6&&1===s||/vivaldi/i.test(l))||!i&&1===s)&&(n=2,o=new Array(2)),a=d)),o[0]=n<<3,o[0]|=(14&d)>>1,o[1]|=(1&d)<<7,o[1]|=s<<3,5===n&&(o[1]|=(14&a)>>1,o[2]=(1&a)<<7,o[2]|=8,o[3]=0),{config:o,samplerate:h[d],channelCount:s,codec:"mp4a.40."+n,manifestCodec:u};var c=new Error("invalid ADTS sampling index:"+d);t.emit(S.ERROR,S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,fatal:!0,error:c,reason:c.message})}(e,r,i,n);if(!a)return;t.config=a.config,t.samplerate=a.samplerate,t.channelCount=a.channelCount,t.codec=a.codec,t.manifestCodec=a.manifestCodec,w.log("parsed codec:"+t.codec+", rate:"+a.samplerate+", channels:"+a.channelCount)}}function Hi(t){return 9216e4/t}function Vi(t,e,r,i,n){var a,s=i+n*Hi(t.samplerate),o=function(t,e){var r=Ni(t,e);if(e+r<=t.length){var i=Ui(t,e)-r;if(i>0)return{headerLength:r,frameLength:i}}}(e,r);if(o){var l=o.frameLength,u=o.headerLength,h=u+l,d=Math.max(0,r+h-e.length);d?(a=new Uint8Array(h-u)).set(e.subarray(r+u,e.length),0):a=e.subarray(r+u,r+h);var c={unit:a,pts:s};return d||t.samples.push(c),{sample:c,length:h,missing:d}}var f=e.length-r;return(a=new Uint8Array(f)).set(e.subarray(r,e.length),0),{sample:{unit:a,pts:s},length:f,missing:-1}}var Yi=null,Wi=[32,64,96,128,160,192,224,256,288,320,352,384,416,448,32,48,56,64,80,96,112,128,160,192,224,256,320,384,32,40,48,56,64,80,96,112,128,160,192,224,256,320,32,48,56,64,80,96,112,128,144,160,176,192,224,256,8,16,24,32,40,48,56,64,80,96,112,128,144,160],ji=[44100,48e3,32e3,22050,24e3,16e3,11025,12e3,8e3],qi=[[0,72,144,12],[0,0,0,0],[0,72,144,12],[0,144,144,12]],Xi=[0,1,1,4];function zi(t,e,r,i,n){if(!(r+24>e.length)){var a=Qi(e,r);if(a&&r+a.frameLength<=e.length){var s=i+n*(9e4*a.samplesPerFrame/a.sampleRate),o={unit:e.subarray(r,r+a.frameLength),pts:s,dts:s};return t.config=[],t.channelCount=a.channelCount,t.samplerate=a.sampleRate,t.samples.push(o),{sample:o,length:a.frameLength,missing:0}}}}function Qi(t,e){var r=t[e+1]>>3&3,i=t[e+1]>>1&3,n=t[e+2]>>4&15,a=t[e+2]>>2&3;if(1!==r&&0!==n&&15!==n&&3!==a){var s=t[e+2]>>1&1,o=t[e+3]>>6,l=1e3*Wi[14*(3===r?3-i:3===i?3:4)+n-1],u=ji[3*(3===r?0:2===r?1:2)+a],h=3===o?1:2,d=qi[r][i],c=Xi[i],f=8*d*c,g=Math.floor(d*l/u+s)*c;if(null===Yi){var v=(navigator.userAgent||"").match(/Chrome\/(\d+)/i);Yi=v?parseInt(v[1]):0}return!!Yi&&Yi<=87&&2===i&&l>=224e3&&0===o&&(t[e+3]=128|t[e+3]),{sampleRate:u,channelCount:h,frameLength:g,samplesPerFrame:f}}}function Ji(t,e){return 255===t[e]&&224==(224&t[e+1])&&0!=(6&t[e+1])}function $i(t,e){return e+1<t.length&&Ji(t,e)}function Zi(t,e){if(e+1<t.length&&Ji(t,e)){var r=Qi(t,e),i=4;null!=r&&r.frameLength&&(i=r.frameLength);var n=e+i;return n===t.length||$i(t,n)}return!1}var tn=function(t){function e(e,r){var i;return(i=t.call(this)||this).observer=void 0,i.config=void 0,i.observer=e,i.config=r,i}l(e,t);var r=e.prototype;return r.resetInitSegment=function(e,r,i,n){t.prototype.resetInitSegment.call(this,e,r,i,n),this._audioTrack={container:"audio/adts",type:"audio",id:2,pid:-1,sequenceNumber:0,segmentCodec:"aac",samples:[],manifestCodec:r,duration:n,inputTimeScale:9e4,dropped:0}},e.probe=function(t){if(!t)return!1;var e=ct(t,0),r=(null==e?void 0:e.length)||0;if(Zi(t,r))return!1;for(var i=t.length;r<i;r++)if(Gi(t,r))return w.log("ADTS sync word found !"),!0;return!1},r.canParse=function(t,e){return function(t,e){return function(t,e){return e+5<t.length}(t,e)&&Oi(t,e)&&Ui(t,e)<=t.length-e}(t,e)},r.appendFrame=function(t,e,r){Ki(t,this.observer,e,r,t.manifestCodec);var i=Vi(t,e,r,this.basePTS,this.frameIndex);if(i&&0===i.missing)return i},e}(Fi),en=/\/emsg[-/]ID3/i,rn=function(){function t(t,e){this.remainderData=null,this.timeOffset=0,this.config=void 0,this.videoTrack=void 0,this.audioTrack=void 0,this.id3Track=void 0,this.txtTrack=void 0,this.config=e}var e=t.prototype;return e.resetTimeStamp=function(){},e.resetInitSegment=function(t,e,r,i){var n=this.videoTrack=Pi("video",1),a=this.audioTrack=Pi("audio",1),s=this.txtTrack=Pi("text",1);if(this.id3Track=Pi("id3",1),this.timeOffset=0,null!=t&&t.byteLength){var o=Ut(t);if(o.video){var l=o.video,u=l.id,h=l.timescale,d=l.codec;n.id=u,n.timescale=s.timescale=h,n.codec=d}if(o.audio){var c=o.audio,f=c.id,g=c.timescale,v=c.codec;a.id=f,a.timescale=g,a.codec=v}s.id=wt.text,n.sampleDuration=0,n.duration=a.duration=i}},e.resetContiguity=function(){this.remainderData=null},t.probe=function(t){return function(t){for(var e=t.byteLength,r=0;r<e;){var i=xt(t,r);if(i>8&&109===t[r+4]&&111===t[r+5]&&111===t[r+6]&&102===t[r+7])return!0;r=i>1?r+i:e}return!1}(t)},e.demux=function(t,e){this.timeOffset=e;var r=t,i=this.videoTrack,n=this.txtTrack;if(this.config.progressive){this.remainderData&&(r=Wt(this.remainderData,t));var a=function(t){var e={valid:null,remainder:null},r=Ot(t,["moof"]);if(r.length<2)return e.remainder=t,e;var i=r[r.length-1];return e.valid=lt(t,0,i.byteOffset-8),e.remainder=lt(t,i.byteOffset-8),e}(r);this.remainderData=a.remainder,i.samples=a.valid||new Uint8Array}else i.samples=r;var s=this.extractID3Track(i,e);return n.samples=jt(e,i),{videoTrack:i,audioTrack:this.audioTrack,id3Track:s,textTrack:this.txtTrack}},e.flush=function(){var t=this.timeOffset,e=this.videoTrack,r=this.txtTrack;e.samples=this.remainderData||new Uint8Array,this.remainderData=null;var i=this.extractID3Track(e,this.timeOffset);return r.samples=jt(t,e),{videoTrack:e,audioTrack:Pi(),id3Track:i,textTrack:Pi()}},e.extractID3Track=function(t,e){var r=this.id3Track;if(t.samples.length){var i=Ot(t.samples,["emsg"]);i&&i.forEach((function(t){var i=function(t){var e=t[0],r="",i="",n=0,a=0,s=0,o=0,l=0,u=0;if(0===e){for(;"\0"!==Ct(t.subarray(u,u+1));)r+=Ct(t.subarray(u,u+1)),u+=1;for(r+=Ct(t.subarray(u,u+1)),u+=1;"\0"!==Ct(t.subarray(u,u+1));)i+=Ct(t.subarray(u,u+1)),u+=1;i+=Ct(t.subarray(u,u+1)),u+=1,n=xt(t,12),a=xt(t,16),o=xt(t,20),l=xt(t,24),u=28}else if(1===e){n=xt(t,u+=4);var h=xt(t,u+=4),d=xt(t,u+=4);for(u+=4,s=Math.pow(2,32)*h+d,E(s)||(s=Number.MAX_SAFE_INTEGER,w.warn("Presentation time exceeds safe integer limit and wrapped to max safe integer in parsing emsg box")),o=xt(t,u),l=xt(t,u+=4),u+=4;"\0"!==Ct(t.subarray(u,u+1));)r+=Ct(t.subarray(u,u+1)),u+=1;for(r+=Ct(t.subarray(u,u+1)),u+=1;"\0"!==Ct(t.subarray(u,u+1));)i+=Ct(t.subarray(u,u+1)),u+=1;i+=Ct(t.subarray(u,u+1)),u+=1}return{schemeIdUri:r,value:i,timeScale:n,presentationTime:s,presentationTimeDelta:a,eventDuration:o,id:l,payload:t.subarray(u,t.byteLength)}}(t);if(en.test(i.schemeIdUri)){var n=y(i.presentationTime)?i.presentationTime/i.timeScale:e+i.presentationTimeDelta/i.timeScale,a=4294967295===i.eventDuration?Number.POSITIVE_INFINITY:i.eventDuration/i.timeScale;a<=.001&&(a=Number.POSITIVE_INFINITY);var s=i.payload;r.samples.push({data:s,len:s.byteLength,dts:n,pts:n,type:qe,duration:a})}}))}return r},e.demuxSampleAes=function(t,e,r){return Promise.reject(new Error("The MP4 demuxer does not support SAMPLE-AES decryption"))},e.destroy=function(){},t}(),nn=function(t,e){var r=0,i=5;e+=i;for(var n=new Uint32Array(1),a=new Uint32Array(1),s=new Uint8Array(1);i>0;){s[0]=t[e];var o=Math.min(i,8),l=8-o;a[0]=4278190080>>>24+l<<l,n[0]=(s[0]&a[0])>>l,r=r?r<<o|n[0]:n[0],e+=1,i-=o}return r},an=function(t){function e(e){var r;return(r=t.call(this)||this).observer=void 0,r.observer=e,r}l(e,t);var r=e.prototype;return r.resetInitSegment=function(e,r,i,n){t.prototype.resetInitSegment.call(this,e,r,i,n),this._audioTrack={container:"audio/ac-3",type:"audio",id:2,pid:-1,sequenceNumber:0,segmentCodec:"ac3",samples:[],manifestCodec:r,duration:n,inputTimeScale:9e4,dropped:0}},r.canParse=function(t,e){return e+64<t.length},r.appendFrame=function(t,e,r){var i=sn(t,e,r,this.basePTS,this.frameIndex);if(-1!==i)return{sample:t.samples[t.samples.length-1],length:i,missing:0}},e.probe=function(t){if(!t)return!1;var e=ct(t,0);if(!e)return!1;var r=e.length;return 11===t[r]&&119===t[r+1]&&void 0!==vt(e)&&nn(t,r)<16},e}(Fi);function sn(t,e,r,i,n){if(r+8>e.length)return-1;if(11!==e[r]||119!==e[r+1])return-1;var a=e[r+4]>>6;if(a>=3)return-1;var s=[48e3,44100,32e3][a],o=63&e[r+4],l=2*[64,69,96,64,70,96,80,87,120,80,88,120,96,104,144,96,105,144,112,121,168,112,122,168,128,139,192,128,140,192,160,174,240,160,175,240,192,208,288,192,209,288,224,243,336,224,244,336,256,278,384,256,279,384,320,348,480,320,349,480,384,417,576,384,418,576,448,487,672,448,488,672,512,557,768,512,558,768,640,696,960,640,697,960,768,835,1152,768,836,1152,896,975,1344,896,976,1344,1024,1114,1536,1024,1115,1536,1152,1253,1728,1152,1254,1728,1280,1393,1920,1280,1394,1920][3*o+a];if(r+l>e.length)return-1;var u=e[r+6]>>5,h=0;2===u?h+=2:(1&u&&1!==u&&(h+=2),4&u&&(h+=2));var d=(e[r+6]<<8|e[r+7])>>12-h&1,c=[2,1,2,3,3,4,4,5][u]+d,f=e[r+5]>>3,g=7&e[r+5],v=new Uint8Array([a<<6|f<<1|g>>2,(3&g)<<6|u<<3|d<<2|o>>4,o<<4&224]),m=i+n*(1536/s*9e4),p=e.subarray(r,r+l);return t.config=v,t.channelCount=c,t.samplerate=s,t.samples.push({unit:p,pts:m}),l}var on=function(){function t(){this.VideoSample=null}var e=t.prototype;return e.createVideoSample=function(t,e,r,i){return{key:t,frame:!1,pts:e,dts:r,units:[],debug:i,length:0}},e.getLastNalUnit=function(t){var e,r,i=this.VideoSample;if(i&&0!==i.units.length||(i=t[t.length-1]),null!=(e=i)&&e.units){var n=i.units;r=n[n.length-1]}return r},e.pushAccessUnit=function(t,e){if(t.units.length&&t.frame){if(void 0===t.pts){var r=e.samples,i=r.length;if(!i)return void e.dropped++;var n=r[i-1];t.pts=n.pts,t.dts=n.dts}e.samples.push(t)}t.debug.length&&w.log(t.pts+"/"+t.dts+":"+t.debug)},t}(),ln=function(){function t(t){this.data=void 0,this.bytesAvailable=void 0,this.word=void 0,this.bitsAvailable=void 0,this.data=t,this.bytesAvailable=t.byteLength,this.word=0,this.bitsAvailable=0}var e=t.prototype;return e.loadWord=function(){var t=this.data,e=this.bytesAvailable,r=t.byteLength-e,i=new Uint8Array(4),n=Math.min(4,e);if(0===n)throw new Error("no bytes available");i.set(t.subarray(r,r+n)),this.word=new DataView(i.buffer).getUint32(0),this.bitsAvailable=8*n,this.bytesAvailable-=n},e.skipBits=function(t){var e;t=Math.min(t,8*this.bytesAvailable+this.bitsAvailable),this.bitsAvailable>t?(this.word<<=t,this.bitsAvailable-=t):(t-=this.bitsAvailable,t-=(e=t>>3)<<3,this.bytesAvailable-=e,this.loadWord(),this.word<<=t,this.bitsAvailable-=t)},e.readBits=function(t){var e=Math.min(this.bitsAvailable,t),r=this.word>>>32-e;if(t>32&&w.error("Cannot read more than 32 bits at a time"),this.bitsAvailable-=e,this.bitsAvailable>0)this.word<<=e;else{if(!(this.bytesAvailable>0))throw new Error("no bits available");this.loadWord()}return(e=t-e)>0&&this.bitsAvailable?r<<e|this.readBits(e):r},e.skipLZ=function(){var t;for(t=0;t<this.bitsAvailable;++t)if(0!=(this.word&2147483648>>>t))return this.word<<=t,this.bitsAvailable-=t,t;return this.loadWord(),t+this.skipLZ()},e.skipUEG=function(){this.skipBits(1+this.skipLZ())},e.skipEG=function(){this.skipBits(1+this.skipLZ())},e.readUEG=function(){var t=this.skipLZ();return this.readBits(t+1)-1},e.readEG=function(){var t=this.readUEG();return 1&t?1+t>>>1:-1*(t>>>1)},e.readBoolean=function(){return 1===this.readBits(1)},e.readUByte=function(){return this.readBits(8)},e.readUShort=function(){return this.readBits(16)},e.readUInt=function(){return this.readBits(32)},e.skipScalingList=function(t){for(var e=8,r=8,i=0;i<t;i++)0!==r&&(r=(e+this.readEG()+256)%256),e=0===r?e:r},e.readSPS=function(){var t,e,r,i=0,n=0,a=0,s=0,o=this.readUByte.bind(this),l=this.readBits.bind(this),u=this.readUEG.bind(this),h=this.readBoolean.bind(this),d=this.skipBits.bind(this),c=this.skipEG.bind(this),f=this.skipUEG.bind(this),g=this.skipScalingList.bind(this);o();var v=o();if(l(5),d(3),o(),f(),100===v||110===v||122===v||244===v||44===v||83===v||86===v||118===v||128===v){var m=u();if(3===m&&d(1),f(),f(),d(1),h())for(e=3!==m?8:12,r=0;r<e;r++)h()&&g(r<6?16:64)}f();var p=u();if(0===p)u();else if(1===p)for(d(1),c(),c(),t=u(),r=0;r<t;r++)c();f(),d(1);var y=u(),E=u(),T=l(1);0===T&&d(1),d(1),h()&&(i=u(),n=u(),a=u(),s=u());var S=[1,1];if(h()&&h())switch(o()){case 1:S=[1,1];break;case 2:S=[12,11];break;case 3:S=[10,11];break;case 4:S=[16,11];break;case 5:S=[40,33];break;case 6:S=[24,11];break;case 7:S=[20,11];break;case 8:S=[32,11];break;case 9:S=[80,33];break;case 10:S=[18,11];break;case 11:S=[15,11];break;case 12:S=[64,33];break;case 13:S=[160,99];break;case 14:S=[4,3];break;case 15:S=[3,2];break;case 16:S=[2,1];break;case 255:S=[o()<<8|o(),o()<<8|o()]}return{width:Math.ceil(16*(y+1)-2*i-2*n),height:(2-T)*(E+1)*16-(T?2:4)*(a+s),pixelRatio:S}},e.readSliceType=function(){return this.readUByte(),this.readUEG(),this.readUEG()},t}(),un=function(t){function e(){return t.apply(this,arguments)||this}l(e,t);var r=e.prototype;return r.parseAVCPES=function(t,e,r,i,n){var a,s=this,o=this.parseAVCNALu(t,r.data),l=this.VideoSample,u=!1;r.data=null,l&&o.length&&!t.audFound&&(this.pushAccessUnit(l,t),l=this.VideoSample=this.createVideoSample(!1,r.pts,r.dts,"")),o.forEach((function(i){var o;switch(i.type){case 1:var h=!1;a=!0;var d,c=i.data;if(u&&c.length>4){var f=new ln(c).readSliceType();2!==f&&4!==f&&7!==f&&9!==f||(h=!0)}h&&null!=(d=l)&&d.frame&&!l.key&&(s.pushAccessUnit(l,t),l=s.VideoSample=null),l||(l=s.VideoSample=s.createVideoSample(!0,r.pts,r.dts,"")),l.frame=!0,l.key=h;break;case 5:a=!0,null!=(o=l)&&o.frame&&!l.key&&(s.pushAccessUnit(l,t),l=s.VideoSample=null),l||(l=s.VideoSample=s.createVideoSample(!0,r.pts,r.dts,"")),l.key=!0,l.frame=!0;break;case 6:a=!0,Xt(i.data,1,r.pts,e.samples);break;case 7:var g,v;a=!0,u=!0;var m=i.data,p=new ln(m).readSPS();if(!t.sps||t.width!==p.width||t.height!==p.height||(null==(g=t.pixelRatio)?void 0:g[0])!==p.pixelRatio[0]||(null==(v=t.pixelRatio)?void 0:v[1])!==p.pixelRatio[1]){t.width=p.width,t.height=p.height,t.pixelRatio=p.pixelRatio,t.sps=[m],t.duration=n;for(var y=m.subarray(1,4),E="avc1.",T=0;T<3;T++){var S=y[T].toString(16);S.length<2&&(S="0"+S),E+=S}t.codec=E}break;case 8:a=!0,t.pps=[i.data];break;case 9:a=!0,t.audFound=!0,l&&s.pushAccessUnit(l,t),l=s.VideoSample=s.createVideoSample(!1,r.pts,r.dts,"");break;case 12:a=!0;break;default:a=!1,l&&(l.debug+="unknown NAL "+i.type+" ")}l&&a&&l.units.push(i)})),i&&l&&(this.pushAccessUnit(l,t),this.VideoSample=null)},r.parseAVCNALu=function(t,e){var r,i,n=e.byteLength,a=t.naluState||0,s=a,o=[],l=0,u=-1,h=0;for(-1===a&&(u=0,h=31&e[0],a=0,l=1);l<n;)if(r=e[l++],a)if(1!==a)if(r)if(1===r){if(i=l-a-1,u>=0){var d={data:e.subarray(u,i),type:h};o.push(d)}else{var c=this.getLastNalUnit(t.samples);c&&(s&&l<=4-s&&c.state&&(c.data=c.data.subarray(0,c.data.byteLength-s)),i>0&&(c.data=Wt(c.data,e.subarray(0,i)),c.state=0))}l<n?(u=l,h=31&e[l],a=0):a=-1}else a=0;else a=3;else a=r?0:2;else a=r?0:1;if(u>=0&&a>=0){var f={data:e.subarray(u,n),type:h,state:a};o.push(f)}if(0===o.length){var g=this.getLastNalUnit(t.samples);g&&(g.data=Wt(g.data,e))}return t.naluState=a,o},e}(on),hn=function(){function t(t,e,r){this.keyData=void 0,this.decrypter=void 0,this.keyData=r,this.decrypter=new pi(e,{removePKCS7Padding:!1})}var e=t.prototype;return e.decryptBuffer=function(t){return this.decrypter.decrypt(t,this.keyData.key.buffer,this.keyData.iv.buffer)},e.decryptAacSample=function(t,e,r){var i=this,n=t[e].unit;if(!(n.length<=16)){var a=n.subarray(16,n.length-n.length%16),s=a.buffer.slice(a.byteOffset,a.byteOffset+a.length);this.decryptBuffer(s).then((function(a){var s=new Uint8Array(a);n.set(s,16),i.decrypter.isSync()||i.decryptAacSamples(t,e+1,r)}))}},e.decryptAacSamples=function(t,e,r){for(;;e++){if(e>=t.length)return void r();if(!(t[e].unit.length<32||(this.decryptAacSample(t,e,r),this.decrypter.isSync())))return}},e.getAvcEncryptedData=function(t){for(var e=16*Math.floor((t.length-48)/160)+16,r=new Int8Array(e),i=0,n=32;n<t.length-16;n+=160,i+=16)r.set(t.subarray(n,n+16),i);return r},e.getAvcDecryptedUnit=function(t,e){for(var r=new Uint8Array(e),i=0,n=32;n<t.length-16;n+=160,i+=16)t.set(r.subarray(i,i+16),n);return t},e.decryptAvcSample=function(t,e,r,i,n){var a=this,s=zt(n.data),o=this.getAvcEncryptedData(s);this.decryptBuffer(o.buffer).then((function(o){n.data=a.getAvcDecryptedUnit(s,o),a.decrypter.isSync()||a.decryptAvcSamples(t,e,r+1,i)}))},e.decryptAvcSamples=function(t,e,r,i){if(t instanceof Uint8Array)throw new Error("Cannot decrypt samples of type Uint8Array");for(;;e++,r=0){if(e>=t.length)return void i();for(var n=t[e].units;!(r>=n.length);r++){var a=n[r];if(!(a.data.length<=48||1!==a.type&&5!==a.type||(this.decryptAvcSample(t,e,r,i,a),this.decrypter.isSync())))return}}},t}(),dn=188,cn=function(){function t(t,e,r){this.observer=void 0,this.config=void 0,this.typeSupported=void 0,this.sampleAes=null,this.pmtParsed=!1,this.audioCodec=void 0,this.videoCodec=void 0,this._duration=0,this._pmtId=-1,this._videoTrack=void 0,this._audioTrack=void 0,this._id3Track=void 0,this._txtTrack=void 0,this.aacOverFlow=null,this.remainderData=null,this.videoParser=void 0,this.observer=t,this.config=e,this.typeSupported=r,this.videoParser=new un}t.probe=function(e){var r=t.syncOffset(e);return r>0&&w.warn("MPEG2-TS detected but first sync word found @ offset "+r),-1!==r},t.syncOffset=function(t){for(var e=t.length,r=Math.min(940,e-dn)+1,i=0;i<r;){for(var n=!1,a=-1,s=0,o=i;o<e;o+=dn){if(71!==t[o]||e-o!==dn&&71!==t[o+dn]){if(s)return-1;break}if(s++,-1===a&&0!==(a=o)&&(r=Math.min(a+18612,t.length-dn)+1),n||(n=0===fn(t,o)),n&&s>1&&(0===a&&s>2||o+dn>r))return a}i++}return-1},t.createTrack=function(t,e){return{container:"video"===t||"audio"===t?"video/mp2t":void 0,type:t,id:wt[t],pid:-1,inputTimeScale:9e4,sequenceNumber:0,samples:[],dropped:0,duration:"audio"===t?e:void 0}};var e=t.prototype;return e.resetInitSegment=function(e,r,i,n){this.pmtParsed=!1,this._pmtId=-1,this._videoTrack=t.createTrack("video"),this._audioTrack=t.createTrack("audio",n),this._id3Track=t.createTrack("id3"),this._txtTrack=t.createTrack("text"),this._audioTrack.segmentCodec="aac",this.aacOverFlow=null,this.remainderData=null,this.audioCodec=r,this.videoCodec=i,this._duration=n},e.resetTimeStamp=function(){},e.resetContiguity=function(){var t=this._audioTrack,e=this._videoTrack,r=this._id3Track;t&&(t.pesData=null),e&&(e.pesData=null),r&&(r.pesData=null),this.aacOverFlow=null,this.remainderData=null},e.demux=function(e,r,i,n){var a;void 0===i&&(i=!1),void 0===n&&(n=!1),i||(this.sampleAes=null);var s=this._videoTrack,o=this._audioTrack,l=this._id3Track,u=this._txtTrack,h=s.pid,d=s.pesData,c=o.pid,f=l.pid,g=o.pesData,v=l.pesData,m=null,p=this.pmtParsed,y=this._pmtId,E=e.length;if(this.remainderData&&(E=(e=Wt(this.remainderData,e)).length,this.remainderData=null),E<dn&&!n)return this.remainderData=e,{audioTrack:o,videoTrack:s,id3Track:l,textTrack:u};var T=Math.max(0,t.syncOffset(e));(E-=(E-T)%dn)<e.byteLength&&!n&&(this.remainderData=new Uint8Array(e.buffer,E,e.buffer.byteLength-E));for(var S=0,L=T;L<E;L+=dn)if(71===e[L]){var A=!!(64&e[L+1]),R=fn(e,L),b=void 0;if((48&e[L+3])>>4>1){if((b=L+5+e[L+4])===L+dn)continue}else b=L+4;switch(R){case h:A&&(d&&(a=yn(d))&&this.videoParser.parseAVCPES(s,u,a,!1,this._duration),d={data:[],size:0}),d&&(d.data.push(e.subarray(b,L+dn)),d.size+=L+dn-b);break;case c:if(A){if(g&&(a=yn(g)))switch(o.segmentCodec){case"aac":this.parseAACPES(o,a);break;case"mp3":this.parseMPEGPES(o,a);break;case"ac3":this.parseAC3PES(o,a)}g={data:[],size:0}}g&&(g.data.push(e.subarray(b,L+dn)),g.size+=L+dn-b);break;case f:A&&(v&&(a=yn(v))&&this.parseID3PES(l,a),v={data:[],size:0}),v&&(v.data.push(e.subarray(b,L+dn)),v.size+=L+dn-b);break;case 0:A&&(b+=e[b]+1),y=this._pmtId=gn(e,b);break;case y:A&&(b+=e[b]+1);var k=vn(e,b,this.typeSupported,i,this.observer);(h=k.videoPid)>0&&(s.pid=h,s.segmentCodec=k.segmentVideoCodec),(c=k.audioPid)>0&&(o.pid=c,o.segmentCodec=k.segmentAudioCodec),(f=k.id3Pid)>0&&(l.pid=f),null===m||p||(w.warn("MPEG-TS PMT found at "+L+" after unknown PID '"+m+"'. Backtracking to sync byte @"+T+" to parse all TS packets."),m=null,L=T-188),p=this.pmtParsed=!0;break;case 17:case 8191:break;default:m=R}}else S++;S>0&&mn(this.observer,new Error("Found "+S+" TS packet/s that do not start with 0x47")),s.pesData=d,o.pesData=g,l.pesData=v;var D={audioTrack:o,videoTrack:s,id3Track:l,textTrack:u};return n&&this.extractRemainingSamples(D),D},e.flush=function(){var t,e=this.remainderData;return this.remainderData=null,t=e?this.demux(e,-1,!1,!0):{videoTrack:this._videoTrack,audioTrack:this._audioTrack,id3Track:this._id3Track,textTrack:this._txtTrack},this.extractRemainingSamples(t),this.sampleAes?this.decrypt(t,this.sampleAes):t},e.extractRemainingSamples=function(t){var e,r=t.audioTrack,i=t.videoTrack,n=t.id3Track,a=t.textTrack,s=i.pesData,o=r.pesData,l=n.pesData;if(s&&(e=yn(s))?(this.videoParser.parseAVCPES(i,a,e,!0,this._duration),i.pesData=null):i.pesData=s,o&&(e=yn(o))){switch(r.segmentCodec){case"aac":this.parseAACPES(r,e);break;case"mp3":this.parseMPEGPES(r,e);break;case"ac3":this.parseAC3PES(r,e)}r.pesData=null}else null!=o&&o.size&&w.log("last AAC PES packet truncated,might overlap between fragments"),r.pesData=o;l&&(e=yn(l))?(this.parseID3PES(n,e),n.pesData=null):n.pesData=l},e.demuxSampleAes=function(t,e,r){var i=this.demux(t,r,!0,!this.config.progressive),n=this.sampleAes=new hn(this.observer,this.config,e);return this.decrypt(i,n)},e.decrypt=function(t,e){return new Promise((function(r){var i=t.audioTrack,n=t.videoTrack;i.samples&&"aac"===i.segmentCodec?e.decryptAacSamples(i.samples,0,(function(){n.samples?e.decryptAvcSamples(n.samples,0,0,(function(){r(t)})):r(t)})):n.samples&&e.decryptAvcSamples(n.samples,0,0,(function(){r(t)}))}))},e.destroy=function(){this._duration=0},e.parseAACPES=function(t,e){var r,i,n,a=0,s=this.aacOverFlow,o=e.data;if(s){this.aacOverFlow=null;var l=s.missing,u=s.sample.unit.byteLength;if(-1===l)o=Wt(s.sample.unit,o);else{var h=u-l;s.sample.unit.set(o.subarray(0,l),h),t.samples.push(s.sample),a=s.missing}}for(r=a,i=o.length;r<i-1&&!Bi(o,r);r++);if(r!==a){var d,c=r<i-1;if(d=c?"AAC PES did not start with ADTS header,offset:"+r:"No ADTS header found in AAC PES",mn(this.observer,new Error(d),c),!c)return}if(Ki(t,this.observer,o,r,this.audioCodec),void 0!==e.pts)n=e.pts;else{if(!s)return void w.warn("[tsdemuxer]: AAC PES unknown PTS");var f=Hi(t.samplerate);n=s.sample.pts+f}for(var g,v=0;r<i;){if(r+=(g=Vi(t,o,r,n,v)).length,g.missing){this.aacOverFlow=g;break}for(v++;r<i-1&&!Bi(o,r);r++);}},e.parseMPEGPES=function(t,e){var r=e.data,i=r.length,n=0,a=0,s=e.pts;if(void 0!==s)for(;a<i;)if($i(r,a)){var o=zi(t,r,a,s,n);if(!o)break;a+=o.length,n++}else a++;else w.warn("[tsdemuxer]: MPEG PES unknown PTS")},e.parseAC3PES=function(t,e){var r=e.data,i=e.pts;if(void 0!==i)for(var n,a=r.length,s=0,o=0;o<a&&(n=sn(t,r,o,i,s++))>0;)o+=n;else w.warn("[tsdemuxer]: AC3 PES unknown PTS")},e.parseID3PES=function(t,e){if(void 0!==e.pts){var r=o({},e,{type:this._videoTrack?qe:We,duration:Number.POSITIVE_INFINITY});t.samples.push(r)}else w.warn("[tsdemuxer]: ID3 PES unknown PTS")},t}();function fn(t,e){return((31&t[e+1])<<8)+t[e+2]}function gn(t,e){return(31&t[e+10])<<8|t[e+11]}function vn(t,e,r,i,n){var a={audioPid:-1,videoPid:-1,id3Pid:-1,segmentVideoCodec:"avc",segmentAudioCodec:"aac"},s=e+3+((15&t[e+1])<<8|t[e+2])-4;for(e+=12+((15&t[e+10])<<8|t[e+11]);e<s;){var o=fn(t,e),l=(15&t[e+3])<<8|t[e+4];switch(t[e]){case 207:if(!i){pn("ADTS AAC");break}case 15:-1===a.audioPid&&(a.audioPid=o);break;case 21:-1===a.id3Pid&&(a.id3Pid=o);break;case 219:if(!i){pn("H.264");break}case 27:-1===a.videoPid&&(a.videoPid=o,a.segmentVideoCodec="avc");break;case 3:case 4:r.mpeg||r.mp3?-1===a.audioPid&&(a.audioPid=o,a.segmentAudioCodec="mp3"):w.log("MPEG audio found, not supported in this browser");break;case 193:if(!i){pn("AC-3");break}case 129:r.ac3?-1===a.audioPid&&(a.audioPid=o,a.segmentAudioCodec="ac3"):w.log("AC-3 audio found, not supported in this browser");break;case 6:if(-1===a.audioPid&&l>0)for(var u=e+5,h=l;h>2;){106===t[u]&&(!0!==r.ac3?w.log("AC-3 audio found, not supported in this browser for now"):(a.audioPid=o,a.segmentAudioCodec="ac3"));var d=t[u+1]+2;u+=d,h-=d}break;case 194:case 135:return mn(n,new Error("Unsupported EC-3 in M2TS found")),a;case 36:return mn(n,new Error("Unsupported HEVC in M2TS found")),a}e+=l+5}return a}function mn(t,e,r){w.warn("parsing error: "+e.message),t.emit(S.ERROR,S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,fatal:!1,levelRetry:r,error:e,reason:e.message})}function pn(t){w.log(t+" with AES-128-CBC encryption found in unencrypted stream")}function yn(t){var e,r,i,n,a,s=0,o=t.data;if(!t||0===t.size)return null;for(;o[0].length<19&&o.length>1;)o[0]=Wt(o[0],o[1]),o.splice(1,1);if(1===((e=o[0])[0]<<16)+(e[1]<<8)+e[2]){if((r=(e[4]<<8)+e[5])&&r>t.size-6)return null;var l=e[7];192&l&&(n=536870912*(14&e[9])+4194304*(255&e[10])+16384*(254&e[11])+128*(255&e[12])+(254&e[13])/2,64&l?n-(a=536870912*(14&e[14])+4194304*(255&e[15])+16384*(254&e[16])+128*(255&e[17])+(254&e[18])/2)>54e5&&(w.warn(Math.round((n-a)/9e4)+"s delta between PTS and DTS, align them"),n=a):a=n);var u=(i=e[8])+9;if(t.size<=u)return null;t.size-=u;for(var h=new Uint8Array(t.size),d=0,c=o.length;d<c;d++){var f=(e=o[d]).byteLength;if(u){if(u>f){u-=f;continue}e=e.subarray(u),f-=u,u=0}h.set(e,s),s+=f}return r&&(r-=i+3),{data:h,pts:n,dts:a,len:r}}return null}var En=function(t){function e(){return t.apply(this,arguments)||this}l(e,t);var r=e.prototype;return r.resetInitSegment=function(e,r,i,n){t.prototype.resetInitSegment.call(this,e,r,i,n),this._audioTrack={container:"audio/mpeg",type:"audio",id:2,pid:-1,sequenceNumber:0,segmentCodec:"mp3",samples:[],manifestCodec:r,duration:n,inputTimeScale:9e4,dropped:0}},e.probe=function(t){if(!t)return!1;var e=ct(t,0),r=(null==e?void 0:e.length)||0;if(e&&11===t[r]&&119===t[r+1]&&void 0!==vt(e)&&nn(t,r)<=16)return!1;for(var i=t.length;r<i;r++)if(Zi(t,r))return w.log("MPEG Audio sync word found !"),!0;return!1},r.canParse=function(t,e){return function(t,e){return Ji(t,e)&&4<=t.length-e}(t,e)},r.appendFrame=function(t,e,r){if(null!==this.basePTS)return zi(t,e,r,this.basePTS,this.frameIndex)},e}(Fi),Tn=function(){function t(){}return t.getSilentFrame=function(t,e){if("mp4a.40.2"===t){if(1===e)return new Uint8Array([0,200,0,128,35,128]);if(2===e)return new Uint8Array([33,0,73,144,2,25,0,35,128]);if(3===e)return new Uint8Array([0,200,0,128,32,132,1,38,64,8,100,0,142]);if(4===e)return new Uint8Array([0,200,0,128,32,132,1,38,64,8,100,0,128,44,128,8,2,56]);if(5===e)return new Uint8Array([0,200,0,128,32,132,1,38,64,8,100,0,130,48,4,153,0,33,144,2,56]);if(6===e)return new Uint8Array([0,200,0,128,32,132,1,38,64,8,100,0,130,48,4,153,0,33,144,2,0,178,0,32,8,224])}else{if(1===e)return new Uint8Array([1,64,34,128,163,78,230,128,186,8,0,0,0,28,6,241,193,10,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,94]);if(2===e)return new Uint8Array([1,64,34,128,163,94,230,128,186,8,0,0,0,0,149,0,6,241,161,10,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,94]);if(3===e)return new Uint8Array([1,64,34,128,163,94,230,128,186,8,0,0,0,0,149,0,6,241,161,10,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,90,94])}},t}(),Sn=Math.pow(2,32)-1,Ln=function(){function t(){}return t.init=function(){var e;for(e in t.types={avc1:[],avcC:[],btrt:[],dinf:[],dref:[],esds:[],ftyp:[],hdlr:[],mdat:[],mdhd:[],mdia:[],mfhd:[],minf:[],moof:[],moov:[],mp4a:[],".mp3":[],dac3:[],"ac-3":[],mvex:[],mvhd:[],pasp:[],sdtp:[],stbl:[],stco:[],stsc:[],stsd:[],stsz:[],stts:[],tfdt:[],tfhd:[],traf:[],trak:[],trun:[],trex:[],tkhd:[],vmhd:[],smhd:[]},t.types)t.types.hasOwnProperty(e)&&(t.types[e]=[e.charCodeAt(0),e.charCodeAt(1),e.charCodeAt(2),e.charCodeAt(3)]);var r=new Uint8Array([0,0,0,0,0,0,0,0,118,105,100,101,0,0,0,0,0,0,0,0,0,0,0,0,86,105,100,101,111,72,97,110,100,108,101,114,0]),i=new Uint8Array([0,0,0,0,0,0,0,0,115,111,117,110,0,0,0,0,0,0,0,0,0,0,0,0,83,111,117,110,100,72,97,110,100,108,101,114,0]);t.HDLR_TYPES={video:r,audio:i};var n=new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,12,117,114,108,32,0,0,0,1]),a=new Uint8Array([0,0,0,0,0,0,0,0]);t.STTS=t.STSC=t.STCO=a,t.STSZ=new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]),t.VMHD=new Uint8Array([0,0,0,1,0,0,0,0,0,0,0,0]),t.SMHD=new Uint8Array([0,0,0,0,0,0,0,0]),t.STSD=new Uint8Array([0,0,0,0,0,0,0,1]);var s=new Uint8Array([105,115,111,109]),o=new Uint8Array([97,118,99,49]),l=new Uint8Array([0,0,0,1]);t.FTYP=t.box(t.types.ftyp,s,l,s,o),t.DINF=t.box(t.types.dinf,t.box(t.types.dref,n))},t.box=function(t){for(var e=8,r=arguments.length,i=new Array(r>1?r-1:0),n=1;n<r;n++)i[n-1]=arguments[n];for(var a=i.length,s=a;a--;)e+=i[a].byteLength;var o=new Uint8Array(e);for(o[0]=e>>24&255,o[1]=e>>16&255,o[2]=e>>8&255,o[3]=255&e,o.set(t,4),a=0,e=8;a<s;a++)o.set(i[a],e),e+=i[a].byteLength;return o},t.hdlr=function(e){return t.box(t.types.hdlr,t.HDLR_TYPES[e])},t.mdat=function(e){return t.box(t.types.mdat,e)},t.mdhd=function(e,r){r*=e;var i=Math.floor(r/(Sn+1)),n=Math.floor(r%(Sn+1));return t.box(t.types.mdhd,new Uint8Array([1,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,3,e>>24&255,e>>16&255,e>>8&255,255&e,i>>24,i>>16&255,i>>8&255,255&i,n>>24,n>>16&255,n>>8&255,255&n,85,196,0,0]))},t.mdia=function(e){return t.box(t.types.mdia,t.mdhd(e.timescale,e.duration),t.hdlr(e.type),t.minf(e))},t.mfhd=function(e){return t.box(t.types.mfhd,new Uint8Array([0,0,0,0,e>>24,e>>16&255,e>>8&255,255&e]))},t.minf=function(e){return"audio"===e.type?t.box(t.types.minf,t.box(t.types.smhd,t.SMHD),t.DINF,t.stbl(e)):t.box(t.types.minf,t.box(t.types.vmhd,t.VMHD),t.DINF,t.stbl(e))},t.moof=function(e,r,i){return t.box(t.types.moof,t.mfhd(e),t.traf(i,r))},t.moov=function(e){for(var r=e.length,i=[];r--;)i[r]=t.trak(e[r]);return t.box.apply(null,[t.types.moov,t.mvhd(e[0].timescale,e[0].duration)].concat(i).concat(t.mvex(e)))},t.mvex=function(e){for(var r=e.length,i=[];r--;)i[r]=t.trex(e[r]);return t.box.apply(null,[t.types.mvex].concat(i))},t.mvhd=function(e,r){r*=e;var i=Math.floor(r/(Sn+1)),n=Math.floor(r%(Sn+1)),a=new Uint8Array([1,0,0,0,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,3,e>>24&255,e>>16&255,e>>8&255,255&e,i>>24,i>>16&255,i>>8&255,255&i,n>>24,n>>16&255,n>>8&255,255&n,0,1,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,64,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,255,255,255,255]);return t.box(t.types.mvhd,a)},t.sdtp=function(e){var r,i,n=e.samples||[],a=new Uint8Array(4+n.length);for(r=0;r<n.length;r++)i=n[r].flags,a[r+4]=i.dependsOn<<4|i.isDependedOn<<2|i.hasRedundancy;return t.box(t.types.sdtp,a)},t.stbl=function(e){return t.box(t.types.stbl,t.stsd(e),t.box(t.types.stts,t.STTS),t.box(t.types.stsc,t.STSC),t.box(t.types.stsz,t.STSZ),t.box(t.types.stco,t.STCO))},t.avc1=function(e){var r,i,n,a=[],s=[];for(r=0;r<e.sps.length;r++)n=(i=e.sps[r]).byteLength,a.push(n>>>8&255),a.push(255&n),a=a.concat(Array.prototype.slice.call(i));for(r=0;r<e.pps.length;r++)n=(i=e.pps[r]).byteLength,s.push(n>>>8&255),s.push(255&n),s=s.concat(Array.prototype.slice.call(i));var o=t.box(t.types.avcC,new Uint8Array([1,a[3],a[4],a[5],255,224|e.sps.length].concat(a).concat([e.pps.length]).concat(s))),l=e.width,u=e.height,h=e.pixelRatio[0],d=e.pixelRatio[1];return t.box(t.types.avc1,new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,l>>8&255,255&l,u>>8&255,255&u,0,72,0,0,0,72,0,0,0,0,0,0,0,1,18,100,97,105,108,121,109,111,116,105,111,110,47,104,108,115,46,106,115,0,0,0,0,0,0,0,0,0,0,0,0,0,0,24,17,17]),o,t.box(t.types.btrt,new Uint8Array([0,28,156,128,0,45,198,192,0,45,198,192])),t.box(t.types.pasp,new Uint8Array([h>>24,h>>16&255,h>>8&255,255&h,d>>24,d>>16&255,d>>8&255,255&d])))},t.esds=function(t){var e=t.config.length;return new Uint8Array([0,0,0,0,3,23+e,0,1,0,4,15+e,64,21,0,0,0,0,0,0,0,0,0,0,0,5].concat([e]).concat(t.config).concat([6,1,2]))},t.audioStsd=function(t){var e=t.samplerate;return new Uint8Array([0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,t.channelCount,0,16,0,0,0,0,e>>8&255,255&e,0,0])},t.mp4a=function(e){return t.box(t.types.mp4a,t.audioStsd(e),t.box(t.types.esds,t.esds(e)))},t.mp3=function(e){return t.box(t.types[".mp3"],t.audioStsd(e))},t.ac3=function(e){return t.box(t.types["ac-3"],t.audioStsd(e),t.box(t.types.dac3,e.config))},t.stsd=function(e){return"audio"===e.type?"mp3"===e.segmentCodec&&"mp3"===e.codec?t.box(t.types.stsd,t.STSD,t.mp3(e)):"ac3"===e.segmentCodec?t.box(t.types.stsd,t.STSD,t.ac3(e)):t.box(t.types.stsd,t.STSD,t.mp4a(e)):t.box(t.types.stsd,t.STSD,t.avc1(e))},t.tkhd=function(e){var r=e.id,i=e.duration*e.timescale,n=e.width,a=e.height,s=Math.floor(i/(Sn+1)),o=Math.floor(i%(Sn+1));return t.box(t.types.tkhd,new Uint8Array([1,0,0,7,0,0,0,0,0,0,0,2,0,0,0,0,0,0,0,3,r>>24&255,r>>16&255,r>>8&255,255&r,0,0,0,0,s>>24,s>>16&255,s>>8&255,255&s,o>>24,o>>16&255,o>>8&255,255&o,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,64,0,0,0,n>>8&255,255&n,0,0,a>>8&255,255&a,0,0]))},t.traf=function(e,r){var i=t.sdtp(e),n=e.id,a=Math.floor(r/(Sn+1)),s=Math.floor(r%(Sn+1));return t.box(t.types.traf,t.box(t.types.tfhd,new Uint8Array([0,0,0,0,n>>24,n>>16&255,n>>8&255,255&n])),t.box(t.types.tfdt,new Uint8Array([1,0,0,0,a>>24,a>>16&255,a>>8&255,255&a,s>>24,s>>16&255,s>>8&255,255&s])),t.trun(e,i.length+16+20+8+16+8+8),i)},t.trak=function(e){return e.duration=e.duration||4294967295,t.box(t.types.trak,t.tkhd(e),t.mdia(e))},t.trex=function(e){var r=e.id;return t.box(t.types.trex,new Uint8Array([0,0,0,0,r>>24,r>>16&255,r>>8&255,255&r,0,0,0,1,0,0,0,0,0,0,0,0,0,1,0,1]))},t.trun=function(e,r){var i,n,a,s,o,l,u=e.samples||[],h=u.length,d=12+16*h,c=new Uint8Array(d);for(r+=8+d,c.set(["video"===e.type?1:0,0,15,1,h>>>24&255,h>>>16&255,h>>>8&255,255&h,r>>>24&255,r>>>16&255,r>>>8&255,255&r],0),i=0;i<h;i++)a=(n=u[i]).duration,s=n.size,o=n.flags,l=n.cts,c.set([a>>>24&255,a>>>16&255,a>>>8&255,255&a,s>>>24&255,s>>>16&255,s>>>8&255,255&s,o.isLeading<<2|o.dependsOn,o.isDependedOn<<6|o.hasRedundancy<<4|o.paddingValue<<1|o.isNonSync,61440&o.degradPrio,15&o.degradPrio,l>>>24&255,l>>>16&255,l>>>8&255,255&l],12+16*i);return t.box(t.types.trun,c)},t.initSegment=function(e){t.types||t.init();var r=t.moov(e);return Wt(t.FTYP,r)},t}();Ln.types=void 0,Ln.HDLR_TYPES=void 0,Ln.STTS=void 0,Ln.STSC=void 0,Ln.STCO=void 0,Ln.STSZ=void 0,Ln.VMHD=void 0,Ln.SMHD=void 0,Ln.STSD=void 0,Ln.FTYP=void 0,Ln.DINF=void 0;var An=9e4;function Rn(t,e,r,i){void 0===r&&(r=1),void 0===i&&(i=!1);var n=t*e*r;return i?Math.round(n):n}function bn(t,e){return void 0===e&&(e=!1),Rn(t,1e3,1/An,e)}var kn=null,Dn=null,In=function(){function t(t,e,r,i){if(this.observer=void 0,this.config=void 0,this.typeSupported=void 0,this.ISGenerated=!1,this._initPTS=null,this._initDTS=null,this.nextAvcDts=null,this.nextAudioPts=null,this.videoSampleDuration=null,this.isAudioContiguous=!1,this.isVideoContiguous=!1,this.videoTrackConfig=void 0,this.observer=t,this.config=e,this.typeSupported=r,this.ISGenerated=!1,null===kn){var n=(navigator.userAgent||"").match(/Chrome\/(\d+)/i);kn=n?parseInt(n[1]):0}if(null===Dn){var a=navigator.userAgent.match(/Safari\/(\d+)/i);Dn=a?parseInt(a[1]):0}}var e=t.prototype;return e.destroy=function(){this.config=this.videoTrackConfig=this._initPTS=this._initDTS=null},e.resetTimeStamp=function(t){w.log("[mp4-remuxer]: initPTS & initDTS reset"),this._initPTS=this._initDTS=t},e.resetNextTimestamp=function(){w.log("[mp4-remuxer]: reset next timestamp"),this.isVideoContiguous=!1,this.isAudioContiguous=!1},e.resetInitSegment=function(){w.log("[mp4-remuxer]: ISGenerated flag reset"),this.ISGenerated=!1,this.videoTrackConfig=void 0},e.getVideoStartPts=function(t){var e=!1,r=t.reduce((function(t,r){var i=r.pts-t;return i<-4294967296?(e=!0,wn(t,r.pts)):i>0?t:r.pts}),t[0].pts);return e&&w.debug("PTS rollover detected"),r},e.remux=function(t,e,r,i,n,a,s,o){var l,u,h,d,c,f,g=n,v=n,m=t.pid>-1,p=e.pid>-1,y=e.samples.length,E=t.samples.length>0,T=s&&y>0||y>1;if((!m||E)&&(!p||T)||this.ISGenerated||s){if(this.ISGenerated){var S,L,A,R,b=this.videoTrackConfig;!b||e.width===b.width&&e.height===b.height&&(null==(S=e.pixelRatio)?void 0:S[0])===(null==(L=b.pixelRatio)?void 0:L[0])&&(null==(A=e.pixelRatio)?void 0:A[1])===(null==(R=b.pixelRatio)?void 0:R[1])||this.resetInitSegment()}else h=this.generateIS(t,e,n,a);var k,D=this.isVideoContiguous,I=-1;if(T&&(I=function(t){for(var e=0;e<t.length;e++)if(t[e].key)return e;return-1}(e.samples),!D&&this.config.forceKeyFrameOnDiscontinuity))if(f=!0,I>0){w.warn("[mp4-remuxer]: Dropped "+I+" out of "+y+" video samples due to a missing keyframe");var C=this.getVideoStartPts(e.samples);e.samples=e.samples.slice(I),e.dropped+=I,k=v+=(e.samples[0].pts-C)/e.inputTimeScale}else-1===I&&(w.warn("[mp4-remuxer]: No keyframe found out of "+y+" video samples"),f=!1);if(this.ISGenerated){if(E&&T){var _=this.getVideoStartPts(e.samples),x=(wn(t.samples[0].pts,_)-_)/e.inputTimeScale;g+=Math.max(0,x),v+=Math.max(0,-x)}if(E){if(t.samplerate||(w.warn("[mp4-remuxer]: regenerate InitSegment as audio detected"),h=this.generateIS(t,e,n,a)),u=this.remuxAudio(t,g,this.isAudioContiguous,a,p||T||o===Me?v:void 0),T){var P=u?u.endPTS-u.startPTS:0;e.inputTimeScale||(w.warn("[mp4-remuxer]: regenerate InitSegment as video detected"),h=this.generateIS(t,e,n,a)),l=this.remuxVideo(e,v,D,P)}}else T&&(l=this.remuxVideo(e,v,D,0));l&&(l.firstKeyFrame=I,l.independent=-1!==I,l.firstKeyFramePTS=k)}}return this.ISGenerated&&this._initPTS&&this._initDTS&&(r.samples.length&&(c=Cn(r,n,this._initPTS,this._initDTS)),i.samples.length&&(d=_n(i,n,this._initPTS))),{audio:u,video:l,initSegment:h,independent:f,text:d,id3:c}},e.generateIS=function(t,e,r,i){var n,a,s,o=t.samples,l=e.samples,u=this.typeSupported,h={},d=this._initPTS,c=!d||i,f="audio/mp4";if(c&&(n=a=1/0),t.config&&o.length){switch(t.timescale=t.samplerate,t.segmentCodec){case"mp3":u.mpeg?(f="audio/mpeg",t.codec=""):u.mp3&&(t.codec="mp3");break;case"ac3":t.codec="ac-3"}h.audio={id:"audio",container:f,codec:t.codec,initSegment:"mp3"===t.segmentCodec&&u.mpeg?new Uint8Array(0):Ln.initSegment([t]),metadata:{channelCount:t.channelCount}},c&&(s=t.inputTimeScale,d&&s===d.timescale?c=!1:n=a=o[0].pts-Math.round(s*r))}if(e.sps&&e.pps&&l.length){if(e.timescale=e.inputTimeScale,h.video={id:"main",container:"video/mp4",codec:e.codec,initSegment:Ln.initSegment([e]),metadata:{width:e.width,height:e.height}},c)if(s=e.inputTimeScale,d&&s===d.timescale)c=!1;else{var g=this.getVideoStartPts(l),v=Math.round(s*r);a=Math.min(a,wn(l[0].dts,g)-v),n=Math.min(n,g-v)}this.videoTrackConfig={width:e.width,height:e.height,pixelRatio:e.pixelRatio}}if(Object.keys(h).length)return this.ISGenerated=!0,c?(this._initPTS={baseTime:n,timescale:s},this._initDTS={baseTime:a,timescale:s}):n=s=void 0,{tracks:h,initPTS:n,timescale:s}},e.remuxVideo=function(t,e,r,i){var n,a,s=t.inputTimeScale,l=t.samples,u=[],h=l.length,d=this._initPTS,c=this.nextAvcDts,f=8,g=this.videoSampleDuration,v=Number.POSITIVE_INFINITY,m=Number.NEGATIVE_INFINITY,p=!1;if(!r||null===c){var y=e*s,E=l[0].pts-wn(l[0].dts,l[0].pts);kn&&null!==c&&Math.abs(y-E-c)<15e3?r=!0:c=y-E}for(var T=d.baseTime*s/d.timescale,R=0;R<h;R++){var b=l[R];b.pts=wn(b.pts-T,c),b.dts=wn(b.dts-T,c),b.dts<l[R>0?R-1:R].dts&&(p=!0)}p&&l.sort((function(t,e){var r=t.dts-e.dts,i=t.pts-e.pts;return r||i})),n=l[0].dts;var k=(a=l[l.length-1].dts)-n,D=k?Math.round(k/(h-1)):g||t.inputTimeScale/30;if(r){var I=n-c,C=I>D,_=I<-1;if((C||_)&&(C?w.warn("AVC: "+bn(I,!0)+" ms ("+I+"dts) hole between fragments detected at "+e.toFixed(3)):w.warn("AVC: "+bn(-I,!0)+" ms ("+I+"dts) overlapping between fragments detected at "+e.toFixed(3)),!_||c>=l[0].pts||kn)){n=c;var x=l[0].pts-I;if(C)l[0].dts=n,l[0].pts=x;else for(var P=0;P<l.length&&!(l[P].dts>x);P++)l[P].dts-=I,l[P].pts-=I;w.log("Video: Initial PTS/DTS adjusted: "+bn(x,!0)+"/"+bn(n,!0)+", delta: "+bn(I,!0)+" ms")}}for(var F=0,M=0,O=n=Math.max(0,n),N=0;N<h;N++){for(var U=l[N],B=U.units,G=B.length,K=0,H=0;H<G;H++)K+=B[H].data.length;M+=K,F+=G,U.length=K,U.dts<O?(U.dts=O,O+=D/4|0||1):O=U.dts,v=Math.min(U.pts,v),m=Math.max(U.pts,m)}a=l[h-1].dts;var V,Y=M+4*F+8;try{V=new Uint8Array(Y)}catch(t){return void this.observer.emit(S.ERROR,S.ERROR,{type:L.MUX_ERROR,details:A.REMUX_ALLOC_ERROR,fatal:!1,error:t,bytes:Y,reason:"fail allocating video mdat "+Y})}var W=new DataView(V.buffer);W.setUint32(0,Y),V.set(Ln.types.mdat,4);for(var j=!1,q=Number.POSITIVE_INFINITY,X=Number.POSITIVE_INFINITY,z=Number.NEGATIVE_INFINITY,Q=Number.NEGATIVE_INFINITY,J=0;J<h;J++){for(var $=l[J],Z=$.units,tt=0,et=0,rt=Z.length;et<rt;et++){var it=Z[et],nt=it.data,at=it.data.byteLength;W.setUint32(f,at),f+=4,V.set(nt,f),f+=at,tt+=4+at}var st=void 0;if(J<h-1)g=l[J+1].dts-$.dts,st=l[J+1].pts-$.pts;else{var ot=this.config,lt=J>0?$.dts-l[J-1].dts:D;if(st=J>0?$.pts-l[J-1].pts:D,ot.stretchShortVideoTrack&&null!==this.nextAudioPts){var ut=Math.floor(ot.maxBufferHole*s),ht=(i?v+i*s:this.nextAudioPts)-$.pts;ht>ut?((g=ht-lt)<0?g=lt:j=!0,w.log("[mp4-remuxer]: It is approximately "+ht/90+" ms to the next segment; using duration "+g/90+" ms for the last video frame.")):g=lt}else g=lt}var dt=Math.round($.pts-$.dts);q=Math.min(q,g),z=Math.max(z,g),X=Math.min(X,st),Q=Math.max(Q,st),u.push(new Pn($.key,g,tt,dt))}if(u.length)if(kn){if(kn<70){var ct=u[0].flags;ct.dependsOn=2,ct.isNonSync=0}}else if(Dn&&Q-X<z-q&&D/z<.025&&0===u[0].cts){w.warn("Found irregular gaps in sample duration. Using PTS instead of DTS to determine MP4 sample duration.");for(var ft=n,gt=0,vt=u.length;gt<vt;gt++){var mt=ft+u[gt].duration,pt=ft+u[gt].cts;if(gt<vt-1){var yt=mt+u[gt+1].cts;u[gt].duration=yt-pt}else u[gt].duration=gt?u[gt-1].duration:D;u[gt].cts=0,ft=mt}}g=j||!g?D:g,this.nextAvcDts=c=a+g,this.videoSampleDuration=g,this.isVideoContiguous=!0;var Et={data1:Ln.moof(t.sequenceNumber++,n,o({},t,{samples:u})),data2:V,startPTS:v/s,endPTS:(m+g)/s,startDTS:n/s,endDTS:c/s,type:"video",hasAudio:!1,hasVideo:!0,nb:u.length,dropped:t.dropped};return t.samples=[],t.dropped=0,Et},e.getSamplesPerFrame=function(t){switch(t.segmentCodec){case"mp3":return 1152;case"ac3":return 1536;default:return 1024}},e.remuxAudio=function(t,e,r,i,n){var a=t.inputTimeScale,s=a/(t.samplerate?t.samplerate:a),l=this.getSamplesPerFrame(t),u=l*s,h=this._initPTS,d="mp3"===t.segmentCodec&&this.typeSupported.mpeg,c=[],f=void 0!==n,g=t.samples,v=d?0:8,m=this.nextAudioPts||-1,p=e*a,y=h.baseTime*a/h.timescale;if(this.isAudioContiguous=r=r||g.length&&m>0&&(i&&Math.abs(p-m)<9e3||Math.abs(wn(g[0].pts-y,p)-m)<20*u),g.forEach((function(t){t.pts=wn(t.pts-y,p)})),!r||m<0){if(g=g.filter((function(t){return t.pts>=0})),!g.length)return;m=0===n?0:i&&!f?Math.max(0,p):g[0].pts}if("aac"===t.segmentCodec)for(var E=this.config.maxAudioFramesDrift,T=0,R=m;T<g.length;T++){var b=g[T],k=b.pts,D=k-R,I=Math.abs(1e3*D/a);if(D<=-E*u&&f)0===T&&(w.warn("Audio frame @ "+(k/a).toFixed(3)+"s overlaps nextAudioPts by "+Math.round(1e3*D/a)+" ms."),this.nextAudioPts=m=R=k);else if(D>=E*u&&I<1e4&&f){var C=Math.round(D/u);(R=k-C*u)<0&&(C--,R+=u),0===T&&(this.nextAudioPts=m=R),w.warn("[mp4-remuxer]: Injecting "+C+" audio frame @ "+(R/a).toFixed(3)+"s due to "+Math.round(1e3*D/a)+" ms gap.");for(var _=0;_<C;_++){var x=Math.max(R,0),P=Tn.getSilentFrame(t.manifestCodec||t.codec,t.channelCount);P||(w.log("[mp4-remuxer]: Unable to get silent frame for given audio codec; duplicating last frame instead."),P=b.unit.subarray()),g.splice(T,0,{unit:P,pts:x}),R+=u,T++}}b.pts=R,R+=u}for(var F,M=null,O=null,N=0,U=g.length;U--;)N+=g[U].unit.byteLength;for(var B=0,G=g.length;B<G;B++){var K=g[B],H=K.unit,V=K.pts;if(null!==O)c[B-1].duration=Math.round((V-O)/s);else{if(r&&"aac"===t.segmentCodec&&(V=m),M=V,!(N>0))return;N+=v;try{F=new Uint8Array(N)}catch(t){return void this.observer.emit(S.ERROR,S.ERROR,{type:L.MUX_ERROR,details:A.REMUX_ALLOC_ERROR,fatal:!1,error:t,bytes:N,reason:"fail allocating audio mdat "+N})}d||(new DataView(F.buffer).setUint32(0,N),F.set(Ln.types.mdat,4))}F.set(H,v);var Y=H.byteLength;v+=Y,c.push(new Pn(!0,l,Y,0)),O=V}var W=c.length;if(W){var j=c[c.length-1];this.nextAudioPts=m=O+s*j.duration;var q=d?new Uint8Array(0):Ln.moof(t.sequenceNumber++,M/s,o({},t,{samples:c}));t.samples=[];var X=M/a,z=m/a,Q={data1:q,data2:F,startPTS:X,endPTS:z,startDTS:X,endDTS:z,type:"audio",hasAudio:!0,hasVideo:!1,nb:W};return this.isAudioContiguous=!0,Q}},e.remuxEmptyAudio=function(t,e,r,i){var n=t.inputTimeScale,a=n/(t.samplerate?t.samplerate:n),s=this.nextAudioPts,o=this._initDTS,l=9e4*o.baseTime/o.timescale,u=(null!==s?s:i.startDTS*n)+l,h=i.endDTS*n+l,d=1024*a,c=Math.ceil((h-u)/d),f=Tn.getSilentFrame(t.manifestCodec||t.codec,t.channelCount);if(w.warn("[mp4-remuxer]: remux empty Audio"),f){for(var g=[],v=0;v<c;v++){var m=u+v*d;g.push({unit:f,pts:m,dts:m})}return t.samples=g,this.remuxAudio(t,e,r,!1)}w.trace("[mp4-remuxer]: Unable to remuxEmptyAudio since we were unable to get a silent frame for given audio codec")},t}();function wn(t,e){var r;if(null===e)return t;for(r=e<t?-8589934592:8589934592;Math.abs(t-e)>4294967296;)t+=r;return t}function Cn(t,e,r,i){var n=t.samples.length;if(n){for(var a=t.inputTimeScale,s=0;s<n;s++){var o=t.samples[s];o.pts=wn(o.pts-r.baseTime*a/r.timescale,e*a)/a,o.dts=wn(o.dts-i.baseTime*a/i.timescale,e*a)/a}var l=t.samples;return t.samples=[],{samples:l}}}function _n(t,e,r){var i=t.samples.length;if(i){for(var n=t.inputTimeScale,a=0;a<i;a++){var s=t.samples[a];s.pts=wn(s.pts-r.baseTime*n/r.timescale,e*n)/n}t.samples.sort((function(t,e){return t.pts-e.pts}));var o=t.samples;return t.samples=[],{samples:o}}}var xn,Pn=function(t,e,r,i){this.size=void 0,this.duration=void 0,this.cts=void 0,this.flags=void 0,this.duration=e,this.size=r,this.cts=i,this.flags={isLeading:0,isDependedOn:0,hasRedundancy:0,degradPrio:0,dependsOn:t?2:1,isNonSync:t?0:1}},Fn=function(){function t(){this.emitInitSegment=!1,this.audioCodec=void 0,this.videoCodec=void 0,this.initData=void 0,this.initPTS=null,this.initTracks=void 0,this.lastEndTime=null}var e=t.prototype;return e.destroy=function(){},e.resetTimeStamp=function(t){this.initPTS=t,this.lastEndTime=null},e.resetNextTimestamp=function(){this.lastEndTime=null},e.resetInitSegment=function(t,e,r,i){this.audioCodec=e,this.videoCodec=r,this.generateInitSegment(function(t,e){if(!t||!e)return t;var r=e.keyId;return r&&e.isCommonEncryption&&Ot(t,["moov","trak"]).forEach((function(t){var e=Ot(t,["mdia","minf","stbl","stsd"])[0].subarray(8),i=Ot(e,["enca"]),n=i.length>0;n||(i=Ot(e,["encv"])),i.forEach((function(t){Ot(n?t.subarray(28):t.subarray(78),["sinf"]).forEach((function(t){var e=Vt(t);if(e){var i=e.subarray(8,24);i.some((function(t){return 0!==t}))||(w.log("[eme] Patching keyId in 'enc"+(n?"a":"v")+">sinf>>tenc' box: "+kt.hexDump(i)+" -> "+kt.hexDump(r)),e.set(r,8))}}))}))})),t}(t,i)),this.emitInitSegment=!0},e.generateInitSegment=function(t){var e=this.audioCodec,r=this.videoCodec;if(null==t||!t.byteLength)return this.initTracks=void 0,void(this.initData=void 0);var i=this.initData=Ut(t);i.audio&&(e=Mn(i.audio,O)),i.video&&(r=Mn(i.video,N));var n={};i.audio&&i.video?n.audiovideo={container:"video/mp4",codec:e+","+r,initSegment:t,id:"main"}:i.audio?n.audio={container:"audio/mp4",codec:e,initSegment:t,id:"audio"}:i.video?n.video={container:"video/mp4",codec:r,initSegment:t,id:"main"}:w.warn("[passthrough-remuxer.ts]: initSegment does not contain moov or trak boxes."),this.initTracks=n},e.remux=function(t,e,r,i,n,a){var s,o,l=this.initPTS,u=this.lastEndTime,h={audio:void 0,video:void 0,text:i,id3:r,initSegment:void 0};y(u)||(u=this.lastEndTime=n||0);var d=e.samples;if(null==d||!d.length)return h;var c={initPTS:void 0,timescale:1},f=this.initData;if(null!=(s=f)&&s.length||(this.generateInitSegment(d),f=this.initData),null==(o=f)||!o.length)return w.warn("[passthrough-remuxer.ts]: Failed to generate initSegment."),h;this.emitInitSegment&&(c.tracks=this.initTracks,this.emitInitSegment=!1);var g=function(t,e){for(var r=0,i=0,n=0,a=Ot(t,["moof","traf"]),s=0;s<a.length;s++){var o=a[s],l=Ot(o,["tfhd"])[0],u=e[xt(l,4)];if(u){var h=u.default,d=xt(l,0)|(null==h?void 0:h.flags),c=null==h?void 0:h.duration;8&d&&(c=xt(l,2&d?12:8));for(var f=u.timescale||9e4,g=Ot(o,["trun"]),v=0;v<g.length;v++)!(r=Yt(g[v]))&&c&&(r=c*xt(g[v],4)),u.type===N?i+=r/f:u.type===O&&(n+=r/f)}}if(0===i&&0===n){for(var m=1/0,p=0,E=0,T=Ot(t,["sidx"]),S=0;S<T.length;S++){var L=Nt(T[S]);if(null!=L&&L.references){m=Math.min(m,L.earliestPresentationTime/L.timescale);var A=L.references.reduce((function(t,e){return t+e.info.duration||0}),0);E=(p=Math.max(p,A+L.earliestPresentationTime/L.timescale))-m}}if(E&&y(E))return E}return i||n}(d,f),v=function(t,e){return Ot(e,["moof","traf"]).reduce((function(e,r){var i=Ot(r,["tfdt"])[0],n=i[0],a=Ot(r,["tfhd"]).reduce((function(e,r){var a=xt(r,4),s=t[a];if(s){var o=xt(i,4);if(1===n){if(o===Dt)return w.warn("[mp4-demuxer]: Ignoring assumed invalid signed 64-bit track fragment decode time"),e;o*=Dt+1,o+=xt(i,8)}var l=o/(s.timescale||9e4);if(y(l)&&(null===e||l<e))return l}return e}),null);return null!==a&&y(a)&&(null===e||a<e)?a:e}),null)}(f,d),m=null===v?n:v;(function(t,e,r,i){if(null===t)return!0;var n=Math.max(i,1),a=e-t.baseTime/t.timescale;return Math.abs(a-r)>n}(l,m,n,g)||c.timescale!==l.timescale&&a)&&(c.initPTS=m-n,l&&1===l.timescale&&w.warn("Adjusting initPTS by "+(c.initPTS-l.baseTime)),this.initPTS=l={baseTime:c.initPTS,timescale:1});var p=t?m-l.baseTime/l.timescale:u,E=p+g;!function(t,e,r){Ot(e,["moof","traf"]).forEach((function(e){Ot(e,["tfhd"]).forEach((function(i){var n=xt(i,4),a=t[n];if(a){var s=a.timescale||9e4;Ot(e,["tfdt"]).forEach((function(t){var e=t[0],i=r*s;if(i){var n=xt(t,4);if(0===e)n-=i,Mt(t,4,n=Math.max(n,0));else{n*=Math.pow(2,32),n+=xt(t,8),n-=i,n=Math.max(n,0);var a=Math.floor(n/(Dt+1)),o=Math.floor(n%(Dt+1));Mt(t,4,a),Mt(t,8,o)}}}))}}))}))}(f,d,l.baseTime/l.timescale),g>0?this.lastEndTime=E:(w.warn("Duration parsed from mp4 should be greater than zero"),this.resetNextTimestamp());var T=!!f.audio,S=!!f.video,L="";T&&(L+="audio"),S&&(L+="video");var A={data1:d,startPTS:p,startDTS:p,endPTS:E,endDTS:E,type:L,hasAudio:T,hasVideo:S,nb:1,dropped:0};return h.audio="audio"===A.type?A:void 0,h.video="audio"!==A.type?A:void 0,h.initSegment=c,h.id3=Cn(r,n,l,l),i.samples.length&&(h.text=_n(i,n,l)),h},t}();function Mn(t,e){var r=null==t?void 0:t.codec;if(r&&r.length>4)return r;if(e===O){if("ec-3"===r||"ac-3"===r||"alac"===r)return r;if("fLaC"===r||"Opus"===r)return ve(r,!1);var i="mp4a.40.5";return w.info('Parsed audio codec "'+r+'" or audio object type not handled. Using "'+i+'"'),i}return w.warn('Unhandled video codec "'+r+'"'),"hvc1"===r||"hev1"===r?"hvc1.1.6.L120.90":"av01"===r?"av01.0.04M.08":"avc1.42e01e"}try{xn=self.performance.now.bind(self.performance)}catch(t){w.debug("Unable to use Performance API on this environment"),xn=null==j?void 0:j.Date.now}var On=[{demux:rn,remux:Fn},{demux:cn,remux:In},{demux:tn,remux:In},{demux:En,remux:In}];On.splice(2,0,{demux:an,remux:In});var Nn=function(){function t(t,e,r,i,n){this.async=!1,this.observer=void 0,this.typeSupported=void 0,this.config=void 0,this.vendor=void 0,this.id=void 0,this.demuxer=void 0,this.remuxer=void 0,this.decrypter=void 0,this.probe=void 0,this.decryptionPromise=null,this.transmuxConfig=void 0,this.currentTransmuxState=void 0,this.observer=t,this.typeSupported=e,this.config=r,this.vendor=i,this.id=n}var e=t.prototype;return e.configure=function(t){this.transmuxConfig=t,this.decrypter&&this.decrypter.reset()},e.push=function(t,e,r,i){var n=this,a=r.transmuxing;a.executeStart=xn();var s=new Uint8Array(t),o=this.currentTransmuxState,l=this.transmuxConfig;i&&(this.currentTransmuxState=i);var u=i||o,h=u.contiguous,d=u.discontinuity,c=u.trackSwitch,f=u.accurateTimeOffset,g=u.timeOffset,v=u.initSegmentChange,m=l.audioCodec,p=l.videoCodec,y=l.defaultInitPts,E=l.duration,T=l.initSegmentData,R=function(t,e){var r=null;return t.byteLength>0&&null!=(null==e?void 0:e.key)&&null!==e.iv&&null!=e.method&&(r=e),r}(s,e);if(R&&"AES-128"===R.method){var b=this.getDecrypter();if(!b.isSync())return this.decryptionPromise=b.webCryptoDecrypt(s,R.key.buffer,R.iv.buffer).then((function(t){var e=n.push(t,null,r);return n.decryptionPromise=null,e})),this.decryptionPromise;var k=b.softwareDecrypt(s,R.key.buffer,R.iv.buffer);if(r.part>-1&&(k=b.flush()),!k)return a.executeEnd=xn(),Un(r);s=new Uint8Array(k)}var D=this.needsProbing(d,c);if(D){var I=this.configureTransmuxer(s);if(I)return w.warn("[transmuxer] "+I.message),this.observer.emit(S.ERROR,S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,fatal:!1,error:I,reason:I.message}),a.executeEnd=xn(),Un(r)}(d||c||v||D)&&this.resetInitSegment(T,m,p,E,e),(d||v||D)&&this.resetInitialTimestamp(y),h||this.resetContiguity();var C=this.transmux(s,R,g,f,r),_=this.currentTransmuxState;return _.contiguous=!0,_.discontinuity=!1,_.trackSwitch=!1,a.executeEnd=xn(),C},e.flush=function(t){var e=this,r=t.transmuxing;r.executeStart=xn();var i=this.decrypter,n=this.currentTransmuxState,a=this.decryptionPromise;if(a)return a.then((function(){return e.flush(t)}));var s=[],o=n.timeOffset;if(i){var l=i.flush();l&&s.push(this.push(l,null,t))}var u=this.demuxer,h=this.remuxer;if(!u||!h)return r.executeEnd=xn(),[Un(t)];var d=u.flush(o);return Bn(d)?d.then((function(r){return e.flushRemux(s,r,t),s})):(this.flushRemux(s,d,t),s)},e.flushRemux=function(t,e,r){var i=e.audioTrack,n=e.videoTrack,a=e.id3Track,s=e.textTrack,o=this.currentTransmuxState,l=o.accurateTimeOffset,u=o.timeOffset;w.log("[transmuxer.ts]: Flushed fragment "+r.sn+(r.part>-1?" p: "+r.part:"")+" of level "+r.level);var h=this.remuxer.remux(i,n,a,s,u,l,!0,this.id);t.push({remuxResult:h,chunkMeta:r}),r.transmuxing.executeEnd=xn()},e.resetInitialTimestamp=function(t){var e=this.demuxer,r=this.remuxer;e&&r&&(e.resetTimeStamp(t),r.resetTimeStamp(t))},e.resetContiguity=function(){var t=this.demuxer,e=this.remuxer;t&&e&&(t.resetContiguity(),e.resetNextTimestamp())},e.resetInitSegment=function(t,e,r,i,n){var a=this.demuxer,s=this.remuxer;a&&s&&(a.resetInitSegment(t,e,r,i),s.resetInitSegment(t,e,r,n))},e.destroy=function(){this.demuxer&&(this.demuxer.destroy(),this.demuxer=void 0),this.remuxer&&(this.remuxer.destroy(),this.remuxer=void 0)},e.transmux=function(t,e,r,i,n){return e&&"SAMPLE-AES"===e.method?this.transmuxSampleAes(t,e,r,i,n):this.transmuxUnencrypted(t,r,i,n)},e.transmuxUnencrypted=function(t,e,r,i){var n=this.demuxer.demux(t,e,!1,!this.config.progressive),a=n.audioTrack,s=n.videoTrack,o=n.id3Track,l=n.textTrack;return{remuxResult:this.remuxer.remux(a,s,o,l,e,r,!1,this.id),chunkMeta:i}},e.transmuxSampleAes=function(t,e,r,i,n){var a=this;return this.demuxer.demuxSampleAes(t,e,r).then((function(t){return{remuxResult:a.remuxer.remux(t.audioTrack,t.videoTrack,t.id3Track,t.textTrack,r,i,!1,a.id),chunkMeta:n}}))},e.configureTransmuxer=function(t){for(var e,r=this.config,i=this.observer,n=this.typeSupported,a=this.vendor,s=0,o=On.length;s<o;s++){var l;if(null!=(l=On[s].demux)&&l.probe(t)){e=On[s];break}}if(!e)return new Error("Failed to find demuxer by probing fragment data");var u=this.demuxer,h=this.remuxer,d=e.remux,c=e.demux;h&&h instanceof d||(this.remuxer=new d(i,r,n,a)),u&&u instanceof c||(this.demuxer=new c(i,r,n),this.probe=c.probe)},e.needsProbing=function(t,e){return!this.demuxer||!this.remuxer||t||e},e.getDecrypter=function(){var t=this.decrypter;return t||(t=this.decrypter=new pi(this.config)),t},t}(),Un=function(t){return{remuxResult:{},chunkMeta:t}};function Bn(t){return"then"in t&&t.then instanceof Function}var Gn=function(t,e,r,i,n){this.audioCodec=void 0,this.videoCodec=void 0,this.initSegmentData=void 0,this.duration=void 0,this.defaultInitPts=void 0,this.audioCodec=t,this.videoCodec=e,this.initSegmentData=r,this.duration=i,this.defaultInitPts=n||null},Kn=function(t,e,r,i,n,a){this.discontinuity=void 0,this.contiguous=void 0,this.accurateTimeOffset=void 0,this.trackSwitch=void 0,this.timeOffset=void 0,this.initSegmentChange=void 0,this.discontinuity=t,this.contiguous=e,this.accurateTimeOffset=r,this.trackSwitch=i,this.timeOffset=n,this.initSegmentChange=a},Hn={exports:{}};!function(t){var e=Object.prototype.hasOwnProperty,r="~";function i(){}function n(t,e,r){this.fn=t,this.context=e,this.once=r||!1}function a(t,e,i,a,s){if("function"!=typeof i)throw new TypeError("The listener must be a function");var o=new n(i,a||t,s),l=r?r+e:e;return t._events[l]?t._events[l].fn?t._events[l]=[t._events[l],o]:t._events[l].push(o):(t._events[l]=o,t._eventsCount++),t}function s(t,e){0==--t._eventsCount?t._events=new i:delete t._events[e]}function o(){this._events=new i,this._eventsCount=0}Object.create&&(i.prototype=Object.create(null),(new i).__proto__||(r=!1)),o.prototype.eventNames=function(){var t,i,n=[];if(0===this._eventsCount)return n;for(i in t=this._events)e.call(t,i)&&n.push(r?i.slice(1):i);return Object.getOwnPropertySymbols?n.concat(Object.getOwnPropertySymbols(t)):n},o.prototype.listeners=function(t){var e=r?r+t:t,i=this._events[e];if(!i)return[];if(i.fn)return[i.fn];for(var n=0,a=i.length,s=new Array(a);n<a;n++)s[n]=i[n].fn;return s},o.prototype.listenerCount=function(t){var e=r?r+t:t,i=this._events[e];return i?i.fn?1:i.length:0},o.prototype.emit=function(t,e,i,n,a,s){var o=r?r+t:t;if(!this._events[o])return!1;var l,u,h=this._events[o],d=arguments.length;if(h.fn){switch(h.once&&this.removeListener(t,h.fn,void 0,!0),d){case 1:return h.fn.call(h.context),!0;case 2:return h.fn.call(h.context,e),!0;case 3:return h.fn.call(h.context,e,i),!0;case 4:return h.fn.call(h.context,e,i,n),!0;case 5:return h.fn.call(h.context,e,i,n,a),!0;case 6:return h.fn.call(h.context,e,i,n,a,s),!0}for(u=1,l=new Array(d-1);u<d;u++)l[u-1]=arguments[u];h.fn.apply(h.context,l)}else{var c,f=h.length;for(u=0;u<f;u++)switch(h[u].once&&this.removeListener(t,h[u].fn,void 0,!0),d){case 1:h[u].fn.call(h[u].context);break;case 2:h[u].fn.call(h[u].context,e);break;case 3:h[u].fn.call(h[u].context,e,i);break;case 4:h[u].fn.call(h[u].context,e,i,n);break;default:if(!l)for(c=1,l=new Array(d-1);c<d;c++)l[c-1]=arguments[c];h[u].fn.apply(h[u].context,l)}}return!0},o.prototype.on=function(t,e,r){return a(this,t,e,r,!1)},o.prototype.once=function(t,e,r){return a(this,t,e,r,!0)},o.prototype.removeListener=function(t,e,i,n){var a=r?r+t:t;if(!this._events[a])return this;if(!e)return s(this,a),this;var o=this._events[a];if(o.fn)o.fn!==e||n&&!o.once||i&&o.context!==i||s(this,a);else{for(var l=0,u=[],h=o.length;l<h;l++)(o[l].fn!==e||n&&!o[l].once||i&&o[l].context!==i)&&u.push(o[l]);u.length?this._events[a]=1===u.length?u[0]:u:s(this,a)}return this},o.prototype.removeAllListeners=function(t){var e;return t?(e=r?r+t:t,this._events[e]&&s(this,e)):(this._events=new i,this._eventsCount=0),this},o.prototype.off=o.prototype.removeListener,o.prototype.addListener=o.prototype.on,o.prefixed=r,o.EventEmitter=o,t.exports=o}(Hn);var Vn=v(Hn.exports);function Yn(t,e){if(!((r=e.remuxResult).audio||r.video||r.text||r.id3||r.initSegment))return!1;var r,i=[],n=e.remuxResult,a=n.audio,s=n.video;return a&&Wn(i,a),s&&Wn(i,s),t.postMessage({event:"transmuxComplete",data:e},i),!0}function Wn(t,e){e.data1&&t.push(e.data1.buffer),e.data2&&t.push(e.data2.buffer)}function jn(t,e,r){e.reduce((function(e,r){return Yn(t,r)||e}),!1)||t.postMessage({event:"transmuxComplete",data:e[0]}),t.postMessage({event:"flush",data:r})}void 0!==e&&e&&function(t){var e=new Vn,r=function(e,r){t.postMessage({event:e,data:r})};e.on(S.FRAG_DECRYPTED,r),e.on(S.ERROR,r);var i=function(){var t=function(t){var e=function(e){r("workerLog",{logType:t,message:e})};w[t]=e};for(var e in w)t(e)};t.addEventListener("message",(function(n){var a=n.data;switch(a.cmd){case"init":var s=JSON.parse(a.config);t.transmuxer=new Nn(e,a.typeSupported,s,"",a.id),I(s.debug,a.id),i(),r("init",null);break;case"configure":t.transmuxer.configure(a.config);break;case"demux":var o=t.transmuxer.push(a.data,a.decryptdata,a.chunkMeta,a.state);Bn(o)?(t.transmuxer.async=!0,o.then((function(e){Yn(t,e)})).catch((function(t){r(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,chunkMeta:a.chunkMeta,fatal:!1,error:t,err:t,reason:"transmuxer-worker push error"})}))):(t.transmuxer.async=!1,Yn(t,o));break;case"flush":var l=a.chunkMeta,u=t.transmuxer.flush(l);Bn(u)||t.transmuxer.async?(Bn(u)||(u=Promise.resolve(u)),u.then((function(e){jn(t,e,l)})).catch((function(t){r(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,chunkMeta:a.chunkMeta,fatal:!1,error:t,err:t,reason:"transmuxer-worker flush error"})}))):jn(t,u,l)}}))}(self);var qn=function(){function e(e,r,i,n){var a=this;this.error=null,this.hls=void 0,this.id=void 0,this.observer=void 0,this.frag=null,this.part=null,this.useWorker=void 0,this.workerContext=null,this.onwmsg=void 0,this.transmuxer=null,this.onTransmuxComplete=void 0,this.onFlush=void 0;var s=e.config;this.hls=e,this.id=r,this.useWorker=!!s.enableWorker,this.onTransmuxComplete=i,this.onFlush=n;var o=function(t,e){(e=e||{}).frag=a.frag,e.id=a.id,t===S.ERROR&&(a.error=e.error),a.hls.trigger(t,e)};this.observer=new Vn,this.observer.on(S.FRAG_DECRYPTED,o),this.observer.on(S.ERROR,o);var l,u,h,d,c=se(s.preferManagedMediaSource)||{isTypeSupported:function(){return!1}},f={mpeg:c.isTypeSupported("audio/mpeg"),mp3:c.isTypeSupported('audio/mp4; codecs="mp3"'),ac3:c.isTypeSupported('audio/mp4; codecs="ac-3"')};if(!this.useWorker||"undefined"==typeof Worker||(s.workerPath,0))this.transmuxer=new Nn(this.observer,f,s,"",r);else try{s.workerPath?(w.log("loading Web Worker "+s.workerPath+' for "'+r+'"'),this.workerContext=(h=s.workerPath,d=new self.URL(h,self.location.href).href,{worker:new self.Worker(d),scriptURL:d})):(w.log('injecting Web Worker for "'+r+'"'),this.workerContext=(l=new self.Blob(["var exports={};var module={exports:exports};function define(f){f()};define.amd=true;("+t.toString()+")(true);"],{type:"text/javascript"}),u=self.URL.createObjectURL(l),{worker:new self.Worker(u),objectURL:u})),this.onwmsg=function(t){return a.onWorkerMessage(t)};var g=this.workerContext.worker;g.addEventListener("message",this.onwmsg),g.onerror=function(t){var e=new Error(t.message+"  ("+t.filename+":"+t.lineno+")");s.enableWorker=!1,w.warn('Error in "'+r+'" Web Worker, fallback to inline'),a.hls.trigger(S.ERROR,{type:L.OTHER_ERROR,details:A.INTERNAL_EXCEPTION,fatal:!1,event:"demuxerWorker",error:e})},g.postMessage({cmd:"init",typeSupported:f,vendor:"",id:r,config:JSON.stringify(s)})}catch(t){w.warn('Error setting up "'+r+'" Web Worker, fallback to inline',t),this.resetWorker(),this.error=null,this.transmuxer=new Nn(this.observer,f,s,"",r)}}var r=e.prototype;return r.resetWorker=function(){if(this.workerContext){var t=this.workerContext,e=t.worker,r=t.objectURL;r&&self.URL.revokeObjectURL(r),e.removeEventListener("message",this.onwmsg),e.onerror=null,e.terminate(),this.workerContext=null}},r.destroy=function(){if(this.workerContext)this.resetWorker(),this.onwmsg=void 0;else{var t=this.transmuxer;t&&(t.destroy(),this.transmuxer=null)}var e=this.observer;e&&e.removeAllListeners(),this.frag=null,this.observer=null,this.hls=null},r.push=function(t,e,r,i,n,a,s,o,l,u){var h,d,c=this;l.transmuxing.start=self.performance.now();var f=this.transmuxer,g=a?a.start:n.start,v=n.decryptdata,m=this.frag,p=!(m&&n.cc===m.cc),y=!(m&&l.level===m.level),E=m?l.sn-m.sn:-1,T=this.part?l.part-this.part.index:-1,S=0===E&&l.id>1&&l.id===(null==m?void 0:m.stats.chunkCount),L=!y&&(1===E||0===E&&(1===T||S&&T<=0)),A=self.performance.now();(y||E||0===n.stats.parsing.start)&&(n.stats.parsing.start=A),!a||!T&&L||(a.stats.parsing.start=A);var R=!(m&&(null==(h=n.initSegment)?void 0:h.url)===(null==(d=m.initSegment)?void 0:d.url)),b=new Kn(p,L,o,y,g,R);if(!L||p||R){w.log("[transmuxer-interface, "+n.type+"]: Starting new transmux session for sn: "+l.sn+" p: "+l.part+" level: "+l.level+" id: "+l.id+"\n        discontinuity: "+p+"\n        trackSwitch: "+y+"\n        contiguous: "+L+"\n        accurateTimeOffset: "+o+"\n        timeOffset: "+g+"\n        initSegmentChange: "+R);var k=new Gn(r,i,e,s,u);this.configureTransmuxer(k)}if(this.frag=n,this.part=a,this.workerContext)this.workerContext.worker.postMessage({cmd:"demux",data:t,decryptdata:v,chunkMeta:l,state:b},t instanceof ArrayBuffer?[t]:[]);else if(f){var D=f.push(t,v,l,b);Bn(D)?(f.async=!0,D.then((function(t){c.handleTransmuxComplete(t)})).catch((function(t){c.transmuxerError(t,l,"transmuxer-interface push error")}))):(f.async=!1,this.handleTransmuxComplete(D))}},r.flush=function(t){var e=this;t.transmuxing.start=self.performance.now();var r=this.transmuxer;if(this.workerContext)this.workerContext.worker.postMessage({cmd:"flush",chunkMeta:t});else if(r){var i=r.flush(t);Bn(i)||r.async?(Bn(i)||(i=Promise.resolve(i)),i.then((function(r){e.handleFlushResult(r,t)})).catch((function(r){e.transmuxerError(r,t,"transmuxer-interface flush error")}))):this.handleFlushResult(i,t)}},r.transmuxerError=function(t,e,r){this.hls&&(this.error=t,this.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_PARSING_ERROR,chunkMeta:e,frag:this.frag||void 0,fatal:!1,error:t,err:t,reason:r}))},r.handleFlushResult=function(t,e){var r=this;t.forEach((function(t){r.handleTransmuxComplete(t)})),this.onFlush(e)},r.onWorkerMessage=function(t){var e=t.data;if(null!=e&&e.event){var r=this.hls;if(this.hls)switch(e.event){case"init":var i,n=null==(i=this.workerContext)?void 0:i.objectURL;n&&self.URL.revokeObjectURL(n);break;case"transmuxComplete":this.handleTransmuxComplete(e.data);break;case"flush":this.onFlush(e.data);break;case"workerLog":w[e.data.logType]&&w[e.data.logType](e.data.message);break;default:e.data=e.data||{},e.data.frag=this.frag,e.data.id=this.id,r.trigger(e.event,e.data)}}else w.warn("worker message received with no "+(e?"event name":"data"))},r.configureTransmuxer=function(t){var e=this.transmuxer;this.workerContext?this.workerContext.worker.postMessage({cmd:"configure",config:t}):e&&e.configure(t)},r.handleTransmuxComplete=function(t){t.chunkMeta.transmuxing.end=self.performance.now(),this.onTransmuxComplete(t)},e}();function Xn(t,e){if(t.length!==e.length)return!1;for(var r=0;r<t.length;r++)if(!zn(t[r].attrs,e[r].attrs))return!1;return!0}function zn(t,e,r){var i=t["STABLE-RENDITION-ID"];return i&&!r?i===e["STABLE-RENDITION-ID"]:!(r||["LANGUAGE","NAME","CHARACTERISTICS","AUTOSELECT","DEFAULT","FORCED","ASSOC-LANGUAGE"]).some((function(r){return t[r]!==e[r]}))}function Qn(t,e){return e.label.toLowerCase()===t.name.toLowerCase()&&(!e.language||e.language.toLowerCase()===(t.lang||"").toLowerCase())}var Jn=function(t){function e(e,r,i){var n;return(n=t.call(this,e,r,i,"[audio-stream-controller]",Me)||this).videoBuffer=null,n.videoTrackCC=-1,n.waitingVideoCC=-1,n.bufferedTrack=null,n.switchingTrack=null,n.trackId=-1,n.waitingData=null,n.mainDetails=null,n.flushing=!1,n.bufferFlushed=!1,n.cachedTrackLoadedData=null,n._registerListeners(),n}l(e,t);var r=e.prototype;return r.onHandlerDestroying=function(){this._unregisterListeners(),t.prototype.onHandlerDestroying.call(this),this.mainDetails=null,this.bufferedTrack=null,this.switchingTrack=null},r._registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.LEVEL_LOADED,this.onLevelLoaded,this),t.on(S.AUDIO_TRACKS_UPDATED,this.onAudioTracksUpdated,this),t.on(S.AUDIO_TRACK_SWITCHING,this.onAudioTrackSwitching,this),t.on(S.AUDIO_TRACK_LOADED,this.onAudioTrackLoaded,this),t.on(S.ERROR,this.onError,this),t.on(S.BUFFER_RESET,this.onBufferReset,this),t.on(S.BUFFER_CREATED,this.onBufferCreated,this),t.on(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.on(S.BUFFER_FLUSHED,this.onBufferFlushed,this),t.on(S.INIT_PTS_FOUND,this.onInitPtsFound,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this)},r._unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.LEVEL_LOADED,this.onLevelLoaded,this),t.off(S.AUDIO_TRACKS_UPDATED,this.onAudioTracksUpdated,this),t.off(S.AUDIO_TRACK_SWITCHING,this.onAudioTrackSwitching,this),t.off(S.AUDIO_TRACK_LOADED,this.onAudioTrackLoaded,this),t.off(S.ERROR,this.onError,this),t.off(S.BUFFER_RESET,this.onBufferReset,this),t.off(S.BUFFER_CREATED,this.onBufferCreated,this),t.off(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.off(S.BUFFER_FLUSHED,this.onBufferFlushed,this),t.off(S.INIT_PTS_FOUND,this.onInitPtsFound,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this)},r.onInitPtsFound=function(t,e){var r=e.frag,i=e.id,n=e.initPTS,a=e.timescale;if("main"===i){var s=r.cc;this.initPTS[r.cc]={baseTime:n,timescale:a},this.log("InitPTS for cc: "+s+" found from main: "+n),this.videoTrackCC=s,this.state===wi&&this.tick()}},r.startLoad=function(t){if(!this.levels)return this.startPosition=t,void(this.state=Ei);var e=this.lastCurrentTime;this.stopLoad(),this.setInterval(100),e>0&&-1===t?(this.log("Override startPosition with lastCurrentTime @"+e.toFixed(3)),t=e,this.state=Ti):(this.loadedmetadata=!1,this.state=Ri),this.nextLoadPosition=this.startPosition=this.lastCurrentTime=t,this.tick()},r.doTick=function(){switch(this.state){case Ti:this.doTickIdle();break;case Ri:var e,r=this.levels,i=this.trackId,n=null==r||null==(e=r[i])?void 0:e.details;if(n){if(this.waitForCdnTuneIn(n))break;this.state=wi}break;case Ai:var a,s=performance.now(),o=this.retryDate;if(!o||s>=o||null!=(a=this.media)&&a.seeking){var l=this.levels,u=this.trackId;this.log("RetryDate reached, switch back to IDLE state"),this.resetStartWhenNotLoaded((null==l?void 0:l[u])||null),this.state=Ti}break;case wi:var h=this.waitingData;if(h){var d=h.frag,c=h.part,f=h.cache,g=h.complete;if(void 0!==this.initPTS[d.cc]){this.waitingData=null,this.waitingVideoCC=-1,this.state=Li;var v={frag:d,part:c,payload:f.flush(),networkDetails:null};this._handleFragmentLoadProgress(v),g&&t.prototype._handleFragmentLoadComplete.call(this,v)}else if(this.videoTrackCC!==this.waitingVideoCC)this.log("Waiting fragment cc ("+d.cc+") cancelled because video is at cc "+this.videoTrackCC),this.clearWaitingFragment();else{var m=this.getLoadPosition(),p=ri.bufferInfo(this.mediaBuffer,m,this.config.maxBufferHole);Rr(p.end,this.config.maxFragLookUpTolerance,d)<0&&(this.log("Waiting fragment cc ("+d.cc+") @ "+d.start+" cancelled because another fragment at "+p.end+" is needed"),this.clearWaitingFragment())}}else this.state=Ti}this.onTickEnd()},r.clearWaitingFragment=function(){var t=this.waitingData;t&&(this.fragmentTracker.removeFragment(t.frag),this.waitingData=null,this.waitingVideoCC=-1,this.state=Ti)},r.resetLoadingState=function(){this.clearWaitingFragment(),t.prototype.resetLoadingState.call(this)},r.onTickEnd=function(){var t=this.media;null!=t&&t.readyState&&(this.lastCurrentTime=t.currentTime)},r.doTickIdle=function(){var t=this.hls,e=this.levels,r=this.media,i=this.trackId,n=t.config;if((r||!this.startFragRequested&&n.startFragPrefetch)&&null!=e&&e[i]){var a=e[i],s=a.details;if(!s||s.live&&this.levelLastLoaded!==a||this.waitForCdnTuneIn(s))this.state=Ri;else{var o=this.mediaBuffer?this.mediaBuffer:this.media;this.bufferFlushed&&o&&(this.bufferFlushed=!1,this.afterBufferFlushed(o,O,Me));var l=this.getFwdBufferInfo(o,Me);if(null!==l){var u=this.bufferedTrack,h=this.switchingTrack;if(!h&&this._streamEnded(l,s))return t.trigger(S.BUFFER_EOS,{type:"audio"}),void(this.state=Di);var d=this.getFwdBufferInfo(this.videoBuffer?this.videoBuffer:this.media,Fe),c=l.len,f=this.getMaxBufferLength(null==d?void 0:d.len),g=s.fragments,v=g[0].start,m=this.flushing?this.getLoadPosition():l.end;if(h&&r){var p=this.getLoadPosition();u&&!zn(h.attrs,u.attrs)&&(m=p),s.PTSKnown&&p<v&&(l.end>v||l.nextStart)&&(this.log("Alt audio track ahead of main track, seek to start of alt audio track"),r.currentTime=v+.05)}if(!(c>=f&&!h&&m<g[g.length-1].start)){var y=this.getNextFragment(m,s),E=!1;if(y&&this.isLoopLoading(y,m)&&(E=!!y.gap,y=this.getNextFragmentLoopLoading(y,s,l,Fe,f)),y){var T=d&&y.start>d.end+s.targetduration;if(T||(null==d||!d.len)&&l.len){var L=this.getAppendedFrag(y.start,Fe);if(null===L)return;if(E||(E=!!L.gap||!!T&&0===d.len),T&&!E||E&&l.nextStart&&l.nextStart<L.end)return}this.loadFragment(y,a,m)}else this.bufferFlushed=!0}}}}},r.getMaxBufferLength=function(e){var r=t.prototype.getMaxBufferLength.call(this);return e?Math.min(Math.max(r,e),this.config.maxMaxBufferLength):r},r.onMediaDetaching=function(){this.videoBuffer=null,this.bufferFlushed=this.flushing=!1,t.prototype.onMediaDetaching.call(this)},r.onAudioTracksUpdated=function(t,e){var r=e.audioTracks;this.resetTransmuxer(),this.levels=r.map((function(t){return new or(t)}))},r.onAudioTrackSwitching=function(t,e){var r=!!e.url;this.trackId=e.id;var i=this.fragCurrent;i&&(i.abortRequests(),this.removeUnbufferedFrags(i.start)),this.resetLoadingState(),r?this.setInterval(100):this.resetTransmuxer(),r?(this.switchingTrack=e,this.state=Ti,this.flushAudioIfNeeded(e)):(this.switchingTrack=null,this.bufferedTrack=e,this.state=Ei),this.tick()},r.onManifestLoading=function(){this.fragmentTracker.removeAllFragments(),this.startPosition=this.lastCurrentTime=0,this.bufferFlushed=this.flushing=!1,this.levels=this.mainDetails=this.waitingData=this.bufferedTrack=this.cachedTrackLoadedData=this.switchingTrack=null,this.startFragRequested=!1,this.trackId=this.videoTrackCC=this.waitingVideoCC=-1},r.onLevelLoaded=function(t,e){this.mainDetails=e.details,null!==this.cachedTrackLoadedData&&(this.hls.trigger(S.AUDIO_TRACK_LOADED,this.cachedTrackLoadedData),this.cachedTrackLoadedData=null)},r.onAudioTrackLoaded=function(t,e){var r;if(null!=this.mainDetails){var i=this.levels,n=e.details,a=e.id;if(i){this.log("Audio track "+a+" loaded ["+n.startSN+","+n.endSN+"]"+(n.lastPartSn?"[part-"+n.lastPartSn+"-"+n.lastPartIndex+"]":"")+",duration:"+n.totalduration);var s=i[a],o=0;if(n.live||null!=(r=s.details)&&r.live){this.checkLiveUpdate(n);var l,u=this.mainDetails;if(n.deltaUpdateFailed||!u)return;!s.details&&n.hasProgramDateTime&&u.hasProgramDateTime?(li(n,u),o=n.fragments[0].start):o=this.alignPlaylists(n,s.details,null==(l=this.levelLastLoaded)?void 0:l.details)}s.details=n,this.levelLastLoaded=s,this.startFragRequested||!this.mainDetails&&n.live||this.setStartPosition(this.mainDetails||n,o),this.state!==Ri||this.waitForCdnTuneIn(n)||(this.state=Ti),this.tick()}else this.warn("Audio tracks were reset while loading level "+a)}else this.cachedTrackLoadedData=e},r._handleFragmentLoadProgress=function(t){var e,r=t.frag,i=t.part,n=t.payload,a=this.config,s=this.trackId,o=this.levels;if(o){var l=o[s];if(l){var u=l.details;if(!u)return this.warn("Audio track details undefined on fragment load progress"),void this.removeUnbufferedFrags(r.start);var h=a.defaultAudioCodec||l.audioCodec||"mp4a.40.2",d=this.transmuxer;d||(d=this.transmuxer=new qn(this.hls,Me,this._handleTransmuxComplete.bind(this),this._handleTransmuxerFlush.bind(this)));var c=this.initPTS[r.cc],f=null==(e=r.initSegment)?void 0:e.data;if(void 0!==c){var g=i?i.index:-1,v=-1!==g,m=new ii(r.level,r.sn,r.stats.chunkCount,n.byteLength,g,v);d.push(n,f,h,"",r,i,u.totalduration,!1,m,c)}else this.log("Unknown video PTS for cc "+r.cc+", waiting for video PTS before demuxing audio frag "+r.sn+" of ["+u.startSN+" ,"+u.endSN+"],track "+s),(this.waitingData=this.waitingData||{frag:r,part:i,cache:new xi,complete:!1}).cache.push(new Uint8Array(n)),this.waitingVideoCC=this.videoTrackCC,this.state=wi}else this.warn("Audio track is undefined on fragment load progress")}else this.warn("Audio tracks were reset while fragment load was in progress. Fragment "+r.sn+" of level "+r.level+" will not be buffered")},r._handleFragmentLoadComplete=function(e){this.waitingData?this.waitingData.complete=!0:t.prototype._handleFragmentLoadComplete.call(this,e)},r.onBufferReset=function(){this.mediaBuffer=this.videoBuffer=null,this.loadedmetadata=!1},r.onBufferCreated=function(t,e){var r=e.tracks.audio;r&&(this.mediaBuffer=r.buffer||null),e.tracks.video&&(this.videoBuffer=e.tracks.video.buffer||null)},r.onFragBuffered=function(t,e){var r=e.frag,n=e.part;if(r.type===Me)if(this.fragContextChanged(r))this.warn("Fragment "+r.sn+(n?" p: "+n.index:"")+" of level "+r.level+" finished buffering, but was aborted. state: "+this.state+", audioSwitch: "+(this.switchingTrack?this.switchingTrack.name:"false"));else{if("initSegment"!==r.sn){this.fragPrevious=r;var a=this.switchingTrack;a&&(this.bufferedTrack=a,this.switchingTrack=null,this.hls.trigger(S.AUDIO_TRACK_SWITCHED,i({},a)))}this.fragBufferedComplete(r,n)}else if(!this.loadedmetadata&&r.type===Fe){var s=this.videoBuffer||this.media;s&&ri.getBuffered(s).length&&(this.loadedmetadata=!0)}},r.onError=function(e,r){var i;if(r.fatal)this.state=Ii;else switch(r.details){case A.FRAG_GAP:case A.FRAG_PARSING_ERROR:case A.FRAG_DECRYPT_ERROR:case A.FRAG_LOAD_ERROR:case A.FRAG_LOAD_TIMEOUT:case A.KEY_LOAD_ERROR:case A.KEY_LOAD_TIMEOUT:this.onFragmentOrKeyLoadError(Me,r);break;case A.AUDIO_TRACK_LOAD_ERROR:case A.AUDIO_TRACK_LOAD_TIMEOUT:case A.LEVEL_PARSING_ERROR:r.levelRetry||this.state!==Ri||(null==(i=r.context)?void 0:i.type)!==xe||(this.state=Ti);break;case A.BUFFER_APPEND_ERROR:case A.BUFFER_FULL_ERROR:if(!r.parent||"audio"!==r.parent)return;if(r.details===A.BUFFER_APPEND_ERROR)return void this.resetLoadingState();this.reduceLengthAndFlushBuffer(r)&&(this.bufferedTrack=null,t.prototype.flushMainBuffer.call(this,0,Number.POSITIVE_INFINITY,"audio"));break;case A.INTERNAL_EXCEPTION:this.recoverWorkerError(r)}},r.onBufferFlushing=function(t,e){e.type!==N&&(this.flushing=!0)},r.onBufferFlushed=function(t,e){var r=e.type;if(r!==N){this.flushing=!1,this.bufferFlushed=!0,this.state===Di&&(this.state=Ti);var i=this.mediaBuffer||this.media;i&&(this.afterBufferFlushed(i,r,Me),this.tick())}},r._handleTransmuxComplete=function(t){var e,r="audio",i=this.hls,n=t.remuxResult,a=t.chunkMeta,s=this.getCurrentContext(a);if(s){var l=s.frag,u=s.part,h=s.level,d=h.details,c=n.audio,f=n.text,g=n.id3,v=n.initSegment;if(!this.fragContextChanged(l)&&d){if(this.state=bi,this.switchingTrack&&c&&this.completeAudioSwitch(this.switchingTrack),null!=v&&v.tracks){var m=l.initSegment||l;this._bufferInitSegment(h,v.tracks,m,a),i.trigger(S.FRAG_PARSING_INIT_SEGMENT,{frag:m,id:r,tracks:v.tracks})}if(c){var p=c.startPTS,y=c.endPTS,E=c.startDTS,T=c.endDTS;u&&(u.elementaryStreams[O]={startPTS:p,endPTS:y,startDTS:E,endDTS:T}),l.setElementaryStreamInfo(O,p,y,E,T),this.bufferFragmentData(c,l,u,a)}if(null!=g&&null!=(e=g.samples)&&e.length){var L=o({id:r,frag:l,details:d},g);i.trigger(S.FRAG_PARSING_METADATA,L)}if(f){var A=o({id:r,frag:l,details:d},f);i.trigger(S.FRAG_PARSING_USERDATA,A)}}else this.fragmentTracker.removeFragment(l)}else this.resetWhenMissingContext(a)},r._bufferInitSegment=function(t,e,r,i){if(this.state===bi){e.video&&delete e.video;var n=e.audio;if(n){n.id="audio";var a=t.audioCodec;this.log("Init audio buffer, container:"+n.container+", codecs[level/parsed]=["+a+"/"+n.codec+"]"),a&&1===a.split(",").length&&(n.levelCodec=a),this.hls.trigger(S.BUFFER_CODECS,e);var s=n.initSegment;if(null!=s&&s.byteLength){var o={type:"audio",frag:r,part:null,chunkMeta:i,parent:r.type,data:s};this.hls.trigger(S.BUFFER_APPENDING,o)}this.tickImmediate()}}},r.loadFragment=function(e,r,i){var n,a=this.fragmentTracker.getState(e);if(this.fragCurrent=e,this.switchingTrack||a===Xr||a===Qr)if("initSegment"===e.sn)this._loadInitSegment(e,r);else if(null!=(n=r.details)&&n.live&&!this.initPTS[e.cc]){this.log("Waiting for video PTS in continuity counter "+e.cc+" of live stream before loading audio fragment "+e.sn+" of level "+this.trackId),this.state=wi;var s=this.mainDetails;s&&s.fragments[0].start!==r.details.fragments[0].start&&li(r.details,s)}else this.startFragRequested=!0,t.prototype.loadFragment.call(this,e,r,i);else this.clearTrackerIfNeeded(e)},r.flushAudioIfNeeded=function(e){var r=this.media,i=this.bufferedTrack,n=null==i?void 0:i.attrs,a=e.attrs;r&&n&&(n.CHANNELS!==a.CHANNELS||i.name!==e.name||i.lang!==e.lang)&&(this.log("Switching audio track : flushing all audio"),t.prototype.flushMainBuffer.call(this,0,Number.POSITIVE_INFINITY,"audio"),this.bufferedTrack=null)},r.completeAudioSwitch=function(t){var e=this.hls;this.flushAudioIfNeeded(t),this.bufferedTrack=t,this.switchingTrack=null,e.trigger(S.AUDIO_TRACK_SWITCHED,i({},t))},e}(_i),$n=function(t){function e(e){var r;return(r=t.call(this,e,"[audio-track-controller]")||this).tracks=[],r.groupIds=null,r.tracksInGroup=[],r.trackId=-1,r.currentTrack=null,r.selectDefaultTrack=!0,r.registerListeners(),r}l(e,t);var r=e.prototype;return r.registerListeners=function(){var t=this.hls;t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.LEVEL_LOADING,this.onLevelLoading,this),t.on(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.on(S.AUDIO_TRACK_LOADED,this.onAudioTrackLoaded,this),t.on(S.ERROR,this.onError,this)},r.unregisterListeners=function(){var t=this.hls;t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.LEVEL_LOADING,this.onLevelLoading,this),t.off(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.off(S.AUDIO_TRACK_LOADED,this.onAudioTrackLoaded,this),t.off(S.ERROR,this.onError,this)},r.destroy=function(){this.unregisterListeners(),this.tracks.length=0,this.tracksInGroup.length=0,this.currentTrack=null,t.prototype.destroy.call(this)},r.onManifestLoading=function(){this.tracks=[],this.tracksInGroup=[],this.groupIds=null,this.currentTrack=null,this.trackId=-1,this.selectDefaultTrack=!0},r.onManifestParsed=function(t,e){this.tracks=e.audioTracks||[]},r.onAudioTrackLoaded=function(t,e){var r=e.id,i=e.groupId,n=e.details,a=this.tracksInGroup[r];if(a&&a.groupId===i){var s=a.details;a.details=e.details,this.log("Audio track "+r+' "'+a.name+'" lang:'+a.lang+" group:"+i+" loaded ["+n.startSN+"-"+n.endSN+"]"),r===this.trackId&&this.playlistLoaded(r,e,s)}else this.warn("Audio track with id:"+r+" and group:"+i+" not found in active group "+(null==a?void 0:a.groupId))},r.onLevelLoading=function(t,e){this.switchLevel(e.level)},r.onLevelSwitching=function(t,e){this.switchLevel(e.level)},r.switchLevel=function(t){var e=this.hls.levels[t];if(e){var r=e.audioGroups||null,i=this.groupIds,n=this.currentTrack;if(!r||(null==i?void 0:i.length)!==(null==r?void 0:r.length)||null!=r&&r.some((function(t){return-1===(null==i?void 0:i.indexOf(t))}))){this.groupIds=r,this.trackId=-1,this.currentTrack=null;var a=this.tracks.filter((function(t){return!r||-1!==r.indexOf(t.groupId)}));if(a.length)this.selectDefaultTrack&&!a.some((function(t){return t.default}))&&(this.selectDefaultTrack=!1),a.forEach((function(t,e){t.id=e}));else if(!n&&!this.tracksInGroup.length)return;this.tracksInGroup=a;var s=this.hls.config.audioPreference;if(!n&&s){var o=Hr(s,a,Yr);if(o>-1)n=a[o];else{var l=Hr(s,this.tracks);n=this.tracks[l]}}var u=this.findTrackId(n);-1===u&&n&&(u=this.findTrackId(null));var h={audioTracks:a};this.log("Updating audio tracks, "+a.length+" track(s) found in group(s): "+(null==r?void 0:r.join(","))),this.hls.trigger(S.AUDIO_TRACKS_UPDATED,h);var d=this.trackId;if(-1!==u&&-1===d)this.setAudioTrack(u);else if(a.length&&-1===d){var c,f=new Error("No audio track selected for current audio group-ID(s): "+(null==(c=this.groupIds)?void 0:c.join(","))+" track count: "+a.length);this.warn(f.message),this.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.AUDIO_TRACK_LOAD_ERROR,fatal:!0,error:f})}}else this.shouldReloadPlaylist(n)&&this.setAudioTrack(this.trackId)}},r.onError=function(t,e){!e.fatal&&e.context&&(e.context.type!==xe||e.context.id!==this.trackId||this.groupIds&&-1===this.groupIds.indexOf(e.context.groupId)||(this.requestScheduled=-1,this.checkRetry(e)))},r.setAudioOption=function(t){var e=this.hls;if(e.config.audioPreference=t,t){var r=this.allAudioTracks;if(this.selectDefaultTrack=!1,r.length){var i=this.currentTrack;if(i&&Vr(t,i,Yr))return i;var n=Hr(t,this.tracksInGroup,Yr);if(n>-1){var a=this.tracksInGroup[n];return this.setAudioTrack(n),a}if(i){var s=e.loadLevel;-1===s&&(s=e.firstAutoLevel);var o=function(t,e,r,i,n){var a=e[i],s=e.reduce((function(t,e,r){var i=e.uri;return(t[i]||(t[i]=[])).push(r),t}),{})[a.uri];s.length>1&&(i=Math.max.apply(Math,s));var o=a.videoRange,l=a.frameRate,u=a.codecSet.substring(0,4),h=Wr(e,i,(function(e){if(e.videoRange!==o||e.frameRate!==l||e.codecSet.substring(0,4)!==u)return!1;var i=e.audioGroups,a=r.filter((function(t){return!i||-1!==i.indexOf(t.groupId)}));return Hr(t,a,n)>-1}));return h>-1?h:Wr(e,i,(function(e){var i=e.audioGroups,a=r.filter((function(t){return!i||-1!==i.indexOf(t.groupId)}));return Hr(t,a,n)>-1}))}(t,e.levels,r,s,Yr);if(-1===o)return null;e.nextLoadLevel=o}if(t.channels||t.audioCodec){var l=Hr(t,r);if(l>-1)return r[l]}}}return null},r.setAudioTrack=function(t){var e=this.tracksInGroup;if(t<0||t>=e.length)this.warn("Invalid audio track id: "+t);else{this.clearTimer(),this.selectDefaultTrack=!1;var r=this.currentTrack,n=e[t],a=n.details&&!n.details.live;if(!(t===this.trackId&&n===r&&a||(this.log("Switching to audio-track "+t+' "'+n.name+'" lang:'+n.lang+" group:"+n.groupId+" channels:"+n.channels),this.trackId=t,this.currentTrack=n,this.hls.trigger(S.AUDIO_TRACK_SWITCHING,i({},n)),a))){var s=this.switchParams(n.url,null==r?void 0:r.details,n.details);this.loadPlaylist(s)}}},r.findTrackId=function(t){for(var e=this.tracksInGroup,r=0;r<e.length;r++){var i=e[r];if((!this.selectDefaultTrack||i.default)&&(!t||Vr(t,i,Yr)))return r}if(t){for(var n=t.name,a=t.lang,s=t.assocLang,o=t.characteristics,l=t.audioCodec,u=t.channels,h=0;h<e.length;h++)if(Vr({name:n,lang:a,assocLang:s,characteristics:o,audioCodec:l,channels:u},e[h],Yr))return h;for(var d=0;d<e.length;d++){var c=e[d];if(zn(t.attrs,c.attrs,["LANGUAGE","ASSOC-LANGUAGE","CHARACTERISTICS"]))return d}for(var f=0;f<e.length;f++){var g=e[f];if(zn(t.attrs,g.attrs,["LANGUAGE"]))return f}}return-1},r.loadPlaylist=function(e){var r=this.currentTrack;if(this.shouldLoadPlaylist(r)&&r){t.prototype.loadPlaylist.call(this);var i=r.id,n=r.groupId,a=r.url;if(e)try{a=e.addDirectives(a)}catch(t){this.warn("Could not construct new URL with HLS Delivery Directives: "+t)}this.log("loading audio-track playlist "+i+' "'+r.name+'" lang:'+r.lang+" group:"+n),this.clearTimer(),this.hls.trigger(S.AUDIO_TRACK_LOADING,{url:a,id:i,groupId:n,deliveryDirectives:e||null})}},s(e,[{key:"allAudioTracks",get:function(){return this.tracks}},{key:"audioTracks",get:function(){return this.tracksInGroup}},{key:"audioTrack",get:function(){return this.trackId},set:function(t){this.selectDefaultTrack=!1,this.setAudioTrack(t)}}]),e}(Fr),Zn=function(t){function e(e,r,i){var n;return(n=t.call(this,e,r,i,"[subtitle-stream-controller]",Oe)||this).currentTrackId=-1,n.tracksBuffered=[],n.mainDetails=null,n._registerListeners(),n}l(e,t);var r=e.prototype;return r.onHandlerDestroying=function(){this._unregisterListeners(),t.prototype.onHandlerDestroying.call(this),this.mainDetails=null},r._registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.LEVEL_LOADED,this.onLevelLoaded,this),t.on(S.ERROR,this.onError,this),t.on(S.SUBTITLE_TRACKS_UPDATED,this.onSubtitleTracksUpdated,this),t.on(S.SUBTITLE_TRACK_SWITCH,this.onSubtitleTrackSwitch,this),t.on(S.SUBTITLE_TRACK_LOADED,this.onSubtitleTrackLoaded,this),t.on(S.SUBTITLE_FRAG_PROCESSED,this.onSubtitleFragProcessed,this),t.on(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this)},r._unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.LEVEL_LOADED,this.onLevelLoaded,this),t.off(S.ERROR,this.onError,this),t.off(S.SUBTITLE_TRACKS_UPDATED,this.onSubtitleTracksUpdated,this),t.off(S.SUBTITLE_TRACK_SWITCH,this.onSubtitleTrackSwitch,this),t.off(S.SUBTITLE_TRACK_LOADED,this.onSubtitleTrackLoaded,this),t.off(S.SUBTITLE_FRAG_PROCESSED,this.onSubtitleFragProcessed,this),t.off(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this)},r.startLoad=function(t){this.stopLoad(),this.state=Ti,this.setInterval(500),this.nextLoadPosition=this.startPosition=this.lastCurrentTime=t,this.tick()},r.onManifestLoading=function(){this.mainDetails=null,this.fragmentTracker.removeAllFragments()},r.onMediaDetaching=function(){this.tracksBuffered=[],t.prototype.onMediaDetaching.call(this)},r.onLevelLoaded=function(t,e){this.mainDetails=e.details},r.onSubtitleFragProcessed=function(t,e){var r=e.frag,i=e.success;if(this.fragPrevious=r,this.state=Ti,i){var n=this.tracksBuffered[this.currentTrackId];if(n){for(var a,s=r.start,o=0;o<n.length;o++)if(s>=n[o].start&&s<=n[o].end){a=n[o];break}var l=r.start+r.duration;a?a.end=l:(a={start:s,end:l},n.push(a)),this.fragmentTracker.fragBuffered(r),this.fragBufferedComplete(r,null)}}},r.onBufferFlushing=function(t,e){var r=e.startOffset,i=e.endOffset;if(0===r&&i!==Number.POSITIVE_INFINITY){var n=i-1;if(n<=0)return;e.endOffsetSubtitles=Math.max(0,n),this.tracksBuffered.forEach((function(t){for(var e=0;e<t.length;)if(t[e].end<=n)t.shift();else{if(!(t[e].start<n))break;t[e].start=n,e++}})),this.fragmentTracker.removeFragmentsInRange(r,n,Oe)}},r.onFragBuffered=function(t,e){var r;this.loadedmetadata||e.frag.type!==Fe||null!=(r=this.media)&&r.buffered.length&&(this.loadedmetadata=!0)},r.onError=function(t,e){var r=e.frag;(null==r?void 0:r.type)===Oe&&(e.details===A.FRAG_GAP&&this.fragmentTracker.fragBuffered(r,!0),this.fragCurrent&&this.fragCurrent.abortRequests(),this.state!==Ei&&(this.state=Ti))},r.onSubtitleTracksUpdated=function(t,e){var r=this,i=e.subtitleTracks;this.levels&&Xn(this.levels,i)?this.levels=i.map((function(t){return new or(t)})):(this.tracksBuffered=[],this.levels=i.map((function(t){var e=new or(t);return r.tracksBuffered[e.id]=[],e})),this.fragmentTracker.removeFragmentsInRange(0,Number.POSITIVE_INFINITY,Oe),this.fragPrevious=null,this.mediaBuffer=null)},r.onSubtitleTrackSwitch=function(t,e){var r;if(this.currentTrackId=e.id,null!=(r=this.levels)&&r.length&&-1!==this.currentTrackId){var i=this.levels[this.currentTrackId];null!=i&&i.details?this.mediaBuffer=this.mediaBufferTimeRanges:this.mediaBuffer=null,i&&this.setInterval(500)}else this.clearInterval()},r.onSubtitleTrackLoaded=function(t,e){var r,i=this.currentTrackId,n=this.levels,a=e.details,s=e.id;if(n){var o=n[s];if(!(s>=n.length)&&o){this.log("Subtitle track "+s+" loaded ["+a.startSN+","+a.endSN+"]"+(a.lastPartSn?"[part-"+a.lastPartSn+"-"+a.lastPartIndex+"]":"")+",duration:"+a.totalduration),this.mediaBuffer=this.mediaBufferTimeRanges;var l=0;if(a.live||null!=(r=o.details)&&r.live){var u=this.mainDetails;if(a.deltaUpdateFailed||!u)return;var h,d=u.fragments[0];o.details?0===(l=this.alignPlaylists(a,o.details,null==(h=this.levelLastLoaded)?void 0:h.details))&&d&&fr(a,l=d.start):a.hasProgramDateTime&&u.hasProgramDateTime?(li(a,u),l=a.fragments[0].start):d&&fr(a,l=d.start)}o.details=a,this.levelLastLoaded=o,s===i&&(this.startFragRequested||!this.mainDetails&&a.live||this.setStartPosition(this.mainDetails||a,l),this.tick(),a.live&&!this.fragCurrent&&this.media&&this.state===Ti&&(Ar(null,a.fragments,this.media.currentTime,0)||(this.warn("Subtitle playlist not aligned with playback"),o.details=void 0)))}}else this.warn("Subtitle tracks were reset while loading level "+s)},r._handleFragmentLoadComplete=function(t){var e=this,r=t.frag,i=t.payload,n=r.decryptdata,a=this.hls;if(!this.fragContextChanged(r)&&i&&i.byteLength>0&&null!=n&&n.key&&n.iv&&"AES-128"===n.method){var s=performance.now();this.decrypter.decrypt(new Uint8Array(i),n.key.buffer,n.iv.buffer).catch((function(t){throw a.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.FRAG_DECRYPT_ERROR,fatal:!1,error:t,reason:t.message,frag:r}),t})).then((function(t){var e=performance.now();a.trigger(S.FRAG_DECRYPTED,{frag:r,payload:t,stats:{tstart:s,tdecrypt:e}})})).catch((function(t){e.warn(t.name+": "+t.message),e.state=Ti}))}},r.doTick=function(){if(this.media){if(this.state===Ti){var t=this.currentTrackId,e=this.levels,r=null==e?void 0:e[t];if(!r||!e.length||!r.details)return;var i=this.config,n=this.getLoadPosition(),a=ri.bufferedInfo(this.tracksBuffered[this.currentTrackId]||[],n,i.maxBufferHole),s=a.end,o=a.len,l=this.getFwdBufferInfo(this.media,Fe),u=r.details;if(o>this.getMaxBufferLength(null==l?void 0:l.len)+u.levelTargetDuration)return;var h=u.fragments,d=h.length,c=u.edge,f=null,g=this.fragPrevious;if(s<c){var v=i.maxFragLookUpTolerance,m=s>c-v?0:v;!(f=Ar(g,h,Math.max(h[0].start,s),m))&&g&&g.start<h[0].start&&(f=h[0])}else f=h[d-1];if(!f)return;if("initSegment"!==(f=this.mapToInitFragWhenRequired(f)).sn){var p=h[f.sn-u.startSN-1];p&&p.cc===f.cc&&this.fragmentTracker.getState(p)===Xr&&(f=p)}this.fragmentTracker.getState(f)===Xr&&this.loadFragment(f,r,s)}}else this.state=Ti},r.getMaxBufferLength=function(e){var r=t.prototype.getMaxBufferLength.call(this);return e?Math.max(r,e):r},r.loadFragment=function(e,r,i){this.fragCurrent=e,"initSegment"===e.sn?this._loadInitSegment(e,r):(this.startFragRequested=!0,t.prototype.loadFragment.call(this,e,r,i))},s(e,[{key:"mediaBufferTimeRanges",get:function(){return new ta(this.tracksBuffered[this.currentTrackId]||[])}}]),e}(_i),ta=function(t){this.buffered=void 0;var e=function(e,r,i){if((r>>>=0)>i-1)throw new DOMException("Failed to execute '"+e+"' on 'TimeRanges': The index provided ("+r+") is greater than the maximum bound ("+i+")");return t[r][e]};this.buffered={get length(){return t.length},end:function(r){return e("end",r,t.length)},start:function(r){return e("start",r,t.length)}}},ea=function(t){function e(e){var r;return(r=t.call(this,e,"[subtitle-track-controller]")||this).media=null,r.tracks=[],r.groupIds=null,r.tracksInGroup=[],r.trackId=-1,r.currentTrack=null,r.selectDefaultTrack=!0,r.queuedDefaultTrack=-1,r.asyncPollTrackChange=function(){return r.pollTrackChange(0)},r.useTextTrackPolling=!1,r.subtitlePollingInterval=-1,r._subtitleDisplay=!0,r.onTextTracksChanged=function(){if(r.useTextTrackPolling||self.clearInterval(r.subtitlePollingInterval),r.media&&r.hls.config.renderTextTracksNatively){for(var t=null,e=Ye(r.media.textTracks),i=0;i<e.length;i++)if("hidden"===e[i].mode)t=e[i];else if("showing"===e[i].mode){t=e[i];break}var n=r.findTrackForTextTrack(t);r.subtitleTrack!==n&&r.setSubtitleTrack(n)}},r.registerListeners(),r}l(e,t);var r=e.prototype;return r.destroy=function(){this.unregisterListeners(),this.tracks.length=0,this.tracksInGroup.length=0,this.currentTrack=null,this.onTextTracksChanged=this.asyncPollTrackChange=null,t.prototype.destroy.call(this)},r.registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.LEVEL_LOADING,this.onLevelLoading,this),t.on(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.on(S.SUBTITLE_TRACK_LOADED,this.onSubtitleTrackLoaded,this),t.on(S.ERROR,this.onError,this)},r.unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.LEVEL_LOADING,this.onLevelLoading,this),t.off(S.LEVEL_SWITCHING,this.onLevelSwitching,this),t.off(S.SUBTITLE_TRACK_LOADED,this.onSubtitleTrackLoaded,this),t.off(S.ERROR,this.onError,this)},r.onMediaAttached=function(t,e){this.media=e.media,this.media&&(this.queuedDefaultTrack>-1&&(this.subtitleTrack=this.queuedDefaultTrack,this.queuedDefaultTrack=-1),this.useTextTrackPolling=!(this.media.textTracks&&"onchange"in this.media.textTracks),this.useTextTrackPolling?this.pollTrackChange(500):this.media.textTracks.addEventListener("change",this.asyncPollTrackChange))},r.pollTrackChange=function(t){self.clearInterval(this.subtitlePollingInterval),this.subtitlePollingInterval=self.setInterval(this.onTextTracksChanged,t)},r.onMediaDetaching=function(){this.media&&(self.clearInterval(this.subtitlePollingInterval),this.useTextTrackPolling||this.media.textTracks.removeEventListener("change",this.asyncPollTrackChange),this.trackId>-1&&(this.queuedDefaultTrack=this.trackId),Ye(this.media.textTracks).forEach((function(t){He(t)})),this.subtitleTrack=-1,this.media=null)},r.onManifestLoading=function(){this.tracks=[],this.groupIds=null,this.tracksInGroup=[],this.trackId=-1,this.currentTrack=null,this.selectDefaultTrack=!0},r.onManifestParsed=function(t,e){this.tracks=e.subtitleTracks},r.onSubtitleTrackLoaded=function(t,e){var r=e.id,i=e.groupId,n=e.details,a=this.tracksInGroup[r];if(a&&a.groupId===i){var s=a.details;a.details=e.details,this.log("Subtitle track "+r+' "'+a.name+'" lang:'+a.lang+" group:"+i+" loaded ["+n.startSN+"-"+n.endSN+"]"),r===this.trackId&&this.playlistLoaded(r,e,s)}else this.warn("Subtitle track with id:"+r+" and group:"+i+" not found in active group "+(null==a?void 0:a.groupId))},r.onLevelLoading=function(t,e){this.switchLevel(e.level)},r.onLevelSwitching=function(t,e){this.switchLevel(e.level)},r.switchLevel=function(t){var e=this.hls.levels[t];if(e){var r=e.subtitleGroups||null,i=this.groupIds,n=this.currentTrack;if(!r||(null==i?void 0:i.length)!==(null==r?void 0:r.length)||null!=r&&r.some((function(t){return-1===(null==i?void 0:i.indexOf(t))}))){this.groupIds=r,this.trackId=-1,this.currentTrack=null;var a=this.tracks.filter((function(t){return!r||-1!==r.indexOf(t.groupId)}));if(a.length)this.selectDefaultTrack&&!a.some((function(t){return t.default}))&&(this.selectDefaultTrack=!1),a.forEach((function(t,e){t.id=e}));else if(!n&&!this.tracksInGroup.length)return;this.tracksInGroup=a;var s=this.hls.config.subtitlePreference;if(!n&&s){this.selectDefaultTrack=!1;var o=Hr(s,a);if(o>-1)n=a[o];else{var l=Hr(s,this.tracks);n=this.tracks[l]}}var u=this.findTrackId(n);-1===u&&n&&(u=this.findTrackId(null));var h={subtitleTracks:a};this.log("Updating subtitle tracks, "+a.length+' track(s) found in "'+(null==r?void 0:r.join(","))+'" group-id'),this.hls.trigger(S.SUBTITLE_TRACKS_UPDATED,h),-1!==u&&-1===this.trackId&&this.setSubtitleTrack(u)}else this.shouldReloadPlaylist(n)&&this.setSubtitleTrack(this.trackId)}},r.findTrackId=function(t){for(var e=this.tracksInGroup,r=this.selectDefaultTrack,i=0;i<e.length;i++){var n=e[i];if((!r||n.default)&&(r||t)&&(!t||Vr(n,t)))return i}if(t){for(var a=0;a<e.length;a++){var s=e[a];if(zn(t.attrs,s.attrs,["LANGUAGE","ASSOC-LANGUAGE","CHARACTERISTICS"]))return a}for(var o=0;o<e.length;o++){var l=e[o];if(zn(t.attrs,l.attrs,["LANGUAGE"]))return o}}return-1},r.findTrackForTextTrack=function(t){if(t)for(var e=this.tracksInGroup,r=0;r<e.length;r++)if(Qn(e[r],t))return r;return-1},r.onError=function(t,e){!e.fatal&&e.context&&(e.context.type!==Pe||e.context.id!==this.trackId||this.groupIds&&-1===this.groupIds.indexOf(e.context.groupId)||this.checkRetry(e))},r.setSubtitleOption=function(t){if(this.hls.config.subtitlePreference=t,t){var e=this.allSubtitleTracks;if(this.selectDefaultTrack=!1,e.length){var r=this.currentTrack;if(r&&Vr(t,r))return r;var i=Hr(t,this.tracksInGroup);if(i>-1){var n=this.tracksInGroup[i];return this.setSubtitleTrack(i),n}if(r)return null;var a=Hr(t,e);if(a>-1)return e[a]}}return null},r.loadPlaylist=function(e){t.prototype.loadPlaylist.call(this);var r=this.currentTrack;if(this.shouldLoadPlaylist(r)&&r){var i=r.id,n=r.groupId,a=r.url;if(e)try{a=e.addDirectives(a)}catch(t){this.warn("Could not construct new URL with HLS Delivery Directives: "+t)}this.log("Loading subtitle playlist for id "+i),this.hls.trigger(S.SUBTITLE_TRACK_LOADING,{url:a,id:i,groupId:n,deliveryDirectives:e||null})}},r.toggleTrackModes=function(){var t=this.media;if(t){var e,r=Ye(t.textTracks),i=this.currentTrack;if(i&&((e=r.filter((function(t){return Qn(i,t)}))[0])||this.warn('Unable to find subtitle TextTrack with name "'+i.name+'" and language "'+i.lang+'"')),[].slice.call(r).forEach((function(t){"disabled"!==t.mode&&t!==e&&(t.mode="disabled")})),e){var n=this.subtitleDisplay?"showing":"hidden";e.mode!==n&&(e.mode=n)}}},r.setSubtitleTrack=function(t){var e=this.tracksInGroup;if(this.media)if(t<-1||t>=e.length||!y(t))this.warn("Invalid subtitle track id: "+t);else{this.clearTimer(),this.selectDefaultTrack=!1;var r=this.currentTrack,i=e[t]||null;if(this.trackId=t,this.currentTrack=i,this.toggleTrackModes(),i){var n=!!i.details&&!i.details.live;if(t!==this.trackId||i!==r||!n){this.log("Switching to subtitle-track "+t+(i?' "'+i.name+'" lang:'+i.lang+" group:"+i.groupId:""));var a=i.id,s=i.groupId,o=void 0===s?"":s,l=i.name,u=i.type,h=i.url;this.hls.trigger(S.SUBTITLE_TRACK_SWITCH,{id:a,groupId:o,name:l,type:u,url:h});var d=this.switchParams(i.url,null==r?void 0:r.details,i.details);this.loadPlaylist(d)}}else this.hls.trigger(S.SUBTITLE_TRACK_SWITCH,{id:t})}else this.queuedDefaultTrack=t},s(e,[{key:"subtitleDisplay",get:function(){return this._subtitleDisplay},set:function(t){this._subtitleDisplay=t,this.trackId>-1&&this.toggleTrackModes()}},{key:"allSubtitleTracks",get:function(){return this.tracks}},{key:"subtitleTracks",get:function(){return this.tracksInGroup}},{key:"subtitleTrack",get:function(){return this.trackId},set:function(t){this.selectDefaultTrack=!1,this.setSubtitleTrack(t)}}]),e}(Fr),ra=function(){function t(t){this.buffers=void 0,this.queues={video:[],audio:[],audiovideo:[]},this.buffers=t}var e=t.prototype;return e.append=function(t,e,r){var i=this.queues[e];i.push(t),1!==i.length||r||this.executeNext(e)},e.insertAbort=function(t,e){this.queues[e].unshift(t),this.executeNext(e)},e.appendBlocker=function(t){var e,r=new Promise((function(t){e=t})),i={execute:e,onStart:function(){},onComplete:function(){},onError:function(){}};return this.append(i,t),r},e.executeNext=function(t){var e=this.queues[t];if(e.length){var r=e[0];try{r.execute()}catch(e){w.warn('[buffer-operation-queue]: Exception executing "'+t+'" SourceBuffer operation: '+e),r.onError(e);var i=this.buffers[t];null!=i&&i.updating||this.shiftAndExecuteNext(t)}}},e.shiftAndExecuteNext=function(t){this.queues[t].shift(),this.executeNext(t)},e.current=function(t){return this.queues[t][0]},t}(),ia=/(avc[1234]|hvc1|hev1|dvh[1e]|vp09|av01)(?:\.[^.,]+)+/,na=function(){function t(t){var e=this;this.details=null,this._objectUrl=null,this.operationQueue=void 0,this.listeners=void 0,this.hls=void 0,this.bufferCodecEventsExpected=0,this._bufferCodecEventsTotal=0,this.media=null,this.mediaSource=null,this.lastMpegAudioChunk=null,this.appendSource=void 0,this.appendErrors={audio:0,video:0,audiovideo:0},this.tracks={},this.pendingTracks={},this.sourceBuffer=void 0,this.log=void 0,this.warn=void 0,this.error=void 0,this._onEndStreaming=function(t){e.hls&&e.hls.pauseBuffering()},this._onStartStreaming=function(t){e.hls&&e.hls.resumeBuffering()},this._onMediaSourceOpen=function(){var t=e.media,r=e.mediaSource;e.log("Media source opened"),t&&(t.removeEventListener("emptied",e._onMediaEmptied),e.updateMediaElementDuration(),e.hls.trigger(S.MEDIA_ATTACHED,{media:t,mediaSource:r})),r&&r.removeEventListener("sourceopen",e._onMediaSourceOpen),e.checkPendingTracks()},this._onMediaSourceClose=function(){e.log("Media source closed")},this._onMediaSourceEnded=function(){e.log("Media source ended")},this._onMediaEmptied=function(){var t=e.mediaSrc,r=e._objectUrl;t!==r&&w.error("Media element src was set while attaching MediaSource ("+r+" > "+t+")")},this.hls=t;var r,i="[buffer-controller]";this.appendSource=(r=se(t.config.preferManagedMediaSource),"undefined"!=typeof self&&r===self.ManagedMediaSource),this.log=w.log.bind(w,i),this.warn=w.warn.bind(w,i),this.error=w.error.bind(w,i),this._initSourceBuffer(),this.registerListeners()}var e=t.prototype;return e.hasSourceTypes=function(){return this.getSourceBufferTypes().length>0||Object.keys(this.pendingTracks).length>0},e.destroy=function(){this.unregisterListeners(),this.details=null,this.lastMpegAudioChunk=null,this.hls=null},e.registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.BUFFER_RESET,this.onBufferReset,this),t.on(S.BUFFER_APPENDING,this.onBufferAppending,this),t.on(S.BUFFER_CODECS,this.onBufferCodecs,this),t.on(S.BUFFER_EOS,this.onBufferEos,this),t.on(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.on(S.LEVEL_UPDATED,this.onLevelUpdated,this),t.on(S.FRAG_PARSED,this.onFragParsed,this),t.on(S.FRAG_CHANGED,this.onFragChanged,this)},e.unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.BUFFER_RESET,this.onBufferReset,this),t.off(S.BUFFER_APPENDING,this.onBufferAppending,this),t.off(S.BUFFER_CODECS,this.onBufferCodecs,this),t.off(S.BUFFER_EOS,this.onBufferEos,this),t.off(S.BUFFER_FLUSHING,this.onBufferFlushing,this),t.off(S.LEVEL_UPDATED,this.onLevelUpdated,this),t.off(S.FRAG_PARSED,this.onFragParsed,this),t.off(S.FRAG_CHANGED,this.onFragChanged,this)},e._initSourceBuffer=function(){this.sourceBuffer={},this.operationQueue=new ra(this.sourceBuffer),this.listeners={audio:[],video:[],audiovideo:[]},this.appendErrors={audio:0,video:0,audiovideo:0},this.lastMpegAudioChunk=null},e.onManifestLoading=function(){this.bufferCodecEventsExpected=this._bufferCodecEventsTotal=0,this.details=null},e.onManifestParsed=function(t,e){var r=2;(e.audio&&!e.video||!e.altAudio)&&(r=1),this.bufferCodecEventsExpected=this._bufferCodecEventsTotal=r,this.log(this.bufferCodecEventsExpected+" bufferCodec event(s) expected")},e.onMediaAttaching=function(t,e){var r=this.media=e.media,i=se(this.appendSource);if(r&&i){var n,a=this.mediaSource=new i;this.log("created media source: "+(null==(n=a.constructor)?void 0:n.name)),a.addEventListener("sourceopen",this._onMediaSourceOpen),a.addEventListener("sourceended",this._onMediaSourceEnded),a.addEventListener("sourceclose",this._onMediaSourceClose),this.appendSource&&(a.addEventListener("startstreaming",this._onStartStreaming),a.addEventListener("endstreaming",this._onEndStreaming));var s=this._objectUrl=self.URL.createObjectURL(a);if(this.appendSource)try{r.removeAttribute("src");var o=self.ManagedMediaSource;r.disableRemotePlayback=r.disableRemotePlayback||o&&a instanceof o,aa(r),function(t,e){var r=self.document.createElement("source");r.type="video/mp4",r.src=e,t.appendChild(r)}(r,s),r.load()}catch(t){r.src=s}else r.src=s;r.addEventListener("emptied",this._onMediaEmptied)}},e.onMediaDetaching=function(){var t=this.media,e=this.mediaSource,r=this._objectUrl;if(e){if(this.log("media source detaching"),"open"===e.readyState)try{e.endOfStream()}catch(t){this.warn("onMediaDetaching: "+t.message+" while calling endOfStream")}this.onBufferReset(),e.removeEventListener("sourceopen",this._onMediaSourceOpen),e.removeEventListener("sourceended",this._onMediaSourceEnded),e.removeEventListener("sourceclose",this._onMediaSourceClose),this.appendSource&&(e.removeEventListener("startstreaming",this._onStartStreaming),e.removeEventListener("endstreaming",this._onEndStreaming)),t&&(t.removeEventListener("emptied",this._onMediaEmptied),r&&self.URL.revokeObjectURL(r),this.mediaSrc===r?(t.removeAttribute("src"),this.appendSource&&aa(t),t.load()):this.warn("media|source.src was changed by a third party - skip cleanup")),this.mediaSource=null,this.media=null,this._objectUrl=null,this.bufferCodecEventsExpected=this._bufferCodecEventsTotal,this.pendingTracks={},this.tracks={}}this.hls.trigger(S.MEDIA_DETACHED,void 0)},e.onBufferReset=function(){var t=this;this.getSourceBufferTypes().forEach((function(e){t.resetBuffer(e)})),this._initSourceBuffer()},e.resetBuffer=function(t){var e=this.sourceBuffer[t];try{var r;e&&(this.removeBufferListeners(t),this.sourceBuffer[t]=void 0,null!=(r=this.mediaSource)&&r.sourceBuffers.length&&this.mediaSource.removeSourceBuffer(e))}catch(e){this.warn("onBufferReset "+t,e)}},e.onBufferCodecs=function(t,e){var r=this,i=this.getSourceBufferTypes().length,n=Object.keys(e);if(n.forEach((function(t){if(i){var n=r.tracks[t];if(n&&"function"==typeof n.buffer.changeType){var a,s=e[t],o=s.id,l=s.codec,u=s.levelCodec,h=s.container,d=s.metadata,c=me(n.codec,n.levelCodec),f=null==c?void 0:c.replace(ia,"$1"),g=me(l,u),v=null==(a=g)?void 0:a.replace(ia,"$1");if(g&&f!==v){"audio"===t.slice(0,5)&&(g=ve(g,r.appendSource));var m=h+";codecs="+g;r.appendChangeType(t,m),r.log("switching codec "+c+" to "+g),r.tracks[t]={buffer:n.buffer,codec:l,container:h,levelCodec:u,metadata:d,id:o}}}}else r.pendingTracks[t]=e[t]})),!i){var a=Math.max(this.bufferCodecEventsExpected-1,0);this.bufferCodecEventsExpected!==a&&(this.log(a+" bufferCodec event(s) expected "+n.join(",")),this.bufferCodecEventsExpected=a),this.mediaSource&&"open"===this.mediaSource.readyState&&this.checkPendingTracks()}},e.appendChangeType=function(t,e){var r=this,i=this.operationQueue,n={execute:function(){var n=r.sourceBuffer[t];n&&(r.log("changing "+t+" sourceBuffer type to "+e),n.changeType(e)),i.shiftAndExecuteNext(t)},onStart:function(){},onComplete:function(){},onError:function(e){r.warn("Failed to change "+t+" SourceBuffer type",e)}};i.append(n,t,!!this.pendingTracks[t])},e.onBufferAppending=function(t,e){var r=this,i=this.hls,n=this.operationQueue,a=this.tracks,s=e.data,o=e.type,l=e.frag,u=e.part,h=e.chunkMeta,d=h.buffering[o],c=self.performance.now();d.start=c;var f=l.stats.buffering,g=u?u.stats.buffering:null;0===f.start&&(f.start=c),g&&0===g.start&&(g.start=c);var v=a.audio,m=!1;"audio"===o&&"audio/mpeg"===(null==v?void 0:v.container)&&(m=!this.lastMpegAudioChunk||1===h.id||this.lastMpegAudioChunk.sn!==h.sn,this.lastMpegAudioChunk=h);var p=l.start,y={execute:function(){if(d.executeStart=self.performance.now(),m){var t=r.sourceBuffer[o];if(t){var e=p-t.timestampOffset;Math.abs(e)>=.1&&(r.log("Updating audio SourceBuffer timestampOffset to "+p+" (delta: "+e+") sn: "+l.sn+")"),t.timestampOffset=p)}}r.appendExecutor(s,o)},onStart:function(){},onComplete:function(){var t=self.performance.now();d.executeEnd=d.end=t,0===f.first&&(f.first=t),g&&0===g.first&&(g.first=t);var e=r.sourceBuffer,i={};for(var n in e)i[n]=ri.getBuffered(e[n]);r.appendErrors[o]=0,"audio"===o||"video"===o?r.appendErrors.audiovideo=0:(r.appendErrors.audio=0,r.appendErrors.video=0),r.hls.trigger(S.BUFFER_APPENDED,{type:o,frag:l,part:u,chunkMeta:h,parent:l.type,timeRanges:i})},onError:function(t){var e={type:L.MEDIA_ERROR,parent:l.type,details:A.BUFFER_APPEND_ERROR,sourceBufferName:o,frag:l,part:u,chunkMeta:h,error:t,err:t,fatal:!1};if(t.code===DOMException.QUOTA_EXCEEDED_ERR)e.details=A.BUFFER_FULL_ERROR;else{var n=++r.appendErrors[o];e.details=A.BUFFER_APPEND_ERROR,r.warn("Failed "+n+"/"+i.config.appendErrorMaxRetry+' times to append segment in "'+o+'" sourceBuffer'),n>=i.config.appendErrorMaxRetry&&(e.fatal=!0)}i.trigger(S.ERROR,e)}};n.append(y,o,!!this.pendingTracks[o])},e.onBufferFlushing=function(t,e){var r=this,i=this.operationQueue,n=function(t){return{execute:r.removeExecutor.bind(r,t,e.startOffset,e.endOffset),onStart:function(){},onComplete:function(){r.hls.trigger(S.BUFFER_FLUSHED,{type:t})},onError:function(e){r.warn("Failed to remove from "+t+" SourceBuffer",e)}}};e.type?i.append(n(e.type),e.type):this.getSourceBufferTypes().forEach((function(t){i.append(n(t),t)}))},e.onFragParsed=function(t,e){var r=this,i=e.frag,n=e.part,a=[],s=n?n.elementaryStreams:i.elementaryStreams;s[U]?a.push("audiovideo"):(s[O]&&a.push("audio"),s[N]&&a.push("video")),0===a.length&&this.warn("Fragments must have at least one ElementaryStreamType set. type: "+i.type+" level: "+i.level+" sn: "+i.sn),this.blockBuffers((function(){var t=self.performance.now();i.stats.buffering.end=t,n&&(n.stats.buffering.end=t);var e=n?n.stats:i.stats;r.hls.trigger(S.FRAG_BUFFERED,{frag:i,part:n,stats:e,id:i.type})}),a)},e.onFragChanged=function(t,e){this.trimBuffers()},e.onBufferEos=function(t,e){var r=this;this.getSourceBufferTypes().reduce((function(t,i){var n=r.sourceBuffer[i];return!n||e.type&&e.type!==i||(n.ending=!0,n.ended||(n.ended=!0,r.log(i+" sourceBuffer now EOS"))),t&&!(n&&!n.ended)}),!0)&&(this.log("Queueing mediaSource.endOfStream()"),this.blockBuffers((function(){r.getSourceBufferTypes().forEach((function(t){var e=r.sourceBuffer[t];e&&(e.ending=!1)}));var t=r.mediaSource;t&&"open"===t.readyState?(r.log("Calling mediaSource.endOfStream()"),t.endOfStream()):t&&r.log("Could not call mediaSource.endOfStream(). mediaSource.readyState: "+t.readyState)})))},e.onLevelUpdated=function(t,e){var r=e.details;r.fragments.length&&(this.details=r,this.getSourceBufferTypes().length?this.blockBuffers(this.updateMediaElementDuration.bind(this)):this.updateMediaElementDuration())},e.trimBuffers=function(){var t=this.hls,e=this.details,r=this.media;if(r&&null!==e&&this.getSourceBufferTypes().length){var i=t.config,n=r.currentTime,a=e.levelTargetDuration,s=e.live&&null!==i.liveBackBufferLength?i.liveBackBufferLength:i.backBufferLength;if(y(s)&&s>0){var o=Math.max(s,a),l=Math.floor(n/a)*a-o;this.flushBackBuffer(n,a,l)}if(y(i.frontBufferFlushThreshold)&&i.frontBufferFlushThreshold>0){var u=Math.max(i.maxBufferLength,i.frontBufferFlushThreshold),h=Math.max(u,a),d=Math.floor(n/a)*a+h;this.flushFrontBuffer(n,a,d)}}},e.flushBackBuffer=function(t,e,r){var i=this,n=this.details,a=this.sourceBuffer;this.getSourceBufferTypes().forEach((function(s){var o=a[s];if(o){var l=ri.getBuffered(o);if(l.length>0&&r>l.start(0)){if(i.hls.trigger(S.BACK_BUFFER_REACHED,{bufferEnd:r}),null!=n&&n.live)i.hls.trigger(S.LIVE_BACK_BUFFER_REACHED,{bufferEnd:r});else if(o.ended&&l.end(l.length-1)-t<2*e)return void i.log("Cannot flush "+s+" back buffer while SourceBuffer is in ended state");i.hls.trigger(S.BUFFER_FLUSHING,{startOffset:0,endOffset:r,type:s})}}}))},e.flushFrontBuffer=function(t,e,r){var i=this,n=this.sourceBuffer;this.getSourceBufferTypes().forEach((function(a){var s=n[a];if(s){var o=ri.getBuffered(s),l=o.length;if(l<2)return;var u=o.start(l-1),h=o.end(l-1);if(r>u||t>=u&&t<=h)return;if(s.ended&&t-h<2*e)return void i.log("Cannot flush "+a+" front buffer while SourceBuffer is in ended state");i.hls.trigger(S.BUFFER_FLUSHING,{startOffset:u,endOffset:1/0,type:a})}}))},e.updateMediaElementDuration=function(){if(this.details&&this.media&&this.mediaSource&&"open"===this.mediaSource.readyState){var t=this.details,e=this.hls,r=this.media,i=this.mediaSource,n=t.fragments[0].start+t.totalduration,a=r.duration,s=y(i.duration)?i.duration:0;t.live&&e.config.liveDurationInfinity?(i.duration=1/0,this.updateSeekableRange(t)):(n>s&&n>a||!y(a))&&(this.log("Updating Media Source duration to "+n.toFixed(3)),i.duration=n)}},e.updateSeekableRange=function(t){var e=this.mediaSource,r=t.fragments;if(r.length&&t.live&&null!=e&&e.setLiveSeekableRange){var i=Math.max(0,r[0].start),n=Math.max(i,i+t.totalduration);this.log("Media Source duration is set to "+e.duration+". Setting seekable range to "+i+"-"+n+"."),e.setLiveSeekableRange(i,n)}},e.checkPendingTracks=function(){var t=this.bufferCodecEventsExpected,e=this.operationQueue,r=this.pendingTracks,i=Object.keys(r).length;if(i&&(!t||2===i||"audiovideo"in r)){this.createSourceBuffers(r),this.pendingTracks={};var n=this.getSourceBufferTypes();if(n.length)this.hls.trigger(S.BUFFER_CREATED,{tracks:this.tracks}),n.forEach((function(t){e.executeNext(t)}));else{var a=new Error("could not create source buffer for media codec(s)");this.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_INCOMPATIBLE_CODECS_ERROR,fatal:!0,error:a,reason:a.message})}}},e.createSourceBuffers=function(t){var e=this,r=this.sourceBuffer,i=this.mediaSource;if(!i)throw Error("createSourceBuffers called when mediaSource was null");var n=function(n){if(!r[n]){var a,s=t[n];if(!s)throw Error("source buffer exists for track "+n+", however track does not");var o=-1===(null==(a=s.levelCodec)?void 0:a.indexOf(","))?s.levelCodec:s.codec;o&&"audio"===n.slice(0,5)&&(o=ve(o,e.appendSource));var l=s.container+";codecs="+o;e.log("creating sourceBuffer("+l+")");try{var u=r[n]=i.addSourceBuffer(l),h=n;e.addBufferListener(h,"updatestart",e._onSBUpdateStart),e.addBufferListener(h,"updateend",e._onSBUpdateEnd),e.addBufferListener(h,"error",e._onSBUpdateError),e.appendSource&&e.addBufferListener(h,"bufferedchange",(function(t,r){var i=r.removedRanges;null!=i&&i.length&&e.hls.trigger(S.BUFFER_FLUSHED,{type:n})})),e.tracks[n]={buffer:u,codec:o,container:s.container,levelCodec:s.levelCodec,metadata:s.metadata,id:s.id}}catch(t){e.error("error while trying to add sourceBuffer: "+t.message),e.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_ADD_CODEC_ERROR,fatal:!1,error:t,sourceBufferName:n,mimeType:l})}}};for(var a in t)n(a)},e._onSBUpdateStart=function(t){this.operationQueue.current(t).onStart()},e._onSBUpdateEnd=function(t){var e;if("closed"!==(null==(e=this.mediaSource)?void 0:e.readyState)){var r=this.operationQueue;r.current(t).onComplete(),r.shiftAndExecuteNext(t)}else this.resetBuffer(t)},e._onSBUpdateError=function(t,e){var r,i=new Error(t+" SourceBuffer error. MediaSource readyState: "+(null==(r=this.mediaSource)?void 0:r.readyState));this.error(""+i,e),this.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_APPENDING_ERROR,sourceBufferName:t,error:i,fatal:!1});var n=this.operationQueue.current(t);n&&n.onError(i)},e.removeExecutor=function(t,e,r){var i=this.media,n=this.mediaSource,a=this.operationQueue,s=this.sourceBuffer[t];if(!i||!n||!s)return this.warn("Attempting to remove from the "+t+" SourceBuffer, but it does not exist"),void a.shiftAndExecuteNext(t);var o=y(i.duration)?i.duration:1/0,l=y(n.duration)?n.duration:1/0,u=Math.max(0,e),h=Math.min(r,o,l);h>u&&(!s.ending||s.ended)?(s.ended=!1,this.log("Removing ["+u+","+h+"] from the "+t+" SourceBuffer"),s.remove(u,h)):a.shiftAndExecuteNext(t)},e.appendExecutor=function(t,e){var r=this.sourceBuffer[e];if(r)r.ended=!1,r.appendBuffer(t);else if(!this.pendingTracks[e])throw new Error("Attempting to append to the "+e+" SourceBuffer, but it does not exist")},e.blockBuffers=function(t,e){var r=this;if(void 0===e&&(e=this.getSourceBufferTypes()),!e.length)return this.log("Blocking operation requested, but no SourceBuffers exist"),void Promise.resolve().then(t);var i=this.operationQueue,n=e.map((function(t){return i.appendBlocker(t)}));Promise.all(n).then((function(){t(),e.forEach((function(t){var e=r.sourceBuffer[t];null!=e&&e.updating||i.shiftAndExecuteNext(t)}))}))},e.getSourceBufferTypes=function(){return Object.keys(this.sourceBuffer)},e.addBufferListener=function(t,e,r){var i=this.sourceBuffer[t];if(i){var n=r.bind(this,t);this.listeners[t].push({event:e,listener:n}),i.addEventListener(e,n)}},e.removeBufferListeners=function(t){var e=this.sourceBuffer[t];e&&this.listeners[t].forEach((function(t){e.removeEventListener(t.event,t.listener)}))},s(t,[{key:"mediaSrc",get:function(){var t,e,r=(null==(t=this.media)||null==(e=t.querySelector)?void 0:e.call(t,"source"))||this.media;return null==r?void 0:r.src}}]),t}();function aa(t){var e=t.querySelectorAll("source");[].slice.call(e).forEach((function(e){t.removeChild(e)}))}var sa={42:225,92:233,94:237,95:243,96:250,123:231,124:247,125:209,126:241,127:9608,128:174,129:176,130:189,131:191,132:8482,133:162,134:163,135:9834,136:224,137:32,138:232,139:226,140:234,141:238,142:244,143:251,144:193,145:201,146:211,147:218,148:220,149:252,150:8216,151:161,152:42,153:8217,154:9473,155:169,156:8480,157:8226,158:8220,159:8221,160:192,161:194,162:199,163:200,164:202,165:203,166:235,167:206,168:207,169:239,170:212,171:217,172:249,173:219,174:171,175:187,176:195,177:227,178:205,179:204,180:236,181:210,182:242,183:213,184:245,185:123,186:125,187:92,188:94,189:95,190:124,191:8764,192:196,193:228,194:214,195:246,196:223,197:165,198:164,199:9475,200:197,201:229,202:216,203:248,204:9487,205:9491,206:9495,207:9499},oa=function(t){return String.fromCharCode(sa[t]||t)},la=15,ua=100,ha={17:1,18:3,21:5,22:7,23:9,16:11,19:12,20:14},da={17:2,18:4,21:6,22:8,23:10,19:13,20:15},ca={25:1,26:3,29:5,30:7,31:9,24:11,27:12,28:14},fa={25:2,26:4,29:6,30:8,31:10,27:13,28:15},ga=["white","green","blue","cyan","red","yellow","magenta","black","transparent"],va=function(){function t(){this.time=null,this.verboseLevel=0}return t.prototype.log=function(t,e){if(this.verboseLevel>=t){var r="function"==typeof e?e():e;w.log(this.time+" ["+t+"] "+r)}},t}(),ma=function(t){for(var e=[],r=0;r<t.length;r++)e.push(t[r].toString(16));return e},pa=function(){function t(){this.foreground="white",this.underline=!1,this.italics=!1,this.background="black",this.flash=!1}var e=t.prototype;return e.reset=function(){this.foreground="white",this.underline=!1,this.italics=!1,this.background="black",this.flash=!1},e.setStyles=function(t){for(var e=["foreground","underline","italics","background","flash"],r=0;r<e.length;r++){var i=e[r];t.hasOwnProperty(i)&&(this[i]=t[i])}},e.isDefault=function(){return"white"===this.foreground&&!this.underline&&!this.italics&&"black"===this.background&&!this.flash},e.equals=function(t){return this.foreground===t.foreground&&this.underline===t.underline&&this.italics===t.italics&&this.background===t.background&&this.flash===t.flash},e.copy=function(t){this.foreground=t.foreground,this.underline=t.underline,this.italics=t.italics,this.background=t.background,this.flash=t.flash},e.toString=function(){return"color="+this.foreground+", underline="+this.underline+", italics="+this.italics+", background="+this.background+", flash="+this.flash},t}(),ya=function(){function t(){this.uchar=" ",this.penState=new pa}var e=t.prototype;return e.reset=function(){this.uchar=" ",this.penState.reset()},e.setChar=function(t,e){this.uchar=t,this.penState.copy(e)},e.setPenState=function(t){this.penState.copy(t)},e.equals=function(t){return this.uchar===t.uchar&&this.penState.equals(t.penState)},e.copy=function(t){this.uchar=t.uchar,this.penState.copy(t.penState)},e.isEmpty=function(){return" "===this.uchar&&this.penState.isDefault()},t}(),Ea=function(){function t(t){this.chars=[],this.pos=0,this.currPenState=new pa,this.cueStartTime=null,this.logger=void 0;for(var e=0;e<ua;e++)this.chars.push(new ya);this.logger=t}var e=t.prototype;return e.equals=function(t){for(var e=0;e<ua;e++)if(!this.chars[e].equals(t.chars[e]))return!1;return!0},e.copy=function(t){for(var e=0;e<ua;e++)this.chars[e].copy(t.chars[e])},e.isEmpty=function(){for(var t=!0,e=0;e<ua;e++)if(!this.chars[e].isEmpty()){t=!1;break}return t},e.setCursor=function(t){this.pos!==t&&(this.pos=t),this.pos<0?(this.logger.log(3,"Negative cursor position "+this.pos),this.pos=0):this.pos>ua&&(this.logger.log(3,"Too large cursor position "+this.pos),this.pos=ua)},e.moveCursor=function(t){var e=this.pos+t;if(t>1)for(var r=this.pos+1;r<e+1;r++)this.chars[r].setPenState(this.currPenState);this.setCursor(e)},e.backSpace=function(){this.moveCursor(-1),this.chars[this.pos].setChar(" ",this.currPenState)},e.insertChar=function(t){var e=this;t>=144&&this.backSpace();var r=oa(t);this.pos>=ua?this.logger.log(0,(function(){return"Cannot insert "+t.toString(16)+" ("+r+") at position "+e.pos+". Skipping it!"})):(this.chars[this.pos].setChar(r,this.currPenState),this.moveCursor(1))},e.clearFromPos=function(t){var e;for(e=t;e<ua;e++)this.chars[e].reset()},e.clear=function(){this.clearFromPos(0),this.pos=0,this.currPenState.reset()},e.clearToEndOfRow=function(){this.clearFromPos(this.pos)},e.getTextString=function(){for(var t=[],e=!0,r=0;r<ua;r++){var i=this.chars[r].uchar;" "!==i&&(e=!1),t.push(i)}return e?"":t.join("")},e.setPenStyles=function(t){this.currPenState.setStyles(t),this.chars[this.pos].setPenState(this.currPenState)},t}(),Ta=function(){function t(t){this.rows=[],this.currRow=14,this.nrRollUpRows=null,this.lastOutputScreen=null,this.logger=void 0;for(var e=0;e<la;e++)this.rows.push(new Ea(t));this.logger=t}var e=t.prototype;return e.reset=function(){for(var t=0;t<la;t++)this.rows[t].clear();this.currRow=14},e.equals=function(t){for(var e=!0,r=0;r<la;r++)if(!this.rows[r].equals(t.rows[r])){e=!1;break}return e},e.copy=function(t){for(var e=0;e<la;e++)this.rows[e].copy(t.rows[e])},e.isEmpty=function(){for(var t=!0,e=0;e<la;e++)if(!this.rows[e].isEmpty()){t=!1;break}return t},e.backSpace=function(){this.rows[this.currRow].backSpace()},e.clearToEndOfRow=function(){this.rows[this.currRow].clearToEndOfRow()},e.insertChar=function(t){this.rows[this.currRow].insertChar(t)},e.setPen=function(t){this.rows[this.currRow].setPenStyles(t)},e.moveCursor=function(t){this.rows[this.currRow].moveCursor(t)},e.setCursor=function(t){this.logger.log(2,"setCursor: "+t),this.rows[this.currRow].setCursor(t)},e.setPAC=function(t){this.logger.log(2,(function(){return"pacData = "+JSON.stringify(t)}));var e=t.row-1;if(this.nrRollUpRows&&e<this.nrRollUpRows-1&&(e=this.nrRollUpRows-1),this.nrRollUpRows&&this.currRow!==e){for(var r=0;r<la;r++)this.rows[r].clear();var i=this.currRow+1-this.nrRollUpRows,n=this.lastOutputScreen;if(n){var a=n.rows[i].cueStartTime,s=this.logger.time;if(null!==a&&null!==s&&a<s)for(var o=0;o<this.nrRollUpRows;o++)this.rows[e-this.nrRollUpRows+o+1].copy(n.rows[i+o])}}this.currRow=e;var l=this.rows[this.currRow];if(null!==t.indent){var u=t.indent,h=Math.max(u-1,0);l.setCursor(t.indent),t.color=l.chars[h].penState.foreground}var d={foreground:t.color,underline:t.underline,italics:t.italics,background:"black",flash:!1};this.setPen(d)},e.setBkgData=function(t){this.logger.log(2,(function(){return"bkgData = "+JSON.stringify(t)})),this.backSpace(),this.setPen(t),this.insertChar(32)},e.setRollUpRows=function(t){this.nrRollUpRows=t},e.rollUp=function(){var t=this;if(null!==this.nrRollUpRows){this.logger.log(1,(function(){return t.getDisplayText()}));var e=this.currRow+1-this.nrRollUpRows,r=this.rows.splice(e,1)[0];r.clear(),this.rows.splice(this.currRow,0,r),this.logger.log(2,"Rolling up")}else this.logger.log(3,"roll_up but nrRollUpRows not set yet")},e.getDisplayText=function(t){t=t||!1;for(var e=[],r="",i=-1,n=0;n<la;n++){var a=this.rows[n].getTextString();a&&(i=n+1,t?e.push("Row "+i+": '"+a+"'"):e.push(a.trim()))}return e.length>0&&(r=t?"["+e.join(" | ")+"]":e.join("\n")),r},e.getTextAndFormat=function(){return this.rows},t}(),Sa=function(){function t(t,e,r){this.chNr=void 0,this.outputFilter=void 0,this.mode=void 0,this.verbose=void 0,this.displayedMemory=void 0,this.nonDisplayedMemory=void 0,this.lastOutputScreen=void 0,this.currRollUpRow=void 0,this.writeScreen=void 0,this.cueStartTime=void 0,this.logger=void 0,this.chNr=t,this.outputFilter=e,this.mode=null,this.verbose=0,this.displayedMemory=new Ta(r),this.nonDisplayedMemory=new Ta(r),this.lastOutputScreen=new Ta(r),this.currRollUpRow=this.displayedMemory.rows[14],this.writeScreen=this.displayedMemory,this.mode=null,this.cueStartTime=null,this.logger=r}var e=t.prototype;return e.reset=function(){this.mode=null,this.displayedMemory.reset(),this.nonDisplayedMemory.reset(),this.lastOutputScreen.reset(),this.outputFilter.reset(),this.currRollUpRow=this.displayedMemory.rows[14],this.writeScreen=this.displayedMemory,this.mode=null,this.cueStartTime=null},e.getHandler=function(){return this.outputFilter},e.setHandler=function(t){this.outputFilter=t},e.setPAC=function(t){this.writeScreen.setPAC(t)},e.setBkgData=function(t){this.writeScreen.setBkgData(t)},e.setMode=function(t){t!==this.mode&&(this.mode=t,this.logger.log(2,(function(){return"MODE="+t})),"MODE_POP-ON"===this.mode?this.writeScreen=this.nonDisplayedMemory:(this.writeScreen=this.displayedMemory,this.writeScreen.reset()),"MODE_ROLL-UP"!==this.mode&&(this.displayedMemory.nrRollUpRows=null,this.nonDisplayedMemory.nrRollUpRows=null),this.mode=t)},e.insertChars=function(t){for(var e=this,r=0;r<t.length;r++)this.writeScreen.insertChar(t[r]);var i=this.writeScreen===this.displayedMemory?"DISP":"NON_DISP";this.logger.log(2,(function(){return i+": "+e.writeScreen.getDisplayText(!0)})),"MODE_PAINT-ON"!==this.mode&&"MODE_ROLL-UP"!==this.mode||(this.logger.log(1,(function(){return"DISPLAYED: "+e.displayedMemory.getDisplayText(!0)})),this.outputDataUpdate())},e.ccRCL=function(){this.logger.log(2,"RCL - Resume Caption Loading"),this.setMode("MODE_POP-ON")},e.ccBS=function(){this.logger.log(2,"BS - BackSpace"),"MODE_TEXT"!==this.mode&&(this.writeScreen.backSpace(),this.writeScreen===this.displayedMemory&&this.outputDataUpdate())},e.ccAOF=function(){},e.ccAON=function(){},e.ccDER=function(){this.logger.log(2,"DER- Delete to End of Row"),this.writeScreen.clearToEndOfRow(),this.outputDataUpdate()},e.ccRU=function(t){this.logger.log(2,"RU("+t+") - Roll Up"),this.writeScreen=this.displayedMemory,this.setMode("MODE_ROLL-UP"),this.writeScreen.setRollUpRows(t)},e.ccFON=function(){this.logger.log(2,"FON - Flash On"),this.writeScreen.setPen({flash:!0})},e.ccRDC=function(){this.logger.log(2,"RDC - Resume Direct Captioning"),this.setMode("MODE_PAINT-ON")},e.ccTR=function(){this.logger.log(2,"TR"),this.setMode("MODE_TEXT")},e.ccRTD=function(){this.logger.log(2,"RTD"),this.setMode("MODE_TEXT")},e.ccEDM=function(){this.logger.log(2,"EDM - Erase Displayed Memory"),this.displayedMemory.reset(),this.outputDataUpdate(!0)},e.ccCR=function(){this.logger.log(2,"CR - Carriage Return"),this.writeScreen.rollUp(),this.outputDataUpdate(!0)},e.ccENM=function(){this.logger.log(2,"ENM - Erase Non-displayed Memory"),this.nonDisplayedMemory.reset()},e.ccEOC=function(){var t=this;if(this.logger.log(2,"EOC - End Of Caption"),"MODE_POP-ON"===this.mode){var e=this.displayedMemory;this.displayedMemory=this.nonDisplayedMemory,this.nonDisplayedMemory=e,this.writeScreen=this.nonDisplayedMemory,this.logger.log(1,(function(){return"DISP: "+t.displayedMemory.getDisplayText()}))}this.outputDataUpdate(!0)},e.ccTO=function(t){this.logger.log(2,"TO("+t+") - Tab Offset"),this.writeScreen.moveCursor(t)},e.ccMIDROW=function(t){var e={flash:!1};if(e.underline=t%2==1,e.italics=t>=46,e.italics)e.foreground="white";else{var r=Math.floor(t/2)-16;e.foreground=["white","green","blue","cyan","red","yellow","magenta"][r]}this.logger.log(2,"MIDROW: "+JSON.stringify(e)),this.writeScreen.setPen(e)},e.outputDataUpdate=function(t){void 0===t&&(t=!1);var e=this.logger.time;null!==e&&this.outputFilter&&(null!==this.cueStartTime||this.displayedMemory.isEmpty()?this.displayedMemory.equals(this.lastOutputScreen)||(this.outputFilter.newCue(this.cueStartTime,e,this.lastOutputScreen),t&&this.outputFilter.dispatchCue&&this.outputFilter.dispatchCue(),this.cueStartTime=this.displayedMemory.isEmpty()?null:e):this.cueStartTime=e,this.lastOutputScreen.copy(this.displayedMemory))},e.cueSplitAtTime=function(t){this.outputFilter&&(this.displayedMemory.isEmpty()||(this.outputFilter.newCue&&this.outputFilter.newCue(this.cueStartTime,t,this.displayedMemory),this.cueStartTime=t))},t}(),La=function(){function t(t,e,r){this.channels=void 0,this.currentChannel=0,this.cmdHistory={a:null,b:null},this.logger=void 0;var i=this.logger=new va;this.channels=[null,new Sa(t,e,i),new Sa(t+1,r,i)]}var e=t.prototype;return e.getHandler=function(t){return this.channels[t].getHandler()},e.setHandler=function(t,e){this.channels[t].setHandler(e)},e.addData=function(t,e){var r=this;this.logger.time=t;for(var i=function(t){var i=127&e[t],n=127&e[t+1],a=!1,s=null;if(0===i&&0===n)return 0;r.logger.log(3,(function(){return"["+ma([e[t],e[t+1]])+"] -> ("+ma([i,n])+")"}));var o=r.cmdHistory;if(i>=16&&i<=31){if(function(t,e,r){return r.a===t&&r.b===e}(i,n,o))return Aa(null,null,o),r.logger.log(3,(function(){return"Repeated command ("+ma([i,n])+") is dropped"})),0;Aa(i,n,r.cmdHistory),(a=r.parseCmd(i,n))||(a=r.parseMidrow(i,n)),a||(a=r.parsePAC(i,n)),a||(a=r.parseBackgroundAttributes(i,n))}else Aa(null,null,o);if(!a&&(s=r.parseChars(i,n))){var l=r.currentChannel;l&&l>0?r.channels[l].insertChars(s):r.logger.log(2,"No channel found yet. TEXT-MODE?")}a||s||r.logger.log(2,(function(){return"Couldn't parse cleaned data "+ma([i,n])+" orig: "+ma([e[t],e[t+1]])}))},n=0;n<e.length;n+=2)i(n)},e.parseCmd=function(t,e){if(!((20===t||28===t||21===t||29===t)&&e>=32&&e<=47||(23===t||31===t)&&e>=33&&e<=35))return!1;var r=20===t||21===t||23===t?1:2,i=this.channels[r];return 20===t||21===t||28===t||29===t?32===e?i.ccRCL():33===e?i.ccBS():34===e?i.ccAOF():35===e?i.ccAON():36===e?i.ccDER():37===e?i.ccRU(2):38===e?i.ccRU(3):39===e?i.ccRU(4):40===e?i.ccFON():41===e?i.ccRDC():42===e?i.ccTR():43===e?i.ccRTD():44===e?i.ccEDM():45===e?i.ccCR():46===e?i.ccENM():47===e&&i.ccEOC():i.ccTO(e-32),this.currentChannel=r,!0},e.parseMidrow=function(t,e){var r=0;if((17===t||25===t)&&e>=32&&e<=47){if((r=17===t?1:2)!==this.currentChannel)return this.logger.log(0,"Mismatch channel in midrow parsing"),!1;var i=this.channels[r];return!!i&&(i.ccMIDROW(e),this.logger.log(3,(function(){return"MIDROW ("+ma([t,e])+")"})),!0)}return!1},e.parsePAC=function(t,e){var r;if(!((t>=17&&t<=23||t>=25&&t<=31)&&e>=64&&e<=127||(16===t||24===t)&&e>=64&&e<=95))return!1;var i=t<=23?1:2;r=e>=64&&e<=95?1===i?ha[t]:ca[t]:1===i?da[t]:fa[t];var n=this.channels[i];return!!n&&(n.setPAC(this.interpretPAC(r,e)),this.currentChannel=i,!0)},e.interpretPAC=function(t,e){var r,i={color:null,italics:!1,indent:null,underline:!1,row:t};return r=e>95?e-96:e-64,i.underline=1==(1&r),r<=13?i.color=["white","green","blue","cyan","red","yellow","magenta","white"][Math.floor(r/2)]:r<=15?(i.italics=!0,i.color="white"):i.indent=4*Math.floor((r-16)/2),i},e.parseChars=function(t,e){var r,i,n=null,a=null;return t>=25?(r=2,a=t-8):(r=1,a=t),a>=17&&a<=19?(i=17===a?e+80:18===a?e+112:e+144,this.logger.log(2,(function(){return"Special char '"+oa(i)+"' in channel "+r})),n=[i]):t>=32&&t<=127&&(n=0===e?[t]:[t,e]),n&&this.logger.log(3,(function(){return"Char codes =  "+ma(n).join(",")})),n},e.parseBackgroundAttributes=function(t,e){var r;if(!((16===t||24===t)&&e>=32&&e<=47||(23===t||31===t)&&e>=45&&e<=47))return!1;var i={};16===t||24===t?(r=Math.floor((e-32)/2),i.background=ga[r],e%2==1&&(i.background=i.background+"_semi")):45===e?i.background="transparent":(i.foreground="black",47===e&&(i.underline=!0));var n=t<=23?1:2;return this.channels[n].setBkgData(i),!0},e.reset=function(){for(var t=0;t<Object.keys(this.channels).length;t++){var e=this.channels[t];e&&e.reset()}Aa(null,null,this.cmdHistory)},e.cueSplitAtTime=function(t){for(var e=0;e<this.channels.length;e++){var r=this.channels[e];r&&r.cueSplitAtTime(t)}},t}();function Aa(t,e,r){r.a=t,r.b=e}var Ra=function(){function t(t,e){this.timelineController=void 0,this.cueRanges=[],this.trackName=void 0,this.startTime=null,this.endTime=null,this.screen=null,this.timelineController=t,this.trackName=e}var e=t.prototype;return e.dispatchCue=function(){null!==this.startTime&&(this.timelineController.addCues(this.trackName,this.startTime,this.endTime,this.screen,this.cueRanges),this.startTime=null)},e.newCue=function(t,e,r){(null===this.startTime||this.startTime>t)&&(this.startTime=t),this.endTime=e,this.screen=r,this.timelineController.createCaptionsTrack(this.trackName)},e.reset=function(){this.cueRanges=[],this.startTime=null},t}(),ba=function(){if(null!=j&&j.VTTCue)return self.VTTCue;var t=["","lr","rl"],e=["start","middle","end","left","right"];function r(t,e){if("string"!=typeof e)return!1;if(!Array.isArray(t))return!1;var r=e.toLowerCase();return!!~t.indexOf(r)&&r}function i(t){return r(e,t)}function n(t){for(var e=arguments.length,r=new Array(e>1?e-1:0),i=1;i<e;i++)r[i-1]=arguments[i];for(var n=1;n<arguments.length;n++){var a=arguments[n];for(var s in a)t[s]=a[s]}return t}function a(e,a,s){var o=this,l={enumerable:!0};o.hasBeenReset=!1;var u="",h=!1,d=e,c=a,f=s,g=null,v="",m=!0,p="auto",y="start",E=50,T="middle",S=50,L="middle";Object.defineProperty(o,"id",n({},l,{get:function(){return u},set:function(t){u=""+t}})),Object.defineProperty(o,"pauseOnExit",n({},l,{get:function(){return h},set:function(t){h=!!t}})),Object.defineProperty(o,"startTime",n({},l,{get:function(){return d},set:function(t){if("number"!=typeof t)throw new TypeError("Start time must be set to a number.");d=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"endTime",n({},l,{get:function(){return c},set:function(t){if("number"!=typeof t)throw new TypeError("End time must be set to a number.");c=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"text",n({},l,{get:function(){return f},set:function(t){f=""+t,this.hasBeenReset=!0}})),Object.defineProperty(o,"region",n({},l,{get:function(){return g},set:function(t){g=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"vertical",n({},l,{get:function(){return v},set:function(e){var i=function(e){return r(t,e)}(e);if(!1===i)throw new SyntaxError("An invalid or illegal string was specified.");v=i,this.hasBeenReset=!0}})),Object.defineProperty(o,"snapToLines",n({},l,{get:function(){return m},set:function(t){m=!!t,this.hasBeenReset=!0}})),Object.defineProperty(o,"line",n({},l,{get:function(){return p},set:function(t){if("number"!=typeof t&&"auto"!==t)throw new SyntaxError("An invalid number or illegal string was specified.");p=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"lineAlign",n({},l,{get:function(){return y},set:function(t){var e=i(t);if(!e)throw new SyntaxError("An invalid or illegal string was specified.");y=e,this.hasBeenReset=!0}})),Object.defineProperty(o,"position",n({},l,{get:function(){return E},set:function(t){if(t<0||t>100)throw new Error("Position must be between 0 and 100.");E=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"positionAlign",n({},l,{get:function(){return T},set:function(t){var e=i(t);if(!e)throw new SyntaxError("An invalid or illegal string was specified.");T=e,this.hasBeenReset=!0}})),Object.defineProperty(o,"size",n({},l,{get:function(){return S},set:function(t){if(t<0||t>100)throw new Error("Size must be between 0 and 100.");S=t,this.hasBeenReset=!0}})),Object.defineProperty(o,"align",n({},l,{get:function(){return L},set:function(t){var e=i(t);if(!e)throw new SyntaxError("An invalid or illegal string was specified.");L=e,this.hasBeenReset=!0}})),o.displayState=void 0}return a.prototype.getCueAsHTML=function(){return self.WebVTT.convertCueToDOMTree(self,this.text)},a}(),ka=function(){function t(){}return t.prototype.decode=function(t,e){if(!t)return"";if("string"!=typeof t)throw new Error("Error - expected string data.");return decodeURIComponent(encodeURIComponent(t))},t}();function Da(t){function e(t,e,r,i){return 3600*(0|t)+60*(0|e)+(0|r)+parseFloat(i||0)}var r=t.match(/^(?:(\d+):)?(\d{2}):(\d{2})(\.\d+)?/);return r?parseFloat(r[2])>59?e(r[2],r[3],0,r[4]):e(r[1],r[2],r[3],r[4]):null}var Ia=function(){function t(){this.values=Object.create(null)}var e=t.prototype;return e.set=function(t,e){this.get(t)||""===e||(this.values[t]=e)},e.get=function(t,e,r){return r?this.has(t)?this.values[t]:e[r]:this.has(t)?this.values[t]:e},e.has=function(t){return t in this.values},e.alt=function(t,e,r){for(var i=0;i<r.length;++i)if(e===r[i]){this.set(t,e);break}},e.integer=function(t,e){/^-?\d+$/.test(e)&&this.set(t,parseInt(e,10))},e.percent=function(t,e){if(/^([\d]{1,3})(\.[\d]*)?%$/.test(e)){var r=parseFloat(e);if(r>=0&&r<=100)return this.set(t,r),!0}return!1},t}();function wa(t,e,r,i){var n=i?t.split(i):[t];for(var a in n)if("string"==typeof n[a]){var s=n[a].split(r);2===s.length&&e(s[0],s[1])}}var Ca=new ba(0,0,""),_a="middle"===Ca.align?"middle":"center";function xa(t,e,r){var i=t;function n(){var e=Da(t);if(null===e)throw new Error("Malformed timestamp: "+i);return t=t.replace(/^[^\sa-zA-Z-]+/,""),e}function a(){t=t.replace(/^\s+/,"")}if(a(),e.startTime=n(),a(),"--\x3e"!==t.slice(0,3))throw new Error("Malformed time stamp (time stamps must be separated by '--\x3e'): "+i);t=t.slice(3),a(),e.endTime=n(),a(),function(t,e){var i=new Ia;wa(t,(function(t,e){var n;switch(t){case"region":for(var a=r.length-1;a>=0;a--)if(r[a].id===e){i.set(t,r[a].region);break}break;case"vertical":i.alt(t,e,["rl","lr"]);break;case"line":n=e.split(","),i.integer(t,n[0]),i.percent(t,n[0])&&i.set("snapToLines",!1),i.alt(t,n[0],["auto"]),2===n.length&&i.alt("lineAlign",n[1],["start",_a,"end"]);break;case"position":n=e.split(","),i.percent(t,n[0]),2===n.length&&i.alt("positionAlign",n[1],["start",_a,"end","line-left","line-right","auto"]);break;case"size":i.percent(t,e);break;case"align":i.alt(t,e,["start",_a,"end","left","right"])}}),/:/,/\s/),e.region=i.get("region",null),e.vertical=i.get("vertical","");var n=i.get("line","auto");"auto"===n&&-1===Ca.line&&(n=-1),e.line=n,e.lineAlign=i.get("lineAlign","start"),e.snapToLines=i.get("snapToLines",!0),e.size=i.get("size",100),e.align=i.get("align",_a);var a=i.get("position","auto");"auto"===a&&50===Ca.position&&(a="start"===e.align||"left"===e.align?0:"end"===e.align||"right"===e.align?100:50),e.position=a}(t,e)}function Pa(t){return t.replace(/<br(?: \/)?>/gi,"\n")}var Fa=function(){function t(){this.state="INITIAL",this.buffer="",this.decoder=new ka,this.regionList=[],this.cue=null,this.oncue=void 0,this.onparsingerror=void 0,this.onflush=void 0}var e=t.prototype;return e.parse=function(t){var e=this;function r(){var t=e.buffer,r=0;for(t=Pa(t);r<t.length&&"\r"!==t[r]&&"\n"!==t[r];)++r;var i=t.slice(0,r);return"\r"===t[r]&&++r,"\n"===t[r]&&++r,e.buffer=t.slice(r),i}t&&(e.buffer+=e.decoder.decode(t,{stream:!0}));try{var i="";if("INITIAL"===e.state){if(!/\r\n|\n/.test(e.buffer))return this;var n=(i=r()).match(/^(ï»¿)?WEBVTT([ \t].*)?$/);if(null==n||!n[0])throw new Error("Malformed WebVTT signature.");e.state="HEADER"}for(var a=!1;e.buffer;){if(!/\r\n|\n/.test(e.buffer))return this;switch(a?a=!1:i=r(),e.state){case"HEADER":/:/.test(i)?wa(i,(function(t,e){}),/:/):i||(e.state="ID");continue;case"NOTE":i||(e.state="ID");continue;case"ID":if(/^NOTE($|[ \t])/.test(i)){e.state="NOTE";break}if(!i)continue;if(e.cue=new ba(0,0,""),e.state="CUE",-1===i.indexOf("--\x3e")){e.cue.id=i;continue}case"CUE":if(!e.cue){e.state="BADCUE";continue}try{xa(i,e.cue,e.regionList)}catch(t){e.cue=null,e.state="BADCUE";continue}e.state="CUETEXT";continue;case"CUETEXT":var s=-1!==i.indexOf("--\x3e");if(!i||s&&(a=!0)){e.oncue&&e.cue&&e.oncue(e.cue),e.cue=null,e.state="ID";continue}if(null===e.cue)continue;e.cue.text&&(e.cue.text+="\n"),e.cue.text+=i;continue;case"BADCUE":i||(e.state="ID")}}}catch(t){"CUETEXT"===e.state&&e.cue&&e.oncue&&e.oncue(e.cue),e.cue=null,e.state="INITIAL"===e.state?"BADWEBVTT":"BADCUE"}return this},e.flush=function(){var t=this;try{if((t.cue||"HEADER"===t.state)&&(t.buffer+="\n\n",t.parse()),"INITIAL"===t.state||"BADWEBVTT"===t.state)throw new Error("Malformed WebVTT signature.")}catch(e){t.onparsingerror&&t.onparsingerror(e)}return t.onflush&&t.onflush(),this},t}(),Ma=/\r\n|\n\r|\n|\r/g,Oa=function(t,e,r){return void 0===r&&(r=0),t.slice(r,r+e.length)===e},Na=function(t){for(var e=5381,r=t.length;r;)e=33*e^t.charCodeAt(--r);return(e>>>0).toString()};function Ua(t,e,r){return Na(t.toString())+Na(e.toString())+Na(r)}function Ba(t,e,r,i,n,a,s){var o,l,u,h=new Fa,d=Rt(new Uint8Array(t)).trim().replace(Ma,"\n").split("\n"),c=[],f=e?(o=e.baseTime,void 0===(l=e.timescale)&&(l=1),Rn(o,An,1/l)):0,g="00:00.000",v=0,m=0,p=!0;h.oncue=function(t){var a=r[i],s=r.ccOffset,o=(v-f)/9e4;if(null!=a&&a.new&&(void 0!==m?s=r.ccOffset=a.start:function(t,e,r){var i=t[e],n=t[i.prevCC];if(!n||!n.new&&i.new)return t.ccOffset=t.presentationOffset=i.start,void(i.new=!1);for(;null!=(a=n)&&a.new;){var a;t.ccOffset+=i.start-n.start,i.new=!1,n=t[(i=n).prevCC]}t.presentationOffset=r}(r,i,o)),o){if(!e)return void(u=new Error("Missing initPTS for VTT MPEGTS"));s=o-r.presentationOffset}var l=t.endTime-t.startTime,h=wn(9e4*(t.startTime+s-m),9e4*n)/9e4;t.startTime=Math.max(h,0),t.endTime=Math.max(h+l,0);var d=t.text.trim();t.text=decodeURIComponent(encodeURIComponent(d)),t.id||(t.id=Ua(t.startTime,t.endTime,d)),t.endTime>0&&c.push(t)},h.onparsingerror=function(t){u=t},h.onflush=function(){u?s(u):a(c)},d.forEach((function(t){if(p){if(Oa(t,"X-TIMESTAMP-MAP=")){p=!1,t.slice(16).split(",").forEach((function(t){Oa(t,"LOCAL:")?g=t.slice(6):Oa(t,"MPEGTS:")&&(v=parseInt(t.slice(7)))}));try{m=function(t){var e=parseInt(t.slice(-3)),r=parseInt(t.slice(-6,-4)),i=parseInt(t.slice(-9,-7)),n=t.length>9?parseInt(t.substring(0,t.indexOf(":"))):0;if(!(y(e)&&y(r)&&y(i)&&y(n)))throw Error("Malformed X-TIMESTAMP-MAP: Local:"+t);return e+=1e3*r,(e+=6e4*i)+36e5*n}(g)/1e3}catch(t){u=t}return}""===t&&(p=!1)}h.parse(t+"\n")})),h.flush()}var Ga="stpp.ttml.im1t",Ka=/^(\d{2,}):(\d{2}):(\d{2}):(\d{2})\.?(\d+)?$/,Ha=/^(\d*(?:\.\d*)?)(h|m|s|ms|f|t)$/,Va={left:"start",center:"center",right:"end",start:"start",end:"end"};function Ya(t,e,r,i){var n=Ot(new Uint8Array(t),["mdat"]);if(0!==n.length){var a,s,l,u,h=n.map((function(t){return Rt(t)})),d=(a=e.baseTime,s=1,void 0===(l=e.timescale)&&(l=1),void 0===u&&(u=!1),Rn(a,s,1/l,u));try{h.forEach((function(t){return r(function(t,e){var r=(new DOMParser).parseFromString(t,"text/xml"),i=r.getElementsByTagName("tt")[0];if(!i)throw new Error("Invalid ttml");var n={frameRate:30,subFrameRate:1,frameRateMultiplier:0,tickRate:0},a=Object.keys(n).reduce((function(t,e){return t[e]=i.getAttribute("ttp:"+e)||n[e],t}),{}),s="preserve"!==i.getAttribute("xml:space"),l=ja(Wa(i,"styling","style")),u=ja(Wa(i,"layout","region")),h=Wa(i,"body","[begin]");return[].map.call(h,(function(t){var r=qa(t,s);if(!r||!t.hasAttribute("begin"))return null;var i=Qa(t.getAttribute("begin"),a),n=Qa(t.getAttribute("dur"),a),h=Qa(t.getAttribute("end"),a);if(null===i)throw za(t);if(null===h){if(null===n)throw za(t);h=i+n}var d=new ba(i-e,h-e,r);d.id=Ua(d.startTime,d.endTime,d.text);var c=function(t,e,r){var i="http://www.w3.org/ns/ttml#styling",n=null,a=["displayAlign","textAlign","color","backgroundColor","fontSize","fontFamily"],s=null!=t&&t.hasAttribute("style")?t.getAttribute("style"):null;return s&&r.hasOwnProperty(s)&&(n=r[s]),a.reduce((function(r,a){var s=Xa(e,i,a)||Xa(t,i,a)||Xa(n,i,a);return s&&(r[a]=s),r}),{})}(u[t.getAttribute("region")],l[t.getAttribute("style")],l),f=c.textAlign;if(f){var g=Va[f];g&&(d.lineAlign=g),d.align=f}return o(d,c),d})).filter((function(t){return null!==t}))}(t,d))}))}catch(t){i(t)}}else i(new Error("Could not parse IMSC1 mdat"))}function Wa(t,e,r){var i=t.getElementsByTagName(e)[0];return i?[].slice.call(i.querySelectorAll(r)):[]}function ja(t){return t.reduce((function(t,e){var r=e.getAttribute("xml:id");return r&&(t[r]=e),t}),{})}function qa(t,e){return[].slice.call(t.childNodes).reduce((function(t,r,i){var n;return"br"===r.nodeName&&i?t+"\n":null!=(n=r.childNodes)&&n.length?qa(r,e):e?t+r.textContent.trim().replace(/\s+/g," "):t+r.textContent}),"")}function Xa(t,e,r){return t&&t.hasAttributeNS(e,r)?t.getAttributeNS(e,r):null}function za(t){return new Error("Could not parse ttml timestamp "+t)}function Qa(t,e){if(!t)return null;var r=Da(t);return null===r&&(Ka.test(t)?r=function(t,e){var r=Ka.exec(t),i=(0|r[4])+(0|r[5])/e.subFrameRate;return 3600*(0|r[1])+60*(0|r[2])+(0|r[3])+i/e.frameRate}(t,e):Ha.test(t)&&(r=function(t,e){var r=Ha.exec(t),i=Number(r[1]);switch(r[2]){case"h":return 3600*i;case"m":return 60*i;case"ms":return 1e3*i;case"f":return i/e.frameRate;case"t":return i/e.tickRate}return i}(t,e))),r}var Ja=function(){function t(t){this.hls=void 0,this.media=null,this.config=void 0,this.enabled=!0,this.Cues=void 0,this.textTracks=[],this.tracks=[],this.initPTS=[],this.unparsedVttFrags=[],this.captionsTracks={},this.nonNativeCaptionsTracks={},this.cea608Parser1=void 0,this.cea608Parser2=void 0,this.lastCc=-1,this.lastSn=-1,this.lastPartIndex=-1,this.prevCC=-1,this.vttCCs={ccOffset:0,presentationOffset:0,0:{start:0,prevCC:-1,new:!0}},this.captionsProperties=void 0,this.hls=t,this.config=t.config,this.Cues=t.config.cueHandler,this.captionsProperties={textTrack1:{label:this.config.captionsTextTrack1Label,languageCode:this.config.captionsTextTrack1LanguageCode},textTrack2:{label:this.config.captionsTextTrack2Label,languageCode:this.config.captionsTextTrack2LanguageCode},textTrack3:{label:this.config.captionsTextTrack3Label,languageCode:this.config.captionsTextTrack3LanguageCode},textTrack4:{label:this.config.captionsTextTrack4Label,languageCode:this.config.captionsTextTrack4LanguageCode}},t.on(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.on(S.SUBTITLE_TRACKS_UPDATED,this.onSubtitleTracksUpdated,this),t.on(S.FRAG_LOADING,this.onFragLoading,this),t.on(S.FRAG_LOADED,this.onFragLoaded,this),t.on(S.FRAG_PARSING_USERDATA,this.onFragParsingUserdata,this),t.on(S.FRAG_DECRYPTED,this.onFragDecrypted,this),t.on(S.INIT_PTS_FOUND,this.onInitPtsFound,this),t.on(S.SUBTITLE_TRACKS_CLEARED,this.onSubtitleTracksCleared,this),t.on(S.BUFFER_FLUSHING,this.onBufferFlushing,this)}var e=t.prototype;return e.destroy=function(){var t=this.hls;t.off(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.off(S.SUBTITLE_TRACKS_UPDATED,this.onSubtitleTracksUpdated,this),t.off(S.FRAG_LOADING,this.onFragLoading,this),t.off(S.FRAG_LOADED,this.onFragLoaded,this),t.off(S.FRAG_PARSING_USERDATA,this.onFragParsingUserdata,this),t.off(S.FRAG_DECRYPTED,this.onFragDecrypted,this),t.off(S.INIT_PTS_FOUND,this.onInitPtsFound,this),t.off(S.SUBTITLE_TRACKS_CLEARED,this.onSubtitleTracksCleared,this),t.off(S.BUFFER_FLUSHING,this.onBufferFlushing,this),this.hls=this.config=null,this.cea608Parser1=this.cea608Parser2=void 0},e.initCea608Parsers=function(){if(this.config.enableCEA708Captions&&(!this.cea608Parser1||!this.cea608Parser2)){var t=new Ra(this,"textTrack1"),e=new Ra(this,"textTrack2"),r=new Ra(this,"textTrack3"),i=new Ra(this,"textTrack4");this.cea608Parser1=new La(1,t,e),this.cea608Parser2=new La(3,r,i)}},e.addCues=function(t,e,r,i,n){for(var a,s,o,l,u=!1,h=n.length;h--;){var d=n[h],c=(a=d[0],s=d[1],o=e,l=r,Math.min(s,l)-Math.max(a,o));if(c>=0&&(d[0]=Math.min(d[0],e),d[1]=Math.max(d[1],r),u=!0,c/(r-e)>.5))return}if(u||n.push([e,r]),this.config.renderTextTracksNatively){var f=this.captionsTracks[t];this.Cues.newCue(f,e,r,i)}else{var g=this.Cues.newCue(null,e,r,i);this.hls.trigger(S.CUES_PARSED,{type:"captions",cues:g,track:t})}},e.onInitPtsFound=function(t,e){var r=this,i=e.frag,n=e.id,a=e.initPTS,s=e.timescale,o=this.unparsedVttFrags;"main"===n&&(this.initPTS[i.cc]={baseTime:a,timescale:s}),o.length&&(this.unparsedVttFrags=[],o.forEach((function(t){r.onFragLoaded(S.FRAG_LOADED,t)})))},e.getExistingTrack=function(t,e){var r=this.media;if(r)for(var i=0;i<r.textTracks.length;i++){var n=r.textTracks[i];if(Za(n,{name:t,lang:e,attrs:{}}))return n}return null},e.createCaptionsTrack=function(t){this.config.renderTextTracksNatively?this.createNativeTrack(t):this.createNonNativeTrack(t)},e.createNativeTrack=function(t){if(!this.captionsTracks[t]){var e=this.captionsProperties,r=this.captionsTracks,i=this.media,n=e[t],a=n.label,s=n.languageCode,o=this.getExistingTrack(a,s);if(o)r[t]=o,He(r[t]),Ge(r[t],i);else{var l=this.createTextTrack("captions",a,s);l&&(l[t]=!0,r[t]=l)}}},e.createNonNativeTrack=function(t){if(!this.nonNativeCaptionsTracks[t]){var e=this.captionsProperties[t];if(e){var r={_id:t,label:e.label,kind:"captions",default:!!e.media&&!!e.media.default,closedCaptions:e.media};this.nonNativeCaptionsTracks[t]=r,this.hls.trigger(S.NON_NATIVE_TEXT_TRACKS_FOUND,{tracks:[r]})}}},e.createTextTrack=function(t,e,r){var i=this.media;if(i)return i.addTextTrack(t,e,r)},e.onMediaAttaching=function(t,e){this.media=e.media,this._cleanTracks()},e.onMediaDetaching=function(){var t=this.captionsTracks;Object.keys(t).forEach((function(e){He(t[e]),delete t[e]})),this.nonNativeCaptionsTracks={}},e.onManifestLoading=function(){this.lastCc=-1,this.lastSn=-1,this.lastPartIndex=-1,this.prevCC=-1,this.vttCCs={ccOffset:0,presentationOffset:0,0:{start:0,prevCC:-1,new:!0}},this._cleanTracks(),this.tracks=[],this.captionsTracks={},this.nonNativeCaptionsTracks={},this.textTracks=[],this.unparsedVttFrags=[],this.initPTS=[],this.cea608Parser1&&this.cea608Parser2&&(this.cea608Parser1.reset(),this.cea608Parser2.reset())},e._cleanTracks=function(){var t=this.media;if(t){var e=t.textTracks;if(e)for(var r=0;r<e.length;r++)He(e[r])}},e.onSubtitleTracksUpdated=function(t,e){var r=this,i=e.subtitleTracks||[],n=i.some((function(t){return t.textCodec===Ga}));if(this.config.enableWebVTT||n&&this.config.enableIMSC1){if(Xn(this.tracks,i))return void(this.tracks=i);if(this.textTracks=[],this.tracks=i,this.config.renderTextTracksNatively){var a=this.media,s=a?Ye(a.textTracks):null;if(this.tracks.forEach((function(t,e){var i;if(s){for(var n=null,a=0;a<s.length;a++)if(s[a]&&Za(s[a],t)){n=s[a],s[a]=null;break}n&&(i=n)}if(i)He(i);else{var o=$a(t);(i=r.createTextTrack(o,t.name,t.lang))&&(i.mode="disabled")}i&&r.textTracks.push(i)})),null!=s&&s.length){var o=s.filter((function(t){return null!==t})).map((function(t){return t.label}));o.length&&w.warn("Media element contains unused subtitle tracks: "+o.join(", ")+". Replace media element for each source to clear TextTracks and captions menu.")}}else if(this.tracks.length){var l=this.tracks.map((function(t){return{label:t.name,kind:t.type.toLowerCase(),default:t.default,subtitleTrack:t}}));this.hls.trigger(S.NON_NATIVE_TEXT_TRACKS_FOUND,{tracks:l})}}},e.onManifestLoaded=function(t,e){var r=this;this.config.enableCEA708Captions&&e.captions&&e.captions.forEach((function(t){var e=/(?:CC|SERVICE)([1-4])/.exec(t.instreamId);if(e){var i="textTrack"+e[1],n=r.captionsProperties[i];n&&(n.label=t.name,t.lang&&(n.languageCode=t.lang),n.media=t)}}))},e.closedCaptionsForLevel=function(t){var e=this.hls.levels[t.level];return null==e?void 0:e.attrs["CLOSED-CAPTIONS"]},e.onFragLoading=function(t,e){if(this.enabled&&e.frag.type===Fe){var r,i,n=this.cea608Parser1,a=this.cea608Parser2,s=this.lastSn,o=e.frag,l=o.cc,u=o.sn,h=null!=(r=null==(i=e.part)?void 0:i.index)?r:-1;n&&a&&(u!==s+1||u===s&&h!==this.lastPartIndex+1||l!==this.lastCc)&&(n.reset(),a.reset()),this.lastCc=l,this.lastSn=u,this.lastPartIndex=h}},e.onFragLoaded=function(t,e){var r=e.frag,i=e.payload;if(r.type===Oe)if(i.byteLength){var n=r.decryptdata,a="stats"in e;if(null==n||!n.encrypted||a){var s=this.tracks[r.level],o=this.vttCCs;o[r.cc]||(o[r.cc]={start:r.start,prevCC:this.prevCC,new:!0},this.prevCC=r.cc),s&&s.textCodec===Ga?this._parseIMSC1(r,i):this._parseVTTs(e)}}else this.hls.trigger(S.SUBTITLE_FRAG_PROCESSED,{success:!1,frag:r,error:new Error("Empty subtitle payload")})},e._parseIMSC1=function(t,e){var r=this,i=this.hls;Ya(e,this.initPTS[t.cc],(function(e){r._appendCues(e,t.level),i.trigger(S.SUBTITLE_FRAG_PROCESSED,{success:!0,frag:t})}),(function(e){w.log("Failed to parse IMSC1: "+e),i.trigger(S.SUBTITLE_FRAG_PROCESSED,{success:!1,frag:t,error:e})}))},e._parseVTTs=function(t){var e,r=this,i=t.frag,n=t.payload,a=this.initPTS,s=this.unparsedVttFrags,o=a.length-1;if(a[i.cc]||-1!==o){var l=this.hls;Ba(null!=(e=i.initSegment)&&e.data?Wt(i.initSegment.data,new Uint8Array(n)):n,this.initPTS[i.cc],this.vttCCs,i.cc,i.start,(function(t){r._appendCues(t,i.level),l.trigger(S.SUBTITLE_FRAG_PROCESSED,{success:!0,frag:i})}),(function(e){var a="Missing initPTS for VTT MPEGTS"===e.message;a?s.push(t):r._fallbackToIMSC1(i,n),w.log("Failed to parse VTT cue: "+e),a&&o>i.cc||l.trigger(S.SUBTITLE_FRAG_PROCESSED,{success:!1,frag:i,error:e})}))}else s.push(t)},e._fallbackToIMSC1=function(t,e){var r=this,i=this.tracks[t.level];i.textCodec||Ya(e,this.initPTS[t.cc],(function(){i.textCodec=Ga,r._parseIMSC1(t,e)}),(function(){i.textCodec="wvtt"}))},e._appendCues=function(t,e){var r=this.hls;if(this.config.renderTextTracksNatively){var i=this.textTracks[e];if(!i||"disabled"===i.mode)return;t.forEach((function(t){return Ke(i,t)}))}else{var n=this.tracks[e];if(!n)return;var a=n.default?"default":"subtitles"+e;r.trigger(S.CUES_PARSED,{type:"subtitles",cues:t,track:a})}},e.onFragDecrypted=function(t,e){e.frag.type===Oe&&this.onFragLoaded(S.FRAG_LOADED,e)},e.onSubtitleTracksCleared=function(){this.tracks=[],this.captionsTracks={}},e.onFragParsingUserdata=function(t,e){this.initCea608Parsers();var r=this.cea608Parser1,i=this.cea608Parser2;if(this.enabled&&r&&i){var n=e.frag,a=e.samples;if(n.type!==Fe||"NONE"!==this.closedCaptionsForLevel(n))for(var s=0;s<a.length;s++){var o=a[s].bytes;if(o){var l=this.extractCea608Data(o);r.addData(a[s].pts,l[0]),i.addData(a[s].pts,l[1])}}}},e.onBufferFlushing=function(t,e){var r=e.startOffset,i=e.endOffset,n=e.endOffsetSubtitles,a=e.type,s=this.media;if(s&&!(s.currentTime<i)){if(!a||"video"===a){var o=this.captionsTracks;Object.keys(o).forEach((function(t){return Ve(o[t],r,i)}))}if(this.config.renderTextTracksNatively&&0===r&&void 0!==n){var l=this.textTracks;Object.keys(l).forEach((function(t){return Ve(l[t],r,n)}))}}},e.extractCea608Data=function(t){for(var e=[[],[]],r=31&t[0],i=2,n=0;n<r;n++){var a=t[i++],s=127&t[i++],o=127&t[i++];if((0!==s||0!==o)&&0!=(4&a)){var l=3&a;0!==l&&1!==l||(e[l].push(s),e[l].push(o))}}return e},t}();function $a(t){return t.characteristics&&/transcribes-spoken-dialog/gi.test(t.characteristics)&&/describes-music-and-sound/gi.test(t.characteristics)?"captions":"subtitles"}function Za(t,e){return!!t&&t.kind===$a(e)&&Qn(e,t)}var ts=function(){function t(t){this.hls=void 0,this.autoLevelCapping=void 0,this.firstLevel=void 0,this.media=void 0,this.restrictedLevels=void 0,this.timer=void 0,this.clientRect=void 0,this.streamController=void 0,this.hls=t,this.autoLevelCapping=Number.POSITIVE_INFINITY,this.firstLevel=-1,this.media=null,this.restrictedLevels=[],this.timer=void 0,this.clientRect=null,this.registerListeners()}var e=t.prototype;return e.setStreamController=function(t){this.streamController=t},e.destroy=function(){this.hls&&this.unregisterListener(),this.timer&&this.stopCapping(),this.media=null,this.clientRect=null,this.hls=this.streamController=null},e.registerListeners=function(){var t=this.hls;t.on(S.FPS_DROP_LEVEL_CAPPING,this.onFpsDropLevelCapping,this),t.on(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.on(S.BUFFER_CODECS,this.onBufferCodecs,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this)},e.unregisterListener=function(){var t=this.hls;t.off(S.FPS_DROP_LEVEL_CAPPING,this.onFpsDropLevelCapping,this),t.off(S.MEDIA_ATTACHING,this.onMediaAttaching,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.off(S.BUFFER_CODECS,this.onBufferCodecs,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this)},e.onFpsDropLevelCapping=function(t,e){var r=this.hls.levels[e.droppedLevel];this.isLevelAllowed(r)&&this.restrictedLevels.push({bitrate:r.bitrate,height:r.height,width:r.width})},e.onMediaAttaching=function(t,e){this.media=e.media instanceof HTMLVideoElement?e.media:null,this.clientRect=null,this.timer&&this.hls.levels.length&&this.detectPlayerSize()},e.onManifestParsed=function(t,e){var r=this.hls;this.restrictedLevels=[],this.firstLevel=e.firstLevel,r.config.capLevelToPlayerSize&&e.video&&this.startCapping()},e.onLevelsUpdated=function(t,e){this.timer&&y(this.autoLevelCapping)&&this.detectPlayerSize()},e.onBufferCodecs=function(t,e){this.hls.config.capLevelToPlayerSize&&e.video&&this.startCapping()},e.onMediaDetaching=function(){this.stopCapping()},e.detectPlayerSize=function(){if(this.media){if(this.mediaHeight<=0||this.mediaWidth<=0)return void(this.clientRect=null);var t=this.hls.levels;if(t.length){var e=this.hls,r=this.getMaxLevel(t.length-1);r!==this.autoLevelCapping&&w.log("Setting autoLevelCapping to "+r+": "+t[r].height+"p@"+t[r].bitrate+" for media "+this.mediaWidth+"x"+this.mediaHeight),e.autoLevelCapping=r,e.autoLevelCapping>this.autoLevelCapping&&this.streamController&&this.streamController.nextLevelSwitch(),this.autoLevelCapping=e.autoLevelCapping}}},e.getMaxLevel=function(e){var r=this,i=this.hls.levels;if(!i.length)return-1;var n=i.filter((function(t,i){return r.isLevelAllowed(t)&&i<=e}));return this.clientRect=null,t.getMaxLevelByMediaSize(n,this.mediaWidth,this.mediaHeight)},e.startCapping=function(){this.timer||(this.autoLevelCapping=Number.POSITIVE_INFINITY,self.clearInterval(this.timer),this.timer=self.setInterval(this.detectPlayerSize.bind(this),1e3),this.detectPlayerSize())},e.stopCapping=function(){this.restrictedLevels=[],this.firstLevel=-1,this.autoLevelCapping=Number.POSITIVE_INFINITY,this.timer&&(self.clearInterval(this.timer),this.timer=void 0)},e.getDimensions=function(){if(this.clientRect)return this.clientRect;var t=this.media,e={width:0,height:0};if(t){var r=t.getBoundingClientRect();e.width=r.width,e.height=r.height,e.width||e.height||(e.width=r.right-r.left||t.width||0,e.height=r.bottom-r.top||t.height||0)}return this.clientRect=e,e},e.isLevelAllowed=function(t){return!this.restrictedLevels.some((function(e){return t.bitrate===e.bitrate&&t.width===e.width&&t.height===e.height}))},t.getMaxLevelByMediaSize=function(t,e,r){if(null==t||!t.length)return-1;for(var i,n,a=t.length-1,s=Math.max(e,r),o=0;o<t.length;o+=1){var l=t[o];if((l.width>=s||l.height>=s)&&(i=l,!(n=t[o+1])||i.width!==n.width||i.height!==n.height)){a=o;break}}return a},s(t,[{key:"mediaWidth",get:function(){return this.getDimensions().width*this.contentScaleFactor}},{key:"mediaHeight",get:function(){return this.getDimensions().height*this.contentScaleFactor}},{key:"contentScaleFactor",get:function(){var t=1;if(!this.hls.config.ignoreDevicePixelRatio)try{t=self.devicePixelRatio}catch(t){}return t}}]),t}(),es=function(){function t(t){this.hls=void 0,this.isVideoPlaybackQualityAvailable=!1,this.timer=void 0,this.media=null,this.lastTime=void 0,this.lastDroppedFrames=0,this.lastDecodedFrames=0,this.streamController=void 0,this.hls=t,this.registerListeners()}var e=t.prototype;return e.setStreamController=function(t){this.streamController=t},e.registerListeners=function(){this.hls.on(S.MEDIA_ATTACHING,this.onMediaAttaching,this)},e.unregisterListeners=function(){this.hls.off(S.MEDIA_ATTACHING,this.onMediaAttaching,this)},e.destroy=function(){this.timer&&clearInterval(this.timer),this.unregisterListeners(),this.isVideoPlaybackQualityAvailable=!1,this.media=null},e.onMediaAttaching=function(t,e){var r=this.hls.config;if(r.capLevelOnFPSDrop){var i=e.media instanceof self.HTMLVideoElement?e.media:null;this.media=i,i&&"function"==typeof i.getVideoPlaybackQuality&&(this.isVideoPlaybackQualityAvailable=!0),self.clearInterval(this.timer),this.timer=self.setInterval(this.checkFPSInterval.bind(this),r.fpsDroppedMonitoringPeriod)}},e.checkFPS=function(t,e,r){var i=performance.now();if(e){if(this.lastTime){var n=i-this.lastTime,a=r-this.lastDroppedFrames,s=e-this.lastDecodedFrames,o=1e3*a/n,l=this.hls;if(l.trigger(S.FPS_DROP,{currentDropped:a,currentDecoded:s,totalDroppedFrames:r}),o>0&&a>l.config.fpsDroppedMonitoringThreshold*s){var u=l.currentLevel;w.warn("drop FPS ratio greater than max allowed value for currentLevel: "+u),u>0&&(-1===l.autoLevelCapping||l.autoLevelCapping>=u)&&(u-=1,l.trigger(S.FPS_DROP_LEVEL_CAPPING,{level:u,droppedLevel:l.currentLevel}),l.autoLevelCapping=u,this.streamController.nextLevelSwitch())}}this.lastTime=i,this.lastDroppedFrames=r,this.lastDecodedFrames=e}},e.checkFPSInterval=function(){var t=this.media;if(t)if(this.isVideoPlaybackQualityAvailable){var e=t.getVideoPlaybackQuality();this.checkFPS(t,e.totalVideoFrames,e.droppedVideoFrames)}else this.checkFPS(t,t.webkitDecodedFrameCount,t.webkitDroppedFrameCount)},t}(),rs="[eme]",is=function(){function t(e){this.hls=void 0,this.config=void 0,this.media=null,this.keyFormatPromise=null,this.keySystemAccessPromises={},this._requestLicenseFailureCount=0,this.mediaKeySessions=[],this.keyIdToKeySessionPromise={},this.setMediaKeysQueue=t.CDMCleanupPromise?[t.CDMCleanupPromise]:[],this.onMediaEncrypted=this._onMediaEncrypted.bind(this),this.onWaitingForKey=this._onWaitingForKey.bind(this),this.debug=w.debug.bind(w,rs),this.log=w.log.bind(w,rs),this.warn=w.warn.bind(w,rs),this.error=w.error.bind(w,rs),this.hls=e,this.config=e.config,this.registerListeners()}var e=t.prototype;return e.destroy=function(){this.unregisterListeners(),this.onMediaDetached();var t=this.config;t.requestMediaKeySystemAccessFunc=null,t.licenseXhrSetup=t.licenseResponseCallback=void 0,t.drmSystems=t.drmSystemOptions={},this.hls=this.onMediaEncrypted=this.onWaitingForKey=this.keyIdToKeySessionPromise=null,this.config=null},e.registerListeners=function(){this.hls.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),this.hls.on(S.MEDIA_DETACHED,this.onMediaDetached,this),this.hls.on(S.MANIFEST_LOADING,this.onManifestLoading,this),this.hls.on(S.MANIFEST_LOADED,this.onManifestLoaded,this)},e.unregisterListeners=function(){this.hls.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),this.hls.off(S.MEDIA_DETACHED,this.onMediaDetached,this),this.hls.off(S.MANIFEST_LOADING,this.onManifestLoading,this),this.hls.off(S.MANIFEST_LOADED,this.onManifestLoaded,this)},e.getLicenseServerUrl=function(t){var e=this.config,r=e.drmSystems,i=e.widevineLicenseUrl,n=r[t];if(n)return n.licenseUrl;if(t===q.WIDEVINE&&i)return i;throw new Error('no license server URL configured for key-system "'+t+'"')},e.getServerCertificateUrl=function(t){var e=this.config.drmSystems[t];if(e)return e.serverCertificateUrl;this.log('No Server Certificate in config.drmSystems["'+t+'"]')},e.attemptKeySystemAccess=function(t){var e=this,r=this.hls.levels,i=function(t,e,r){return!!t&&r.indexOf(t)===e},n=r.map((function(t){return t.audioCodec})).filter(i),a=r.map((function(t){return t.videoCodec})).filter(i);return n.length+a.length===0&&a.push("avc1.42e01e"),new Promise((function(r,i){!function t(s){var o=s.shift();e.getMediaKeysPromise(o,n,a).then((function(t){return r({keySystem:o,mediaKeys:t})})).catch((function(e){s.length?t(s):i(e instanceof ls?e:new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_NO_ACCESS,error:e,fatal:!0},e.message))}))}(t)}))},e.requestMediaKeySystemAccess=function(t,e){var r=this.config.requestMediaKeySystemAccessFunc;if("function"!=typeof r){var i="Configured requestMediaKeySystemAccess is not a function "+r;return null===ot&&"http:"===self.location.protocol&&(i="navigator.requestMediaKeySystemAccess is not available over insecure protocol "+location.protocol),Promise.reject(new Error(i))}return r(t,e)},e.getMediaKeysPromise=function(t,e,r){var i=this,n=function(t,e,r,i){var n;switch(t){case q.FAIRPLAY:n=["cenc","sinf"];break;case q.WIDEVINE:case q.PLAYREADY:n=["cenc"];break;case q.CLEARKEY:n=["cenc","keyids"];break;default:throw new Error("Unknown key-system: "+t)}return function(t,e,r,i){return[{initDataTypes:t,persistentState:i.persistentState||"optional",distinctiveIdentifier:i.distinctiveIdentifier||"optional",sessionTypes:i.sessionTypes||[i.sessionType||"temporary"],audioCapabilities:e.map((function(t){return{contentType:'audio/mp4; codecs="'+t+'"',robustness:i.audioRobustness||"",encryptionScheme:i.audioEncryptionScheme||null}})),videoCapabilities:r.map((function(t){return{contentType:'video/mp4; codecs="'+t+'"',robustness:i.videoRobustness||"",encryptionScheme:i.videoEncryptionScheme||null}}))}]}(n,e,r,i)}(t,e,r,this.config.drmSystemOptions),a=this.keySystemAccessPromises[t],s=null==a?void 0:a.keySystemAccess;if(!s){this.log('Requesting encrypted media "'+t+'" key-system access with config: '+JSON.stringify(n)),s=this.requestMediaKeySystemAccess(t,n);var o=this.keySystemAccessPromises[t]={keySystemAccess:s};return s.catch((function(e){i.log('Failed to obtain access to key-system "'+t+'": '+e)})),s.then((function(e){i.log('Access for key-system "'+e.keySystem+'" obtained');var r=i.fetchServerCertificate(t);return i.log('Create media-keys for "'+t+'"'),o.mediaKeys=e.createMediaKeys().then((function(e){return i.log('Media-keys created for "'+t+'"'),r.then((function(r){return r?i.setMediaKeysServerCertificate(e,t,r):e}))})),o.mediaKeys.catch((function(e){i.error('Failed to create media-keys for "'+t+'"}: '+e)})),o.mediaKeys}))}return s.then((function(){return a.mediaKeys}))},e.createMediaKeySessionContext=function(t){var e=t.decryptdata,r=t.keySystem,i=t.mediaKeys;this.log('Creating key-system session "'+r+'" keyId: '+kt.hexDump(e.keyId||[]));var n=i.createSession(),a={decryptdata:e,keySystem:r,mediaKeys:i,mediaKeysSession:n,keyStatus:"status-pending"};return this.mediaKeySessions.push(a),a},e.renewKeySession=function(t){var e=t.decryptdata;if(e.pssh){var r=this.createMediaKeySessionContext(t),i=this.getKeyIdString(e);this.keyIdToKeySessionPromise[i]=this.generateRequestWithPreferredKeySession(r,"cenc",e.pssh,"expired")}else this.warn("Could not renew expired session. Missing pssh initData.");this.removeSession(t)},e.getKeyIdString=function(t){if(!t)throw new Error("Could not read keyId of undefined decryptdata");if(null===t.keyId)throw new Error("keyId is null");return kt.hexDump(t.keyId)},e.updateKeySession=function(t,e){var r,i=t.mediaKeysSession;return this.log('Updating key-session "'+i.sessionId+'" for keyID '+kt.hexDump((null==(r=t.decryptdata)?void 0:r.keyId)||[])+"\n      } (data length: "+(e?e.byteLength:e)+")"),i.update(e)},e.selectKeySystemFormat=function(t){var e=Object.keys(t.levelkeys||{});return this.keyFormatPromise||(this.log("Selecting key-system from fragment (sn: "+t.sn+" "+t.type+": "+t.level+") key formats "+e.join(", ")),this.keyFormatPromise=this.getKeyFormatPromise(e)),this.keyFormatPromise},e.getKeyFormatPromise=function(t){var e=this;return new Promise((function(r,i){var n=at(e.config),a=t.map($).filter((function(t){return!!t&&-1!==n.indexOf(t)}));return e.getKeySystemSelectionPromise(a).then((function(t){var e=t.keySystem,n=nt(e);n?r(n):i(new Error('Unable to find format for key-system "'+e+'"'))})).catch(i)}))},e.loadKey=function(t){var e=this,r=t.keyInfo.decryptdata,i=this.getKeyIdString(r),n="(keyId: "+i+' format: "'+r.keyFormat+'" method: '+r.method+" uri: "+r.uri+")";this.log("Starting session for key "+n);var a=this.keyIdToKeySessionPromise[i];return a||(a=this.keyIdToKeySessionPromise[i]=this.getKeySystemForKeyPromise(r).then((function(i){var a=i.keySystem,s=i.mediaKeys;return e.throwIfDestroyed(),e.log("Handle encrypted media sn: "+t.frag.sn+" "+t.frag.type+": "+t.frag.level+" using key "+n),e.attemptSetMediaKeys(a,s).then((function(){e.throwIfDestroyed();var t=e.createMediaKeySessionContext({keySystem:a,mediaKeys:s,decryptdata:r});return e.generateRequestWithPreferredKeySession(t,"cenc",r.pssh,"playlist-key")}))}))).catch((function(t){return e.handleError(t)})),a},e.throwIfDestroyed=function(t){if(!this.hls)throw new Error("invalid state")},e.handleError=function(t){this.hls&&(this.error(t.message),t instanceof ls?this.hls.trigger(S.ERROR,t.data):this.hls.trigger(S.ERROR,{type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_NO_KEYS,error:t,fatal:!0}))},e.getKeySystemForKeyPromise=function(t){var e=this.getKeyIdString(t),r=this.keyIdToKeySessionPromise[e];if(!r){var i=$(t.keyFormat),n=i?[i]:at(this.config);return this.attemptKeySystemAccess(n)}return r},e.getKeySystemSelectionPromise=function(t){if(t.length||(t=at(this.config)),0===t.length)throw new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_NO_CONFIGURED_LICENSE,fatal:!0},"Missing key-system license configuration options "+JSON.stringify({drmSystems:this.config.drmSystems}));return this.attemptKeySystemAccess(t)},e._onMediaEncrypted=function(t){var e=this,r=t.initDataType,i=t.initData,n='"'+t.type+'" event: init data type: "'+r+'"';if(this.debug(n),null!==i){var a,s;if("sinf"===r&&this.config.drmSystems[q.FAIRPLAY]){var o=Ct(new Uint8Array(i));try{var l=V(JSON.parse(o).sinf),u=Vt(new Uint8Array(l));if(!u)throw new Error("'schm' box missing or not cbcs/cenc with schi > tenc");a=u.subarray(8,24),s=q.FAIRPLAY}catch(t){return void this.warn(n+" Failed to parse sinf: "+t)}}else{var h=function(t){var e=[];if(t instanceof ArrayBuffer)for(var r=t.byteLength,i=0;i+32<r;){var n=Jt(new DataView(t,i));e.push(n),i+=n.size}return e}(i),d=h.filter((function(t){return t.systemId===rt}))[0];if(!d)return void(0===h.length||h.some((function(t){return!t.systemId}))?this.warn(n+" contains incomplete or invalid pssh data"):this.log("ignoring "+n+" for "+h.map((function(t){return it(t.systemId)})).join(",")+" pssh data in favor of playlist keys"));if(s=it(d.systemId),0===d.version&&d.data){var c=d.data.length-22;a=d.data.subarray(c,c+16)}}if(s&&a){for(var f,g=kt.hexDump(a),v=this.keyIdToKeySessionPromise,m=this.mediaKeySessions,p=v[g],y=function(){var t=m[E],n=t.decryptdata;if(!n.keyId)return 0;var s=kt.hexDump(n.keyId);return g===s||-1!==n.uri.replace(/-/g,"").indexOf(g)?(p=v[s],n.pssh||(delete v[s],n.pssh=new Uint8Array(i),n.keyId=a,p=v[g]=p.then((function(){return e.generateRequestWithPreferredKeySession(t,r,i,"encrypted-event-key-match")}))),1):void 0},E=0;E<m.length&&(0===(f=y())||1!==f);E++);p||(p=v[g]=this.getKeySystemSelectionPromise([s]).then((function(t){var n,s=t.keySystem,o=t.mediaKeys;e.throwIfDestroyed();var l=new Zt("ISO-23001-7",g,null!=(n=nt(s))?n:"");return l.pssh=new Uint8Array(i),l.keyId=a,e.attemptSetMediaKeys(s,o).then((function(){e.throwIfDestroyed();var t=e.createMediaKeySessionContext({decryptdata:l,keySystem:s,mediaKeys:o});return e.generateRequestWithPreferredKeySession(t,r,i,"encrypted-event-no-match")}))}))),p.catch((function(t){return e.handleError(t)}))}}},e._onWaitingForKey=function(t){this.log('"'+t.type+'" event')},e.attemptSetMediaKeys=function(t,e){var r=this,i=this.setMediaKeysQueue.slice();this.log('Setting media-keys for "'+t+'"');var n=Promise.all(i).then((function(){if(!r.media)throw new Error("Attempted to set mediaKeys without media element attached");return r.media.setMediaKeys(e)}));return this.setMediaKeysQueue.push(n),n.then((function(){r.log('Media-keys set for "'+t+'"'),i.push(n),r.setMediaKeysQueue=r.setMediaKeysQueue.filter((function(t){return-1===i.indexOf(t)}))}))},e.generateRequestWithPreferredKeySession=function(t,e,r,i){var n,a,s=this,o=null==(n=this.config.drmSystems)||null==(a=n[t.keySystem])?void 0:a.generateRequest;if(o)try{var l=o.call(this.hls,e,r,t);if(!l)throw new Error("Invalid response from configured generateRequest filter");e=l.initDataType,r=t.decryptdata.pssh=l.initData?new Uint8Array(l.initData):null}catch(t){var u;if(this.warn(t.message),null!=(u=this.hls)&&u.config.debug)throw t}if(null===r)return this.log('Skipping key-session request for "'+i+'" (no initData)'),Promise.resolve(t);var h=this.getKeyIdString(t.decryptdata);this.log('Generating key-session request for "'+i+'": '+h+" (init data type: "+e+" length: "+(r?r.byteLength:null)+")");var d=new Vn,c=t._onmessage=function(e){var r=t.mediaKeysSession;if(r){var i=e.messageType,n=e.message;s.log('"'+i+'" message event for session "'+r.sessionId+'" message size: '+n.byteLength),"license-request"===i||"license-renewal"===i?s.renewLicense(t,n).catch((function(t){s.handleError(t),d.emit("error",t)})):"license-release"===i?t.keySystem===q.FAIRPLAY&&(s.updateKeySession(t,W("acknowledged")),s.removeSession(t)):s.warn('unhandled media key message type "'+i+'"')}else d.emit("error",new Error("invalid state"))},f=t._onkeystatuseschange=function(e){if(t.mediaKeysSession){s.onKeyStatusChange(t);var r=t.keyStatus;d.emit("keyStatus",r),"expired"===r&&(s.warn(t.keySystem+" expired for key "+h),s.renewKeySession(t))}else d.emit("error",new Error("invalid state"))};t.mediaKeysSession.addEventListener("message",c),t.mediaKeysSession.addEventListener("keystatuseschange",f);var g=new Promise((function(t,e){d.on("error",e),d.on("keyStatus",(function(r){r.startsWith("usable")?t():"output-restricted"===r?e(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_STATUS_OUTPUT_RESTRICTED,fatal:!1},"HDCP level output restricted")):"internal-error"===r?e(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_STATUS_INTERNAL_ERROR,fatal:!0},'key status changed to "'+r+'"')):"expired"===r?e(new Error("key expired while generating request")):s.warn('unhandled key status change "'+r+'"')}))}));return t.mediaKeysSession.generateRequest(e,r).then((function(){var e;s.log('Request generated for key-session "'+(null==(e=t.mediaKeysSession)?void 0:e.sessionId)+'" keyId: '+h)})).catch((function(t){throw new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_NO_SESSION,error:t,fatal:!1},"Error generating key-session request: "+t)})).then((function(){return g})).catch((function(e){throw d.removeAllListeners(),s.removeSession(t),e})).then((function(){return d.removeAllListeners(),t}))},e.onKeyStatusChange=function(t){var e=this;t.mediaKeysSession.keyStatuses.forEach((function(r,i){e.log('key status change "'+r+'" for keyStatuses keyId: '+kt.hexDump("buffer"in i?new Uint8Array(i.buffer,i.byteOffset,i.byteLength):new Uint8Array(i))+" session keyId: "+kt.hexDump(new Uint8Array(t.decryptdata.keyId||[]))+" uri: "+t.decryptdata.uri),t.keyStatus=r}))},e.fetchServerCertificate=function(t){var e=this.config,r=new(0,e.loader)(e),n=this.getServerCertificateUrl(t);return n?(this.log('Fetching server certificate for "'+t+'"'),new Promise((function(a,s){var o={responseType:"arraybuffer",url:n},l=e.certLoadPolicy.default,u={loadPolicy:l,timeout:l.maxLoadTimeMs,maxRetry:0,retryDelay:0,maxRetryDelay:0},h={onSuccess:function(t,e,r,i){a(t.data)},onError:function(e,r,a,l){s(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_SERVER_CERTIFICATE_REQUEST_FAILED,fatal:!0,networkDetails:a,response:i({url:o.url,data:void 0},e)},'"'+t+'" certificate request failed ('+n+"). Status: "+e.code+" ("+e.text+")"))},onTimeout:function(e,r,i){s(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_SERVER_CERTIFICATE_REQUEST_FAILED,fatal:!0,networkDetails:i,response:{url:o.url,data:void 0}},'"'+t+'" certificate request timed out ('+n+")"))},onAbort:function(t,e,r){s(new Error("aborted"))}};r.load(o,u,h)}))):Promise.resolve()},e.setMediaKeysServerCertificate=function(t,e,r){var i=this;return new Promise((function(n,a){t.setServerCertificate(r).then((function(a){i.log("setServerCertificate "+(a?"success":"not supported by CDM")+" ("+(null==r?void 0:r.byteLength)+') on "'+e+'"'),n(t)})).catch((function(t){a(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_SERVER_CERTIFICATE_UPDATE_FAILED,error:t,fatal:!0},t.message))}))}))},e.renewLicense=function(t,e){var r=this;return this.requestLicense(t,new Uint8Array(e)).then((function(e){return r.updateKeySession(t,new Uint8Array(e)).catch((function(t){throw new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_SESSION_UPDATE_FAILED,error:t,fatal:!0},t.message)}))}))},e.unpackPlayReadyKeyMessage=function(t,e){var r=String.fromCharCode.apply(null,new Uint16Array(e.buffer));if(!r.includes("PlayReadyKeyMessage"))return t.setRequestHeader("Content-Type","text/xml; charset=utf-8"),e;var i=(new DOMParser).parseFromString(r,"application/xml"),n=i.querySelectorAll("HttpHeader");if(n.length>0)for(var a,s=0,o=n.length;s<o;s++){var l,u,h=null==(l=(a=n[s]).querySelector("name"))?void 0:l.textContent,d=null==(u=a.querySelector("value"))?void 0:u.textContent;h&&d&&t.setRequestHeader(h,d)}var c=i.querySelector("Challenge"),f=null==c?void 0:c.textContent;if(!f)throw new Error("Cannot find <Challenge> in key message");return W(atob(f))},e.setupLicenseXHR=function(t,e,r,i){var n=this,a=this.config.licenseXhrSetup;return a?Promise.resolve().then((function(){if(!r.decryptdata)throw new Error("Key removed");return a.call(n.hls,t,e,r,i)})).catch((function(s){if(!r.decryptdata)throw s;return t.open("POST",e,!0),a.call(n.hls,t,e,r,i)})).then((function(r){return t.readyState||t.open("POST",e,!0),{xhr:t,licenseChallenge:r||i}})):(t.open("POST",e,!0),Promise.resolve({xhr:t,licenseChallenge:i}))},e.requestLicense=function(t,e){var r=this,i=this.config.keyLoadPolicy.default;return new Promise((function(n,a){var s=r.getLicenseServerUrl(t.keySystem);r.log("Sending license request to URL: "+s);var o=new XMLHttpRequest;o.responseType="arraybuffer",o.onreadystatechange=function(){if(!r.hls||!t.mediaKeysSession)return a(new Error("invalid state"));if(4===o.readyState)if(200===o.status){r._requestLicenseFailureCount=0;var l=o.response;r.log("License received "+(l instanceof ArrayBuffer?l.byteLength:l));var u=r.config.licenseResponseCallback;if(u)try{l=u.call(r.hls,o,s,t)}catch(t){r.error(t)}n(l)}else{var h=i.errorRetry,d=h?h.maxNumRetry:0;if(r._requestLicenseFailureCount++,r._requestLicenseFailureCount>d||o.status>=400&&o.status<500)a(new ls({type:L.KEY_SYSTEM_ERROR,details:A.KEY_SYSTEM_LICENSE_REQUEST_FAILED,fatal:!0,networkDetails:o,response:{url:s,data:void 0,code:o.status,text:o.statusText}},"License Request XHR failed ("+s+"). Status: "+o.status+" ("+o.statusText+")"));else{var c=d-r._requestLicenseFailureCount+1;r.warn("Retrying license request, "+c+" attempts left"),r.requestLicense(t,e).then(n,a)}}},t.licenseXhr&&t.licenseXhr.readyState!==XMLHttpRequest.DONE&&t.licenseXhr.abort(),t.licenseXhr=o,r.setupLicenseXHR(o,s,t,e).then((function(e){var i=e.xhr,n=e.licenseChallenge;t.keySystem==q.PLAYREADY&&(n=r.unpackPlayReadyKeyMessage(i,n)),i.send(n)}))}))},e.onMediaAttached=function(t,e){if(this.config.emeEnabled){var r=e.media;this.media=r,r.addEventListener("encrypted",this.onMediaEncrypted),r.addEventListener("waitingforkey",this.onWaitingForKey)}},e.onMediaDetached=function(){var e=this,r=this.media,i=this.mediaKeySessions;r&&(r.removeEventListener("encrypted",this.onMediaEncrypted),r.removeEventListener("waitingforkey",this.onWaitingForKey),this.media=null),this._requestLicenseFailureCount=0,this.setMediaKeysQueue=[],this.mediaKeySessions=[],this.keyIdToKeySessionPromise={},Zt.clearKeyUriToKeyIdMap();var n=i.length;t.CDMCleanupPromise=Promise.all(i.map((function(t){return e.removeSession(t)})).concat(null==r?void 0:r.setMediaKeys(null).catch((function(t){e.log("Could not clear media keys: "+t)})))).then((function(){n&&(e.log("finished closing key sessions and clearing media keys"),i.length=0)})).catch((function(t){e.log("Could not close sessions and clear media keys: "+t)}))},e.onManifestLoading=function(){this.keyFormatPromise=null},e.onManifestLoaded=function(t,e){var r=e.sessionKeys;if(r&&this.config.emeEnabled&&!this.keyFormatPromise){var i=r.reduce((function(t,e){return-1===t.indexOf(e.keyFormat)&&t.push(e.keyFormat),t}),[]);this.log("Selecting key-system from session-keys "+i.join(", ")),this.keyFormatPromise=this.getKeyFormatPromise(i)}},e.removeSession=function(t){var e=this,r=t.mediaKeysSession,i=t.licenseXhr;if(r){this.log("Remove licenses and keys and close session "+r.sessionId),t._onmessage&&(r.removeEventListener("message",t._onmessage),t._onmessage=void 0),t._onkeystatuseschange&&(r.removeEventListener("keystatuseschange",t._onkeystatuseschange),t._onkeystatuseschange=void 0),i&&i.readyState!==XMLHttpRequest.DONE&&i.abort(),t.mediaKeysSession=t.decryptdata=t.licenseXhr=void 0;var n=this.mediaKeySessions.indexOf(t);return n>-1&&this.mediaKeySessions.splice(n,1),r.remove().catch((function(t){e.log("Could not remove session: "+t)})).then((function(){return r.close()})).catch((function(t){e.log("Could not close session: "+t)}))}},t}();is.CDMCleanupPromise=void 0;var ns,as,ss,os,ls=function(t){function e(e,r){var i;return(i=t.call(this,r)||this).data=void 0,e.error||(e.error=new Error(r)),i.data=e,e.err=e.error,i}return l(e,t),e}(c(Error));!function(t){t.MANIFEST="m",t.AUDIO="a",t.VIDEO="v",t.MUXED="av",t.INIT="i",t.CAPTION="c",t.TIMED_TEXT="tt",t.KEY="k",t.OTHER="o"}(ns||(ns={})),function(t){t.DASH="d",t.HLS="h",t.SMOOTH="s",t.OTHER="o"}(as||(as={})),function(t){t.OBJECT="CMCD-Object",t.REQUEST="CMCD-Request",t.SESSION="CMCD-Session",t.STATUS="CMCD-Status"}(ss||(ss={}));var us=((os={})[ss.OBJECT]=["br","d","ot","tb"],os[ss.REQUEST]=["bl","dl","mtp","nor","nrr","su"],os[ss.SESSION]=["cid","pr","sf","sid","st","v"],os[ss.STATUS]=["bs","rtp"],os),hs=function t(e,r){this.value=void 0,this.params=void 0,Array.isArray(e)&&(e=e.map((function(e){return e instanceof t?e:new t(e)}))),this.value=e,this.params=r},ds=function(t){this.description=void 0,this.description=t},cs="Dict";function fs(t,e,r,i){return new Error("failed to "+t+' "'+(n=e,(Array.isArray(n)?JSON.stringify(n):n instanceof Map?"Map{}":n instanceof Set?"Set{}":"object"==typeof n?JSON.stringify(n):String(n))+'" as ')+r,{cause:i});var n}var gs="Bare Item",vs="Boolean",ms="Byte Sequence",ps="Decimal",ys="Integer",Es=/[\x00-\x1f\x7f]+/,Ts="Token",Ss="Key";function Ls(t,e,r){return fs("serialize",t,e,r)}function As(t){if(!1===ArrayBuffer.isView(t))throw Ls(t,ms);return":"+(e=t,btoa(String.fromCharCode.apply(String,e))+":");var e}function Rs(t){if(function(t){return t<-999999999999999||999999999999999<t}(t))throw Ls(t,ys);return t.toString()}function bs(t,e){if(t<0)return-bs(-t,e);var r=Math.pow(10,e);if(Math.abs(t*r%1-.5)<Number.EPSILON){var i=Math.floor(t*r);return(i%2==0?i:i+1)/r}return Math.round(t*r)/r}function ks(t){var e=bs(t,3);if(Math.floor(Math.abs(e)).toString().length>12)throw Ls(t,ps);var r=e.toString();return r.includes(".")?r:r+".0"}var Ds="String";function Is(t){var e,r=(e=t).description||e.toString().slice(7,-1);if(!1===/^([a-zA-Z*])([!#$%&'*+\-.^_`|~\w:/]*)$/.test(r))throw Ls(r,Ts);return r}function ws(t){switch(typeof t){case"number":if(!y(t))throw Ls(t,gs);return Number.isInteger(t)?Rs(t):ks(t);case"string":return function(t){if(Es.test(t))throw Ls(t,Ds);return'"'+t.replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"'}(t);case"symbol":return Is(t);case"boolean":return function(t){if("boolean"!=typeof t)throw Ls(t,vs);return t?"?1":"?0"}(t);case"object":if(t instanceof Date)return function(t){return"@"+Rs(t.getTime()/1e3)}(t);if(t instanceof Uint8Array)return As(t);if(t instanceof ds)return Is(t);default:throw Ls(t,gs)}}function Cs(t){if(!1===/^[a-z*][a-z0-9\-_.*]*$/.test(t))throw Ls(t,Ss);return t}function _s(t){return null==t?"":Object.entries(t).map((function(t){var e=t[0],r=t[1];return!0===r?";"+Cs(e):";"+Cs(e)+"="+ws(r)})).join("")}function xs(t){return t instanceof hs?""+ws(t.value)+_s(t.params):ws(t)}function Ps(t,e){var r;if(void 0===e&&(e={whitespace:!0}),"object"!=typeof t)throw Ls(t,cs);var i=t instanceof Map?t.entries():Object.entries(t),n=null!=(r=e)&&r.whitespace?" ":"";return Array.from(i).map((function(t){var e=t[0],r=t[1];r instanceof hs==0&&(r=new hs(r));var i,n=Cs(e);return!0===r.value?n+=_s(r.params):(n+="=",Array.isArray(r.value)?n+="("+(i=r).value.map(xs).join(" ")+")"+_s(i.params):n+=xs(r)),n})).join(","+n)}var Fs=function(t){return"ot"===t||"sf"===t||"st"===t},Ms=function(t){return"number"==typeof t?y(t):null!=t&&""!==t&&!1!==t},Os=function(t){return Math.round(t)},Ns=function(t){return 100*Os(t/100)},Us={br:Os,d:Os,bl:Ns,dl:Ns,mtp:Ns,nor:function(t,e){return null!=e&&e.baseUrl&&(t=function(t,e){var r=new URL(t),i=new URL(e);if(r.origin!==i.origin)return t;for(var n=r.pathname.split("/").slice(1),a=i.pathname.split("/").slice(1,-1);n[0]===a[0];)n.shift(),a.shift();for(;a.length;)a.shift(),n.unshift("..");return n.join("/")}(t,e.baseUrl)),encodeURIComponent(t)},rtp:Ns,tb:Os};function Bs(t,e){return void 0===e&&(e={}),t?function(t,e){return Ps(t,e)}(function(t,e){var r={};if(null==t||"object"!=typeof t)return r;var i=Object.keys(t).sort(),n=o({},Us,null==e?void 0:e.formatters),a=null==e?void 0:e.filter;return i.forEach((function(i){if(null==a||!a(i)){var s=t[i],o=n[i];o&&(s=o(s,e)),"v"===i&&1===s||"pr"==i&&1===s||Ms(s)&&(Fs(i)&&"string"==typeof s&&(s=new ds(s)),r[i]=s)}})),r}(t,e),o({whitespace:!1},e)):""}function Gs(t,e,r){return o(t,function(t,e){var r;if(void 0===e&&(e={}),!t)return{};var i=Object.entries(t),n=Object.entries(us).concat(Object.entries((null==(r=e)?void 0:r.customHeaderMap)||{})),a=i.reduce((function(t,e){var r,i=e[0],a=e[1],s=(null==(r=n.find((function(t){return t[1].includes(i)})))?void 0:r[0])||ss.REQUEST;return null!=t[s]||(t[s]={}),t[s][i]=a,t}),{});return Object.entries(a).reduce((function(t,r){var i=r[0],n=r[1];return t[i]=Bs(n,e),t}),{})}(e,r))}var Ks="CMCD",Hs=/CMCD=[^&#]+/;function Vs(t,e,r){var i=function(t,e){if(void 0===e&&(e={}),!t)return"";var r=Bs(t,e);return Ks+"="+encodeURIComponent(r)}(e,r);if(!i)return t;if(Hs.test(t))return t.replace(Hs,i);var n=t.includes("?")?"&":"?";return""+t+n+i}var Ys=function(){function t(t){var e=this;this.hls=void 0,this.config=void 0,this.media=void 0,this.sid=void 0,this.cid=void 0,this.useHeaders=!1,this.includeKeys=void 0,this.initialized=!1,this.starved=!1,this.buffering=!0,this.audioBuffer=void 0,this.videoBuffer=void 0,this.onWaiting=function(){e.initialized&&(e.starved=!0),e.buffering=!0},this.onPlaying=function(){e.initialized||(e.initialized=!0),e.buffering=!1},this.applyPlaylistData=function(t){try{e.apply(t,{ot:ns.MANIFEST,su:!e.initialized})}catch(t){w.warn("Could not generate manifest CMCD data.",t)}},this.applyFragmentData=function(t){try{var r=t.frag,i=e.hls.levels[r.level],n=e.getObjectType(r),a={d:1e3*r.duration,ot:n};n!==ns.VIDEO&&n!==ns.AUDIO&&n!=ns.MUXED||(a.br=i.bitrate/1e3,a.tb=e.getTopBandwidth(n)/1e3,a.bl=e.getBufferLength(n)),e.apply(t,a)}catch(t){w.warn("Could not generate segment CMCD data.",t)}},this.hls=t;var r=this.config=t.config,i=r.cmcd;null!=i&&(r.pLoader=this.createPlaylistLoader(),r.fLoader=this.createFragmentLoader(),this.sid=i.sessionId||function(){try{return crypto.randomUUID()}catch(i){try{var t=URL.createObjectURL(new Blob),e=t.toString();return URL.revokeObjectURL(t),e.slice(e.lastIndexOf("/")+1)}catch(t){var r=(new Date).getTime();return"xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,(function(t){var e=(r+16*Math.random())%16|0;return r=Math.floor(r/16),("x"==t?e:3&e|8).toString(16)}))}}}(),this.cid=i.contentId,this.useHeaders=!0===i.useHeaders,this.includeKeys=i.includeKeys,this.registerListeners())}var e=t.prototype;return e.registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHED,this.onMediaDetached,this),t.on(S.BUFFER_CREATED,this.onBufferCreated,this)},e.unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHED,this.onMediaDetached,this),t.off(S.BUFFER_CREATED,this.onBufferCreated,this)},e.destroy=function(){this.unregisterListeners(),this.onMediaDetached(),this.hls=this.config=this.audioBuffer=this.videoBuffer=null,this.onWaiting=this.onPlaying=null},e.onMediaAttached=function(t,e){this.media=e.media,this.media.addEventListener("waiting",this.onWaiting),this.media.addEventListener("playing",this.onPlaying)},e.onMediaDetached=function(){this.media&&(this.media.removeEventListener("waiting",this.onWaiting),this.media.removeEventListener("playing",this.onPlaying),this.media=null)},e.onBufferCreated=function(t,e){var r,i;this.audioBuffer=null==(r=e.tracks.audio)?void 0:r.buffer,this.videoBuffer=null==(i=e.tracks.video)?void 0:i.buffer},e.createData=function(){var t;return{v:1,sf:as.HLS,sid:this.sid,cid:this.cid,pr:null==(t=this.media)?void 0:t.playbackRate,mtp:this.hls.bandwidthEstimate/1e3}},e.apply=function(t,e){void 0===e&&(e={}),o(e,this.createData());var r=e.ot===ns.INIT||e.ot===ns.VIDEO||e.ot===ns.MUXED;this.starved&&r&&(e.bs=!0,e.su=!0,this.starved=!1),null==e.su&&(e.su=this.buffering);var i=this.includeKeys;i&&(e=Object.keys(e).reduce((function(t,r){return i.includes(r)&&(t[r]=e[r]),t}),{})),this.useHeaders?(t.headers||(t.headers={}),Gs(t.headers,e)):t.url=Vs(t.url,e)},e.getObjectType=function(t){var e=t.type;return"subtitle"===e?ns.TIMED_TEXT:"initSegment"===t.sn?ns.INIT:"audio"===e?ns.AUDIO:"main"===e?this.hls.audioTracks.length?ns.VIDEO:ns.MUXED:void 0},e.getTopBandwidth=function(t){var e,r=0,i=this.hls;if(t===ns.AUDIO)e=i.audioTracks;else{var n=i.maxAutoLevel,a=n>-1?n+1:i.levels.length;e=i.levels.slice(0,a)}for(var s,o=g(e);!(s=o()).done;){var l=s.value;l.bitrate>r&&(r=l.bitrate)}return r>0?r:NaN},e.getBufferLength=function(t){var e=this.hls.media,r=t===ns.AUDIO?this.audioBuffer:this.videoBuffer;return r&&e?1e3*ri.bufferInfo(r,e.currentTime,this.config.maxBufferHole).len:NaN},e.createPlaylistLoader=function(){var t=this.config.pLoader,e=this.applyPlaylistData,r=t||this.config.loader;return function(){function t(t){this.loader=void 0,this.loader=new r(t)}var i=t.prototype;return i.destroy=function(){this.loader.destroy()},i.abort=function(){this.loader.abort()},i.load=function(t,r,i){e(t),this.loader.load(t,r,i)},s(t,[{key:"stats",get:function(){return this.loader.stats}},{key:"context",get:function(){return this.loader.context}}]),t}()},e.createFragmentLoader=function(){var t=this.config.fLoader,e=this.applyFragmentData,r=t||this.config.loader;return function(){function t(t){this.loader=void 0,this.loader=new r(t)}var i=t.prototype;return i.destroy=function(){this.loader.destroy()},i.abort=function(){this.loader.abort()},i.load=function(t,r,i){e(t),this.loader.load(t,r,i)},s(t,[{key:"stats",get:function(){return this.loader.stats}},{key:"context",get:function(){return this.loader.context}}]),t}()},t}(),Ws=function(){function t(t){this.hls=void 0,this.log=void 0,this.loader=null,this.uri=null,this.pathwayId=".",this.pathwayPriority=null,this.timeToLoad=300,this.reloadTimer=-1,this.updated=0,this.started=!1,this.enabled=!0,this.levels=null,this.audioTracks=null,this.subtitleTracks=null,this.penalizedPathways={},this.hls=t,this.log=w.log.bind(w,"[content-steering]:"),this.registerListeners()}var e=t.prototype;return e.registerListeners=function(){var t=this.hls;t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.ERROR,this.onError,this)},e.unregisterListeners=function(){var t=this.hls;t&&(t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.ERROR,this.onError,this))},e.startLoad=function(){if(this.started=!0,this.clearTimeout(),this.enabled&&this.uri){if(this.updated){var t=1e3*this.timeToLoad-(performance.now()-this.updated);if(t>0)return void this.scheduleRefresh(this.uri,t)}this.loadSteeringManifest(this.uri)}},e.stopLoad=function(){this.started=!1,this.loader&&(this.loader.destroy(),this.loader=null),this.clearTimeout()},e.clearTimeout=function(){-1!==this.reloadTimer&&(self.clearTimeout(this.reloadTimer),this.reloadTimer=-1)},e.destroy=function(){this.unregisterListeners(),this.stopLoad(),this.hls=null,this.levels=this.audioTracks=this.subtitleTracks=null},e.removeLevel=function(t){var e=this.levels;e&&(this.levels=e.filter((function(e){return e!==t})))},e.onManifestLoading=function(){this.stopLoad(),this.enabled=!0,this.timeToLoad=300,this.updated=0,this.uri=null,this.pathwayId=".",this.levels=this.audioTracks=this.subtitleTracks=null},e.onManifestLoaded=function(t,e){var r=e.contentSteering;null!==r&&(this.pathwayId=r.pathwayId,this.uri=r.uri,this.started&&this.startLoad())},e.onManifestParsed=function(t,e){this.audioTracks=e.audioTracks,this.subtitleTracks=e.subtitleTracks},e.onError=function(t,e){var r=e.errorAction;if((null==r?void 0:r.action)===Dr&&r.flags===_r){var i=this.levels,n=this.pathwayPriority,a=this.pathwayId;if(e.context){var s=e.context,o=s.groupId,l=s.pathwayId,u=s.type;o&&i?a=this.getPathwayForGroupId(o,u,a):l&&(a=l)}a in this.penalizedPathways||(this.penalizedPathways[a]=performance.now()),!n&&i&&(n=i.reduce((function(t,e){return-1===t.indexOf(e.pathwayId)&&t.push(e.pathwayId),t}),[])),n&&n.length>1&&(this.updatePathwayPriority(n),r.resolved=this.pathwayId!==a),r.resolved||w.warn("Could not resolve "+e.details+' ("'+e.error.message+'") with content-steering for Pathway: '+a+" levels: "+(i?i.length:i)+" priorities: "+JSON.stringify(n)+" penalized: "+JSON.stringify(this.penalizedPathways))}},e.filterParsedLevels=function(t){this.levels=t;var e=this.getLevelsForPathway(this.pathwayId);if(0===e.length){var r=t[0].pathwayId;this.log("No levels found in Pathway "+this.pathwayId+'. Setting initial Pathway to "'+r+'"'),e=this.getLevelsForPathway(r),this.pathwayId=r}return e.length!==t.length&&this.log("Found "+e.length+"/"+t.length+' levels in Pathway "'+this.pathwayId+'"'),e},e.getLevelsForPathway=function(t){return null===this.levels?[]:this.levels.filter((function(e){return t===e.pathwayId}))},e.updatePathwayPriority=function(t){var e;this.pathwayPriority=t;var r=this.penalizedPathways,i=performance.now();Object.keys(r).forEach((function(t){i-r[t]>3e5&&delete r[t]}));for(var n=0;n<t.length;n++){var a=t[n];if(!(a in r)){if(a===this.pathwayId)return;var s=this.hls.nextLoadLevel,o=this.hls.levels[s];if((e=this.getLevelsForPathway(a)).length>0){this.log('Setting Pathway to "'+a+'"'),this.pathwayId=a,mr(e),this.hls.trigger(S.LEVELS_UPDATED,{levels:e});var l=this.hls.levels[s];o&&l&&this.levels&&(l.attrs["STABLE-VARIANT-ID"]!==o.attrs["STABLE-VARIANT-ID"]&&l.bitrate!==o.bitrate&&this.log("Unstable Pathways change from bitrate "+o.bitrate+" to "+l.bitrate),this.hls.nextLoadLevel=s);break}}}},e.getPathwayForGroupId=function(t,e,r){for(var i=this.getLevelsForPathway(r).concat(this.levels||[]),n=0;n<i.length;n++)if(e===xe&&i[n].hasAudioGroup(t)||e===Pe&&i[n].hasSubtitleGroup(t))return i[n].pathwayId;return r},e.clonePathways=function(t){var e=this,r=this.levels;if(r){var i={},n={};t.forEach((function(t){var a=t.ID,s=t["BASE-ID"],o=t["URI-REPLACEMENT"];if(!r.some((function(t){return t.pathwayId===a}))){var l=e.getLevelsForPathway(s).map((function(t){var e=new x(t.attrs);e["PATHWAY-ID"]=a;var r=e.AUDIO&&e.AUDIO+"_clone_"+a,s=e.SUBTITLES&&e.SUBTITLES+"_clone_"+a;r&&(i[e.AUDIO]=r,e.AUDIO=r),s&&(n[e.SUBTITLES]=s,e.SUBTITLES=s);var l=qs(t.uri,e["STABLE-VARIANT-ID"],"PER-VARIANT-URIS",o),u=new or({attrs:e,audioCodec:t.audioCodec,bitrate:t.bitrate,height:t.height,name:t.name,url:l,videoCodec:t.videoCodec,width:t.width});if(t.audioGroups)for(var h=1;h<t.audioGroups.length;h++)u.addGroupId("audio",t.audioGroups[h]+"_clone_"+a);if(t.subtitleGroups)for(var d=1;d<t.subtitleGroups.length;d++)u.addGroupId("text",t.subtitleGroups[d]+"_clone_"+a);return u}));r.push.apply(r,l),js(e.audioTracks,i,o,a),js(e.subtitleTracks,n,o,a)}}))}},e.loadSteeringManifest=function(t){var e,r=this,i=this.hls.config,n=i.loader;this.loader&&this.loader.destroy(),this.loader=new n(i);try{e=new self.URL(t)}catch(e){return this.enabled=!1,void this.log("Failed to parse Steering Manifest URI: "+t)}if("data:"!==e.protocol){var a=0|(this.hls.bandwidthEstimate||i.abrEwmaDefaultEstimate);e.searchParams.set("_HLS_pathway",this.pathwayId),e.searchParams.set("_HLS_throughput",""+a)}var s={responseType:"json",url:e.href},o=i.steeringManifestLoadPolicy.default,l=o.errorRetry||o.timeoutRetry||{},u={loadPolicy:o,timeout:o.maxLoadTimeMs,maxRetry:l.maxNumRetry||0,retryDelay:l.retryDelayMs||0,maxRetryDelay:l.maxRetryDelayMs||0},h={onSuccess:function(t,i,n,a){r.log('Loaded steering manifest: "'+e+'"');var s=t.data;if(1===s.VERSION){r.updated=performance.now(),r.timeToLoad=s.TTL;var o=s["RELOAD-URI"],l=s["PATHWAY-CLONES"],u=s["PATHWAY-PRIORITY"];if(o)try{r.uri=new self.URL(o,e).href}catch(t){return r.enabled=!1,void r.log("Failed to parse Steering Manifest RELOAD-URI: "+o)}r.scheduleRefresh(r.uri||n.url),l&&r.clonePathways(l);var h={steeringManifest:s,url:e.toString()};r.hls.trigger(S.STEERING_MANIFEST_LOADED,h),u&&r.updatePathwayPriority(u)}else r.log("Steering VERSION "+s.VERSION+" not supported!")},onError:function(t,e,i,n){if(r.log("Error loading steering manifest: "+t.code+" "+t.text+" ("+e.url+")"),r.stopLoad(),410===t.code)return r.enabled=!1,void r.log("Steering manifest "+e.url+" no longer available");var a=1e3*r.timeToLoad;if(429!==t.code)r.scheduleRefresh(r.uri||e.url,a);else{var s=r.loader;if("function"==typeof(null==s?void 0:s.getResponseHeader)){var o=s.getResponseHeader("Retry-After");o&&(a=1e3*parseFloat(o))}r.log("Steering manifest "+e.url+" rate limited")}},onTimeout:function(t,e,i){r.log("Timeout loading steering manifest ("+e.url+")"),r.scheduleRefresh(r.uri||e.url)}};this.log("Requesting steering manifest: "+e),this.loader.load(s,u,h)},e.scheduleRefresh=function(t,e){var r=this;void 0===e&&(e=1e3*this.timeToLoad),this.clearTimeout(),this.reloadTimer=self.setTimeout((function(){var e,i=null==(e=r.hls)?void 0:e.media;!i||i.ended?r.scheduleRefresh(t,1e3*r.timeToLoad):r.loadSteeringManifest(t)}),e)},t}();function js(t,e,r,i){t&&Object.keys(e).forEach((function(n){var a=t.filter((function(t){return t.groupId===n})).map((function(t){var a=o({},t);return a.details=void 0,a.attrs=new x(a.attrs),a.url=a.attrs.URI=qs(t.url,t.attrs["STABLE-RENDITION-ID"],"PER-RENDITION-URIS",r),a.groupId=a.attrs["GROUP-ID"]=e[n],a.attrs["PATHWAY-ID"]=i,a}));t.push.apply(t,a)}))}function qs(t,e,r,i){var n,a=i.HOST,s=i.PARAMS,o=i[r];e&&(n=null==o?void 0:o[e])&&(t=n);var l=new self.URL(t);return a&&!n&&(l.host=a),s&&Object.keys(s).sort().forEach((function(t){t&&l.searchParams.set(t,s[t])})),l.href}var Xs=/^age:\s*[\d.]+\s*$/im,zs=function(){function t(t){this.xhrSetup=void 0,this.requestTimeout=void 0,this.retryTimeout=void 0,this.retryDelay=void 0,this.config=null,this.callbacks=null,this.context=null,this.loader=null,this.stats=void 0,this.xhrSetup=t&&t.xhrSetup||null,this.stats=new M,this.retryDelay=0}var e=t.prototype;return e.destroy=function(){this.callbacks=null,this.abortInternal(),this.loader=null,this.config=null,this.context=null,this.xhrSetup=null},e.abortInternal=function(){var t=this.loader;self.clearTimeout(this.requestTimeout),self.clearTimeout(this.retryTimeout),t&&(t.onreadystatechange=null,t.onprogress=null,4!==t.readyState&&(this.stats.aborted=!0,t.abort()))},e.abort=function(){var t;this.abortInternal(),null!=(t=this.callbacks)&&t.onAbort&&this.callbacks.onAbort(this.stats,this.context,this.loader)},e.load=function(t,e,r){if(this.stats.loading.start)throw new Error("Loader can only be used once.");this.stats.loading.start=self.performance.now(),this.context=t,this.config=e,this.callbacks=r,this.loadInternal()},e.loadInternal=function(){var t=this,e=this.config,r=this.context;if(e&&r){var i=this.loader=new self.XMLHttpRequest,n=this.stats;n.loading.first=0,n.loaded=0,n.aborted=!1;var a=this.xhrSetup;a?Promise.resolve().then((function(){if(t.loader===i&&!t.stats.aborted)return a(i,r.url)})).catch((function(e){if(t.loader===i&&!t.stats.aborted)return i.open("GET",r.url,!0),a(i,r.url)})).then((function(){t.loader!==i||t.stats.aborted||t.openAndSendXhr(i,r,e)})).catch((function(e){t.callbacks.onError({code:i.status,text:e.message},r,i,n)})):this.openAndSendXhr(i,r,e)}},e.openAndSendXhr=function(t,e,r){t.readyState||t.open("GET",e.url,!0);var i=e.headers,n=r.loadPolicy,a=n.maxTimeToFirstByteMs,s=n.maxLoadTimeMs;if(i)for(var o in i)t.setRequestHeader(o,i[o]);e.rangeEnd&&t.setRequestHeader("Range","bytes="+e.rangeStart+"-"+(e.rangeEnd-1)),t.onreadystatechange=this.readystatechange.bind(this),t.onprogress=this.loadprogress.bind(this),t.responseType=e.responseType,self.clearTimeout(this.requestTimeout),r.timeout=a&&y(a)?a:s,this.requestTimeout=self.setTimeout(this.loadtimeout.bind(this),r.timeout),t.send()},e.readystatechange=function(){var t=this.context,e=this.loader,r=this.stats;if(t&&e){var i=e.readyState,n=this.config;if(!r.aborted&&i>=2&&(0===r.loading.first&&(r.loading.first=Math.max(self.performance.now(),r.loading.start),n.timeout!==n.loadPolicy.maxLoadTimeMs&&(self.clearTimeout(this.requestTimeout),n.timeout=n.loadPolicy.maxLoadTimeMs,this.requestTimeout=self.setTimeout(this.loadtimeout.bind(this),n.loadPolicy.maxLoadTimeMs-(r.loading.first-r.loading.start)))),4===i)){self.clearTimeout(this.requestTimeout),e.onreadystatechange=null,e.onprogress=null;var a=e.status,s="text"!==e.responseType;if(a>=200&&a<300&&(s&&e.response||null!==e.responseText)){r.loading.end=Math.max(self.performance.now(),r.loading.first);var o=s?e.response:e.responseText,l="arraybuffer"===e.responseType?o.byteLength:o.length;if(r.loaded=r.total=l,r.bwEstimate=8e3*r.total/(r.loading.end-r.loading.first),!this.callbacks)return;var u=this.callbacks.onProgress;if(u&&u(r,t,o,e),!this.callbacks)return;var h={url:e.responseURL,data:o,code:a};this.callbacks.onSuccess(h,r,t,e)}else{var d=n.loadPolicy.errorRetry;Sr(d,r.retry,!1,{url:t.url,data:void 0,code:a})?this.retry(d):(w.error(a+" while loading "+t.url),this.callbacks.onError({code:a,text:e.statusText},t,e,r))}}}},e.loadtimeout=function(){if(this.config){var t=this.config.loadPolicy.timeoutRetry;if(Sr(t,this.stats.retry,!0))this.retry(t);else{var e;w.warn("timeout while loading "+(null==(e=this.context)?void 0:e.url));var r=this.callbacks;r&&(this.abortInternal(),r.onTimeout(this.stats,this.context,this.loader))}}},e.retry=function(t){var e=this.context,r=this.stats;this.retryDelay=Er(t,r.retry),r.retry++,w.warn((status?"HTTP Status "+status:"Timeout")+" while loading "+(null==e?void 0:e.url)+", retrying "+r.retry+"/"+t.maxNumRetry+" in "+this.retryDelay+"ms"),this.abortInternal(),this.loader=null,self.clearTimeout(this.retryTimeout),this.retryTimeout=self.setTimeout(this.loadInternal.bind(this),this.retryDelay)},e.loadprogress=function(t){var e=this.stats;e.loaded=t.loaded,t.lengthComputable&&(e.total=t.total)},e.getCacheAge=function(){var t=null;if(this.loader&&Xs.test(this.loader.getAllResponseHeaders())){var e=this.loader.getResponseHeader("age");t=e?parseFloat(e):null}return t},e.getResponseHeader=function(t){return this.loader&&new RegExp("^"+t+":\\s*[\\d.]+\\s*$","im").test(this.loader.getAllResponseHeaders())?this.loader.getResponseHeader(t):null},t}(),Qs=/(\d+)-(\d+)\/(\d+)/,Js=function(){function t(t){this.fetchSetup=void 0,this.requestTimeout=void 0,this.request=null,this.response=null,this.controller=void 0,this.context=null,this.config=null,this.callbacks=null,this.stats=void 0,this.loader=null,this.fetchSetup=t.fetchSetup||$s,this.controller=new self.AbortController,this.stats=new M}var e=t.prototype;return e.destroy=function(){this.loader=this.callbacks=this.context=this.config=this.request=null,this.abortInternal(),this.response=null,this.fetchSetup=this.controller=this.stats=null},e.abortInternal=function(){this.controller&&!this.stats.loading.end&&(this.stats.aborted=!0,this.controller.abort())},e.abort=function(){var t;this.abortInternal(),null!=(t=this.callbacks)&&t.onAbort&&this.callbacks.onAbort(this.stats,this.context,this.response)},e.load=function(t,e,r){var i=this,n=this.stats;if(n.loading.start)throw new Error("Loader can only be used once.");n.loading.start=self.performance.now();var a=function(t,e){var r={method:"GET",mode:"cors",credentials:"same-origin",signal:e,headers:new self.Headers(o({},t.headers))};return t.rangeEnd&&r.headers.set("Range","bytes="+t.rangeStart+"-"+String(t.rangeEnd-1)),r}(t,this.controller.signal),s=r.onProgress,l="arraybuffer"===t.responseType,u=l?"byteLength":"length",h=e.loadPolicy,d=h.maxTimeToFirstByteMs,c=h.maxLoadTimeMs;this.context=t,this.config=e,this.callbacks=r,this.request=this.fetchSetup(t,a),self.clearTimeout(this.requestTimeout),e.timeout=d&&y(d)?d:c,this.requestTimeout=self.setTimeout((function(){i.abortInternal(),r.onTimeout(n,t,i.response)}),e.timeout),self.fetch(this.request).then((function(a){i.response=i.loader=a;var o=Math.max(self.performance.now(),n.loading.start);if(self.clearTimeout(i.requestTimeout),e.timeout=c,i.requestTimeout=self.setTimeout((function(){i.abortInternal(),r.onTimeout(n,t,i.response)}),c-(o-n.loading.start)),!a.ok){var u=a.status,h=a.statusText;throw new to(h||"fetch, bad network response",u,a)}return n.loading.first=o,n.total=function(t){var e=t.get("Content-Range");if(e){var r=function(t){var e=Qs.exec(t);if(e)return parseInt(e[2])-parseInt(e[1])+1}(e);if(y(r))return r}var i=t.get("Content-Length");if(i)return parseInt(i)}(a.headers)||n.total,s&&y(e.highWaterMark)?i.loadProgressively(a,n,t,e.highWaterMark,s):l?a.arrayBuffer():"json"===t.responseType?a.json():a.text()})).then((function(a){var o=i.response;if(!o)throw new Error("loader destroyed");self.clearTimeout(i.requestTimeout),n.loading.end=Math.max(self.performance.now(),n.loading.first);var l=a[u];l&&(n.loaded=n.total=l);var h={url:o.url,data:a,code:o.status};s&&!y(e.highWaterMark)&&s(n,t,a,o),r.onSuccess(h,n,t,o)})).catch((function(e){if(self.clearTimeout(i.requestTimeout),!n.aborted){var a=e&&e.code||0,s=e?e.message:null;r.onError({code:a,text:s},t,e?e.details:null,n)}}))},e.getCacheAge=function(){var t=null;if(this.response){var e=this.response.headers.get("age");t=e?parseFloat(e):null}return t},e.getResponseHeader=function(t){return this.response?this.response.headers.get(t):null},e.loadProgressively=function(t,e,r,i,n){void 0===i&&(i=0);var a=new xi,s=t.body.getReader();return function o(){return s.read().then((function(s){if(s.done)return a.dataLength&&n(e,r,a.flush(),t),Promise.resolve(new ArrayBuffer(0));var l=s.value,u=l.length;return e.loaded+=u,u<i||a.dataLength?(a.push(l),a.dataLength>=i&&n(e,r,a.flush(),t)):n(e,r,l,t),o()})).catch((function(){return Promise.reject()}))}()},t}();function $s(t,e){return new self.Request(t.url,e)}var Zs,to=function(t){function e(e,r,i){var n;return(n=t.call(this,e)||this).code=void 0,n.details=void 0,n.code=r,n.details=i,n}return l(e,t),e}(c(Error)),eo=/\s/,ro=i(i({autoStartLoad:!0,startPosition:-1,defaultAudioCodec:void 0,debug:!1,capLevelOnFPSDrop:!1,capLevelToPlayerSize:!1,ignoreDevicePixelRatio:!1,preferManagedMediaSource:!0,initialLiveManifestSize:1,maxBufferLength:30,backBufferLength:1/0,frontBufferFlushThreshold:1/0,maxBufferSize:6e7,maxBufferHole:.1,highBufferWatchdogPeriod:2,nudgeOffset:.1,nudgeMaxRetry:3,maxFragLookUpTolerance:.25,liveSyncDurationCount:3,liveMaxLatencyDurationCount:1/0,liveSyncDuration:void 0,liveMaxLatencyDuration:void 0,maxLiveSyncPlaybackRate:1,liveDurationInfinity:!1,liveBackBufferLength:null,maxMaxBufferLength:600,enableWorker:!0,workerPath:null,enableSoftwareAES:!0,startLevel:void 0,startFragPrefetch:!1,fpsDroppedMonitoringPeriod:5e3,fpsDroppedMonitoringThreshold:.2,appendErrorMaxRetry:3,loader:zs,fLoader:void 0,pLoader:void 0,xhrSetup:void 0,licenseXhrSetup:void 0,licenseResponseCallback:void 0,abrController:jr,bufferController:na,capLevelController:ts,errorController:Pr,fpsController:es,stretchShortVideoTrack:!1,maxAudioFramesDrift:1,forceKeyFrameOnDiscontinuity:!0,abrEwmaFastLive:3,abrEwmaSlowLive:9,abrEwmaFastVoD:3,abrEwmaSlowVoD:9,abrEwmaDefaultEstimate:5e5,abrEwmaDefaultEstimateMax:5e6,abrBandWidthFactor:.95,abrBandWidthUpFactor:.7,abrMaxWithRealBitrate:!1,maxStarvationDelay:4,maxLoadingDelay:4,minAutoBitrate:0,emeEnabled:!1,widevineLicenseUrl:void 0,drmSystems:{},drmSystemOptions:{},requestMediaKeySystemAccessFunc:ot,testBandwidth:!0,progressive:!1,lowLatencyMode:!0,cmcd:void 0,enableDateRangeMetadataCues:!0,enableEmsgMetadataCues:!0,enableID3MetadataCues:!0,useMediaCapabilities:!0,certLoadPolicy:{default:{maxTimeToFirstByteMs:8e3,maxLoadTimeMs:2e4,timeoutRetry:null,errorRetry:null}},keyLoadPolicy:{default:{maxTimeToFirstByteMs:8e3,maxLoadTimeMs:2e4,timeoutRetry:{maxNumRetry:1,retryDelayMs:1e3,maxRetryDelayMs:2e4,backoff:"linear"},errorRetry:{maxNumRetry:8,retryDelayMs:1e3,maxRetryDelayMs:2e4,backoff:"linear"}}},manifestLoadPolicy:{default:{maxTimeToFirstByteMs:1/0,maxLoadTimeMs:2e4,timeoutRetry:{maxNumRetry:2,retryDelayMs:0,maxRetryDelayMs:0},errorRetry:{maxNumRetry:1,retryDelayMs:1e3,maxRetryDelayMs:8e3}}},playlistLoadPolicy:{default:{maxTimeToFirstByteMs:1e4,maxLoadTimeMs:2e4,timeoutRetry:{maxNumRetry:2,retryDelayMs:0,maxRetryDelayMs:0},errorRetry:{maxNumRetry:2,retryDelayMs:1e3,maxRetryDelayMs:8e3}}},fragLoadPolicy:{default:{maxTimeToFirstByteMs:1e4,maxLoadTimeMs:12e4,timeoutRetry:{maxNumRetry:4,retryDelayMs:0,maxRetryDelayMs:0},errorRetry:{maxNumRetry:6,retryDelayMs:1e3,maxRetryDelayMs:8e3}}},steeringManifestLoadPolicy:{default:{maxTimeToFirstByteMs:1e4,maxLoadTimeMs:2e4,timeoutRetry:{maxNumRetry:2,retryDelayMs:0,maxRetryDelayMs:0},errorRetry:{maxNumRetry:1,retryDelayMs:1e3,maxRetryDelayMs:8e3}}},manifestLoadingTimeOut:1e4,manifestLoadingMaxRetry:1,manifestLoadingRetryDelay:1e3,manifestLoadingMaxRetryTimeout:64e3,levelLoadingTimeOut:1e4,levelLoadingMaxRetry:4,levelLoadingRetryDelay:1e3,levelLoadingMaxRetryTimeout:64e3,fragLoadingTimeOut:2e4,fragLoadingMaxRetry:6,fragLoadingRetryDelay:1e3,fragLoadingMaxRetryTimeout:64e3},{cueHandler:{newCue:function(t,e,r,i){for(var n,a,s,o,l,u=[],h=self.VTTCue||self.TextTrackCue,d=0;d<i.rows.length;d++)if(s=!0,o=0,l="",!(n=i.rows[d]).isEmpty()){for(var c,f=0;f<n.chars.length;f++)eo.test(n.chars[f].uchar)&&s?o++:(l+=n.chars[f].uchar,s=!1);n.cueStartTime=e,e===r&&(r+=1e-4),o>=16?o--:o++;var g=Pa(l.trim()),v=Ua(e,r,g);null!=t&&null!=(c=t.cues)&&c.getCueById(v)||((a=new h(e,r,g)).id=v,a.line=d+1,a.align="left",a.position=10+Math.min(80,10*Math.floor(8*o/32)),u.push(a))}return t&&u.length&&(u.sort((function(t,e){return"auto"===t.line||"auto"===e.line?0:t.line>8&&e.line>8?e.line-t.line:t.line-e.line})),u.forEach((function(e){return Ke(t,e)}))),u}},enableWebVTT:!0,enableIMSC1:!0,enableCEA708Captions:!0,captionsTextTrack1Label:"English",captionsTextTrack1LanguageCode:"en",captionsTextTrack2Label:"Spanish",captionsTextTrack2LanguageCode:"es",captionsTextTrack3Label:"Unknown CC",captionsTextTrack3LanguageCode:"",captionsTextTrack4Label:"Unknown CC",captionsTextTrack4LanguageCode:"",renderTextTracksNatively:!0}),{},{subtitleStreamController:Zn,subtitleTrackController:ea,timelineController:Ja,audioStreamController:Jn,audioTrackController:$n,emeController:is,cmcdController:Ys,contentSteeringController:Ws});function io(t){return t&&"object"==typeof t?Array.isArray(t)?t.map(io):Object.keys(t).reduce((function(e,r){return e[r]=io(t[r]),e}),{}):t}function no(t){var e=t.loader;e!==Js&&e!==zs?(w.log("[config]: Custom loader detected, cannot enable progressive streaming"),t.progressive=!1):function(){if(self.fetch&&self.AbortController&&self.ReadableStream&&self.Request)try{return new self.ReadableStream({}),!0}catch(t){}return!1}()&&(t.loader=Js,t.progressive=!0,t.enableSoftwareAES=!0,w.log("[config]: Progressive streaming enabled, using FetchLoader"))}var ao=function(t){function e(e,r){var i;return(i=t.call(this,e,"[level-controller]")||this)._levels=[],i._firstLevel=-1,i._maxAutoLevel=-1,i._startLevel=void 0,i.currentLevel=null,i.currentLevelIndex=-1,i.manualLevelIndex=-1,i.steering=void 0,i.onParsedComplete=void 0,i.steering=r,i._registerListeners(),i}l(e,t);var r=e.prototype;return r._registerListeners=function(){var t=this.hls;t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.on(S.LEVEL_LOADED,this.onLevelLoaded,this),t.on(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this),t.on(S.ERROR,this.onError,this)},r._unregisterListeners=function(){var t=this.hls;t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_LOADED,this.onManifestLoaded,this),t.off(S.LEVEL_LOADED,this.onLevelLoaded,this),t.off(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this),t.off(S.ERROR,this.onError,this)},r.destroy=function(){this._unregisterListeners(),this.steering=null,this.resetLevels(),t.prototype.destroy.call(this)},r.stopLoad=function(){this._levels.forEach((function(t){t.loadError=0,t.fragmentError=0})),t.prototype.stopLoad.call(this)},r.resetLevels=function(){this._startLevel=void 0,this.manualLevelIndex=-1,this.currentLevelIndex=-1,this.currentLevel=null,this._levels=[],this._maxAutoLevel=-1},r.onManifestLoading=function(t,e){this.resetLevels()},r.onManifestLoaded=function(t,e){var r=this.hls.config.preferManagedMediaSource,i=[],n={},a={},s=!1,o=!1,l=!1;e.levels.forEach((function(t){var e,u,h=t.attrs,d=t.audioCodec,c=t.videoCodec;-1!==(null==(e=d)?void 0:e.indexOf("mp4a.40.34"))&&(Zs||(Zs=/chrome|firefox/i.test(navigator.userAgent)),Zs&&(t.audioCodec=d=void 0)),d&&(t.audioCodec=d=ve(d,r)),0===(null==(u=c)?void 0:u.indexOf("avc1"))&&(c=t.videoCodec=function(t){for(var e=t.split(","),r=0;r<e.length;r++){var i=e[r].split(".");if(i.length>2){var n=i.shift()+".";n+=parseInt(i.shift()).toString(16),n+=("000"+parseInt(i.shift()).toString(16)).slice(-4),e[r]=n}}return e.join(",")}(c));var f=t.width,g=t.height,v=t.unknownCodecs;if(s||(s=!(!f||!g)),o||(o=!!c),l||(l=!!d),!(null!=v&&v.length||d&&!le(d,"audio",r)||c&&!le(c,"video",r))){var m=h.CODECS,p=h["FRAME-RATE"],y=h["HDCP-LEVEL"],E=h["PATHWAY-ID"],T=h.RESOLUTION,S=h["VIDEO-RANGE"],L=(E||".")+"-"+t.bitrate+"-"+T+"-"+p+"-"+m+"-"+S+"-"+y;if(n[L])if(n[L].uri===t.url||t.attrs["PATHWAY-ID"])n[L].addGroupId("audio",h.AUDIO),n[L].addGroupId("text",h.SUBTITLES);else{var A=a[L]+=1;t.attrs["PATHWAY-ID"]=new Array(A+1).join(".");var R=new or(t);n[L]=R,i.push(R)}else{var b=new or(t);n[L]=b,a[L]=1,i.push(b)}}})),this.filterAndSortMediaOptions(i,e,s,o,l)},r.filterAndSortMediaOptions=function(t,e,r,i,n){var a=this,s=[],o=[],l=t;if((r||i)&&n&&(l=l.filter((function(t){var e,r=t.videoCodec,i=t.videoRange,n=t.width,a=t.height;return(!!r||!(!n||!a))&&!!(e=i)&&er.indexOf(e)>-1}))),0!==l.length){if(e.audioTracks){var u=this.hls.config.preferManagedMediaSource;so(s=e.audioTracks.filter((function(t){return!t.audioCodec||le(t.audioCodec,"audio",u)})))}e.subtitles&&so(o=e.subtitles);var h=l.slice(0);l.sort((function(t,e){if(t.attrs["HDCP-LEVEL"]!==e.attrs["HDCP-LEVEL"])return(t.attrs["HDCP-LEVEL"]||"")>(e.attrs["HDCP-LEVEL"]||"")?1:-1;if(r&&t.height!==e.height)return t.height-e.height;if(t.frameRate!==e.frameRate)return t.frameRate-e.frameRate;if(t.videoRange!==e.videoRange)return er.indexOf(t.videoRange)-er.indexOf(e.videoRange);if(t.videoCodec!==e.videoCodec){var i=de(t.videoCodec),n=de(e.videoCodec);if(i!==n)return n-i}if(t.uri===e.uri&&t.codecSet!==e.codecSet){var a=ce(t.codecSet),s=ce(e.codecSet);if(a!==s)return s-a}return t.averageBitrate!==e.averageBitrate?t.averageBitrate-e.averageBitrate:0}));var d=h[0];if(this.steering&&(l=this.steering.filterParsedLevels(l)).length!==h.length)for(var c=0;c<h.length;c++)if(h[c].pathwayId===l[0].pathwayId){d=h[c];break}this._levels=l;for(var f=0;f<l.length;f++)if(l[f]===d){var g;this._firstLevel=f;var v=d.bitrate,m=this.hls.bandwidthEstimate;if(this.log("manifest loaded, "+l.length+" level(s) found, first bitrate: "+v),void 0===(null==(g=this.hls.userConfig)?void 0:g.abrEwmaDefaultEstimate)){var p=Math.min(v,this.hls.config.abrEwmaDefaultEstimateMax);p>m&&m===ro.abrEwmaDefaultEstimate&&(this.hls.bandwidthEstimate=p)}break}var y=n&&!i,E={levels:l,audioTracks:s,subtitleTracks:o,sessionData:e.sessionData,sessionKeys:e.sessionKeys,firstLevel:this._firstLevel,stats:e.stats,audio:n,video:i,altAudio:!y&&s.some((function(t){return!!t.url}))};this.hls.trigger(S.MANIFEST_PARSED,E),(this.hls.config.autoStartLoad||this.hls.forceStartLoad)&&this.hls.startLoad(this.hls.config.startPosition)}else Promise.resolve().then((function(){if(a.hls){e.levels.length&&a.warn("One or more CODECS in variant not supported: "+JSON.stringify(e.levels[0].attrs));var t=new Error("no level with compatible codecs found in manifest");a.hls.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.MANIFEST_INCOMPATIBLE_CODECS_ERROR,fatal:!0,url:e.url,error:t,reason:t.message})}}))},r.onError=function(t,e){!e.fatal&&e.context&&e.context.type===_e&&e.context.level===this.level&&this.checkRetry(e)},r.onFragBuffered=function(t,e){var r=e.frag;if(void 0!==r&&r.type===Fe){var i=r.elementaryStreams;if(!Object.keys(i).some((function(t){return!!i[t]})))return;var n=this._levels[r.level];null!=n&&n.loadError&&(this.log("Resetting level error count of "+n.loadError+" on frag buffered"),n.loadError=0)}},r.onLevelLoaded=function(t,e){var r,i,n=e.level,a=e.details,s=this._levels[n];if(!s)return this.warn("Invalid level index "+n),void(null!=(i=e.deliveryDirectives)&&i.skip&&(a.deltaUpdateFailed=!0));n===this.currentLevelIndex?(0===s.fragmentError&&(s.loadError=0),this.playlistLoaded(n,e,s.details)):null!=(r=e.deliveryDirectives)&&r.skip&&(a.deltaUpdateFailed=!0)},r.loadPlaylist=function(e){t.prototype.loadPlaylist.call(this);var r=this.currentLevelIndex,i=this.currentLevel;if(i&&this.shouldLoadPlaylist(i)){var n=i.uri;if(e)try{n=e.addDirectives(n)}catch(t){this.warn("Could not construct new URL with HLS Delivery Directives: "+t)}var a=i.attrs["PATHWAY-ID"];this.log("Loading level index "+r+(void 0!==(null==e?void 0:e.msn)?" at sn "+e.msn+" part "+e.part:"")+" with"+(a?" Pathway "+a:"")+" "+n),this.clearTimer(),this.hls.trigger(S.LEVEL_LOADING,{url:n,level:r,pathwayId:i.attrs["PATHWAY-ID"],id:0,deliveryDirectives:e||null})}},r.removeLevel=function(t){var e,r=this,i=this._levels.filter((function(e,i){return i!==t||(r.steering&&r.steering.removeLevel(e),e===r.currentLevel&&(r.currentLevel=null,r.currentLevelIndex=-1,e.details&&e.details.fragments.forEach((function(t){return t.level=-1}))),!1)}));mr(i),this._levels=i,this.currentLevelIndex>-1&&null!=(e=this.currentLevel)&&e.details&&(this.currentLevelIndex=this.currentLevel.details.fragments[0].level),this.hls.trigger(S.LEVELS_UPDATED,{levels:i})},r.onLevelsUpdated=function(t,e){var r=e.levels;this._levels=r},r.checkMaxAutoUpdated=function(){var t=this.hls,e=t.autoLevelCapping,r=t.maxAutoLevel,i=t.maxHdcpLevel;this._maxAutoLevel!==r&&(this._maxAutoLevel=r,this.hls.trigger(S.MAX_AUTO_LEVEL_UPDATED,{autoLevelCapping:e,levels:this.levels,maxAutoLevel:r,minAutoLevel:this.hls.minAutoLevel,maxHdcpLevel:i}))},s(e,[{key:"levels",get:function(){return 0===this._levels.length?null:this._levels}},{key:"level",get:function(){return this.currentLevelIndex},set:function(t){var e=this._levels;if(0!==e.length){if(t<0||t>=e.length){var r=new Error("invalid level idx"),i=t<0;if(this.hls.trigger(S.ERROR,{type:L.OTHER_ERROR,details:A.LEVEL_SWITCH_ERROR,level:t,fatal:i,error:r,reason:r.message}),i)return;t=Math.min(t,e.length-1)}var n=this.currentLevelIndex,a=this.currentLevel,s=a?a.attrs["PATHWAY-ID"]:void 0,o=e[t],l=o.attrs["PATHWAY-ID"];if(this.currentLevelIndex=t,this.currentLevel=o,n!==t||!o.details||!a||s!==l){this.log("Switching to level "+t+" ("+(o.height?o.height+"p ":"")+(o.videoRange?o.videoRange+" ":"")+(o.codecSet?o.codecSet+" ":"")+"@"+o.bitrate+")"+(l?" with Pathway "+l:"")+" from level "+n+(s?" with Pathway "+s:""));var u={level:t,attrs:o.attrs,details:o.details,bitrate:o.bitrate,averageBitrate:o.averageBitrate,maxBitrate:o.maxBitrate,realBitrate:o.realBitrate,width:o.width,height:o.height,codecSet:o.codecSet,audioCodec:o.audioCodec,videoCodec:o.videoCodec,audioGroups:o.audioGroups,subtitleGroups:o.subtitleGroups,loaded:o.loaded,loadError:o.loadError,fragmentError:o.fragmentError,name:o.name,id:o.id,uri:o.uri,url:o.url,urlId:0,audioGroupIds:o.audioGroupIds,textGroupIds:o.textGroupIds};this.hls.trigger(S.LEVEL_SWITCHING,u);var h=o.details;if(!h||h.live){var d=this.switchParams(o.uri,null==a?void 0:a.details,h);this.loadPlaylist(d)}}}}},{key:"manualLevel",get:function(){return this.manualLevelIndex},set:function(t){this.manualLevelIndex=t,void 0===this._startLevel&&(this._startLevel=t),-1!==t&&(this.level=t)}},{key:"firstLevel",get:function(){return this._firstLevel},set:function(t){this._firstLevel=t}},{key:"startLevel",get:function(){if(void 0===this._startLevel){var t=this.hls.config.startLevel;return void 0!==t?t:this.hls.firstAutoLevel}return this._startLevel},set:function(t){this._startLevel=t}},{key:"nextLoadLevel",get:function(){return-1!==this.manualLevelIndex?this.manualLevelIndex:this.hls.nextAutoLevel},set:function(t){this.level=t,-1===this.manualLevelIndex&&(this.hls.nextAutoLevel=t)}}]),e}(Fr);function so(t){var e={};t.forEach((function(t){var r=t.groupId||"";t.id=e[r]=e[r]||0,e[r]++}))}var oo=function(){function t(t){this.config=void 0,this.keyUriToKeyInfo={},this.emeController=null,this.config=t}var e=t.prototype;return e.abort=function(t){for(var e in this.keyUriToKeyInfo){var r=this.keyUriToKeyInfo[e].loader;if(r){var i;if(t&&t!==(null==(i=r.context)?void 0:i.frag.type))return;r.abort()}}},e.detach=function(){for(var t in this.keyUriToKeyInfo){var e=this.keyUriToKeyInfo[t];(e.mediaKeySessionContext||e.decryptdata.isCommonEncryption)&&delete this.keyUriToKeyInfo[t]}},e.destroy=function(){for(var t in this.detach(),this.keyUriToKeyInfo){var e=this.keyUriToKeyInfo[t].loader;e&&e.destroy()}this.keyUriToKeyInfo={}},e.createKeyLoadError=function(t,e,r,i,n){return void 0===e&&(e=A.KEY_LOAD_ERROR),new fi({type:L.NETWORK_ERROR,details:e,fatal:!1,frag:t,response:n,error:r,networkDetails:i})},e.loadClear=function(t,e){var r=this;if(this.emeController&&this.config.emeEnabled)for(var i=t.sn,n=t.cc,a=function(){var t=e[s];if(n<=t.cc&&("initSegment"===i||"initSegment"===t.sn||i<t.sn))return r.emeController.selectKeySystemFormat(t).then((function(e){t.setKeyFormat(e)})),1},s=0;s<e.length&&!a();s++);},e.load=function(t){var e=this;return!t.decryptdata&&t.encrypted&&this.emeController?this.emeController.selectKeySystemFormat(t).then((function(r){return e.loadInternal(t,r)})):this.loadInternal(t)},e.loadInternal=function(t,e){var r,i;e&&t.setKeyFormat(e);var n=t.decryptdata;if(!n){var a=new Error(e?"Expected frag.decryptdata to be defined after setting format "+e:"Missing decryption data on fragment in onKeyLoading");return Promise.reject(this.createKeyLoadError(t,A.KEY_LOAD_ERROR,a))}var s=n.uri;if(!s)return Promise.reject(this.createKeyLoadError(t,A.KEY_LOAD_ERROR,new Error('Invalid key URI: "'+s+'"')));var o,l=this.keyUriToKeyInfo[s];if(null!=(r=l)&&r.decryptdata.key)return n.key=l.decryptdata.key,Promise.resolve({frag:t,keyInfo:l});if(null!=(i=l)&&i.keyLoadPromise)switch(null==(o=l.mediaKeySessionContext)?void 0:o.keyStatus){case void 0:case"status-pending":case"usable":case"usable-in-future":return l.keyLoadPromise.then((function(e){return n.key=e.keyInfo.decryptdata.key,{frag:t,keyInfo:l}}))}switch(l=this.keyUriToKeyInfo[s]={decryptdata:n,keyLoadPromise:null,loader:null,mediaKeySessionContext:null},n.method){case"ISO-23001-7":case"SAMPLE-AES":case"SAMPLE-AES-CENC":case"SAMPLE-AES-CTR":return"identity"===n.keyFormat?this.loadKeyHTTP(l,t):this.loadKeyEME(l,t);case"AES-128":return this.loadKeyHTTP(l,t);default:return Promise.reject(this.createKeyLoadError(t,A.KEY_LOAD_ERROR,new Error('Key supplied with unsupported METHOD: "'+n.method+'"')))}},e.loadKeyEME=function(t,e){var r={frag:e,keyInfo:t};if(this.emeController&&this.config.emeEnabled){var i=this.emeController.loadKey(r);if(i)return(t.keyLoadPromise=i.then((function(e){return t.mediaKeySessionContext=e,r}))).catch((function(e){throw t.keyLoadPromise=null,e}))}return Promise.resolve(r)},e.loadKeyHTTP=function(t,e){var r=this,n=this.config,a=new(0,n.loader)(n);return e.keyLoader=t.loader=a,t.keyLoadPromise=new Promise((function(s,o){var l={keyInfo:t,frag:e,responseType:"arraybuffer",url:t.decryptdata.uri},u=n.keyLoadPolicy.default,h={loadPolicy:u,timeout:u.maxLoadTimeMs,maxRetry:0,retryDelay:0,maxRetryDelay:0},d={onSuccess:function(t,e,i,n){var a=i.frag,l=i.keyInfo,u=i.url;if(!a.decryptdata||l!==r.keyUriToKeyInfo[u])return o(r.createKeyLoadError(a,A.KEY_LOAD_ERROR,new Error("after key load, decryptdata unset or changed"),n));l.decryptdata.key=a.decryptdata.key=new Uint8Array(t.data),a.keyLoader=null,l.loader=null,s({frag:a,keyInfo:l})},onError:function(t,n,a,s){r.resetLoader(n),o(r.createKeyLoadError(e,A.KEY_LOAD_ERROR,new Error("HTTP Error "+t.code+" loading key "+t.text),a,i({url:l.url,data:void 0},t)))},onTimeout:function(t,i,n){r.resetLoader(i),o(r.createKeyLoadError(e,A.KEY_LOAD_TIMEOUT,new Error("key loading timed out"),n))},onAbort:function(t,i,n){r.resetLoader(i),o(r.createKeyLoadError(e,A.INTERNAL_ABORTED,new Error("key loading aborted"),n))}};a.load(l,h,d)}))},e.resetLoader=function(t){var e=t.frag,r=t.keyInfo,i=t.url,n=r.loader;e.keyLoader===n&&(e.keyLoader=null,r.loader=null),delete this.keyUriToKeyInfo[i],n&&n.destroy()},t}();function lo(){return self.SourceBuffer||self.WebKitSourceBuffer}function uo(){if(!se())return!1;var t=lo();return!t||t.prototype&&"function"==typeof t.prototype.appendBuffer&&"function"==typeof t.prototype.remove}var ho=function(){function t(t,e,r,i){this.config=void 0,this.media=null,this.fragmentTracker=void 0,this.hls=void 0,this.nudgeRetry=0,this.stallReported=!1,this.stalled=null,this.moved=!1,this.seeking=!1,this.config=t,this.media=e,this.fragmentTracker=r,this.hls=i}var e=t.prototype;return e.destroy=function(){this.media=null,this.hls=this.fragmentTracker=null},e.poll=function(t,e){var r=this.config,i=this.media,n=this.stalled;if(null!==i){var a=i.currentTime,s=i.seeking,o=this.seeking&&!s,l=!this.seeking&&s;if(this.seeking=s,a===t)if(l||o)this.stalled=null;else if(i.paused&&!s||i.ended||0===i.playbackRate||!ri.getBuffered(i).length)this.nudgeRetry=0;else{var u=ri.bufferInfo(i,a,0),h=u.nextStart||0;if(s){var d=u.len>2,c=!h||e&&e.start<=a||h-a>2&&!this.fragmentTracker.getPartialFragment(a);if(d||c)return;this.moved=!1}if(!this.moved&&null!==this.stalled){var f;if(!(u.len>0||h))return;var g=Math.max(h,u.start||0)-a,v=this.hls.levels?this.hls.levels[this.hls.currentLevel]:null,m=(null==v||null==(f=v.details)?void 0:f.live)?2*v.details.targetduration:2,p=this.fragmentTracker.getPartialFragment(a);if(g>0&&(g<=m||p))return void(i.paused||this._trySkipBufferHole(p))}var y=self.performance.now();if(null!==n){var E=y-n;if(s||!(E>=250)||(this._reportStall(u),this.media)){var T=ri.bufferInfo(i,a,r.maxBufferHole);this._tryFixBufferStall(T,E)}}else this.stalled=y}else if(this.moved=!0,s||(this.nudgeRetry=0),null!==n){if(this.stallReported){var S=self.performance.now()-n;w.warn("playback not stuck anymore @"+a+", after "+Math.round(S)+"ms"),this.stallReported=!1}this.stalled=null}}},e._tryFixBufferStall=function(t,e){var r=this.config,i=this.fragmentTracker,n=this.media;if(null!==n){var a=n.currentTime,s=i.getPartialFragment(a);if(s&&(this._trySkipBufferHole(s)||!this.media))return;(t.len>r.maxBufferHole||t.nextStart&&t.nextStart-a<r.maxBufferHole)&&e>1e3*r.highBufferWatchdogPeriod&&(w.warn("Trying to nudge playhead over buffer-hole"),this.stalled=null,this._tryNudgeBuffer())}},e._reportStall=function(t){var e=this.hls,r=this.media;if(!this.stallReported&&r){this.stallReported=!0;var i=new Error("Playback stalling at @"+r.currentTime+" due to low buffer ("+JSON.stringify(t)+")");w.warn(i.message),e.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_STALLED_ERROR,fatal:!1,error:i,buffer:t.len})}},e._trySkipBufferHole=function(t){var e=this.config,r=this.hls,i=this.media;if(null===i)return 0;var n=i.currentTime,a=ri.bufferInfo(i,n,0),s=n<a.start?a.start:a.nextStart;if(s){var o=a.len<=e.maxBufferHole,l=a.len>0&&a.len<1&&i.readyState<3,u=s-n;if(u>0&&(o||l)){if(u>e.maxBufferHole){var h=this.fragmentTracker,d=!1;if(0===n){var c=h.getAppendedFrag(0,Fe);c&&s<c.end&&(d=!0)}if(!d){var f=t||h.getAppendedFrag(n,Fe);if(f){for(var g=!1,v=f.end;v<s;){var m=h.getPartialFragment(v);if(!m){g=!0;break}v+=m.duration}if(g)return 0}}}var p=Math.max(s+.05,n+.1);if(w.warn("skipping hole, adjusting currentTime from "+n+" to "+p),this.moved=!0,this.stalled=null,i.currentTime=p,t&&!t.gap){var y=new Error("fragment loaded with buffer holes, seeking from "+n+" to "+p);r.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_SEEK_OVER_HOLE,fatal:!1,error:y,reason:y.message,frag:t})}return p}}return 0},e._tryNudgeBuffer=function(){var t=this.config,e=this.hls,r=this.media,i=this.nudgeRetry;if(null!==r){var n=r.currentTime;if(this.nudgeRetry++,i<t.nudgeMaxRetry){var a=n+(i+1)*t.nudgeOffset,s=new Error("Nudging 'currentTime' from "+n+" to "+a);w.warn(s.message),r.currentTime=a,e.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_NUDGE_ON_STALL,error:s,fatal:!1})}else{var o=new Error("Playhead still not moving while enough data buffered @"+n+" after "+t.nudgeMaxRetry+" nudges");w.error(o.message),e.trigger(S.ERROR,{type:L.MEDIA_ERROR,details:A.BUFFER_STALLED_ERROR,error:o,fatal:!0})}}},t}(),co=function(t){function e(e,r,i){var n;return(n=t.call(this,e,r,i,"[stream-controller]",Fe)||this).audioCodecSwap=!1,n.gapController=null,n.level=-1,n._forceStartLoad=!1,n.altAudio=!1,n.audioOnly=!1,n.fragPlaying=null,n.onvplaying=null,n.onvseeked=null,n.fragLastKbps=0,n.couldBacktrack=!1,n.backtrackFragment=null,n.audioCodecSwitch=!1,n.videoBuffer=null,n._registerListeners(),n}l(e,t);var r=e.prototype;return r._registerListeners=function(){var t=this.hls;t.on(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.on(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.on(S.MANIFEST_LOADING,this.onManifestLoading,this),t.on(S.MANIFEST_PARSED,this.onManifestParsed,this),t.on(S.LEVEL_LOADING,this.onLevelLoading,this),t.on(S.LEVEL_LOADED,this.onLevelLoaded,this),t.on(S.FRAG_LOAD_EMERGENCY_ABORTED,this.onFragLoadEmergencyAborted,this),t.on(S.ERROR,this.onError,this),t.on(S.AUDIO_TRACK_SWITCHING,this.onAudioTrackSwitching,this),t.on(S.AUDIO_TRACK_SWITCHED,this.onAudioTrackSwitched,this),t.on(S.BUFFER_CREATED,this.onBufferCreated,this),t.on(S.BUFFER_FLUSHED,this.onBufferFlushed,this),t.on(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.on(S.FRAG_BUFFERED,this.onFragBuffered,this)},r._unregisterListeners=function(){var t=this.hls;t.off(S.MEDIA_ATTACHED,this.onMediaAttached,this),t.off(S.MEDIA_DETACHING,this.onMediaDetaching,this),t.off(S.MANIFEST_LOADING,this.onManifestLoading,this),t.off(S.MANIFEST_PARSED,this.onManifestParsed,this),t.off(S.LEVEL_LOADED,this.onLevelLoaded,this),t.off(S.FRAG_LOAD_EMERGENCY_ABORTED,this.onFragLoadEmergencyAborted,this),t.off(S.ERROR,this.onError,this),t.off(S.AUDIO_TRACK_SWITCHING,this.onAudioTrackSwitching,this),t.off(S.AUDIO_TRACK_SWITCHED,this.onAudioTrackSwitched,this),t.off(S.BUFFER_CREATED,this.onBufferCreated,this),t.off(S.BUFFER_FLUSHED,this.onBufferFlushed,this),t.off(S.LEVELS_UPDATED,this.onLevelsUpdated,this),t.off(S.FRAG_BUFFERED,this.onFragBuffered,this)},r.onHandlerDestroying=function(){this._unregisterListeners(),t.prototype.onHandlerDestroying.call(this)},r.startLoad=function(t){if(this.levels){var e=this.lastCurrentTime,r=this.hls;if(this.stopLoad(),this.setInterval(100),this.level=-1,!this.startFragRequested){var i=r.startLevel;-1===i&&(r.config.testBandwidth&&this.levels.length>1?(i=0,this.bitrateTest=!0):i=r.firstAutoLevel),r.nextLoadLevel=i,this.level=r.loadLevel,this.loadedmetadata=!1}e>0&&-1===t&&(this.log("Override startPosition with lastCurrentTime @"+e.toFixed(3)),t=e),this.state=Ti,this.nextLoadPosition=this.startPosition=this.lastCurrentTime=t,this.tick()}else this._forceStartLoad=!0,this.state=Ei},r.stopLoad=function(){this._forceStartLoad=!1,t.prototype.stopLoad.call(this)},r.doTick=function(){switch(this.state){case Ci:var t=this.levels,e=this.level,r=null==t?void 0:t[e],i=null==r?void 0:r.details;if(i&&(!i.live||this.levelLastLoaded===r)){if(this.waitForCdnTuneIn(i))break;this.state=Ti;break}if(this.hls.nextLoadLevel!==this.level){this.state=Ti;break}break;case Ai:var n,a=self.performance.now(),s=this.retryDate;if(!s||a>=s||null!=(n=this.media)&&n.seeking){var o=this.levels,l=this.level,u=null==o?void 0:o[l];this.resetStartWhenNotLoaded(u||null),this.state=Ti}}this.state===Ti&&this.doTickIdle(),this.onTickEnd()},r.onTickEnd=function(){t.prototype.onTickEnd.call(this),this.checkBuffer(),this.checkFragmentChanged()},r.doTickIdle=function(){var t=this.hls,e=this.levelLastLoaded,r=this.levels,i=this.media;if(null!==e&&(i||!this.startFragRequested&&t.config.startFragPrefetch)&&(!this.altAudio||!this.audioOnly)){var n=t.nextLoadLevel;if(null!=r&&r[n]){var a=r[n],s=this.getMainFwdBufferInfo();if(null!==s){var o=this.getLevelDetails();if(o&&this._streamEnded(s,o)){var l={};return this.altAudio&&(l.type="video"),this.hls.trigger(S.BUFFER_EOS,l),void(this.state=Di)}t.loadLevel!==n&&-1===t.manualLevel&&this.log("Adapting to level "+n+" from level "+this.level),this.level=t.nextLoadLevel=n;var u=a.details;if(!u||this.state===Ci||u.live&&this.levelLastLoaded!==a)return this.level=n,void(this.state=Ci);var h=s.len,d=this.getMaxBufferLength(a.maxBitrate);if(!(h>=d)){this.backtrackFragment&&this.backtrackFragment.start>s.end&&(this.backtrackFragment=null);var c=this.backtrackFragment?this.backtrackFragment.start:s.end,f=this.getNextFragment(c,u);if(this.couldBacktrack&&!this.fragPrevious&&f&&"initSegment"!==f.sn&&this.fragmentTracker.getState(f)!==Jr){var g,v=(null!=(g=this.backtrackFragment)?g:f).sn-u.startSN,m=u.fragments[v-1];m&&f.cc===m.cc&&(f=m,this.fragmentTracker.removeFragment(m))}else this.backtrackFragment&&s.len&&(this.backtrackFragment=null);if(f&&this.isLoopLoading(f,c)){if(!f.gap){var p=this.audioOnly&&!this.altAudio?O:N,y=(p===N?this.videoBuffer:this.mediaBuffer)||this.media;y&&this.afterBufferFlushed(y,p,Fe)}f=this.getNextFragmentLoopLoading(f,u,s,Fe,d)}f&&(!f.initSegment||f.initSegment.data||this.bitrateTest||(f=f.initSegment),this.loadFragment(f,a,c))}}}}},r.loadFragment=function(e,r,i){var n=this.fragmentTracker.getState(e);this.fragCurrent=e,n===Xr||n===Qr?"initSegment"===e.sn?this._loadInitSegment(e,r):this.bitrateTest?(this.log("Fragment "+e.sn+" of level "+e.level+" is being downloaded to test bitrate and will not be buffered"),this._loadBitrateTestFrag(e,r)):(this.startFragRequested=!0,t.prototype.loadFragment.call(this,e,r,i)):this.clearTrackerIfNeeded(e)},r.getBufferedFrag=function(t){return this.fragmentTracker.getBufferedFrag(t,Fe)},r.followingBufferedFrag=function(t){return t?this.getBufferedFrag(t.end+.5):null},r.immediateLevelSwitch=function(){this.abortCurrentFrag(),this.flushMainBuffer(0,Number.POSITIVE_INFINITY)},r.nextLevelSwitch=function(){var t=this.levels,e=this.media;if(null!=e&&e.readyState){var r,i=this.getAppendedFrag(e.currentTime);i&&i.start>1&&this.flushMainBuffer(0,i.start-1);var n=this.getLevelDetails();if(null!=n&&n.live){var a=this.getMainFwdBufferInfo();if(!a||a.len<2*n.targetduration)return}if(!e.paused&&t){var s=t[this.hls.nextLoadLevel],o=this.fragLastKbps;r=o&&this.fragCurrent?this.fragCurrent.duration*s.maxBitrate/(1e3*o)+1:0}else r=0;var l=this.getBufferedFrag(e.currentTime+r);if(l){var u=this.followingBufferedFrag(l);if(u){this.abortCurrentFrag();var h=u.maxStartPTS?u.maxStartPTS:u.start,d=u.duration,c=Math.max(l.end,h+Math.min(Math.max(d-this.config.maxFragLookUpTolerance,d*(this.couldBacktrack?.5:.125)),d*(this.couldBacktrack?.75:.25)));this.flushMainBuffer(c,Number.POSITIVE_INFINITY)}}}},r.abortCurrentFrag=function(){var t=this.fragCurrent;switch(this.fragCurrent=null,this.backtrackFragment=null,t&&(t.abortRequests(),this.fragmentTracker.removeFragment(t)),this.state){case Si:case Li:case Ai:case bi:case ki:this.state=Ti}this.nextLoadPosition=this.getLoadPosition()},r.flushMainBuffer=function(e,r){t.prototype.flushMainBuffer.call(this,e,r,this.altAudio?"video":null)},r.onMediaAttached=function(e,r){t.prototype.onMediaAttached.call(this,e,r);var i=r.media;this.onvplaying=this.onMediaPlaying.bind(this),this.onvseeked=this.onMediaSeeked.bind(this),i.addEventListener("playing",this.onvplaying),i.addEventListener("seeked",this.onvseeked),this.gapController=new ho(this.config,i,this.fragmentTracker,this.hls)},r.onMediaDetaching=function(){var e=this.media;e&&this.onvplaying&&this.onvseeked&&(e.removeEventListener("playing",this.onvplaying),e.removeEventListener("seeked",this.onvseeked),this.onvplaying=this.onvseeked=null,this.videoBuffer=null),this.fragPlaying=null,this.gapController&&(this.gapController.destroy(),this.gapController=null),t.prototype.onMediaDetaching.call(this)},r.onMediaPlaying=function(){this.tick()},r.onMediaSeeked=function(){var t=this.media,e=t?t.currentTime:null;y(e)&&this.log("Media seeked to "+e.toFixed(3));var r=this.getMainFwdBufferInfo();null!==r&&0!==r.len?this.tick():this.warn('Main forward buffer length on "seeked" event '+(r?r.len:"empty")+")")},r.onManifestLoading=function(){this.log("Trigger BUFFER_RESET"),this.hls.trigger(S.BUFFER_RESET,void 0),this.fragmentTracker.removeAllFragments(),this.couldBacktrack=!1,this.startPosition=this.lastCurrentTime=this.fragLastKbps=0,this.levels=this.fragPlaying=this.backtrackFragment=this.levelLastLoaded=null,this.altAudio=this.audioOnly=this.startFragRequested=!1},r.onManifestParsed=function(t,e){var r,i,n=!1,a=!1;e.levels.forEach((function(t){var e=t.audioCodec;e&&(n=n||-1!==e.indexOf("mp4a.40.2"),a=a||-1!==e.indexOf("mp4a.40.5"))})),this.audioCodecSwitch=n&&a&&!("function"==typeof(null==(i=lo())||null==(r=i.prototype)?void 0:r.changeType)),this.audioCodecSwitch&&this.log("Both AAC/HE-AAC audio found in levels; declaring level codec as HE-AAC"),this.levels=e.levels,this.startFragRequested=!1},r.onLevelLoading=function(t,e){var r=this.levels;if(r&&this.state===Ti){var i=r[e.level];(!i.details||i.details.live&&this.levelLastLoaded!==i||this.waitForCdnTuneIn(i.details))&&(this.state=Ci)}},r.onLevelLoaded=function(t,e){var r,i=this.levels,n=e.level,a=e.details,s=a.totalduration;if(i){this.log("Level "+n+" loaded ["+a.startSN+","+a.endSN+"]"+(a.lastPartSn?"[part-"+a.lastPartSn+"-"+a.lastPartIndex+"]":"")+", cc ["+a.startCC+", "+a.endCC+"] duration:"+s);var o=i[n],l=this.fragCurrent;!l||this.state!==Li&&this.state!==Ai||l.level!==e.level&&l.loader&&this.abortCurrentFrag();var u=0;if(a.live||null!=(r=o.details)&&r.live){var h;if(this.checkLiveUpdate(a),a.deltaUpdateFailed)return;u=this.alignPlaylists(a,o.details,null==(h=this.levelLastLoaded)?void 0:h.details)}if(o.details=a,this.levelLastLoaded=o,this.hls.trigger(S.LEVEL_UPDATED,{details:a,level:n}),this.state===Ci){if(this.waitForCdnTuneIn(a))return;this.state=Ti}this.startFragRequested?a.live&&this.synchronizeToLiveEdge(a):this.setStartPosition(a,u),this.tick()}else this.warn("Levels were reset while loading level "+n)},r._handleFragmentLoadProgress=function(t){var e,r=t.frag,i=t.part,n=t.payload,a=this.levels;if(a){var s=a[r.level],o=s.details;if(!o)return this.warn("Dropping fragment "+r.sn+" of level "+r.level+" after level details were reset"),void this.fragmentTracker.removeFragment(r);var l=s.videoCodec,u=o.PTSKnown||!o.live,h=null==(e=r.initSegment)?void 0:e.data,d=this._getAudioCodec(s),c=this.transmuxer=this.transmuxer||new qn(this.hls,Fe,this._handleTransmuxComplete.bind(this),this._handleTransmuxerFlush.bind(this)),f=i?i.index:-1,g=-1!==f,v=new ii(r.level,r.sn,r.stats.chunkCount,n.byteLength,f,g),m=this.initPTS[r.cc];c.push(n,h,d,l,r,i,o.totalduration,u,v,m)}else this.warn("Levels were reset while fragment load was in progress. Fragment "+r.sn+" of level "+r.level+" will not be buffered")},r.onAudioTrackSwitching=function(t,e){var r=this.altAudio;if(!e.url){if(this.mediaBuffer!==this.media){this.log("Switching on main audio, use media.buffered to schedule main fragment loading"),this.mediaBuffer=this.media;var i=this.fragCurrent;i&&(this.log("Switching to main audio track, cancel main fragment load"),i.abortRequests(),this.fragmentTracker.removeFragment(i)),this.resetTransmuxer(),this.resetLoadingState()}else this.audioOnly&&this.resetTransmuxer();var n=this.hls;r&&(n.trigger(S.BUFFER_FLUSHING,{startOffset:0,endOffset:Number.POSITIVE_INFINITY,type:null}),this.fragmentTracker.removeAllFragments()),n.trigger(S.AUDIO_TRACK_SWITCHED,e)}},r.onAudioTrackSwitched=function(t,e){var r=e.id,i=!!this.hls.audioTracks[r].url;if(i){var n=this.videoBuffer;n&&this.mediaBuffer!==n&&(this.log("Switching on alternate audio, use video.buffered to schedule main fragment loading"),this.mediaBuffer=n)}this.altAudio=i,this.tick()},r.onBufferCreated=function(t,e){var r,i,n=e.tracks,a=!1;for(var s in n){var o=n[s];if("main"===o.id){if(i=s,r=o,"video"===s){var l=n[s];l&&(this.videoBuffer=l.buffer)}}else a=!0}a&&r?(this.log("Alternate track found, use "+i+".buffered to schedule main fragment loading"),this.mediaBuffer=r.buffer):this.mediaBuffer=this.media},r.onFragBuffered=function(t,e){var r=e.frag,i=e.part;if(!r||r.type===Fe){if(this.fragContextChanged(r))return this.warn("Fragment "+r.sn+(i?" p: "+i.index:"")+" of level "+r.level+" finished buffering, but was aborted. state: "+this.state),void(this.state===ki&&(this.state=Ti));var n=i?i.stats:r.stats;this.fragLastKbps=Math.round(8*n.total/(n.buffering.end-n.loading.first)),"initSegment"!==r.sn&&(this.fragPrevious=r),this.fragBufferedComplete(r,i)}},r.onError=function(t,e){var r;if(e.fatal)this.state=Ii;else switch(e.details){case A.FRAG_GAP:case A.FRAG_PARSING_ERROR:case A.FRAG_DECRYPT_ERROR:case A.FRAG_LOAD_ERROR:case A.FRAG_LOAD_TIMEOUT:case A.KEY_LOAD_ERROR:case A.KEY_LOAD_TIMEOUT:this.onFragmentOrKeyLoadError(Fe,e);break;case A.LEVEL_LOAD_ERROR:case A.LEVEL_LOAD_TIMEOUT:case A.LEVEL_PARSING_ERROR:e.levelRetry||this.state!==Ci||(null==(r=e.context)?void 0:r.type)!==_e||(this.state=Ti);break;case A.BUFFER_APPEND_ERROR:case A.BUFFER_FULL_ERROR:if(!e.parent||"main"!==e.parent)return;if(e.details===A.BUFFER_APPEND_ERROR)return void this.resetLoadingState();this.reduceLengthAndFlushBuffer(e)&&this.flushMainBuffer(0,Number.POSITIVE_INFINITY);break;case A.INTERNAL_EXCEPTION:this.recoverWorkerError(e)}},r.checkBuffer=function(){var t=this.media,e=this.gapController;if(t&&e&&t.readyState){if(this.loadedmetadata||!ri.getBuffered(t).length){var r=this.state!==Ti?this.fragCurrent:null;e.poll(this.lastCurrentTime,r)}this.lastCurrentTime=t.currentTime}},r.onFragLoadEmergencyAborted=function(){this.state=Ti,this.loadedmetadata||(this.startFragRequested=!1,this.nextLoadPosition=this.startPosition),this.tickImmediate()},r.onBufferFlushed=function(t,e){var r=e.type;if(r!==O||this.audioOnly&&!this.altAudio){var i=(r===N?this.videoBuffer:this.mediaBuffer)||this.media;this.afterBufferFlushed(i,r,Fe),this.tick()}},r.onLevelsUpdated=function(t,e){this.level>-1&&this.fragCurrent&&(this.level=this.fragCurrent.level),this.levels=e.levels},r.swapAudioCodec=function(){this.audioCodecSwap=!this.audioCodecSwap},r.seekToStartPos=function(){var t=this.media;if(t){var e=t.currentTime,r=this.startPosition;if(r>=0&&e<r){if(t.seeking)return void this.log("could not seek to "+r+", already seeking at "+e);var i=ri.getBuffered(t),n=(i.length?i.start(0):0)-r;n>0&&(n<this.config.maxBufferHole||n<this.config.maxFragLookUpTolerance)&&(this.log("adjusting start position by "+n+" to match buffer start"),r+=n,this.startPosition=r),this.log("seek to target start position "+r+" from current time "+e),t.currentTime=r}}},r._getAudioCodec=function(t){var e=this.config.defaultAudioCodec||t.audioCodec;return this.audioCodecSwap&&e&&(this.log("Swapping audio codec"),e=-1!==e.indexOf("mp4a.40.5")?"mp4a.40.2":"mp4a.40.5"),e},r._loadBitrateTestFrag=function(t,e){var r=this;t.bitrateTest=!0,this._doFragLoad(t,e).then((function(i){var n=r.hls;if(i&&!r.fragContextChanged(t)){e.fragmentError=0,r.state=Ti,r.startFragRequested=!1,r.bitrateTest=!1;var a=t.stats;a.parsing.start=a.parsing.end=a.buffering.start=a.buffering.end=self.performance.now(),n.trigger(S.FRAG_LOADED,i),t.bitrateTest=!1}}))},r._handleTransmuxComplete=function(t){var e,r="main",i=this.hls,n=t.remuxResult,a=t.chunkMeta,s=this.getCurrentContext(a);if(s){var o=s.frag,l=s.part,u=s.level,h=n.video,d=n.text,c=n.id3,f=n.initSegment,g=u.details,v=this.altAudio?void 0:n.audio;if(this.fragContextChanged(o))this.fragmentTracker.removeFragment(o);else{if(this.state=bi,f){if(null!=f&&f.tracks){var m=o.initSegment||o;this._bufferInitSegment(u,f.tracks,m,a),i.trigger(S.FRAG_PARSING_INIT_SEGMENT,{frag:m,id:r,tracks:f.tracks})}var p=f.initPTS,E=f.timescale;y(p)&&(this.initPTS[o.cc]={baseTime:p,timescale:E},i.trigger(S.INIT_PTS_FOUND,{frag:o,id:r,initPTS:p,timescale:E}))}if(h&&g&&"initSegment"!==o.sn){var T=g.fragments[o.sn-1-g.startSN],L=o.sn===g.startSN,A=!T||o.cc>T.cc;if(!1!==n.independent){var R=h.startPTS,b=h.endPTS,k=h.startDTS,D=h.endDTS;if(l)l.elementaryStreams[h.type]={startPTS:R,endPTS:b,startDTS:k,endDTS:D};else if(h.firstKeyFrame&&h.independent&&1===a.id&&!A&&(this.couldBacktrack=!0),h.dropped&&h.independent){var I=this.getMainFwdBufferInfo(),w=(I?I.end:this.getLoadPosition())+this.config.maxBufferHole,C=h.firstKeyFramePTS?h.firstKeyFramePTS:R;if(!L&&w<C-this.config.maxBufferHole&&!A)return void this.backtrack(o);A&&(o.gap=!0),o.setElementaryStreamInfo(h.type,o.start,b,o.start,D,!0)}else L&&R>2&&(o.gap=!0);o.setElementaryStreamInfo(h.type,R,b,k,D),this.backtrackFragment&&(this.backtrackFragment=o),this.bufferFragmentData(h,o,l,a,L||A)}else{if(!L&&!A)return void this.backtrack(o);o.gap=!0}}if(v){var _=v.startPTS,x=v.endPTS,P=v.startDTS,F=v.endDTS;l&&(l.elementaryStreams[O]={startPTS:_,endPTS:x,startDTS:P,endDTS:F}),o.setElementaryStreamInfo(O,_,x,P,F),this.bufferFragmentData(v,o,l,a)}if(g&&null!=c&&null!=(e=c.samples)&&e.length){var M={id:r,frag:o,details:g,samples:c.samples};i.trigger(S.FRAG_PARSING_METADATA,M)}if(g&&d){var N={id:r,frag:o,details:g,samples:d.samples};i.trigger(S.FRAG_PARSING_USERDATA,N)}}}else this.resetWhenMissingContext(a)},r._bufferInitSegment=function(t,e,r,i){var n=this;if(this.state===bi){this.audioOnly=!!e.audio&&!e.video,this.altAudio&&!this.audioOnly&&delete e.audio;var a=e.audio,s=e.video,o=e.audiovideo;if(a){var l=t.audioCodec,u=navigator.userAgent.toLowerCase();if(this.audioCodecSwitch){l&&(l=-1!==l.indexOf("mp4a.40.5")?"mp4a.40.2":"mp4a.40.5");var h=a.metadata;h&&"channelCount"in h&&1!==(h.channelCount||1)&&-1===u.indexOf("firefox")&&(l="mp4a.40.5")}l&&-1!==l.indexOf("mp4a.40.5")&&-1!==u.indexOf("android")&&"audio/mpeg"!==a.container&&(l="mp4a.40.2",this.log("Android: force audio codec to "+l)),t.audioCodec&&t.audioCodec!==l&&this.log('Swapping manifest audio codec "'+t.audioCodec+'" for "'+l+'"'),a.levelCodec=l,a.id="main",this.log("Init audio buffer, container:"+a.container+", codecs[selected/level/parsed]=["+(l||"")+"/"+(t.audioCodec||"")+"/"+a.codec+"]")}s&&(s.levelCodec=t.videoCodec,s.id="main",this.log("Init video buffer, container:"+s.container+", codecs[level/parsed]=["+(t.videoCodec||"")+"/"+s.codec+"]")),o&&this.log("Init audiovideo buffer, container:"+o.container+", codecs[level/parsed]=["+t.codecs+"/"+o.codec+"]"),this.hls.trigger(S.BUFFER_CODECS,e),Object.keys(e).forEach((function(t){var a=e[t].initSegment;null!=a&&a.byteLength&&n.hls.trigger(S.BUFFER_APPENDING,{type:t,data:a,frag:r,part:null,chunkMeta:i,parent:r.type})})),this.tickImmediate()}},r.getMainFwdBufferInfo=function(){return this.getFwdBufferInfo(this.mediaBuffer?this.mediaBuffer:this.media,Fe)},r.backtrack=function(t){this.couldBacktrack=!0,this.backtrackFragment=t,this.resetTransmuxer(),this.flushBufferGap(t),this.fragmentTracker.removeFragment(t),this.fragPrevious=null,this.nextLoadPosition=t.start,this.state=Ti},r.checkFragmentChanged=function(){var t=this.media,e=null;if(t&&t.readyState>1&&!1===t.seeking){var r=t.currentTime;if(ri.isBuffered(t,r)?e=this.getAppendedFrag(r):ri.isBuffered(t,r+.1)&&(e=this.getAppendedFrag(r+.1)),e){this.backtrackFragment=null;var i=this.fragPlaying,n=e.level;i&&e.sn===i.sn&&i.level===n||(this.fragPlaying=e,this.hls.trigger(S.FRAG_CHANGED,{frag:e}),i&&i.level===n||this.hls.trigger(S.LEVEL_SWITCHED,{level:n}))}}},s(e,[{key:"nextLevel",get:function(){var t=this.nextBufferedFrag;return t?t.level:-1}},{key:"currentFrag",get:function(){var t=this.media;return t?this.fragPlaying||this.getAppendedFrag(t.currentTime):null}},{key:"currentProgramDateTime",get:function(){var t=this.media;if(t){var e=t.currentTime,r=this.currentFrag;if(r&&y(e)&&y(r.programDateTime)){var i=r.programDateTime+1e3*(e-r.start);return new Date(i)}}return null}},{key:"currentLevel",get:function(){var t=this.currentFrag;return t?t.level:-1}},{key:"nextBufferedFrag",get:function(){var t=this.currentFrag;return t?this.followingBufferedFrag(t):null}},{key:"forceStartLoad",get:function(){return this._forceStartLoad}}]),e}(_i),fo=function(){function t(e){void 0===e&&(e={}),this.config=void 0,this.userConfig=void 0,this.coreComponents=void 0,this.networkControllers=void 0,this.started=!1,this._emitter=new Vn,this._autoLevelCapping=-1,this._maxHdcpLevel=null,this.abrController=void 0,this.bufferController=void 0,this.capLevelController=void 0,this.latencyController=void 0,this.levelController=void 0,this.streamController=void 0,this.audioTrackController=void 0,this.subtitleTrackController=void 0,this.emeController=void 0,this.cmcdController=void 0,this._media=null,this.url=null,this.triggeringException=void 0,I(e.debug||!1,"Hls instance");var r=this.config=function(t,e){if((e.liveSyncDurationCount||e.liveMaxLatencyDurationCount)&&(e.liveSyncDuration||e.liveMaxLatencyDuration))throw new Error("Illegal hls.js config: don't mix up liveSyncDurationCount/liveMaxLatencyDurationCount and liveSyncDuration/liveMaxLatencyDuration");if(void 0!==e.liveMaxLatencyDurationCount&&(void 0===e.liveSyncDurationCount||e.liveMaxLatencyDurationCount<=e.liveSyncDurationCount))throw new Error('Illegal hls.js config: "liveMaxLatencyDurationCount" must be greater than "liveSyncDurationCount"');if(void 0!==e.liveMaxLatencyDuration&&(void 0===e.liveSyncDuration||e.liveMaxLatencyDuration<=e.liveSyncDuration))throw new Error('Illegal hls.js config: "liveMaxLatencyDuration" must be greater than "liveSyncDuration"');var r=io(t),n=["TimeOut","MaxRetry","RetryDelay","MaxRetryTimeout"];return["manifest","level","frag"].forEach((function(t){var i=("level"===t?"playlist":t)+"LoadPolicy",a=void 0===e[i],s=[];n.forEach((function(n){var o=t+"Loading"+n,l=e[o];if(void 0!==l&&a){s.push(o);var u=r[i].default;switch(e[i]={default:u},n){case"TimeOut":u.maxLoadTimeMs=l,u.maxTimeToFirstByteMs=l;break;case"MaxRetry":u.errorRetry.maxNumRetry=l,u.timeoutRetry.maxNumRetry=l;break;case"RetryDelay":u.errorRetry.retryDelayMs=l,u.timeoutRetry.retryDelayMs=l;break;case"MaxRetryTimeout":u.errorRetry.maxRetryDelayMs=l,u.timeoutRetry.maxRetryDelayMs=l}}})),s.length&&w.warn('hls.js config: "'+s.join('", "')+'" setting(s) are deprecated, use "'+i+'": '+JSON.stringify(e[i]))})),i(i({},r),e)}(t.DefaultConfig,e);this.userConfig=e,r.progressive&&no(r);var n=r.abrController,a=r.bufferController,s=r.capLevelController,o=r.errorController,l=r.fpsController,u=new o(this),h=this.abrController=new n(this),d=this.bufferController=new a(this),c=this.capLevelController=new s(this),f=new l(this),g=new Be(this),v=new $e(this),m=r.contentSteeringController,p=m?new m(this):null,y=this.levelController=new ao(this,p),E=new $r(this),T=new oo(this.config),L=this.streamController=new co(this,E,T);c.setStreamController(L),f.setStreamController(L);var A=[g,y,L];p&&A.splice(1,0,p),this.networkControllers=A;var R=[h,d,c,f,v,E];this.audioTrackController=this.createController(r.audioTrackController,A);var b=r.audioStreamController;b&&A.push(new b(this,E,T)),this.subtitleTrackController=this.createController(r.subtitleTrackController,A);var k=r.subtitleStreamController;k&&A.push(new k(this,E,T)),this.createController(r.timelineController,R),T.emeController=this.emeController=this.createController(r.emeController,R),this.cmcdController=this.createController(r.cmcdController,R),this.latencyController=this.createController(Ze,R),this.coreComponents=R,A.push(u);var D=u.onErrorOut;"function"==typeof D&&this.on(S.ERROR,D,u)}t.isMSESupported=function(){return uo()},t.isSupported=function(){return function(){if(!uo())return!1;var t=se();return"function"==typeof(null==t?void 0:t.isTypeSupported)&&(["avc1.42E01E,mp4a.40.2","av01.0.01M.08","vp09.00.50.08"].some((function(e){return t.isTypeSupported(he(e,"video"))}))||["mp4a.40.2","fLaC"].some((function(e){return t.isTypeSupported(he(e,"audio"))})))}()},t.getMediaSource=function(){return se()};var e=t.prototype;return e.createController=function(t,e){if(t){var r=new t(this);return e&&e.push(r),r}return null},e.on=function(t,e,r){void 0===r&&(r=this),this._emitter.on(t,e,r)},e.once=function(t,e,r){void 0===r&&(r=this),this._emitter.once(t,e,r)},e.removeAllListeners=function(t){this._emitter.removeAllListeners(t)},e.off=function(t,e,r,i){void 0===r&&(r=this),this._emitter.off(t,e,r,i)},e.listeners=function(t){return this._emitter.listeners(t)},e.emit=function(t,e,r){return this._emitter.emit(t,e,r)},e.trigger=function(t,e){if(this.config.debug)return this.emit(t,t,e);try{return this.emit(t,t,e)}catch(e){if(w.error("An internal error happened while handling event "+t+'. Error message: "'+e.message+'". Here is a stacktrace:',e),!this.triggeringException){this.triggeringException=!0;var r=t===S.ERROR;this.trigger(S.ERROR,{type:L.OTHER_ERROR,details:A.INTERNAL_EXCEPTION,fatal:r,event:t,error:e}),this.triggeringException=!1}}return!1},e.listenerCount=function(t){return this._emitter.listenerCount(t)},e.destroy=function(){w.log("destroy"),this.trigger(S.DESTROYING,void 0),this.detachMedia(),this.removeAllListeners(),this._autoLevelCapping=-1,this.url=null,this.networkControllers.forEach((function(t){return t.destroy()})),this.networkControllers.length=0,this.coreComponents.forEach((function(t){return t.destroy()})),this.coreComponents.length=0;var t=this.config;t.xhrSetup=t.fetchSetup=void 0,this.userConfig=null},e.attachMedia=function(t){w.log("attachMedia"),this._media=t,this.trigger(S.MEDIA_ATTACHING,{media:t})},e.detachMedia=function(){w.log("detachMedia"),this.trigger(S.MEDIA_DETACHING,void 0),this._media=null},e.loadSource=function(t){this.stopLoad();var e=this.media,r=this.url,i=this.url=p.buildAbsoluteURL(self.location.href,t,{alwaysNormalize:!0});this._autoLevelCapping=-1,this._maxHdcpLevel=null,w.log("loadSource:"+i),e&&r&&(r!==i||this.bufferController.hasSourceTypes())&&(this.detachMedia(),this.attachMedia(e)),this.trigger(S.MANIFEST_LOADING,{url:t})},e.startLoad=function(t){void 0===t&&(t=-1),w.log("startLoad("+t+")"),this.started=!0,this.networkControllers.forEach((function(e){e.startLoad(t)}))},e.stopLoad=function(){w.log("stopLoad"),this.started=!1,this.networkControllers.forEach((function(t){t.stopLoad()}))},e.resumeBuffering=function(){this.started&&this.networkControllers.forEach((function(t){"fragmentLoader"in t&&t.startLoad(-1)}))},e.pauseBuffering=function(){this.networkControllers.forEach((function(t){"fragmentLoader"in t&&t.stopLoad()}))},e.swapAudioCodec=function(){w.log("swapAudioCodec"),this.streamController.swapAudioCodec()},e.recoverMediaError=function(){w.log("recoverMediaError");var t=this._media;this.detachMedia(),t&&this.attachMedia(t)},e.removeLevel=function(t){this.levelController.removeLevel(t)},e.setAudioOption=function(t){var e;return null==(e=this.audioTrackController)?void 0:e.setAudioOption(t)},e.setSubtitleOption=function(t){var e;return null==(e=this.subtitleTrackController)||e.setSubtitleOption(t),null},s(t,[{key:"levels",get:function(){var t=this.levelController.levels;return t||[]}},{key:"currentLevel",get:function(){return this.streamController.currentLevel},set:function(t){w.log("set currentLevel:"+t),this.levelController.manualLevel=t,this.streamController.immediateLevelSwitch()}},{key:"nextLevel",get:function(){return this.streamController.nextLevel},set:function(t){w.log("set nextLevel:"+t),this.levelController.manualLevel=t,this.streamController.nextLevelSwitch()}},{key:"loadLevel",get:function(){return this.levelController.level},set:function(t){w.log("set loadLevel:"+t),this.levelController.manualLevel=t}},{key:"nextLoadLevel",get:function(){return this.levelController.nextLoadLevel},set:function(t){this.levelController.nextLoadLevel=t}},{key:"firstLevel",get:function(){return Math.max(this.levelController.firstLevel,this.minAutoLevel)},set:function(t){w.log("set firstLevel:"+t),this.levelController.firstLevel=t}},{key:"startLevel",get:function(){var t=this.levelController.startLevel;return-1===t&&this.abrController.forcedAutoLevel>-1?this.abrController.forcedAutoLevel:t},set:function(t){w.log("set startLevel:"+t),-1!==t&&(t=Math.max(t,this.minAutoLevel)),this.levelController.startLevel=t}},{key:"capLevelToPlayerSize",get:function(){return this.config.capLevelToPlayerSize},set:function(t){var e=!!t;e!==this.config.capLevelToPlayerSize&&(e?this.capLevelController.startCapping():(this.capLevelController.stopCapping(),this.autoLevelCapping=-1,this.streamController.nextLevelSwitch()),this.config.capLevelToPlayerSize=e)}},{key:"autoLevelCapping",get:function(){return this._autoLevelCapping},set:function(t){this._autoLevelCapping!==t&&(w.log("set autoLevelCapping:"+t),this._autoLevelCapping=t,this.levelController.checkMaxAutoUpdated())}},{key:"bandwidthEstimate",get:function(){var t=this.abrController.bwEstimator;return t?t.getEstimate():NaN},set:function(t){this.abrController.resetEstimator(t)}},{key:"ttfbEstimate",get:function(){var t=this.abrController.bwEstimator;return t?t.getEstimateTTFB():NaN}},{key:"maxHdcpLevel",get:function(){return this._maxHdcpLevel},set:function(t){(function(t){return tr.indexOf(t)>-1})(t)&&this._maxHdcpLevel!==t&&(this._maxHdcpLevel=t,this.levelController.checkMaxAutoUpdated())}},{key:"autoLevelEnabled",get:function(){return-1===this.levelController.manualLevel}},{key:"manualLevel",get:function(){return this.levelController.manualLevel}},{key:"minAutoLevel",get:function(){var t=this.levels,e=this.config.minAutoBitrate;if(!t)return 0;for(var r=t.length,i=0;i<r;i++)if(t[i].maxBitrate>=e)return i;return 0}},{key:"maxAutoLevel",get:function(){var t,e=this.levels,r=this.autoLevelCapping,i=this.maxHdcpLevel;if(t=-1===r&&null!=e&&e.length?e.length-1:r,i)for(var n=t;n--;){var a=e[n].attrs["HDCP-LEVEL"];if(a&&a<=i)return n}return t}},{key:"firstAutoLevel",get:function(){return this.abrController.firstAutoLevel}},{key:"nextAutoLevel",get:function(){return this.abrController.nextAutoLevel},set:function(t){this.abrController.nextAutoLevel=t}},{key:"playingDate",get:function(){return this.streamController.currentProgramDateTime}},{key:"mainForwardBufferInfo",get:function(){return this.streamController.getMainFwdBufferInfo()}},{key:"allAudioTracks",get:function(){var t=this.audioTrackController;return t?t.allAudioTracks:[]}},{key:"audioTracks",get:function(){var t=this.audioTrackController;return t?t.audioTracks:[]}},{key:"audioTrack",get:function(){var t=this.audioTrackController;return t?t.audioTrack:-1},set:function(t){var e=this.audioTrackController;e&&(e.audioTrack=t)}},{key:"allSubtitleTracks",get:function(){var t=this.subtitleTrackController;return t?t.allSubtitleTracks:[]}},{key:"subtitleTracks",get:function(){var t=this.subtitleTrackController;return t?t.subtitleTracks:[]}},{key:"subtitleTrack",get:function(){var t=this.subtitleTrackController;return t?t.subtitleTrack:-1},set:function(t){var e=this.subtitleTrackController;e&&(e.subtitleTrack=t)}},{key:"media",get:function(){return this._media}},{key:"subtitleDisplay",get:function(){var t=this.subtitleTrackController;return!!t&&t.subtitleDisplay},set:function(t){var e=this.subtitleTrackController;e&&(e.subtitleDisplay=t)}},{key:"lowLatencyMode",get:function(){return this.config.lowLatencyMode},set:function(t){this.config.lowLatencyMode=t}},{key:"liveSyncPosition",get:function(){return this.latencyController.liveSyncPosition}},{key:"latency",get:function(){return this.latencyController.latency}},{key:"maxLatency",get:function(){return this.latencyController.maxLatency}},{key:"targetLatency",get:function(){return this.latencyController.targetLatency}},{key:"drift",get:function(){return this.latencyController.drift}},{key:"forceStartLoad",get:function(){return this.streamController.forceStartLoad}}],[{key:"version",get:function(){return"1.5.17"}},{key:"Events",get:function(){return S}},{key:"ErrorTypes",get:function(){return L}},{key:"ErrorDetails",get:function(){return A}},{key:"DefaultConfig",get:function(){return t.defaultConfig?t.defaultConfig:ro},set:function(e){t.defaultConfig=e}}]),t}();return fo.defaultConfig=void 0,fo},"object"==typeof exports&&"undefined"!=typeof module?module.exports=i():"function"==typeof define&&define.amd?define(i):(r="undefined"!=typeof globalThis?globalThis:r||self).Hls=i()}(!1);
//# sourceMappingURL=hls.min.js.map


// ---------- src/mouflon.js ----------
(() => {
// SC Enhancer — Stripchat HLS "mouflon" handling for hls.js.
// Port of the key extraction and playlist decoding in StreaMonitor-CPP
// (src/net/mouflon.cpp). Without it an HLS playlist from the CDN plays the
// site's ad placeholder instead of the room.
//
//   master playlist  →  "#EXT-X-MOUFLON:<tag>:<psch>:<pkey>" gives the key id
//   media playlist   →  "#EXT-X-MOUFLON:URI:<name>" + "media.mp4" lines hide
//                       the real segment name; it is reversed, base64-decoded
//                       and XOR'd with sha256(pdkey)
(() => {
  'use strict';
  const SCE = globalThis.SCE;

  // Known pkey → pdkey pairs (StreaMonitor defaults). More are learned from the
  // player bundle at runtime when a playlist names a key we do not have.
  const keys = new Map([
    ['Zeechoej4aleeshi', 'ubahjae7goPoodi6'],
    ['Zokee2OhPh9kugh4', 'Quean4cai9boJa5a'],
    ['Ook7quaiNgiyuhai', 'EQueeGh2kaewa3ch'],
  ]);
  const hashes = new Map(); // pdkey -> Uint8Array(32)
  let doppioJs = '';        // player bundle text, searched for "pkey:pdkey"
  let doppioLoad = null;

  const enc = new TextEncoder();
  async function sha256(s) {
    if (hashes.has(s)) return hashes.get(s);
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
    hashes.set(s, h);
    return h;
  }
  function b64(s) {
    let t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    while (t.length % 4) t += '=';
    const bin = atob(t);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function xorAscii(data, hash) {
    let s = '';
    for (let i = 0; i < data.length; i++) {
      const c = data[i] ^ hash[i % hash.length];
      if (c < 0x20 || c > 0x7e) return null; // not printable: not our key
      s += String.fromCharCode(c);
    }
    return s;
  }

  // ---------- learning keys from the player bundle ----------
  async function loadDoppioJs() {
    if (doppioJs) return doppioJs;
    if (doppioLoad) return doppioLoad;
    doppioLoad = (async () => {
      try {
        const cached = await SCE.storage.get('mouflonKeys');
        if (cached) for (const [k, v] of Object.entries(cached)) keys.set(k, v);
        const cfg = await (await fetch((SCE.site || '') + '/api/front/v3/config/static', { credentials: 'include' })).json();
        const st = cfg.static || cfg;
        const ver = st.featuresV2 && st.featuresV2.playerModuleExternalLoading && st.featuresV2.playerModuleExternalLoading.mmpVersion;
        if (!ver) return '';
        const base = `https://mmp.doppiocdn.com/player/mmp/${ver}`;
        const main = await (await fetch(`${base}/main.js`)).text();
        let name = '';
        let m = main.match(/require\(["']\.\/(Doppio[^"']+\.js)["']\)/);
        if (m) name = m[1];
        if (!name && (m = main.match(/n\.e\((\d+)\)\]\)\.then\(n\.bind\(n,\d+\)\)\)\.DoppioWrapper/))) {
          const hm = main.match(/n\.u=e=>"chunk-"\+\{([^}]+)\}\[e\]\+"\.js"/);
          if (hm) {
            const entry = hm[1].split(',').map(x => x.split(':')).find(([id]) => id.trim() === m[1]);
            if (entry) name = `chunk-${entry[1].replace(/["'\s]/g, '')}.js`;
          }
        }
        if (!name && (m = main.match(/([0-9]+):"Doppio"/))) {
          const hm = main.match(new RegExp(m[1] + ':\\\\?"([a-zA-Z0-9]{20})\\\\?"'));
          if (hm) name = `chunk-Doppio-${hm[1]}.js`;
        }
        if (!name) return '';
        doppioJs = await (await fetch(`${base}/${name}`)).text();
        // plain "pkey:pdkey" pairs, when the bundle still carries them
        for (const pm of doppioJs.matchAll(/"(\w{8,24}):(\w{8,24})"/g)) keys.set(pm[1], pm[2]);
        return doppioJs;
      } catch (e) { return ''; }
    })();
    return doppioLoad;
  }
  async function pdkeyFor(pkey) {
    if (keys.has(pkey)) return keys.get(pkey);
    const js = await loadDoppioJs();
    if (keys.has(pkey)) return keys.get(pkey);
    if (js) {
      const i = js.indexOf(`"${pkey}:`);
      if (i >= 0) {
        const start = i + pkey.length + 2, end = js.indexOf('"', start);
        if (end > start) {
          const pd = js.slice(start, end);
          keys.set(pkey, pd);
          try { await SCE.storage.set('mouflonKeys', Object.fromEntries(keys)); } catch (e) {}
          return pd;
        }
      }
    }
    return null;
  }

  // ---------- playlist handling ----------
  // "#EXT-X-MOUFLON:PSCH:v2:<pkey>" lines: the master offers several keys and
  // the player uses one it knows. Returns every { psch, pkey } offered.
  function readKeys(text) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line.startsWith('#EXT-X-MOUFLON:')) continue;
      const parts = line.trim().split(':');
      if (parts.length >= 4 && parts[1] !== 'URI' && parts[1] !== 'FILE') out.push({ psch: parts[2], pkey: parts[3] });
    }
    return out;
  }
  async function chooseKey(text) {
    const offered = readKeys(text);
    for (const k of offered) if (keys.has(k.pkey)) return Object.assign({ pdkey: keys.get(k.pkey) }, k);
    for (const k of offered) { const pd = await pdkeyFor(k.pkey); if (pd) return Object.assign({ pdkey: pd }, k); }
    return null;
  }
  // variant URLs carry the chosen key id, exactly as the site's player sends it
  function rewriteVariant(url, info) {
    if (/[?&]pkey=/.test(url)) return url;
    return url + (url.includes('?') ? '&' : '?') + `psch=${info.psch}&pkey=${info.pkey}`;
  }
  const pathKey = url => { try { const u = new URL(url); return u.origin + u.pathname; } catch (e) { return url; } };
  function rewriteMaster(text, info, baseUrl) {
    return text.split('\n').map(line => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      let abs = t;
      try { abs = new URL(t, baseUrl).href; } catch (e) {}
      return rewriteVariant(abs, info);
    }).join('\n');
  }
  // "<base>_<seq>_<encrypted>_<ts>[_partN].mp4" → real name with the token decoded
  // A segment name is "<prefix>_<token>_<timestamp>.mp4". The token is base64,
  // so it can hold "+" and "/" — it is found by the last two underscores, never
  // by a character class, or a token with a slash in it is cut in half and the
  // name that goes out is the still-encoded one (which the CDN answers with 404).
  function decodeName(uri, hash) {
    const q = uri.indexOf('?');
    const path = q < 0 ? uri : uri.slice(0, q);
    const tail = q < 0 ? '' : uri.slice(q);
    if (path.slice(-4) !== '.mp4') return uri;
    const part = path.match(/(_part\d+)\.mp4$/);
    const base = part ? path.slice(0, -part[1].length - 4) + '.mp4' : path;
    const lastUs = base.lastIndexOf('_');
    if (lastUs <= 0) return uri;
    const stamp = base.slice(lastUs + 1);          // "<digits>.mp4"
    const head = base.slice(0, lastUs);
    const prevUs = head.lastIndexOf('_');
    if (prevUs <= 0) return uri;
    const prefix = head.slice(0, prevUs);
    const token = head.slice(prevUs + 1);
    if (!token) return uri;
    let dec = null;
    try { dec = xorAscii(b64([...token].reverse().join('')), hash); } catch (e) {}
    if (!dec) return uri;
    const out = `${prefix}_${dec}_${stamp}`;
    return (part ? out.slice(0, -4) + part[1] + '.mp4' : out) + tail;
  }
  function decodeMediaV2(text, hash) {
    const lines = text.split('\n').map(l => l.replace(/\r$/, ''));
    const out = [];
    let pending = ''; // decoded name waiting for its placeholder line
    for (const line of lines) {
      if (line.startsWith('#EXT-X-MOUFLON:URI:')) {
        pending = decodeName(line.slice('#EXT-X-MOUFLON:URI:'.length).trim(), hash);
        continue;
      }
      if (/media\.mp4/.test(line)) {
        if (!pending) { if (!line.startsWith('#')) continue; else if (/#EXT-X-MAP/.test(line)) continue; }
        if (line.startsWith('#')) {
          // attribute form: #EXT-X-PART:…,URI="…/media.mp4" / #EXT-X-PRELOAD-HINT
          out.push(pending ? line.replace(/URI="[^"]*media\.mp4"/, `URI="${pending}"`) : line);
        } else out.push(pending || line); // bare segment line
        pending = '';
        continue;
      }
      out.push(line);
    }
    return out.join('\n');
  }
  function decodeMediaV1(text, hash) {
    const out = [];
    let last = '';
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\r$/, '');
      if (line.startsWith('#EXT-X-MOUFLON:FILE:')) {
        try { last = xorAscii(b64(line.slice('#EXT-X-MOUFLON:FILE:'.length)), hash) || ''; } catch (e) { last = ''; }
      } else if (last && line.includes('media.mp4')) {
        out.push(line.replace('media.mp4', last)); last = '';
      } else out.push(line);
    }
    return out.join('\n');
  }

  // Per-stream state: the master tells us which key the media playlists use.
  const infoByUrl = new Map(); // playlist url -> { psch, pkey, pdkey }

  async function transform(url, text) {
    if (!/#EXTM3U/.test(text)) return text;
    const isMaster = /#EXT-X-STREAM-INF/.test(text);
    if (isMaster) {
      const info = await chooseKey(text);
      if (!info) return text;
      const out = rewriteMaster(text, info, url);
      for (const line of out.split('\n')) if (line && !line.startsWith('#')) infoByUrl.set(pathKey(line.trim()), info);
      return out;
    }
    let info = infoByUrl.get(pathKey(url));
    if (!info) {
      // the playlist names its own key; the query string names the one in use
      const q = new URL(url).searchParams;
      const want = q.get('pkey');
      if (want && keys.has(want)) info = { psch: q.get('psch') || 'v2', pkey: want, pdkey: keys.get(want) };
      else info = await chooseKey(text);
    }
    if (!info || !/#EXT-X-MOUFLON/.test(text)) return text;
    const hash = await sha256(info.pdkey);
    return info.psch === 'v1' ? decodeMediaV1(text, hash) : decodeMediaV2(text, hash);
  }

  // hls.js playlist loader that decodes on the way in
  function makeLoader(Hls) {
    const Base = Hls.DefaultConfig.loader;
    return class MouflonLoader extends Base {
      load(context, config, callbacks) {
        const onSuccess = callbacks.onSuccess;
        callbacks.onSuccess = (response, stats, ctx, xhr) => {
          if (typeof response.data !== 'string') return onSuccess(response, stats, ctx, xhr);
          transform(response.url || ctx.url, response.data)
            .then(data => { response.data = data; onSuccess(response, stats, ctx, xhr); })
            .catch(() => onSuccess(response, stats, ctx, xhr));
        };
        super.load(context, config, callbacks);
      }
    };
  }

  // Master playlist for a room, from its stream name (as the site's player uses).
  const masterUrl = (streamName, tld = 'media', auto = true) =>
    `https://edge-hls.doppiocdn.${tld}/hls/${streamName}/master/${streamName}${auto ? '_auto' : ''}.m3u8`;

  // The VR feed is a stream of its own: the same name with "_vr", asked for
  // exactly as the site's own VR player asks —
  //   https://edge-hls.doppiocdn.media/hls/<id>_vr/master/<id>_vr_auto.m3u8
  // It carries the two eyes side by side in one fish-eye picture, and it is
  // offered far larger than the flat room: 2880x1440 and 4320x2160, at 50 fps.
  const vrMasterUrl = (streamName, tld = 'media') =>
    masterUrl(`${streamName}_vr`, tld) + '?playlistType=lowLatency';

  SCE.mouflon = {
    masterUrl,
    vrMasterUrl,
    player(video, src, extra) {
      const Hls = globalThis.Hls;
      if (!Hls || !Hls.isSupported()) return null;
      // plain (non low-latency) playlists: simpler segments, H.264 variants
      const inst = new Hls(Object.assign({ enableWorker: false, pLoader: makeLoader(Hls), lowLatencyMode: false }, extra || {}));
      inst.loadSource(src);
      inst.attachMedia(video);
      return inst;
    },
    warm: () => { loadDoppioJs(); },
  };
})();

})();

// ---------- src/streamon.js ----------
(() => {
// SC Enhancer — StreaMonitor remote control.
// Finds StreaMonitor web servers on the local network, keeps one selected, and
// registers / removes models on it (normal "SC", VR "SCVR", or both "SC*").
// All HTTP goes through the background worker (see background.js).
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const ext = SCE.ext;

  const S = (SCE.streamon = {
    instances: [],   // [{ base, name, user, token, lastSeen, info }]
    active: '',      // base url of the chosen instance
    models: null,    // models on the active instance (from /api/models)
    busy: false,
    note: '',
    scanning: false,
    scanBases: '',   // "192.168.1, 10.0.0" — /24 ranges to probe besides localhost
  });
  const changed = () => SCE.emit('streamon');
  const send = msg => new Promise(resolve => {
    try { ext.runtime.sendMessage(msg, r => resolve(ext.runtime.lastError ? { ok: false, status: 0, error: 'extension' } : r)); }
    catch (e) { resolve({ ok: false, status: 0, error: 'extension' }); }
  });
  const norm = u => String(u || '').trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)/, 'http://');

  async function save() {
    await SCE.storage.set('streamon', { instances: S.instances, active: S.active, scanBases: S.scanBases });
  }
  async function load() {
    const d = (await SCE.storage.get('streamon')) || {};
    S.instances = d.instances || [];
    S.active = d.active || (S.instances[0] && S.instances[0].base) || '';
    S.scanBases = d.scanBases || '';
  }
  const inst = base => S.instances.find(i => i.base === (base || S.active));

  async function api(method, path, body, base) {
    const i = inst(base);
    if (!i) return { ok: false, status: 0, error: 'no-instance' };
    const r = await send({ type: 'smFetch', url: i.base + path, method, token: i.token, body });
    if (r.status === 401) { i.token = ''; await save(); S.note = 'Login needed'; changed(); }
    return r;
  }

  S.addInstance = async (url, name) => {
    const base = norm(url);
    if (!/^https?:\/\/[^/\s]+$/.test(base)) { S.note = 'Enter a URL like http://192.168.1.20:5000'; changed(); return false; }
    let i = inst(base);
    if (!i) { i = { base, name: name || base.replace(/^https?:\/\//, ''), user: 'admin', token: '', lastSeen: 0 }; S.instances.push(i); }
    if (!S.active) S.active = base;
    await save(); changed();
    S.probe(base);
    return true;
  };
  S.removeInstance = async base => {
    S.instances = S.instances.filter(i => i.base !== base);
    if (S.active === base) { S.active = S.instances[0] ? S.instances[0].base : ''; S.models = null; }
    await save(); changed();
  };
  S.select = async base => { S.active = base; S.models = null; await save(); changed(); S.refresh(); };

  // StreaMonitor ships with admin / admin; try that before asking for anything.
  S.autoLogin = async base => {
    const i = inst(base); if (!i || i.token || i.autoTried) return false;
    i.autoTried = true;
    const ok = await S.login(base, i.user || 'admin', 'admin', true);
    if (!ok) { S.note = ''; changed(); }
    return ok;
  };
  S.probe = async base => {
    const i = inst(base); if (!i) return;
    const r = await send({ type: 'smProbe', base: i.base });
    i.alive = !!r; i.lastSeen = r ? Date.now() : i.lastSeen;
    if (r && r.info) i.info = r.info;
    changed();
    if (r && !i.token) S.autoLogin(base);
  };

  S.scan = async () => {
    if (S.scanning) return;
    S.scanning = true; S.note = ''; changed();
    try {
      const bases = S.scanBases.split(/[,\s]+/).filter(Boolean);
      const r = await send({ type: 'smScan', bases, ports: [5000] });
      const found = (r && r.found) || [];
      let added = 0;
      for (const f of found) if (!inst(f.base)) { S.instances.push({ base: f.base, name: f.base.replace(/^https?:\/\//, ''), user: 'admin', token: '', lastSeen: Date.now(), alive: true, info: f.info }); added++; }
      for (const f of found) { const i = inst(f.base); i.alive = true; i.lastSeen = Date.now(); }
      if (!S.active && S.instances[0]) S.active = S.instances[0].base;
      for (const f of found) S.autoLogin(f.base);
      const nets = (r && r.subnets && r.subnets.length) ? ` on ${r.subnets.map(x => x + '.0/24').join(', ')}` : '';
      S.note = found.length ? `${found.length} instance${found.length > 1 ? 's' : ''} found${nets}${added ? `, ${added} new` : ''}` :
        `Nothing answered on port 5000${nets} (${r ? r.probed : 0} addresses tried). If the recorder is on another subnet, add its range below or its address by hand.`;
      await save();
    } finally { S.scanning = false; changed(); }
  };

  // The user types the StreaMonitor credentials into the panel; only the token is kept.
  S.login = async (base, user, password, silent) => {
    const i = inst(base); if (!i) return false;
    S.busy = true; changed();
    try {
      const r = await send({ type: 'smFetch', url: i.base + '/api/auth/login', method: 'POST', body: { username: user, password } });
      if (r.ok && r.data && r.data.token) { i.token = r.data.token; i.user = user; i.alive = true; S.note = ''; await save(); S.refresh(); return true; }
      if (!silent) S.note = r.status === 401 ? 'Wrong username or password' : `Login failed (${r.error || r.status})`;
      return false;
    } finally { S.busy = false; changed(); }
  };

  S.refresh = async () => {
    const i = inst(); if (!i || !i.token) { S.models = null; changed(); return; }
    const r = await api('GET', '/api/models');
    S.models = r.ok && Array.isArray(r.data) ? r.data : null;
    if (r.ok) { i.alive = true; i.lastSeen = Date.now(); }
    const st = await api('GET', '/api/status');
    if (st.ok && st.data) i.info = st.data;
    // a new build dropped next to the exe? (servers without /api/update answer 404)
    const up = await api('GET', '/api/update');
    i.update = up.ok && up.data ? up.data : null;
    changed();
    if (S.files.supported !== false) S.loadFolders();
  };
  // Swap in the waiting build and restart the instance; it comes back on the same address.
  S.applyUpdate = async base => {
    const i = inst(base); if (!i) return;
    const r = await api('POST', '/api/update/apply', {}, base);
    if (!r.ok) { SCE.toast(`Update failed: ${(r.data && r.data.error) || r.error || r.status}`, 'bad'); return; }
    SCE.toast(`${i.name} is restarting with the new build…`, 'good');
    i.alive = false; i.update = null; changed();
    let tries = 0;
    const again = async () => {
      const p = await send({ type: 'smProbe', base: i.base });
      if (p) { i.alive = true; changed(); S.refresh(); SCE.toast(`${i.name} is back.`, 'good'); return; }
      if (++tries < 30) setTimeout(again, 3000); else { S.note = `${i.name} did not come back after the update; check the laptop.`; changed(); }
    };
    setTimeout(again, 5000);
  };

  // entries for a username on the active instance: { SC: model|undefined, SCVR: model|undefined }
  // A model entry's state in words, from the recorder's own status
  // (Public / Private / Offline / Paused / Error / Rate Limited / Cloudflare …).
  S.describe = m => {
    if (!m) return '';
    if (m.recording) return 'recording';
    if (!m.running) return 'stopped';
    const st = String(m.status || '');
    if (/^public$/i.test(st)) return 'live, starting the recording…';
    if (/^online$/i.test(st)) return 'online, waiting for the stream';
    if (/^private$/i.test(st)) return 'in a private show (not recordable)';
    if (/^offline$/i.test(st)) return 'waiting, recorder sees her offline';
    if (/long offline/i.test(st)) return 'waiting, offline for long';
    if (/^paused$/i.test(st) || /^unknown$/i.test(st) || !st) return 'added, first check pending';
    if (/rate/i.test(st)) return 'rate limited by the site, retrying';
    if (/cloudflare/i.test(st)) return 'blocked by Cloudflare, retrying';
    if (/connection/i.test(st)) return 'connection error, retrying';
    if (/not found|deleted/i.test(st)) return 'account not found';
    if (/restricted/i.test(st)) return 'restricted (region / login)';
    if (/error/i.test(st)) return 'error, retrying';
    return st.toLowerCase();
  };
  S.entries = username => {
    const out = {};
    const u = String(username || '').toLowerCase();
    for (const m of S.models || []) if (String(m.username).toLowerCase() === u) out[m.siteSlug || m.site] = m;
    return out;
  };

  S.register = async (username, site /* 'SC' | 'SCVR' | 'SC*' */) => {
    if (!username) return;
    S.busy = true; changed();
    try {
      const r = await api('POST', '/api/models', { username, site, autoStart: true });
      S.note = r.ok ? `${username} added (${site === 'SC*' ? 'normal + VR' : site === 'SCVR' ? 'VR' : 'normal'})` : `Add failed: ${(r.data && (r.data.error || r.data.message)) || r.error || r.status}`;
      if (r.ok) SCE.toast(S.note, 'good'); else SCE.toast(S.note, 'bad');
      await S.refresh();
    } finally { S.busy = false; changed(); }
  };
  S.remove = async (username, site) => {
    S.busy = true; changed();
    try {
      const sites = site === 'SC*' ? ['SC', 'SCVR'] : [site];
      let ok = 0;
      for (const s of sites) {
        // POST alias (no CORS preflight, newer servers); DELETE for older builds
        let r = await api('POST', `/api/models/${encodeURIComponent(username)}/${s}/remove`, {});
        if (!r.ok) r = await api('DELETE', `/api/models/${encodeURIComponent(username)}/${s}`);
        if (r.ok) ok++;
      }
      S.note = ok ? `${username} removed` : 'Nothing to remove';
      SCE.toast(S.note, ok ? 'good' : 'bad');
      await S.refresh();
    } finally { S.busy = false; changed(); }
  };
  S.openDashboard = base => { const i = inst(base); if (i) send({ type: 'openUrl', url: i.base }); };

  // ---------- recording files (needs a StreaMonitor build with /api/files) ----------
  S.files = { roots: null, folders: [], folder: null, list: null, jobs: [], supported: null, note: '' };
  S.loadFolders = async () => {
    const r = await api('GET', '/api/files/roots');
    if (r.status === 404) { S.files.supported = false; changed(); return; }
    if (!r.ok) { S.files.note = `Folders: ${r.error || r.status}`; changed(); return; }
    S.files.supported = true;
    S.files.roots = r.data.roots || [];
    S.files.folders = (r.data.folders || []).sort((a, b) => (b.newest || 0) - (a.newest || 0));
    changed();
  };
  S.openFolder = async (root, name) => {
    S.files.folder = { root, name }; S.files.list = null; changed();
    const r = await api('GET', `/api/files?root=${encodeURIComponent(root)}&folder=${encodeURIComponent(name)}`);
    S.files.list = r.ok ? r.data : { files: [], error: r.error || r.status };
    changed();
  };
  S.closeFolder = () => { S.files.folder = null; S.files.list = null; changed(); };
  S.deleteFiles = async files => {
    const f = S.files.folder; if (!f || !files.length) return;
    const r = await api('POST', '/api/files/delete', { root: f.root, folder: f.name, files });
    S.files.note = r.ok ? `Deleted ${r.data.deleted.length} file(s)${r.data.skipped.length ? `, ${r.data.skipped.length} skipped` : ''}` : `Delete failed: ${r.error || r.status}`;
    SCE.toast(S.files.note, r.ok ? 'good' : 'bad');
    await S.openFolder(f.root, f.name); S.loadFolders();
  };
  S.moveFolder = async (root, name) => {
    const r = await api('POST', '/api/files/move', { root, folder: name });
    S.files.note = (r.data && r.data.message) || r.error || String(r.status);
    SCE.toast(S.files.note, r.ok ? 'good' : 'bad');
    if (S.files.folder && S.files.folder.name === name) S.closeFolder();
    S.loadFolders();
  };
  S.moveAll = async () => {
    const r = await api('POST', '/api/files/move', { all: true });
    S.files.note = (r.data && r.data.message) || r.error || String(r.status);
    SCE.toast(S.files.note, r.ok ? 'good' : 'bad');
    S.loadFolders();
  };
  S.merge = async (files, deleteSources) => {
    const f = S.files.folder; if (!f) return;
    const r = await api('POST', '/api/files/merge', { root: f.root, folder: f.name, files: files || [], deleteSources: !!deleteSources });
    if (!r.ok) { S.files.note = `Merge: ${r.error || (r.data && r.data.error) || r.status}`; SCE.toast(S.files.note, 'bad'); changed(); return; }
    SCE.toast(`Merging ${r.data.job.inputs.length} files…`);
    S.pollJobs();
  };
  // StripHelper run (remux + PTS repair + merge into one file + thumbnail sheet)
  S.process = async (root, folder) => {
    const r = await api('POST', '/api/files/process', folder ? { root, folder } : { all: true });
    if (!r.ok) { S.files.note = `StripHelper: ${r.error || (r.data && r.data.error) || r.status}`; SCE.toast(S.files.note, 'bad'); changed(); return; }
    SCE.toast(folder ? `StripHelper started on ${folder}` : 'StripHelper started on every unprocessed folder');
    S.pollJobs();
  };
  let jobTimer = 0;
  S.pollJobs = async () => {
    clearTimeout(jobTimer);
    const r = await api('GET', '/api/files/jobs');
    if (r.ok && Array.isArray(r.data)) {
      S.files.jobs = r.data.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
      S.files.jobStates = S.files.jobStates || {};
      for (const j of S.files.jobs) {
        const prevState = S.files.jobStates[j.id];
        S.files.jobStates[j.id] = j.state;
        if ((prevState === 'running' || prevState === 'queued') && j.state !== 'running' && j.state !== 'queued') {
          SCE.toast(j.state === 'done' ? j.message : `Merge failed: ${j.message}`, j.state === 'done' ? 'good' : 'bad');
          if (S.files.folder) S.openFolder(S.files.folder.root, S.files.folder.name);
          S.loadFolders();
        }
      }
      changed();
      if (S.files.jobs.some(j => j.state === 'running' || j.state === 'queued')) jobTimer = setTimeout(S.pollJobs, 1000);
    }
  };

  // One click on the room's REC button: record the normal stream on the active
  // instance; if it is already added (or nothing is connected), open the tab.
  S.quickRecord = async username => {
    const i = inst();
    if (!i || !i.token || !username) { SCE.ui.toggle('rec'); return; }
    const e = S.entries(username);
    if (e.SC || e.SCVR) { SCE.ui.toggle('rec'); return; }
    await S.register(username, 'SC');
  };

  SCE.ready.then(async () => {
    await load();
    changed();
    if (S.active) { S.probe(S.active); S.refresh(); }
    setInterval(() => { if (S.active && !document.hidden) S.refresh(); }, 30000);
  });
})();

})();

// ---------- src/performer.js ----------
(() => {
// SC Enhancer — performer income view, shared by the in-site full-screen view
// (ui.js) and the standalone performer.html page.
// One model's money picture: what her room was tipped while you watched, what
// the site pays out for it, what she herself keeps (her share, set by you),
// and what each tip-menu item and private minute is really worth to her.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const P = (SCE.performer = {});

  // styles are scoped under .perf so they can live inside the panel's shadow root
  P.CSS = `
    .perf{--good:#5fd08a;--warn:#f2b63c;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;
      padding:20px 16px 60px;display:flex;flex-direction:column;gap:18px;font-variant-numeric:tabular-nums}
    .perf .wrap{max-width:1080px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:18px}
    .perf .top{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
    .perf .avatar{width:84px;height:84px;border-radius:50%;object-fit:cover;background:var(--surface);border:2px solid var(--line);flex:none}
    .perf .avatar.live{border-color:var(--accent);box-shadow:0 0 0 3px rgba(224,38,60,.25)}
    .perf .who{flex:1;min-width:220px}
    .perf .who h1{margin:0;font-size:24px;font-weight:700;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .perf .who .meta{color:var(--dim);margin-top:4px;display:flex;gap:12px;flex-wrap:wrap;font-size:13px}
    .perf .pill.live{background:rgba(224,38,60,.16);color:#ff6b7a}
    .perf .share{display:flex;flex-direction:column;align-items:stretch;gap:8px;flex:1 1 100%;width:100%;min-width:0;height:auto;min-height:0;overflow:visible;
      background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:10px 14px}
    .perf .top{align-items:flex-start}
    .perf .top .who{flex:1 1 220px}
    .perf .top .share{flex-basis:100%}
    .perf .share label{color:var(--dim);font-size:12.5px}
    .perf .share .field{width:76px;border-radius:10px}
    .perf .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
    .perf .stat{padding:14px 16px}
    .perf .stat .l{font-size:12px}
    .perf .stat .v{font-size:24px;font-weight:700;margin-top:3px}
    .perf .stat .s{font-size:12px;margin-top:2px}
    .perf .stat.room .v{color:var(--warn)}.perf .stat.cut .v{color:var(--good)}.perf .stat.me .v{color:var(--accent)}
    .perf h2{margin:0 0 8px;font-size:12.5px;letter-spacing:.02em;text-transform:uppercase}
    .perf .card{padding:14px 16px}
    .perf .moneybar{display:flex;height:14px;border-radius:7px;overflow:hidden;background:var(--raise);margin:10px 0 8px}
    .perf .moneybar i{display:block;height:100%}
    .perf .legend{display:flex;gap:18px;flex-wrap:wrap;font-size:12.5px}
    .perf .legend b{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
    .perf table{width:100%;border-collapse:collapse}
    .perf th,.perf td{padding:8px 10px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}
    .perf th{color:var(--dim);font-weight:600;font-size:12px;border-top:0}
    .perf th:first-child,.perf td:first-child{text-align:left;white-space:normal;width:100%}
    .perf td.cut{color:var(--good);font-weight:600}
    .perf td.cost{color:var(--dim)}
    .perf .tbar{display:inline-block;width:120px;height:6px;border-radius:3px;background:var(--raise);vertical-align:middle;margin-right:8px;overflow:hidden}
    .perf .tbar i{display:block;height:100%;background:var(--accent)}
    .perf .two{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:18px}
    .perf .btn.primary{text-decoration:none;display:inline-flex;align-items:center}
    .perf .details{display:flex;flex-direction:column;gap:6px}
    .perf .drow{display:flex;gap:10px;align-items:baseline;justify-content:space-between;font-size:12.5px}
    .perf .drow>span:first-child{flex:0 0 auto}
    .perf .drow>span:last-child{text-align:right}
    .perf .drow.col{flex-direction:column;align-items:stretch;gap:4px}
    .perf .drow.col>span:last-child{text-align:left}
    .perf .tags{display:flex;flex-wrap:wrap;gap:4px}
    .perf .tags .pill{font-size:11px;font-weight:550}
    .perf .field.pct{width:64px;text-align:right}
    .perf .field.pct:disabled{opacity:.4}
    .perf .kindwrap{display:flex;flex-direction:column;gap:6px;align-items:stretch;width:100%}
    .perf .kindrow{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .perf .splitlist{display:flex;flex-direction:column;gap:6px}
    .perf .splitrow{display:flex;gap:6px;align-items:center}
    .perf .splitrow.off .field{opacity:.45}
    .perf .splitrow .field[type=text]{flex:1;min-width:80px}
    .perf .sw{position:relative;width:34px;height:20px;flex:none;border-radius:10px;border:0;background:#3a404c;padding:0;cursor:pointer}
    .perf .sw::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .12s}
    .perf .sw[aria-checked="true"]{background:var(--good)}
    .perf .sw[aria-checked="true"]::after{transform:translateX(14px)}
    .perf td .kindwrap{min-width:230px}
    .perf .stat.studio .v{color:var(--warn)}
    .perf .bad{color:var(--bad)}
    .perf .seg.kind{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .perf .seg.kind button{height:28px;padding:0 9px;border:0;background:transparent;color:var(--dim);font-weight:550;font-size:12px}
    .perf .seg.kind button.on{background:var(--raise);color:inherit}
    .perf .x{width:26px;height:26px;border-radius:7px;border:0;background:transparent;color:var(--dim);font-size:14px}
    .perf .x:hover{background:var(--raise);color:inherit}
    .perf .addrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 10px 0}
    .perf tr.cur td{background:rgba(224,38,60,.06)}
    @media (max-width:600px){.perf .who h1{font-size:20px}.perf .stat .v{font-size:20px}}
  `;

  // Base look for the view when it sits in the site's own page (light DOM):
  // the panel's shadow root has these classes already, the site does not.
  P.LIGHT_CSS = `
    .sce-income{--surface:rgba(128,128,128,.08);--raise:rgba(128,128,128,.16);--line:rgba(128,128,128,.22);--dim:rgba(160,160,165,1);
      --accent:#e0263c;--good:#5fd08a;--warn:#f2b63c;--bad:#ff7070;--text:#f2f2f2;
      display:none;position:absolute;left:0;right:0;top:var(--sce-nav,44px);bottom:0;z-index:20;flex-direction:column;
      background:var(--sce-bg,#1b1b1f);color:inherit;font-size:13px;line-height:1.4;overflow:hidden}
    .sce-income.open{display:flex}
    .sce-income .perf .wrap>*{background:var(--sce-bg,#1b1b1f)}
    .model-chat-wrapper{position:relative}
    .model-chat-wrapper.sce-income-open>:not(.sce-income):not(.model-chat-nav){visibility:hidden}
    .sce-income-tab,.sce-rec-tab{flex:0 1 auto;min-width:0}
    .sce-income-tab .model-chat-nav-item-label,.sce-rec-tab .model-chat-nav-item-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .sce-income-tab.sce-on,.sce-rec-tab.sce-on{opacity:1}
    .sce-income-tab.sce-on .model-chat-nav-item-label,.sce-rec-tab.sce-on .model-chat-nav-item-label{font-weight:700}
    .sce-rec-live{color:#ff6b7a;animation:sce-rec-glow-text 1.4s ease-in-out infinite}
    @keyframes sce-rec-glow-text{0%,100%{opacity:1}50%{opacity:.55}}
    .sce-income .perf{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px;gap:12px;scrollbar-width:thin}
    .sce-income .perf .wrap{max-width:none;gap:12px}
    .sce-income .top{gap:10px}
    .sce-income .who{min-width:0}
    .sce-income .who h1{font-size:16px;gap:8px}
    .sce-income .who .meta{font-size:12px;margin-top:2px;gap:8px}
    .sce-income .who .meta span:last-child{display:none}
    .sce-income .share{padding:8px 10px;border-radius:10px}
    .sce-income .stats{grid-template-columns:1fr 1fr;gap:8px}
    .sce-income .stat{padding:8px 10px;border-radius:10px}
    .sce-income .stat .v{font-size:17px}
    .sce-income .stat .l,.sce-income .stat .s{font-size:11px}
    .sce-income .card{padding:10px;border-radius:10px}
    .sce-income h2{font-size:11px;margin-bottom:5px}
    .sce-income .legend{gap:8px 12px;font-size:11.5px}
    .sce-income .two{grid-template-columns:1fr;gap:12px}
    .sce-income table{table-layout:fixed}
    .sce-income th,.sce-income td{padding:5px 6px;font-size:12px}
    .sce-income th:first-child,.sce-income td:first-child{width:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-income .tbar{width:48px}
    .sce-income .addrow{padding:8px 0 0}
    .sce-income .addrow .field{flex:1 1 120px}
    .sce-income .addrow .field.pct{flex:0 0 60px}
    .sce-income *{box-sizing:border-box}
    .sce-income button,.sce-income input{font:inherit;color:inherit}
    .sce-income button{cursor:pointer}
    .sce-income .card,.sce-income .stat{background:var(--surface);border:1px solid var(--line);border-radius:14px;min-width:0}
    .sce-income .stat .l,.sce-income .stat .s,.sce-income h2,.sce-income .muted{color:var(--dim)}
    .sce-income .small{font-size:12.5px}
    .sce-income .pill{display:inline-block;padding:2px 9px;border-radius:10px;font-size:11.5px;font-weight:650;background:var(--raise);color:var(--dim)}
    .sce-income .pill.warn{background:rgba(242,182,60,.14);color:var(--warn)}
    .sce-income .field{height:32px;padding:0 10px;border:1px solid var(--line);background:var(--raise);border-radius:10px;min-width:0}
    .sce-income .btn{height:34px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--raise);font-weight:550}
    .sce-income .who h1{color:inherit}
    .sce-income .top .avatar{display:none}
    /* the panel classes the recorder tab uses (same look as the Enhancer panel) */
    .sce-income .row{display:flex;align-items:center;gap:10px;min-height:30px}
    .sce-income .row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-income .row .num{font-weight:600}
    .sce-income .row .sub{color:var(--dim);font-size:12px}
    .sce-income .list>.row+.row{border-top:1px solid var(--line)}
    .sce-income .between{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .sce-income .stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .sce-income .pill.good{background:rgba(95,208,138,.14);color:var(--good)}
    .sce-income .pill.bad{background:rgba(255,112,112,.14);color:var(--bad)}
    .sce-income .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
    .sce-income .btn.quiet{background:transparent}
    .sce-income .btn:disabled{opacity:.45;cursor:default}
    .sce-income .btn.on{border-color:var(--accent);color:var(--accent)}
    .sce-income .field.grow{flex:1;min-width:0}
    .sce-income .opt{display:flex;gap:12px;align-items:flex-start;padding:10px 0}
    .sce-income .opt+.opt{border-top:1px solid var(--line)}
    .sce-income .opt .t{flex:1}
    .sce-income .opt .t div{font-weight:550}
    .sce-income .opt .t span{display:block;color:var(--dim);font-size:12px;margin-top:1px}
    .sce-income .x{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:var(--dim);font-size:16px}
    .sce-income .x:hover{background:var(--raise);color:inherit}
    .sce-income .bar{height:6px;border-radius:3px;background:var(--raise);overflow:hidden;flex:1}
    .sce-income .bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
    .sce-income.sce-rectab .perf{gap:14px}
    /* REC badge on the site's own model cards */
    .sce-rec-badge{position:absolute;left:8px;top:8px;z-index:3;padding:2px 7px;border-radius:6px;font:700 11px/1.3 system-ui,sans-serif;letter-spacing:.04em;pointer-events:none;
      background:#3a3f4a;color:#d9dce3;border:1px solid #5b6270}
    .sce-rec-badge.on{background:#e5484d;color:#fff;border-color:#e5484d;animation:sce-rec-glow 1.4s ease-in-out infinite}
    .sce-rec-host{position:relative}
    /* DRM lock on cards of models seen streaming under DRM (top-right: the REC tag has top-left) */
    .sce-drm-badge{position:absolute;right:8px;top:8px;z-index:3;padding:2px 7px;border-radius:6px;font:700 11px/1.3 system-ui,sans-serif;letter-spacing:.04em;pointer-events:none;
      background:#1d2b4a;color:#a9c7ff;border:1px solid #4a6db3}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,.6)}50%{box-shadow:0 0 0 4px rgba(229,72,77,0)}}
  `;

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const api = async path => {
    try {
      const r = await fetch((SCE.site || '') + path, { credentials: 'include' });
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  };

  // ---------- data ----------
  // info: { modelId, name, user, cam, menu, listing, error, loaded }
  P.load = async function (modelId, name) {
    const info = { modelId: String(modelId), name: name || SCE.modelNames[modelId] || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
    // what the room already told us (no extra requests when we are in her room)
    const r = SCE.room && SCE.room.modelId === info.modelId ? SCE.room : null;
    if (r && r.tipMenu) info.menu = r.tipMenu.slice();
    const [cam, menu] = await Promise.all([
      api(`/api/front/v2/models/${info.modelId}/cam`),
      info.menu.length ? null : api(`/api/front/v2/models/${info.modelId}/tip-menu/settings`),
    ]);
    if (cam && cam.user && cam.user.user) {
      info.user = cam.user.user;
      info.cam = cam.cam || null;
      if (info.user.username) info.name = info.user.username;
    } else if (!info.name) {
      info.error = 'The site did not answer for this model. Open stripchat.com once and sign in, then try again.';
    }
    if (menu && Array.isArray(menu.settings)) {
      info.menu = menu.settings.filter(x => x && x.activity && Number(x.price) > 0)
        .map(x => ({ activity: String(x.activity), price: Number(x.price), full: Number(x.fullPrice) || Number(x.price) }));
    }
    // private / spy rates and viewer count come from the listing entry
    if (info.name) {
      const s = await api(`/api/front/v5/models/search/group/all?query=${encodeURIComponent(info.name)}&limit=10`);
      const list = s && (s.models || []);
      const hit = Array.isArray(list) ? list.find(m => String(m.id) === info.modelId || (m.username || '').toLowerCase() === info.name.toLowerCase()) : null;
      if (hit) info.listing = hit;
    }
    if (info.name) SCE.modelNames[info.modelId] = info.name;
    info.loaded = true;
    return info;
  };

  // A model by username: the ones we already know, the exact-name lookup, then
  // the site's search (which also finds names typed with the wrong case or
  // separators). Returns { id, username } or null.
  P.findModel = async function (name) {
    const want = String(name || '').trim().toLowerCase();
    if (!want) return null;
    const norm = s => String(s || '').toLowerCase().replace(/[-_\s]/g, '');
    for (const [id, n] of Object.entries(SCE.modelNames)) if (n && n.toLowerCase() === want) return { id, username: n };
    for (const [id, m] of Object.entries(SCE.counter.models)) if (m.name && m.name.toLowerCase() === want) return { id, username: m.name };
    const d = await api(`/api/front/users/user-ids/${encodeURIComponent(name.trim())}`);
    const id = d && (d.userId || d.id || (d.user && d.user.id));
    if (id) return { id: String(id), username: name.trim() };
    const s = await api(`/api/front/v5/models/search/group/all?query=${encodeURIComponent(name.trim())}&limit=20`);
    const list = [];
    const walk = v => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(walk); if (v.username && v.id != null) list.push(v); else Object.values(v).forEach(walk); };
    walk(s);
    const hit = list.find(m => m.username.toLowerCase() === want) || list.find(m => norm(m.username) === norm(name)) || list.find(m => norm(m.username).includes(norm(name)));
    return hit ? { id: String(hit.id), username: hit.username } : null;
  };

  // How a room's payout is divided: Independent (all to her), Studio (she keeps
  // a percent), Split (several performers on one account, each with a percent;
  // the rest is the studio's). Saves on every change.
  function kindControl(id, name, sh, compact) {
    const mode = sh.tracked ? sh.mode : 'independent';
    const seg = h('div', { class: 'seg kind', role: 'group', 'aria-label': `${name || id}: independent or studio` });
    const btn = (m, label) => h('button', { type: 'button', class: (sh.tracked && mode === m) ? 'on' : '', text: label, 'aria-pressed': String(sh.tracked && mode === m),
      onclick: () => {
        if (m === 'studio') P.focusPct = String(id);
        SCE.setShareEntry(id, { name, mode: m, pct: m === 'studio' ? (sh.studio ? sh.pct : 50) : 100 });
      } });
    seg.append(btn('independent', compact ? 'Indep.' : 'Independent'), btn('studio', 'Studio'));
    const root = h('div', { class: 'kindrow' }, seg);
    if (mode === 'studio') {
      root.append(h('input', { class: 'field pct', type: 'number', min: '1', max: '99', step: '1', placeholder: '%', value: String(sh.pct),
        'data-model': String(id), title: 'Percent of the payout the performers keep; the studio gets the rest', 'aria-label': `Percent of the payout ${name || id} keeps`,
        onchange: e => { const v = Number(e.target.value); if (v > 0 && v < 100) SCE.setShareEntry(id, { name, mode: 'studio', pct: v }); } }),
        h('span', { class: 'small muted', text: `studio ${sh.studioPct}%` }));
    }
    // split management: the other people in the room, each with her percent
    // and a switch for whether she is there today
    const people = sh.people.map(p => Object.assign({}, p));
    const save = () => SCE.setShareEntry(id, { name, people });
    const list = h('div', { class: 'splitlist' });
    people.forEach((p, i) => list.append(h('div', { class: 'splitrow' + (p.on ? '' : ' off') },
      h('button', { type: 'button', class: 'sw', role: 'switch', 'aria-checked': String(p.on), title: p.on ? 'In the room: takes her share' : 'Not there: her share goes back to ' + (name || 'the account'),
        'aria-label': `${p.name || 'person'} present`, onclick: () => { p.on = !p.on; save(); } }),
      h('input', { class: 'field', type: 'text', placeholder: 'Who', value: p.name, 'aria-label': `Person ${i + 1} name`, 'data-model': i === people.length - 1 ? String(id) + ':new' : null,
        onchange: e => { p.name = e.target.value.trim(); save(); } }),
      h('input', { class: 'field pct', type: 'number', min: '1', max: '100', placeholder: '%', value: p.pct ? String(p.pct) : '', 'aria-label': `${p.name || 'person'} percent`,
        onchange: e => { p.pct = Number(e.target.value) || 0; save(); } }),
      h('button', { type: 'button', class: 'x', text: '✕', title: 'Remove', 'aria-label': `Remove ${p.name || 'this person'}`, onclick: () => { people.splice(i, 1); save(); } }))));
    const taken = people.filter(p => p.on).reduce((a, p) => a + (p.pct || 0), 0);
    list.append(h('div', { class: 'splitrow' },
      h('button', { type: 'button', class: 'btn small', text: '+ Split with…', title: 'Another performer in this room', onclick: () => { people.push({ name: '', pct: 50, on: true }); P.focusPct = String(id) + ':new'; save(); } }),
      h('span', { class: 'small ' + (taken > sh.pct ? 'bad' : 'muted'), text: people.length
        ? (taken > sh.pct ? `${taken}% — more than the ${sh.pct}% the performers get` : `${(name || 'account').split(/[\s_-]/)[0]} keeps ${sh.rootPct}%${sh.studioPct ? ` · studio ${sh.studioPct}%` : ''}`)
        : '' })));
    return h('div', { class: 'kindwrap' + (people.length ? ' split' : '') }, root, list);
  }

  // The local list of performers: who is independent (keeps the payout) and
  // who works for a studio (keeps a percent), plus this room's model.
  P.performersTable = function (currentId, side) {
    const fmt = SCE.fmt;
    const shares = SCE.settings.shares || {};
    const rows = {};
    for (const [id, s] of Object.entries(shares)) rows[id] = { id, name: s.name || SCE.modelNames[id] || '' };
    if (currentId && !rows[currentId]) rows[currentId] = { id: currentId, name: SCE.modelNames[currentId] || (SCE.counter.models[currentId] || {}).name || '' };
    const list = Object.values(rows).map(r => Object.assign(r, { sh: SCE.share(r.id) }, SCE.counter.models[r.id] || { room: 0, mine: 0 }))
      .sort((a, b) => (b.id === currentId) - (a.id === currentId) || b.room - a.room || (a.name || '').localeCompare(b.name || ''));
    let name = '';
    const nameField = h('input', { class: 'field', style: 'flex:1;min-width:140px', type: 'text', placeholder: 'Add a model by username', 'aria-label': 'Model username',
      oninput: e => { name = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') add(); } });
    let addStudio = false;
    const addSeg = h('div', { class: 'seg kind' });
    const addPct = h('input', { class: 'field pct', type: 'number', min: '1', max: '99', placeholder: '%', 'aria-label': 'Percent she keeps', disabled: true,
      onkeydown: e => { if (e.key === 'Enter') add(); } });
    const paintSeg = () => { addSeg.textContent = ''; addSeg.append(
      h('button', { type: 'button', class: addStudio ? '' : 'on', text: side ? 'Indep.' : 'Independent', onclick: () => { addStudio = false; addPct.disabled = true; paintSeg(); } }),
      h('button', { type: 'button', class: addStudio ? 'on' : '', text: 'Studio', onclick: () => { addStudio = true; addPct.disabled = false; paintSeg(); addPct.focus(); } })); };
    paintSeg();
    const msg = h('span', { class: 'small muted' });
    const addBtn = h('button', { type: 'button', class: 'btn', text: 'Add', onclick: () => add() });
    const add = async () => {
      const pct = Number(addPct.value);
      if (!name.trim()) { msg.textContent = 'Type her username first.'; return; }
      if (addStudio && !(pct > 0 && pct < 100)) { msg.textContent = 'And the percent she keeps after the studio.'; return; }
      addBtn.disabled = true; msg.textContent = 'Looking her up…';
      const found = await P.findModel(name);
      addBtn.disabled = false;
      if (!found) { msg.textContent = `No "${name.trim()}" on the site: check the username as in her room link.`; return; }
      SCE.modelNames[found.id] = found.username;
      msg.textContent = '';
      await SCE.setShare(found.id, found.username, addStudio ? pct : 100, addStudio);
    };
    return h('div', null, h('h2', { text: `Performers you track · ${list.length}` }), h('div', { class: 'card', style: 'padding:6px 4px 10px' },
      h('div', { class: 'small muted', style: 'padding:4px 10px 8px', text: 'The site has already taken its part of every token. An independent model keeps the whole payout; a studio model only the percent her studio leaves her. Unlisted models count as independent.' }),
      h('table', null,
        h('thead', null, h('tr', null, h('th', { text: 'Model' }), h('th', { text: 'Works' }), side ? null : h('th', { text: 'Tipped while you watched' }), h('th', { text: 'Payout' }), h('th', { text: 'She keeps' }), side ? null : h('th', { text: 'From you' }), h('th'))),
        h('tbody', null, list.map(r => h('tr', { class: r.id === currentId ? 'cur' : '' },
          h('td', { title: r.name }, r.name || `Model ${r.id}`, r.id === currentId && !side ? h('span', { class: 'pill', style: 'margin-left:8px', text: 'this room' }) : null,
            !r.sh.tracked ? h('span', { class: 'pill', style: 'margin-left:8px', text: 'not listed' }) : null),
          h('td', null, kindControl(r.id, r.name, r.sh, side)),
          side ? null : h('td', { text: fmt.tk(r.room) }),
          h('td', { title: fmt.tk(r.room), text: fmt.dollars(r.room) }),
          h('td', { class: 'cut', title: r.sh.split ? r.sh.parts.map(p => `${p.name} ${p.pct}%`).join(' · ') : '',
            text: r.sh.split ? r.sh.parts.map(p => `${(p.name || '?').split(/[\s_-]/)[0]} ${fmt.part(r.room, p.pct)}`).join(' · ') : fmt.kept(r.room, r.id) + (r.sh.studio ? ` (${r.sh.pct}%)` : '') }),
          side ? null : h('td', { class: 'cost', text: r.mine ? `${fmt.tk(r.mine)} → ${fmt.kept(r.mine, r.id)} to her` : '—' }),
          h('td', null, r.sh.tracked && r.id !== currentId ? h('button', { type: 'button', class: 'x', text: '✕', title: 'Remove from the list', 'aria-label': `Remove ${r.name || r.id}`,
            onclick: () => SCE.forgetShare(r.id) }) : null))))),
      h('div', { class: 'addrow' }, nameField, addSeg, addPct, addBtn, msg)),
      side ? null : peopleCard(list));
  };

  // The same person can appear in several rooms (her own account and a shared
  // one): add up what reached each person across every tracked room.
  function peopleCard(rooms) {
    const fmt = SCE.fmt;
    const people = {};
    for (const r of rooms) {
      if (!r.sh.tracked) continue;
      const parts = r.sh.parts;
      for (const p of parts) {
        const key = (p.name || r.name || '').trim().toLowerCase();
        if (!key) continue;
        const e = people[key] || (people[key] = { name: p.name || r.name, room: 0, mine: 0, rooms: [] });
        e.room += r.room * p.pct / 100; e.mine += r.mine * p.pct / 100; e.rooms.push(`${r.name || r.id} ${p.pct}%`);
      }
    }
    const list = Object.values(people).sort((a, b) => b.room - a.room);
    if (list.length < 2 && !(list[0] && list[0].rooms.length > 1)) return null;
    return h('div', { style: 'margin-top:14px' }, h('h2', { text: 'Per person, across rooms' }), h('div', { class: 'card', style: 'padding:6px 4px' },
      h('table', null,
        h('thead', null, h('tr', null, h('th', { text: 'Person' }), h('th', { text: 'Rooms' }), h('th', { text: 'Got while you watched' }), h('th', { text: 'From you' }))),
        h('tbody', null, list.map(p => h('tr', null,
          h('td', { text: p.name }),
          h('td', { class: 'cost', style: 'white-space:normal;text-align:left', text: p.rooms.join(' · ') }),
          h('td', { class: 'cut', text: fmt.dollars(p.room) }),
          h('td', { text: p.mine ? fmt.dollars(p.mine) : '—' })))))));
  }

  // ---------- rendering ----------
  const showKind = mode => /exclusive/i.test(mode) ? 'exclusive' : /p2p|cam2cam/i.test(mode) ? 'p2p' : /spy/i.test(mode) ? 'spy' : /group|ticket/i.test(mode) ? 'group' : 'private';

  P.render = function (container, info, opts) {
    const side = !!(opts && opts.side); // the narrow column beside the player: shorter tables, no cost column
    const fmt = SCE.fmt;
    const modelId = info.modelId, name = info.name;
    const money = n => fmt.dollars(n);
    const cutOf = n => fmt.cut(n, modelId);
    const costOf = n => fmt.dollars(n, Number(SCE.settings.tokenCostUsd) || 0.10);
    const tk = n => fmt.tk(n);
    const sh = SCE.share(modelId);
    const m = SCE.counter.models[modelId] || { room: 0, mine: 0, count: 0, tippers: {} };
    const u = info.user || {};
    const L = info.listing || {};
    const status = (L.status || u.status || '').toLowerCase();
    const live = status && !/off|idle/.test(status);
    const payout = Number(SCE.settings.tokenUsd) || 0.05, cost = Number(SCE.settings.tokenCostUsd) || 0.10;
    const avatar = u.avatarUrl || L.avatarUrl || '';
    const country = u.country || L.country || '';
    const first = ((sh && sh.name) || name || 'she').split(/\s/)[0];
    const R = (SCE.room && String(SCE.room.modelId) === String(modelId) && SCE.room.rates) || {};
    const stat = (l, v, s, cls) => h('div', { class: 'stat ' + (cls || '') }, h('div', { class: 'l', text: l }), h('div', { class: 'v', text: v }), h('div', { class: 's', text: s }));

    const wrap = h('div', { class: 'wrap' });
    wrap.append(h('div', { class: 'top' },
      avatar ? h('img', { class: 'avatar' + (live ? ' live' : ''), src: avatar, alt: '' }) : h('div', { class: 'avatar' + (live ? ' live' : '') }),
      h('div', { class: 'who' },
        h('h1', null, name || `Model ${modelId}`,
          status ? h('span', { class: 'pill ' + (live ? 'live' : ''), text: live ? status.replace(/^public$/, 'live') : 'offline' }) : null,
          L.isNew ? h('span', { class: 'pill warn', text: 'new' }) : null),
        h('div', { class: 'meta' },
          country ? h('span', { text: country.toUpperCase() }) : null,
          L.viewersCount ? h('span', { text: `${L.viewersCount} watching` }) : null,
          info.cam && info.cam.topic && !side ? h('span', { text: info.cam.topic }) : null,
          h('span', { text: `payout ${money(1)} per token · you pay ${costOf(1)}` }))),
      h('div', { class: 'share' },
        h('span', { class: 'muted small', text: sh.studio ? `${first} keeps` : (sh.tracked ? `${first} keeps the whole payout` : 'Not in your list yet') }),
        kindControl(modelId, name, sh, side)),
      SCE.site ? h('a', { class: 'btn primary', href: `${SCE.site}/${encodeURIComponent(name || modelId)}`, target: '_blank', rel: 'noopener', text: 'Open room' }) : null));
    if (!info.loaded) wrap.append(h('div', { class: 'small muted', text: 'Loading her details from the site…' }));
    if (info.error) wrap.append(h('div', { class: 'card muted', text: info.error }));

    wrap.append(h('div', null, h('h2', { text: `Income while you watched · ${m.count} tips since ${new Date(SCE.counter.since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` }),
      h('div', { class: 'stats' },
        stat('Room was tipped', tk(m.room), `${money(m.room)} paid out by the site`, 'room'),
        sh.split
          ? sh.parts.map(p => stat(`${p.name || 'Performer'} gets`, fmt.part(m.room, p.pct), `${p.pct}% of the payout${m.mine ? ` · ${fmt.part(m.mine, p.pct)} from you` : ''}`, 'cut'))
          : stat(`${first} keeps`, fmt.kept(m.room, modelId), sh.studio ? `${sh.pct}% of the payout, the studio gets the rest` : 'the whole payout (independent)', 'cut'),
        sh.studioPct > 0 ? stat('Studio', fmt.part(m.room, sh.studioPct), `${sh.studioPct}% of the payout`, 'studio') : null,
        stat('From you', tk(m.mine), `${money(m.mine)} payout · cost you ${costOf(m.mine)}`, 'me'),
        (() => {
          // her privates with other people: estimated from minutes × rate (+ spies)
          const away = SCE.away(modelId);
          const sec = (m.awaySec || 0) + (away ? away.sec : 0);
          const est = (m.awayEst || 0) + (m.awaySpyEst || 0) + (away ? away.est + away.spyEst : 0);
          if (!sec && !est) return null;
          const n = (m.privates || []).length + (away ? 1 : 0);
          return stat(away ? `${fmt.showName(away.type)} with someone · running` : 'Privates with others', `${fmt.clock(sec)} · ~${money(est)}`,
            `${n} show${n === 1 ? '' : 's'} · ~${tk(est)} estimated${(m.awaySpyEst || (away && away.spyEst)) ? ' incl. spies' : ''}${sh.studio || sh.split ? ` · ~${fmt.kept(est, modelId)} to ${first}` : ''}`, 'studio');
        })(),
        (() => {
          const live = SCE.counter.show && String(SCE.counter.show.modelId) === String(modelId) ? SCE.counter.show : null;
          const sec = (m.showSec || 0) + (live ? SCE.showElapsed() : 0);
          const tokens = (m.showTokens || 0) + (live && !live.tokens ? SCE.showCost().tokens : 0);
          if (!sec && !tokens) return null;
          return stat(live ? `${fmt.showName(live.type)} · running` : 'Shows with you', `${fmt.clock(sec)}`,
            `${tk(tokens)} · ${money(tokens)} payout${sh.studio || sh.split ? ` · ${fmt.kept(tokens, modelId)} to ${first}` : ''}${(m.shows || []).length ? ` · ${(m.shows || []).length + (live ? 1 : 0)} shows` : ''}`, 'me');
        })(),
        sh.split ? null : stat('Of your money she got', fmt.kept(m.mine, modelId), `${Math.round(payout * sh.pct / cost)}% of ${m.mine > 0 ? 'what you paid' : 'every dollar'}`, 'cut'))));

    if (!side) {
      const site = Math.max(0, cost - payout), studio = payout * sh.studioPct / 100;
      const pct = x => Math.round((x / cost) * 100);
      const people = sh.parts.length ? sh.parts : [{ name: first, pct: sh.pct }];
      const hues = ['var(--good)', '#5fb8d0', '#b48ff0', '#f0a35f', '#d05f9a'];
      wrap.append(h('div', null, h('h2', { text: 'Where your money goes' }), h('div', { class: 'card' },
        h('div', { class: 'small muted', text: `Of ${costOf(1)} you pay for one token the site keeps ${money(site / payout)} (${pct(site)}%) and pays out ${money(1)}: ` +
          people.map(p => `${p.pct}% to ${p.name || 'performer'}`).join(', ') + (sh.studioPct > 0 ? `, ${sh.studioPct}% to the studio.` : '.') }),
        h('div', { class: 'moneybar' },
          people.map((p, i) => h('i', { style: `width:${pct(payout * p.pct / 100)}%;background:${hues[i % hues.length]}`, title: `${p.name}: ${pct(payout * p.pct / 100)}%` })),
          sh.studioPct > 0 ? h('i', { style: `width:${pct(studio)}%;background:var(--warn)`, title: `studio: ${pct(studio)}%` }) : null,
          h('i', { style: `width:${pct(site)}%;background:#555a66`, title: `site: ${pct(site)}%` })),
        h('div', { class: 'legend' },
          people.map((p, i) => h('span', null, h('b', { style: `background:${hues[i % hues.length]}` }), `${p.name || 'performer'} ${pct(payout * p.pct / 100)}% · ${money(p.pct / 100)}`)),
          sh.studioPct > 0 ? h('span', null, h('b', { style: 'background:var(--warn)' }), `studio ${pct(studio)}% · ${money(studio / payout)}`) : null,
          h('span', null, h('b', { style: 'background:#555a66' }), `site ${pct(site)}% · ${money(site / payout)}`)))));
    }

    const head = (first1, withCost) => h('thead', null, h('tr', null, h('th', { text: first1 }), h('th', { text: 'Tokens' }), h('th', { text: 'Payout' }),
      sh.studio ? h('th', { text: `${first} gets` }) : null, withCost && !side ? h('th', { text: 'You pay' }) : null));
    const cells = (n, withCost) => [h('td', { text: money(n) }), sh.studio ? h('td', { class: 'cut', text: cutOf(n) }) : null, withCost && !side ? h('td', { class: 'cost', text: costOf(n) }) : null];
    const two = h('div', { class: 'two' });
    if (info.menu.length) {
      const items = info.menu.slice().sort((a, b) => a.price - b.price);
      two.append(h('div', null, h('h2', { text: `Tip menu · ${items.length}` }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Activity', true),
          h('tbody', null, items.map(it => h('tr', null,
            h('td', { text: it.activity }),
            h('td', { text: String(it.price) + (it.full > it.price ? ` (was ${it.full})` : '') }),
            cells(it.price, true))))))));
    }
    const rates =[['Private', R.privateRate || L.privateRate], ['Spy', R.spyRate || L.spyRate], ['Cam2cam', R.p2pRate || L.cam2camRate || L.c2cRate], ['Group / ticket', R.groupRate || R.ticketRate]].filter(([, r]) => r > 0);
    const king = info.cam && info.cam.kingSettings && info.cam.kingSettings.becomeKingThreshold;
    if (rates.length || king) {
      two.append(h('div', null, h('h2', { text: 'Shows and rates' }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Per minute', true),
          h('tbody', null,
            rates.flatMap(([label, r]) => [1, 10, 60].map(min => h('tr', null,
              h('td', { text: `${label} · ${min === 1 ? '1 minute' : min === 60 ? '1 hour' : `${min} minutes`}` }),
              h('td', { text: String(r * min) }),
              cells(r * min, true)))),
            king ? h('tr', null, h('td', { text: 'Become King (threshold)' }), h('td', { text: String(king) }), cells(king, true)) : null)))));
    }
    if (two.childElementCount && !side) wrap.append(two); // beside the chat the site's own menu already shows the converted prices

    // private show details from the site's cam call (rates, minimums, what she does, rating)
    const P0 = SCE.room && String(SCE.room.modelId) === String(modelId) ? SCE.room.privates : null;
    if (P0) {
      const act = s => s.replace(/^do/, '').replace(/([A-Z])/g, ' $1').replace(/(\d+)/g, ' $1').trim().toLowerCase().replace(/^./, c => c.toUpperCase());
      const row = (l, v, cls) => v == null || v === '' ? null : h('div', { class: 'drow' }, h('span', { class: 'muted', text: l }), h('span', { class: cls || '', text: v }));
      const minLine = (rate, minMin, minTk) => rate ? `${money(rate)}/min` + (minMin ? ` · min ${minMin} min` : '') + (minTk ? ` · ${money(minTk)} to start` : '') : null;
      const cards = h('div', { class: 'card details' },
        row('Private', P0.doPrivate ? minLine(R.privateRate, P0.privateMinDuration, P0.privateMinimum) || 'yes' : 'not offered'),
        row('Cam2cam', P0.doP2p ? minLine(R.p2pRate, P0.p2pMinDuration, P0.p2pMinimum) || 'yes' : 'not offered'),
        R.p2pVoiceRate ? row('Cam2cam + voice', minLine(R.p2pVoiceRate, 0, P0.p2pVoiceMinimum)) : null,
        row('Spying', P0.doSpy ? (R.spyRate ? `${money(R.spyRate)}/min` + (P0.spyMinimum ? ` · ${money(P0.spyMinimum)} to start` : '') + (P0.trialSpyAvailable ? ' · free trial available' : '') : 'allowed') : 'not allowed'),
        R.groupRate || R.ticketRate ? row('Group / ticket show', `${R.groupRate ? money(R.groupRate) + '/min' : ''}${R.groupRate && R.ticketRate ? ' · ' : ''}${R.ticketRate ? 'ticket ' + money(R.ticketRate) : ''}`) : null,
        P0.groupShowAnnouncement ? row('Announced group show', `${P0.groupShowAnnouncement.topic || 'show'}${P0.groupShowAnnouncement.rate ? ' · ' + money(P0.groupShowAnnouncement.rate) : ''}${P0.groupShowUsersCount ? ` · ${P0.groupShowUsersCount} signed up` : ''}`) : null,
        P0.ratingPrivate ? row('Private rating', `${P0.ratingPrivate.toFixed(2)} / 5 from ${P0.ratingPrivateUsers} users`) : null,
        P0.sellsPrivateRecordings || P0.sellsPublicRecordings ? row('Recordings for sale', [P0.sellsPrivateRecordings ? 'private shows' : '', P0.sellsPublicRecordings ? `public (${money(P0.publicRecordingsRate)})` : ''].filter(Boolean).join(' · ')) : null,
        P0.lastShow && P0.lastShow.createdAt ? row(P0.lastShow.endedAt ? 'Last show' : 'Show running', `${fmt.showName(showKind(P0.lastShow.mode))}${P0.lastShow.topic ? ' · ' + P0.lastShow.topic : ''} · ${new Date(P0.lastShow.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${P0.lastShow.endedAt ? ` → ${new Date(P0.lastShow.endedAt).toLocaleTimeString([], { timeStyle: 'short' })}` : ''}${P0.lastShow.endBy ? ` · ended by ${P0.lastShow.endBy}` : ''}`) : null,
        P0.privateActivities.length ? h('div', { class: 'drow col' }, h('span', { class: 'muted', text: 'In private' }), h('span', { class: 'tags' }, P0.privateActivities.map(a => h('span', { class: 'pill', text: act(a) })))) : null,
        P0.exclusivePrivateActivities.length ? h('div', { class: 'drow col' }, h('span', { class: 'muted', text: 'Only in exclusive private' }), h('span', { class: 'tags' }, P0.exclusivePrivateActivities.map(a => h('span', { class: 'pill warn', text: act(a) })))) : null);
      wrap.append(h('div', null, h('h2', { text: 'Private show details · from the site' }), cards));
    }

    const top = Object.values(m.tippers).sort((a, b) => b.a - a.a).slice(0, side ? 6 : 25);
    if (top.length) {
      const max = top[0].a;
      wrap.append(h('div', null, h('h2', { text: 'Who tipped while you watched' }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Tipper', false),
          h('tbody', null, top.map(t => h('tr', null,
            h('td', null, h('span', { class: 'tbar' }, h('i', { style: `width:${Math.max(3, (t.a / max) * 100)}%` })), t.n),
            h('td', { text: String(t.a) }),
            cells(t.a, false))))))));
    } else {
      wrap.append(h('div', { class: 'card muted small', text: 'No tips counted for this room yet. Keep her room open and this fills in live.' }));
    }
    // the Income tab is about this performer only; the list of all performers lives in Settings
    if (!side) wrap.append(P.performersTable(modelId, false));
    wrap.append(h('div', { class: 'small muted', text: side
      ? 'Payout per token from the Money settings; independent or studio and her percent from your performer list (Enhancer → Settings → Performers).'
      : 'Payout and cost rates come from the Money settings. The share is what she told you she keeps after the studio; it is an estimate, nothing here comes from the site.' }));
    container.textContent = '';
    container.append(wrap);
    // a mode button was just pressed: put the cursor where the number or name goes
    if (P.focusPct) {
      const f = wrap.querySelector(`.field[data-model="${P.focusPct}"]:not(:disabled)`);
      if (f) { P.focusPct = null; try { f.focus(); f.select(); } catch (e) {} }
    }
  };
})();

})();

// ---------- src/player.js ----------
(() => {
// SC Enhancer — our controls on the room's own picture.
//
// The site plays a room over WebRTC into one <video> inside .ViewCamPlayer.
// That stream is already the right one for whatever is running — public,
// private, exclusive, group, spy — and it is already authenticated, already
// playing, already carrying her sound. So this does not open a second one.
// It takes that very element over: our bar drives it, our canvas can unwrap it,
// and the site's own furniture is put away.
(() => {
  const SCE = window.SCE;
  if (!SCE) return;

  const P = (SCE.player = { on: false, note: '', mode: 'flat' });

  const CSS = `
    /* the picture layer only: it sits over her video but under the site's own
       controls, which stay on top and keep working */
    .sce-stage{position:absolute;inset:0;pointer-events:none;border-radius:inherit;overflow:hidden}
    .sce-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;background:#000;
      pointer-events:auto;touch-action:none;cursor:grab;z-index:1}
    .sce-stage canvas.sce-dragging{cursor:grabbing}
    /* our buttons live in the site's own control row and borrow its look, so
       they appear and fade with the rest of its controls */
    /* the site's control layers are see-through to the pointer, with only its
       own pieces taking clicks, so ours have to say they take them too */
    .sce-prow{position:absolute;right:10px;bottom:10px;z-index:6;display:flex;align-items:center;
      gap:6px;flex-wrap:wrap;justify-content:flex-end;pointer-events:none}
    .sce-prow>*{pointer-events:auto}
    /* the stream details move in beside them, laid out along the row */
    .sce-prow .sce-hud{position:relative;top:auto;left:auto;flex-direction:row;align-items:center;z-index:auto}
    .sce-prow .sce-hud .sce-stats,.sce-prow .sce-hud .sce-adjust{position:absolute;right:0;bottom:100%;
      margin-bottom:8px;z-index:2}
    .sce-vrbtn{appearance:none;border:0;background:rgba(0,0,0,.62);color:#fff;font:inherit;font-weight:600;
      font-size:13px;cursor:pointer;height:28px;padding:0 10px;border-radius:14px;line-height:1;
      white-space:nowrap;pointer-events:auto}
    .sce-vrbtn:hover{background:rgba(0,0,0,.85)}
    .sce-vrbtn:active{background:rgba(255,255,255,.35)}
    .sce-vrbtn.on{background:rgba(255,255,255,.3);color:#fff}
    /* the main choice reads as the main choice */
    .sce-vrbtn.sce-vrmain{font-weight:800;letter-spacing:.04em}
    .sce-vrbtn.sce-vrmain.on{background:#e8365d}
    .sce-vrtag{font:12px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;opacity:.8;
      white-space:nowrap;align-self:center;padding:4px 8px;border-radius:12px;background:rgba(0,0,0,.5)}
    .sce-vrtag:empty{display:none}
    .sce-vrmsg{font:12px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;max-width:420px;
      padding:5px 10px;border-radius:12px;background:rgba(190,40,40,.92)}
    .sce-vrmsg:empty{display:none}
    /* her VR feed shown as it is sent: both eyes, the way the two cameras saw
       it. While we are unwrapping instead, it only feeds the canvas. */
    .sce-vrraw{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;
      z-index:1;pointer-events:none}
    .sce-vrraw.sce-feeding{width:1px;height:1px;inset:auto;opacity:0}
    .sce-vrraw.sce-eye-l{object-view-box:inset(0 50% 0 0)}
    .sce-vrraw.sce-eye-r{object-view-box:inset(0 0 0 50%)}
  `;

  const STAGE = '.ViewCamPlayer, [class*="ViewCamPlayer"], .player-wrapper';
  const SITE_VIDEO = 'video.video-element, video.web-rtc-video-element, .video-element-wrapper video, .video-player__video';
  const siteStage = () => document.querySelector(STAGE);
  const siteVideo = () => document.querySelector(SITE_VIDEO);

  let stage, canvas, bar, msg, video, prow, mountedIn = null, raf = 0, gl = null;
  let look = { yaw: 0, pitch: 0, fov: 1.6, drag: null };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const say = t => { P.note = t || ''; if (msg) msg.textContent = P.note; };

  // What she is sending, when the room says so: a fish-eye picture with both
  // eyes in the one frame. Only then is unwrapping it worth offering.
  function geom() {
    const vr = SCE.room && SCE.room.vr;
    return vr && (vr.on || vr.known) ? vr : null;
  }

  // ---------- unwrapping a VR picture ----------
  const VS = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
  const FS = `precision highp float;varying vec2 v;uniform sampler2D tex;uniform vec2 res;
    uniform float yaw,pitch,fov,hfov,vfov,tilt,cy0;uniform vec4 eye;
    void main(){
      vec2 q=vec2(v.x*res.x/res.y,v.y)*fov;
      vec3 d=normalize(vec3(q,1.0));
      float p=pitch+tilt;
      float cy=cos(yaw),sy=sin(yaw),cp=cos(p),sp=sin(p);
      d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
      d=vec3(d.x*cy+d.z*sy,d.y,-d.x*sy+d.z*cy);
      float theta=acos(clamp(d.z,-1.0,1.0));
      vec2 dir=length(d.xy)>0.0001?normalize(d.xy):vec2(0.0);
      // the picture reaches a different angle across than it does up and down,
      // so the circle it fills is really an ellipse
      vec2 r=vec2(theta/hfov,theta/vfov);
      if(theta>max(hfov,vfov)){gl_FragColor=vec4(0.02,0.02,0.03,1.0);return;}
      vec2 uv=vec2(0.5)+dir*r*0.5;
      uv.y=1.0-uv.y-cy0;
      uv=clamp(uv,0.0,1.0);
      gl_FragColor=texture2D(tex,eye.xy+uv*eye.zw);
    }`;
  function eyeRect() {
    const g = geom();
    const p = (g && g.packing) || 'LR';
    if (p === 'LR' || p === 'RL') return [0, 0, 0.5, 1];
    if (p === 'TB' || p === 'BT') return [0, 0, 1, 0.5];
    return [0, 0, 1, 1];
  }
  function glSetup() {
    let c = null;
    // some browsers throw here rather than answer with nothing
    try { c = canvas.getContext('webgl', { alpha: false }) || canvas.getContext('experimental-webgl', { alpha: false }); }
    catch (e) { c = null; }
    if (!c) return null;
    const sh = (t, src) => { const s = c.createShader(t); c.shaderSource(s, src); c.compileShader(s); return s; };
    const prog = c.createProgram();
    c.attachShader(prog, sh(c.VERTEX_SHADER, VS));
    c.attachShader(prog, sh(c.FRAGMENT_SHADER, FS));
    c.linkProgram(prog);
    if (!c.getProgramParameter(prog, c.LINK_STATUS)) return null;
    c.useProgram(prog);
    const buf = c.createBuffer();
    c.bindBuffer(c.ARRAY_BUFFER, buf);
    c.bufferData(c.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), c.STATIC_DRAW);
    const p = c.getAttribLocation(prog, 'p');
    c.enableVertexAttribArray(p);
    c.vertexAttribPointer(p, 2, c.FLOAT, false, 0, 0);
    const tex = c.createTexture();
    c.bindTexture(c.TEXTURE_2D, tex);
    for (const [k, v] of [[c.TEXTURE_WRAP_S, c.CLAMP_TO_EDGE], [c.TEXTURE_WRAP_T, c.CLAMP_TO_EDGE],
      [c.TEXTURE_MIN_FILTER, c.LINEAR], [c.TEXTURE_MAG_FILTER, c.LINEAR]]) c.texParameteri(c.TEXTURE_2D, k, v);
    const u = n => c.getUniformLocation(prog, n);
    return { c, tex, u: { res: u('res'), yaw: u('yaw'), pitch: u('pitch'), fov: u('fov'), hfov: u('hfov'),
      vfov: u('vfov'), tilt: u('tilt'), cy0: u('cy0'), eye: u('eye') } };
  }
  function paintLoop() {
    cancelAnimationFrame(raf);
    if (P.mode !== 'look' || !P.vrOk) return;
    const step = () => {
      raf = requestAnimationFrame(step);
      const v = source();
      if (!gl || P.mode !== 'look' || !v || v.readyState < 2) return;
      const { c, tex, u } = gl;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      c.viewport(0, 0, w, h);
      c.bindTexture(c.TEXTURE_2D, tex);
      try { c.texImage2D(c.TEXTURE_2D, 0, c.RGB, c.RGB, c.UNSIGNED_BYTE, v); } catch (e) { return; }
      const g = geom(), r = eyeRect(), deg = Math.PI / 180;
      c.uniform2f(u.res, w, h);
      c.uniform1f(u.yaw, look.yaw);
      c.uniform1f(u.pitch, look.pitch);
      c.uniform1f(u.fov, look.fov);
      c.uniform1f(u.hfov, Math.max(0.3, ((g && g.hAngle) || 180) * 0.5 * deg));
      c.uniform1f(u.vfov, Math.max(0.3, ((g && (g.vAngle || g.hAngle)) || 180) * 0.5 * deg));
      c.uniform1f(u.tilt, ((g && g.tilt) || 0) * deg);
      c.uniform1f(u.cy0, (g && g.centerY) || 0);
      c.uniform4f(u.eye, r[0], r[1], r[2], r[3]);
      c.drawArrays(c.TRIANGLE_STRIP, 0, 4);
    };
    step();
  }
  // ---------- her VR feed ----------
  // A room broadcasting in VR sends a second stream, "<id>_vr", holding the
  // wide fish-eye picture with both eyes in it — and it is offered far larger
  // than the flat room (2880x1440 and 4320x2160). The flat player cannot show
  // it, so "look around" fetches that one and we unwrap it ourselves.
  let vrVideo = null, vrHls = null;
  function vrSource() {
    const name = (SCE.room && SCE.room.streamName) || '';
    return name && SCE.mouflon && SCE.mouflon.vrMasterUrl ? SCE.mouflon.vrMasterUrl(name) : '';
  }
  // Nothing is taken away from you until the replacement is actually playing:
  // the room keeps its picture and its sound while her VR feed is opening, and
  // only hands over once a frame has arrived. A feed that never comes leaves
  // the room exactly as it was, and says so.
  function vrReady() {
    if (!vrVideo) return;
    P.vrOk = true;
    // the room's own picture steps back, and its sound with it; the site's own
    // volume control still rules, mirrored onto the feed that is now playing
    try { video.pause(); } catch (e) {}
    mirrorVolume();
    say('');
    applyView();
    paintLoop();
    paintBar();
  }
  function vrFailed(why) {
    // A DRM room's feeds are encrypted and our own player holds no licence for
    // them, so say that rather than leave it looking like a fault.
    const drm = SCE.room && SCE.room.drm && SCE.room.drm.on;
    say(drm ? 'Her stream is DRM-protected, so her VR feed cannot open in our player — the room’s own picture is back.' : why);
    stopVrFeed();
    P.mode = 'flat';
    applyView();
    paintBar();
  }
  // The site's volume button is the one you reach for, so whatever it says goes
  // for her VR feed as well.
  function mirrorVolume() {
    if (!vrVideo || !video) return;
    try { vrVideo.volume = video.volume; vrVideo.muted = !!video.muted; } catch (e) {}
  }
  function startVrFeed() {
    const src = vrSource();
    if (!src) return false;
    if (vrVideo) return true;
    P.vrOk = false;
    vrVideo = el('video');
    vrVideo.autoplay = true; vrVideo.playsInline = true; vrVideo.muted = false;
    vrVideo.setAttribute('playsinline', '');
    vrVideo.className = 'sce-vrraw';
    try { vrVideo.volume = video ? video.volume : 0.6; } catch (e) {}
    stage.append(vrVideo);
    vrHls = SCE.mouflon && SCE.mouflon.player ? SCE.mouflon.player(vrVideo, src) : null;
    if (!vrHls) {
      if (vrVideo.canPlayType('application/vnd.apple.mpegurl')) vrVideo.src = src;
      else { stopVrFeed(); return false; }
    } else {
      try {
        const Hls = globalThis.Hls;
        vrHls.on(Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal) return;
          const what = (d.response && d.response.code) || d.details || d.type || 'no answer';
          vrFailed('Her VR feed will not play (' + what + ') — the room’s own picture is back.');
        });
      } catch (e) {}
    }
    vrVideo.play().catch(() => {});
    say('Opening her VR feed…');
    vrVideo.addEventListener('loadeddata', vrReady, { once: true });
    vrVideo.addEventListener('error', () => vrFailed('Her VR feed would not open — the room’s own picture is back.'), { once: true });
    clearTimeout(vrWait);
    vrWait = setTimeout(() => {
      if (!P.vrOk && vrVideo) vrFailed('Her VR feed did not answer in time — the room’s own picture is back.');
    }, 12000);
    return true;
  }
  let vrWait = 0;
  function stopVrFeed() {
    clearTimeout(vrWait); vrWait = 0;
    P.vrOk = false;
    try { if (vrHls && vrHls.destroy) vrHls.destroy(); } catch (e) {}
    vrHls = null;
    if (vrVideo) {
      try { vrVideo.pause(); vrVideo.removeAttribute('src'); vrVideo.load(); } catch (e) {}
      vrVideo.remove();
      vrVideo = null;
    }
    if (video) { try { video.play().catch(() => {}); } catch (e) {} }
  }
  // what the canvas draws from: her VR feed when we have it, the room otherwise
  const source = () => vrVideo || video;

  // Four ways to watch, and only the last one bends the picture:
  //   flat  the room as the site plays it
  //   pair  her VR feed exactly as it is sent, both eyes beside each other
  //   eye   one of those two cameras, filling the screen, still untouched
  //   look  the fish-eye unwrapped, dragging to look about
  const RAW = { pair: '', eye: 'sce-eye-l' };
  function setMode(m) {
    if (m === 'look') {
      if (!gl) gl = glSetup();
      if (!gl) { say('This browser will not draw the look-around view; showing both eyes instead.'); m = 'pair'; }
    }
    // "one eye" is only a crop of the same untouched picture, so a browser that
    // cannot crop simply shows the pair — nothing to test for, nothing to warn about
    const wantsFeed = m !== 'flat';
    if (wantsFeed && !startVrFeed()) { m = 'flat'; say('This room sends no VR feed.'); }
    P.mode = m;
    if (!wantsFeed) { stopVrFeed(); say(''); }
    applyView();
    paintLoop();
    paintBar();
  }
  // which of the two cameras to show in "one eye"
  P.eye = 'l';
  function swapEye() {
    P.eye = P.eye === 'r' ? 'l' : 'r';
    if (P.mode === 'eye') setMode('eye');
  }
  // Dragging and the wheel are taken on the player itself, before anything
  // else sees them. The site lays its own catchers over the picture, so
  // listening on our canvas alone would hand us nothing — and its controls,
  // and ours, must still work while looking about.
  const looking = () => P.mode === 'look' && P.vrOk && !!canvas && !canvas.hidden;
  const onControls = t => !!(t && t.closest &&
    t.closest('.sce-prow, .player-controls-user, .sce-hud, button, input, a, select, [role="button"]'));
  let lookBoundTo = null;
  function bindLook(host) {
    if (!host || lookBoundTo === host) return;
    lookBoundTo = host;
    const mine = ev => looking() && !onControls(ev.target);
    host.addEventListener('pointerdown', ev => {
      if (!mine(ev) || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      look.drag = { x: ev.clientX, y: ev.clientY, yaw: look.yaw, pitch: look.pitch, id: ev.pointerId };
      canvas.classList.add('sce-dragging');
      try { host.setPointerCapture(ev.pointerId); } catch (e) {}
    }, true);
    host.addEventListener('pointermove', ev => {
      if (!look.drag) return;
      ev.preventDefault();
      ev.stopPropagation();
      const k = look.fov / Math.max(1, canvas.clientHeight || 1);
      look.yaw = look.drag.yaw - (ev.clientX - look.drag.x) * k;
      look.pitch = Math.max(-1.3, Math.min(1.3, look.drag.pitch - (ev.clientY - look.drag.y) * k));
    }, true);
    const end = ev => {
      if (!look.drag) return;
      try { host.releasePointerCapture(look.drag.id); } catch (e) {}
      look.drag = null;
      canvas.classList.remove('sce-dragging');
      if (ev) ev.stopPropagation();
    };
    host.addEventListener('pointerup', end, true);
    host.addEventListener('pointercancel', end, true);
    // the wheel zooms the view instead of scrolling the page, but only over
    // the picture and only while it is ours
    host.addEventListener('wheel', ev => {
      if (!mine(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      look.fov = Math.max(0.35, Math.min(3.2, look.fov * (ev.deltaY > 0 ? 1.12 : 0.89)));
    }, { capture: true, passive: false });
    // double-click fills the screen, as it does on the site's own picture
    host.addEventListener('dblclick', ev => {
      if (!mine(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      try { document.fullscreenElement ? document.exitFullscreen() : host.requestFullscreen(); } catch (e) {}
    }, true);
    // a flick of the wheel back to the middle
    host.addEventListener('auxclick', ev => {
      if (!mine(ev) || ev.button !== 1) return;
      ev.preventDefault();
      recentre();
    }, true);
  }
  function recentre() { look.yaw = 0; look.pitch = 0; look.fov = 1.6; }

  // ---------- our bar, driving the site's own element ----------
  let tag, btnVr, btnLook, btnPair, btnEye, btnCentre;
  P.sub = 'look';   // how her VR feed was last shown
  // The one place that decides what is on screen, so a view can never be left
  // half-applied — an opaque canvas over a hidden picture, for instance.
  function applyView() {
    const handed = P.mode !== 'flat' && P.vrOk && !!vrVideo;
    if (canvas) canvas.hidden = !(handed && P.mode === 'look');
    if (video) video.style.visibility = handed ? 'hidden' : '';
    if (vrVideo) {
      vrVideo.className = 'sce-vrraw' +
        (!handed || P.mode === 'look' ? ' sce-feeding' : '') +
        (handed && P.mode === 'eye' ? (P.eye === 'r' ? ' sce-eye-r' : ' sce-eye-l') : '');
    }
    if (!handed) { cancelAnimationFrame(raf); raf = 0; }
  }
  function paintBar() {
    if (!bar || !video) return;
    const isVr = isVrRoom();
    const onVr = P.mode !== 'flat';
    // first the choice between the flat room and her VR feed …
    btnVr.hidden = !isVr;
    btnVr.classList.toggle('on', onVr);
    btnVr.textContent = onVr ? 'VR' : 'VR';
    btnVr.title = onVr ? 'Back to the flat room' : 'Watch her VR feed instead of the flat room';
    // … then, only once it is on, how to show it
    for (const [b, m] of [[btnLook, 'look'], [btnPair, 'pair'], [btnEye, 'eye']]) {
      b.hidden = !(isVr && onVr);
      b.classList.toggle('on', P.mode === m);
    }
    btnEye.textContent = P.mode === 'eye' ? (P.eye === 'r' ? 'Right eye' : 'Left eye') : 'One eye';
    btnEye.title = P.mode === 'eye' ? 'Press again for the other camera'
      : 'One of the two cameras, filling the screen, still untouched';
    // only of use while there is something to look around
    btnCentre.hidden = !(isVr && P.mode === 'look');
    const v = source();
    const h = (v && v.videoHeight) || 0, g = geom();
    const w = (v && v.videoWidth) || 0;
    tag.textContent = (h ? (vrVideo && w ? w + '×' + h : h + 'p') : '') +
      (vrVideo ? ' · her VR feed' : '') +
      (g && g.known ? ` · ${Math.round(g.hAngle)}°` : '');
  }
  // Every control is a named action, so the one handler at the top of the page
  // can run it no matter what the site does with the event on the way down.
  const ACTIONS = {
    // the first choice: her VR feed, or the room as the site plays it
    vr() { setMode(P.mode === 'flat' ? (P.sub || 'look') : 'flat'); },
    // and inside VR, how to show it
    look() { P.sub = 'look'; setMode('look'); },
    pair() { P.sub = 'pair'; setMode('pair'); },
    eye() { if (P.mode === 'eye') swapEye(); else { P.sub = 'eye'; setMode('eye'); } },
    centre() { recentre(); },
  };
  function run(name) {
    const fn = ACTIONS[name];
    if (!fn) return;
    try { fn(); } catch (e) { console.error('[SCE]', e); }
    paintBar();
  }
  // The site's own row of buttons, where ours belong. Its play, sound, quality
  // and full-screen already drive the element we are driving, so we add only
  // what it has no button for: the three ways to watch her VR feed.
  // The site keeps its main row in a layer it hides until you reach for it, and
  // a second layer that is always on show — that is where its own VR button
  // lives, and where ours belong beside it.
  const BTN_ROWS = [
    '.player-controls-layers__layer--permanent-controls',
    '.player-controls-user__right-buttons',
    '.player-controls-user__buttons',
  ];
  function buildButtons() {
    const press = (label, title, act) => {
      const x = el('button', 'sce-vrbtn', label);
      x.title = title;
      x.type = 'button';
      x.setAttribute('data-sce-act', act);
      x.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); run(act); });
      return x;
    };
    // Anything we have to say belongs in the row with the buttons. Inside the
    // picture layer it would sit under the site's own controls and never be
    // read — which is how a quiet fall back to "both eyes" looks like a bug.
    msg = el('span', 'sce-vrmsg');
    tag = el('span', 'sce-vrtag');
    btnVr = press('VR', 'Watch her VR feed instead of the flat room', 'vr');
    btnVr.classList.add('sce-vrmain');
    btnLook = press('Flat VR', 'The fish-eye opened out flat — drag to look about, wheel to zoom', 'look');
    btnPair = press('Both eyes', 'Exactly as it is sent: the two cameras side by side, nothing bent', 'pair');
    btnEye = press('One eye', 'One of the two cameras, filling the screen, still untouched', 'eye');
    btnCentre = press('Recentre', 'Back to the middle, at the usual width (or press the wheel)', 'centre');
    bar = [msg, tag, btnVr, btnLook, btnPair, btnEye, btnCentre];
  }
  // The site redraws its controls as it pleases, so ours are put back whenever
  // they go missing — and only where they belong, in its own row.
  // One row of our own, inside the layer the site always keeps on show. The
  // stream details move in beside the buttons, so everything we add to the
  // player sits together instead of floating in a corner of the picture.
  function placeButtons() {
    if (!bar) buildButtons();
    let layer = null;
    for (const sel of BTN_ROWS) { layer = document.querySelector(sel); if (layer) break; }
    if (!layer) return false;
    if (!prow || !prow.isConnected || prow.parentElement !== layer) {
      if (!prow) {
        prow = el('div', 'sce-prow');
        prow.setAttribute('data-sce', 'playerrow');
      }
      layer.append(prow);
    }
    for (const n of bar) if (n.parentElement !== prow) prow.append(n);
    const hud = document.querySelector('.sce-hud');
    if (hud && hud.parentElement !== prow) prow.insertBefore(hud, prow.firstChild);
    return true;
  }
  P.row = () => prow;
  // Whether this room is in VR. The cam answer says so outright, but it may not
  // have come yet after a reload — and the site putting its own VR button on
  // the player is the same statement, made in the DOM.
  function isVrRoom() {
    if (geom()) return true;
    return !!document.querySelector('.watch-vr, [class*="watch-vr"]');
  }
  // ---------- mounting ----------
  function build() {
    stage = el('div', 'sce-stage');
    stage.setAttribute('data-sce', 'player');
    canvas = el('canvas');
    canvas.hidden = true;
    stage.append(canvas);
    // Our buttons sit among the site's own, and the site's layer stops clicks
    // from travelling on. Taking them at the top of the trip down keeps them
    // working wherever the site decides to put that row.
    window.addEventListener('click', ev => {
      const t = ev.target;
      const act = t && t.closest && t.closest('[data-sce-act]');
      if (!act) return;
      ev.preventDefault();
      ev.stopPropagation();
      run(act.getAttribute('data-sce-act'));
    }, true);
  }
  function watchVideo(v) {
    if (!v || v.__sceWatched) return;
    v.__sceWatched = true;
    for (const ev of ['play', 'pause', 'loadedmetadata', 'resize', 'emptied']) v.addEventListener(ev, paintBar);
    v.addEventListener('volumechange', () => { mirrorVolume(); paintBar(); });
  }
  // Only the key the site has no button for: "v" turns her VR feed on and off.
  function keys(e) {
    if (!P.on || !video || e.key !== 'v' || !isVrRoom()) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    run('vr');
  }

  // Our picture layer belongs above her video but below the site's controls.
  // The controls can sit at any depth, and insertBefore only takes a direct
  // child, so we climb to the child of `host` that holds them.
  function placeStage(host) {
    try {
      let ref = host.querySelector('.player-controls-layers');
      while (ref && ref.parentElement && ref.parentElement !== host) ref = ref.parentElement;
      if (ref && ref.parentElement === host) host.insertBefore(stage, ref);
      else host.append(stage);
    } catch (e) {
      try { host.append(stage); } catch (e2) {}
    }
  }

  function mount() {
    const host = siteStage(), v = siteVideo();
    if (!host || !v) return false;
    if (!stage) build();
    const fresh = video !== v;
    video = v;
    watchVideo(v);
    // the picture layer goes above her video but before the site's controls,
    // so its own buttons stay on top and keep working
    if (mountedIn !== host || !stage.isConnected) {
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      placeStage(host);
      mountedIn = host;
    }
    bindLook(host);
    placeButtons();
    if (fresh) {
      // a different room: nothing of the last one carries over
      if (P.mode !== 'flat') { stopVrFeed(); P.mode = 'flat'; }
      if (isVrRoom() && SCE.settings.vrLookDefault) setMode('look');
    }
    applyView();
    paintBar();
    return true;
  }
  function unmount() {
    cancelAnimationFrame(raf); raf = 0;
    stopVrFeed();
    P.mode = 'flat';
    if (video) video.style.visibility = '';
    if (bar) for (const n of bar) n.remove();
    if (prow) { prow.remove(); prow = null; }
    if (stage) stage.remove();
    mountedIn = null;
    gl = null;
  }

  P.tick = () => {
    if (!SCE.settings.ownPlayer) {
      if (P.on) { P.on = false; unmount(); }
      return;
    }
    const was = P.on;
    // one bad pass must not take the player out for the rest of the session
    try { P.on = mount(); }
    catch (e) { P.on = false; console.error('[SCE] player', e); }
    if (!was && P.on && SCE.emit) SCE.emit('player');
  };
  P.stop = () => { P.on = false; unmount(); };
  P.setLook = setMode;
  P.toggleVr = () => run('vr');
  P.view = () => ({ yaw: look.yaw, pitch: look.pitch, fov: look.fov });
  P.wake = () => {};  // the site's own controls fade themselves now

  P.start = () => {
    const style = document.createElement('style');
    style.id = 'sce-player-css';
    style.textContent = CSS;
    document.documentElement.append(style);
    document.addEventListener('keydown', keys);
    SCE.on('room', () => { if (P.on) paintBar(); });
    SCE.on('show', () => P.tick());
    SCE.on('settings', () => P.tick());
  };
})();

})();

// ---------- src/ui.js ----------
(() => {
// SC Enhancer — the interface. One shadow-root host holds everything we draw:
// the dock pill, the side panel (Tokens / Giveaway / Media / Settings), and the
// two full-screen views (model finder, DM media gallery). Site CSS can't leak in.
(() => {
  'use strict';
  const SCE = globalThis.SCE;

  // ---------- element helper (textContent only — no HTML from site data) ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const clear = el => { while (el.firstChild) el.firstChild.remove(); };
  const fmt = SCE.fmt;
  const timeAgo = t => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString();
  };
  const clock = iso => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  const dur = s => (s || s === 0) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '';

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .root{--bg:#121212;--surface:#1c1c1e;--raise:#272729;--line:#333336;--text:#f2f2f2;--dim:#9a9a9f;
      --accent:#e0263c;--accent-ink:#fff;--good:#5fd08a;--bad:#ff7070;--r:12px;
      font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text);
      font-variant-numeric:tabular-nums}
    button,input,select{font:inherit;color:inherit}
    button{cursor:pointer}
    :focus-visible{outline:2px solid var(--accent);outline-offset:2px}

    .dock{position:fixed;bottom:16px;z-index:2147483600;display:flex;align-items:center;gap:8px;
      height:36px;padding:0 14px 0 10px;border-radius:18px;border:1px solid var(--line);
      background:var(--bg);box-shadow:0 6px 24px rgba(0,0,0,.45);white-space:nowrap}
    .dock.right{right:16px}.dock.left{left:16px}
    .dock:hover{border-color:var(--accent)}
    .coin{width:16px;height:16px;border-radius:50%;background:var(--accent);
      box-shadow:inset 0 0 0 3px rgba(0,0,0,.18);flex:none}
    .dock b{font-weight:650}
    .dock .spent{color:var(--dim);font-size:12px}
    .dock .flag{width:8px;height:8px;border-radius:50%;background:var(--good)}

    .panel{position:fixed;top:12px;bottom:12px;width:min(390px,calc(100vw - 24px));z-index:2147483601;
      display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);
      border-radius:16px;box-shadow:0 16px 60px rgba(0,0,0,.6);overflow:hidden}
    .panel.right{right:12px}.panel.left{left:12px}
    .head{display:flex;align-items:center;gap:10px;padding:14px 14px 10px 16px}
    .head h1{margin:0;font-size:15px;font-weight:650;flex:1;letter-spacing:.01em}
    .x{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:var(--dim);font-size:16px}
    .x:hover{background:var(--raise);color:var(--text)}
    .tabs{display:flex;gap:4px;padding:0 12px 10px;border-bottom:1px solid var(--line)}
    .field.grow{flex:1;min-width:0}
    .btn.grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tabs button{flex:1;padding:7px 2px;font-size:12.5px;border:0;border-radius:8px;background:transparent;color:var(--dim);font-weight:550}
    .tabs button:hover{color:var(--text)}
    .tabs button.on{background:var(--raise);color:var(--text)}
    .body{flex:1;overflow:auto;padding:14px 16px 20px;display:flex;flex-direction:column;gap:16px}

    .stats{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
    .stat{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:10px 12px;min-width:0}
    .stat .l{font-size:11.5px;color:var(--dim)}
    .stat .v{font-size:19px;font-weight:650;margin-top:2px;overflow-wrap:anywhere}
    .stat .s{font-size:11.5px;color:var(--dim)}
    .stat.hero .v{color:var(--accent)}
    h2{margin:0 0 8px;font-size:12px;font-weight:600;color:var(--dim);text-transform:none}
    .card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:12px}
    .row{display:flex;align-items:center;gap:10px;min-height:30px}
    .row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .row .num{font-weight:600}
    .row .sub{color:var(--dim);font-size:12px}
    .cut{color:var(--good);font-weight:600;font-size:12.5px;white-space:nowrap}
    .btn.small{height:26px;padding:0 8px;font-size:12px}
    .list>.row+.row{border-top:1px solid var(--line)}
    .muted{color:var(--dim)}
    .small{font-size:12px}
    .between{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .btn{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--raise);font-weight:550}
    .btn:hover{border-color:#444b59}
    .btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
    .btn.primary:hover{filter:brightness(1.07)}
    .btn.quiet{background:transparent}
    .btn:disabled{opacity:.45;cursor:default}
    .btn.on{border-color:var(--accent);color:var(--accent)}
    .bar{height:6px;border-radius:3px;background:var(--raise);overflow:hidden;flex:1}
    .bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
    .pill{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11.5px;font-weight:600;background:var(--raise);color:var(--dim)}
    .pill.good{background:rgba(95,208,138,.14);color:var(--good)}
    .pill.warn{background:rgba(242,182,60,.14);color:var(--accent)}
    .pill.bad{background:rgba(255,112,112,.14);color:var(--bad)}

    .opt{display:flex;gap:12px;align-items:flex-start;padding:10px 0}
    .opt+.opt{border-top:1px solid var(--line)}
    .opt .t{flex:1}
    .opt .t div{font-weight:550}
    .opt .t span{display:block;color:var(--dim);font-size:12px;margin-top:1px}
    .sw{position:relative;width:38px;height:22px;flex:none;border-radius:11px;border:0;background:#3a404c;margin-top:2px;padding:0}
    .sw::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .12s}
    .sw[aria-checked="true"]{background:var(--accent)}
    .sw[aria-checked="true"]::after{transform:translateX(16px)}
    @media (prefers-reduced-motion:reduce){.sw::after{transition:none}}
    .field{height:32px;padding:0 10px;border-radius:16px;border:1px solid var(--line);background:var(--surface);min-width:0}
    .tools .field,.tools .btn,.tools .chip{border-radius:16px}
    .tools .btn.on,.tools .chip.on{background:rgba(224,38,60,.18);border-color:var(--accent);color:#fff}
    .tools .x{border-radius:50%}
    .agebar{display:inline-flex;gap:4px;align-items:center}
    .agebar .chip{height:30px;padding:0 10px}
    .field::placeholder{color:#737b89}
    select.field{padding-right:4px}

    .full{position:fixed;inset:0;z-index:2147483602;background:var(--bg);display:flex;flex-direction:column;overflow:hidden}
    .tools{flex:none}.status{flex:none}
    .body{min-height:0;overscroll-behavior:contain}
    .tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
    .tools h1{margin:0 8px 0 0;font-size:15px;font-weight:650}
    .tools .sp{flex:1}
    .seg{display:flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .seg button{height:30px;padding:0 12px;border:0;background:transparent;color:var(--dim);font-weight:550}
    .seg button.on{background:var(--raise);color:var(--text)}
    .status{padding:8px 16px;color:var(--dim);font-size:12.5px;border-bottom:1px solid var(--line)}
    .grid{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;display:grid;gap:10px;padding:16px;align-content:start;
      grid-auto-rows:max-content;
      grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
    .empty{grid-column:1/-1;text-align:center;color:var(--dim);padding:56px 16px}
    .tile{position:relative;display:block;border-radius:10px;overflow:hidden;background:var(--surface);
      border:1px solid var(--line);color:inherit;text-decoration:none;padding:0;text-align:left}
    .tile:hover{border-color:var(--accent)}
    .root.blur .tile img,.root.blur .stage img,.root.blur .stage video{filter:blur(22px)}
    .root.blur.peek .tile:hover img,.root.blur.peek .stage img:hover,.root.blur.peek .stage video:hover{filter:none}
    .tile .shot{position:relative;display:block;width:100%;aspect-ratio:4/3;background:#07080a;overflow:hidden}
    .tile .shot img,.tile .shot video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:var(--surface)}
    .tile .shot video{opacity:0;transition:opacity .25s}
    .tile.live .shot video{opacity:1}
    .tag.recing{background:#e5484d;color:#fff;animation:sce-rec-glow 1.4s ease-in-out infinite}
    .tag.recadded{background:#3a3f4a;color:#d9dce3;border:1px solid #5b6270}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,.6)}50%{box-shadow:0 0 0 4px rgba(229,72,77,0)}}
    .tile.live::before{content:"LIVE";position:absolute;right:8px;top:8px;z-index:2;padding:1px 6px;border-radius:5px;
      font-size:10px;font-weight:800;background:#e5484d;color:#fff;letter-spacing:.04em}
    .gal{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 20px 40px}
    .gal-day{position:sticky;top:0;z-index:2;margin:0 -20px;padding:14px 20px 8px;background:linear-gradient(var(--bg) 70%,transparent);
      font-size:13px;font-weight:600;color:var(--dim);display:flex;gap:10px;align-items:baseline}
    .gal-day b{color:var(--text);font-size:15px}
    .gal-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(var(--tile,220px),1fr));grid-auto-flow:dense;grid-auto-rows:max-content}
    .gt{position:relative;display:block;border:0;padding:0;border-radius:12px;overflow:hidden;background:var(--surface);
      color:inherit;text-align:left;cursor:pointer;aspect-ratio:3/4;transform:translateZ(0)}
    .gt.wide{grid-column:span 2;aspect-ratio:3/2}
    .gt img,.gt video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:var(--surface)}
    /* nothing to show: say so, never leave a black hole in the grid */
    .vrfull .vrstage{flex:1;min-height:0;position:relative;background:#06070a}
    .vrstage .vrvid,.vrstage .vrcanvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    .vrstage .vrvid{object-fit:contain;background:#06070a}
    .vrstage .vrcanvas{cursor:grab;touch-action:none}
    .vrstage .vrcanvas:active{cursor:grabbing}
    .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:10px;text-align:center;
      background:repeating-linear-gradient(135deg,var(--surface),var(--surface) 10px,var(--raise) 10px,var(--raise) 20px);
      color:var(--dim);font-size:12px;font-weight:600;overflow:hidden}
    .ph span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
    .gt video{opacity:0;transition:opacity .2s}
    .gt.playing video{opacity:1}
    .gt::after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06);border-radius:12px;pointer-events:none}
    .gt:hover::after,.gt:focus-visible::after{box-shadow:inset 0 0 0 2px var(--accent)}
    .gt .top{position:absolute;top:8px;left:8px;right:8px;display:flex;justify-content:space-between;gap:6px;pointer-events:none}
    .gt .bot{position:absolute;left:0;right:0;bottom:0;padding:26px 10px 9px;display:flex;justify-content:space-between;align-items:end;gap:8px;
      font-size:12px;background:linear-gradient(transparent,rgba(0,0,0,.82));pointer-events:none}
    .gt .ttl{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .gt .tm{color:#cfd3db;white-space:nowrap}
    .gt .play{position:absolute;top:50%;left:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
      background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;pointer-events:none;
      backdrop-filter:blur(4px);transition:transform .15s,opacity .15s}
    .gt .play svg{width:18px;height:18px;fill:#fff;margin-left:3px}
    .gt:hover .play{transform:scale(1.08)}
    .gt.playing .play{opacity:0}
    .gt .lock{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
    .gt .lock span{padding:5px 10px;border-radius:8px;background:rgba(0,0,0,.6);font-size:12px;font-weight:600}
    .gal-empty{text-align:center;color:var(--dim);padding:80px 16px}
    .chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;border:1px solid var(--line);
      background:transparent;color:var(--dim);font-weight:550;font-size:13px}
    .chip.on{background:var(--raise);color:var(--text);border-color:#454c5a}
    .chip b{font-weight:600;color:var(--text)}
    .chip.on b{color:var(--accent)}
    .size{display:flex;align-items:center;gap:8px;color:var(--dim);font-size:12px}
    .size input{width:90px}
    .lb .side{position:absolute;right:0;top:0;bottom:0;width:300px;padding:70px 20px 20px;background:rgba(10,11,14,.9);
      border-left:1px solid var(--line);overflow:auto;display:none}
    .lb.info .side{display:block}
    .lb.info .stage{padding-right:356px}
    .kv{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--line);font-size:13px}
    .kv span:first-child{color:var(--dim)}
    .strip{position:absolute;left:0;right:0;bottom:0;display:flex;gap:6px;padding:10px 16px;overflow-x:auto;
      background:linear-gradient(transparent,rgba(0,0,0,.8));scrollbar-width:none}
    .lb.info .strip{right:300px}
    .strip button{flex:none;width:54px;height:72px;border-radius:6px;border:2px solid transparent;padding:0;overflow:hidden;background:#000;opacity:.55}
    .strip button img{width:100%;height:100%;object-fit:cover;display:block}
    .strip button.cur{border-color:var(--accent);opacity:1}
    .strip button:hover{opacity:1}
    @media (prefers-reduced-motion:reduce){.gt video,.gt .play{transition:none}}
    .tile .cap{padding:7px 9px 8px}
    .tile .name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tile .meta{color:var(--dim);font-size:12px;display:flex;justify-content:space-between;gap:6px}
    .tags{position:absolute;top:6px;left:6px;display:flex;gap:4px;flex-wrap:wrap}
    .tag{padding:1px 6px;border-radius:5px;font-size:11px;font-weight:650;background:rgba(0,0,0,.72);color:#fff}
    .tag.new{background:#f2b63c;color:#1b1403}
    .tag.fav{background:#e2557d}
    .more{grid-column:1/-1;justify-self:center;margin:8px 0 24px}
    .overlaycap{position:absolute;left:0;right:0;bottom:0;padding:18px 9px 7px;font-size:12px;
      display:flex;justify-content:space-between;gap:6px;background:linear-gradient(transparent,rgba(0,0,0,.85))}

    .lb{position:fixed;inset:0;z-index:2147483603;background:rgba(5,6,8,.94);display:flex;flex-direction:column}
    .lb .tools{border:0}
    .stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 56px 100px;position:relative}
    .stage video,.stage img{max-width:100%;max-height:100%;border-radius:8px;background:#000}
    .stage .msg{max-width:460px;text-align:center;color:var(--dim)}
    .nav{position:absolute;top:50%;transform:translateY(-50%);width:40px;height:64px;border-radius:10px;
      border:1px solid var(--line);background:var(--surface);font-size:20px}
    .nav.prev{left:8px}.nav.next{right:8px}
    .nav:disabled{opacity:.3}

    .toasts{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483604;
      display:flex;flex-direction:column;gap:8px;align-items:center}
    .toast{background:var(--raise);border:1px solid var(--line);border-radius:10px;padding:9px 14px;
      box-shadow:0 8px 30px rgba(0,0,0,.5);max-width:80vw}
    .toast.good{border-color:var(--good)}.toast.bad{border-color:var(--bad)}
  `;

  // ---------- state ----------
  const ui = {
    open: false,
    tab: 'tokens',
    view: null, // null | 'finder' | 'gallery'
    gallery: Object.assign({ filter: 'video', dedupe: true, q: '', tile: 240, info: false, byDay: false },
      (() => { try { return JSON.parse(localStorage.getItem('sce:gallery') || '{}'); } catch (e) { return {}; } })()),
    finder: { q: '', newOnly: false, favOnly: false, hd: false, lovense: false, mobile: 'any',
      status: 'any', country: '', maxRate: 0, sort: 'viewers', limit: 240, offline: false, menuQ: '' },
  };

  let host, root, dockEl, panelEl, viewEl, lbEl, toastsEl, mountedAt = 0;

  function mount() {
    if (host) {
      if (!host.isConnected) document.documentElement.append(host); // the site replaced the page shell
      return;
    }
    host = document.createElement('sce-root');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(h('style', { text: CSS + (SCE.performer ? SCE.performer.CSS : '') }));
    root = h('div', { class: 'root' });
    // The site's hotkeys see keys typed in our shadow root as coming from the
    // host element (not an input) and swallow them. Window capture runs before
    // the site's document listeners, so stop ours there.
    // Outside the shadow root a listener sees the real target, and inside it the
    // target is retargeted to the host, so this one comparison answers it: no
    // composedPath() walk on every keystroke and every wheel tick of the page.
    for (const type of ['keydown', 'keyup', 'keypress', 'wheel', 'touchmove']) {
      window.addEventListener(type, e => {
        if (e.target !== host) return;
        if (type !== 'keydown' || !(e.altKey && !e.ctrlKey && /^[sbxf]$/i.test(e.key))) e.stopImmediatePropagation();
      }, { capture: true, passive: type === 'wheel' || type === 'touchmove' });
    }
    toastsEl = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    root.append(toastsEl);
    shadow.append(root);
    document.documentElement.append(host);
    document.addEventListener('keydown', onKey, true);
    mountedAt = Date.now();
    setTimeout(renderDock, 6500);
  }

  function onKey(e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); togglePanel(); return; }
      if (k === 'f') { e.preventDefault(); SCE.ui.openFinder(); return; }
      if (k === 'b') { e.preventDefault(); SCE.privacy.toggle(); return; }
      if (k === 'x') { e.preventDefault(); SCE.privacy.panic(); return; }
    }
    if (e.key === 'Escape') {
      if (lbEl) { closeLightbox(); e.stopPropagation(); }
      else if (ui.view) { setView(null); e.stopPropagation(); }
      else if (ui.open) { togglePanel(false); }
    } else if (lbEl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); stepLightbox(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  SCE.toast = (text, kind) => {
    if (!toastsEl) return null;
    const t = h('div', { class: 'toast ' + (kind || ''), text });
    toastsEl.append(t);
    setTimeout(() => t.remove(), kind === 'good' ? 9000 : 5000);
    return t;
  };

  // ---------- dock ----------
  // The entry point normally lives in the site's header (see inline.js). This
  // small pill only appears when the header could not be found.
  function renderDock() {
    if (!root) return;
    if (SCE.inline && SCE.inline.anchored) {
      if (dockEl) { dockEl.remove(); dockEl = null; }
      return;
    }
    if (Date.now() - mountedAt < 6000) return; // give the page time to render its header
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    const el = h('button', {
      class: 'dock ' + SCE.settings.dockSide, title: 'SC Enhancer (Alt+S)',
      'aria-label': 'Open SC Enhancer', onclick: () => togglePanel(),
    },
      h('span', { class: 'coin' }),
      h('b', { text: typeof c.balance === 'number' ? (c.balanceEstimated ? '~' : '') + fmt.amt(c.balance) : 'SC' }),
      spent > 0 && h('span', { class: 'spent', text: `spent ${fmt.amt(spent)}` }),
      SCE.lottery && SCE.lottery.won() && h('span', { class: 'flag', title: 'Giveaway won' }));
    if (dockEl) dockEl.replaceWith(el); else root.append(el);
    dockEl = el;
    dockEl.hidden = !!ui.view;
  }

  // The panel drops down from the header, on the side where the header button is.
  function placePanel() {
    if (!panelEl) return;
    const head = document.querySelector('.header-top, .header-top-without-adult, header');
    const bottom = head ? Math.max(0, head.getBoundingClientRect().bottom) : 0;
    panelEl.style.top = `${Math.round(bottom + 8)}px`;
    root.classList.toggle('blur', !!SCE.settings.blur);
    root.classList.toggle('peek', !!SCE.settings.blurPeek);
  }

  // ---------- panel ----------
  function togglePanel(force) {
    ui.open = force == null ? !ui.open : force;
    renderPanel();
  }

  const TABS = [['tokens', 'Tokens'], ['room', 'Room'], ['rec', 'Record'], ['giveaway', 'Giveaway'], ['media', 'Media'], ['settings', 'Settings']];

  // ----- Record tab (StreaMonitor) -----
  let recForm = { url: '', user: '', pass: '' };
  function tabRec(body) {
    const S = SCE.streamon;
    const cur = S.instances.find(i => i.base === S.active);
    const model = SCE.modelNames[SCE.currentModelId] || '';

    // current room actions
    if (model) {
      const e = S.entries(model);
      const sc = e.SC, vr = e.SCVR;
      const stateOf = m => !m ? 'not added' : S.describe(m);
      body.append(h('div', null, h('h2', { text: `This room · ${model}` }),
        h('div', { class: 'card' },
          cur && cur.token ? h('div', { class: 'list' },
            h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Normal stream' }),
              h('span', { class: 'pill ' + (sc && sc.recording ? 'good' : sc ? 'warn' : ''), text: stateOf(sc) }),
              sc ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SC') })
                 : h('button', { class: 'btn primary', text: 'Record', disabled: S.busy, onclick: () => S.register(model, 'SC') })),
            h('div', { class: 'row' }, h('span', { class: 'grow', text: 'VR stream' }),
              h('span', { class: 'pill ' + (vr && vr.recording ? 'good' : vr ? 'warn' : ''), text: stateOf(vr) }),
              vr ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SCVR') })
                 : h('button', { class: 'btn primary', text: 'Record VR', disabled: S.busy, onclick: () => S.register(model, 'SCVR') })),
            h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Both at once' }),
              (sc && vr) ? h('button', { class: 'btn', text: 'Remove both', disabled: S.busy, onclick: () => S.remove(model, 'SC*') })
                         : h('button', { class: 'btn', text: 'Record both', disabled: S.busy, onclick: () => S.register(model, 'SC*') })))
          : h('div', { class: 'muted small', text: cur ? 'Log in to the instance below to control it.' : 'Pick or find a StreaMonitor instance below.' }))));
    } else {
      body.append(h('div', { class: 'muted', text: 'Open a room to add or remove it on StreaMonitor.' }));
    }

    // instances
    body.append(h('div', null, h('div', { class: 'between' }, h('h2', { text: 'StreaMonitor instances' }),
        h('button', { class: 'btn quiet', text: S.scanning ? 'Scanning…' : 'Scan network', disabled: S.scanning, onclick: () => S.scan() })),
      h('div', { class: 'card list' },
        S.instances.length ? S.instances.map(i => h('div', { class: 'row' },
          h('input', { type: 'radio', name: 'sce-inst', checked: i.base === S.active, 'aria-label': `Use ${i.name}`, onchange: () => S.select(i.base) }),
          h('span', { class: 'grow' }, h('span', { text: i.name }),
            h('span', { class: 'sub', text: `  ${i.base}${i.info ? ` · ${i.info.totalModels} models, ${i.info.recordingModels} recording` : ''}` })),
          i.update && i.update.pending ? h('button', { class: 'btn primary', text: 'Restart & update', title: `New build from ${i.update.modified}; running build ${i.update.build}`,
            onclick: () => S.applyUpdate(i.base) }) : null,
          h('span', { class: 'pill ' + (i.alive ? 'good' : i.lastSeen ? 'warn' : ''), title: i.update ? `build ${i.update.build}` : '', text: i.alive ? (i.token ? 'connected' : 'login needed') : 'offline' }),
          h('button', { class: 'btn quiet', text: 'Open ↗', title: 'Open the StreaMonitor dashboard', onclick: () => S.openDashboard(i.base) }),
          h('button', { class: 'x', text: '✕', 'aria-label': `Forget ${i.name}`, onclick: () => S.removeInstance(i.base) })))
        : h('div', { class: 'muted small', text: 'None yet. Scan the network (localhost and the ranges below) or add an address.' }),
        h('div', { class: 'row', style: 'gap:6px' },
          h('input', { class: 'field grow', placeholder: 'http://192.168.1.20:5000', value: recForm.url, 'aria-label': 'Instance address',
            oninput: e => { recForm.url = e.target.value; } }),
          h('button', { class: 'btn', text: 'Add', onclick: () => { if (S.addInstance(recForm.url)) recForm.url = ''; } })),
        h('div', { class: 'row', style: 'gap:6px' },
          h('span', { class: 'small muted', text: 'Extra ranges' }),
          h('input', { class: 'field grow', placeholder: 'optional, e.g. 10.0.0 — common home ranges are scanned automatically', value: S.scanBases, 'aria-label': 'Extra ranges to scan',
            onchange: e => { S.scanBases = e.target.value; SCE.storage.set('streamon', { instances: S.instances, active: S.active, scanBases: S.scanBases }); } })))));

    // login for the active instance
    if (cur && !cur.token) {
      body.append(h('div', null, h('h2', { text: `Log in to ${cur.name}` }),
        h('form', { class: 'card', onsubmit: e => { e.preventDefault(); S.login(cur.base, recForm.user || cur.user || 'admin', recForm.pass).then(ok => { if (ok) recForm.pass = ''; }); } },
          h('div', { class: 'row', style: 'gap:6px' },
            h('input', { class: 'field grow', placeholder: 'username', value: recForm.user || cur.user || 'admin', autocomplete: 'username', 'aria-label': 'StreaMonitor username', oninput: e => { recForm.user = e.target.value; } }),
            h('input', { class: 'field grow', type: 'password', placeholder: 'password', value: recForm.pass, autocomplete: 'current-password', 'aria-label': 'StreaMonitor password', oninput: e => { recForm.pass = e.target.value; } }),
            h('button', { class: 'btn primary', type: 'submit', text: 'Log in', disabled: S.busy })),
          h('div', { class: 'small muted', text: 'Only the session token is stored, never the password.' }))));
    }

    // models on the instance: this site's (SC / SCVR) are managed here; other
    // sites' entries are only counted, the recorder's own dashboard handles them
    if (cur && cur.token && S.models) {
      const isSC = m => /^SC(VR)?$/i.test(String(m.siteSlug || m.site || ''));
      const list = S.models.filter(isSC).sort((a, b) => (b.recording - a.recording) || a.username.localeCompare(b.username));
      const others = S.models.filter(m => !isSC(m));
      const otherRec = others.filter(m => m.recording).length;
      body.append(h('div', null, h('h2', { text: `On ${cur.name} · ${list.length} Stripchat` }),
        h('div', { class: 'card list' }, list.slice(0, 60).map(m => h('div', { class: 'row' },
          h('span', { class: 'grow' }, h('a', { href: (SCE.site || '') + '/' + encodeURIComponent(m.username), target: SCE.site ? '_blank' : null, style: 'color:inherit', text: m.username }),
            h('span', { class: 'sub', text: `  ${m.siteSlug === 'SCVR' ? 'VR' : 'normal'}` })),
          h('span', { class: 'pill ' + (m.recording ? 'good' : m.running ? 'warn' : ''), text: S.describe(m) }),
          h('button', { class: 'x', type: 'button', text: '✕', title: 'Remove from the recorder', 'aria-label': `Remove ${m.username} (${m.siteSlug})`, disabled: S.busy,
            onclick: e => { e.preventDefault(); e.stopPropagation(); S.remove(m.username, m.siteSlug); } }))),
          !list.length ? h('div', { class: 'small muted', text: 'No Stripchat models on this recorder yet.' }) : null),
        others.length ? h('div', { class: 'small muted', style: 'margin-top:6px' },
          h('span', { text: `${others.length} on other sites (${[...new Set(others.map(m => m.site || m.siteSlug))].join(', ')})${otherRec ? `, ${otherRec} recording` : ''} · ` }),
          h('a', { href: '#', style: 'color:inherit', text: 'open the recorder dashboard', onclick: e => { e.preventDefault(); S.openDashboard(cur.base); } })) : null));
    }
    if (S.note) body.append(h('div', { class: 'small muted', text: S.note }));

    // recordings on disk
    if (cur && cur.token) recFiles(body, S, model);
  }

  const fmtBytes = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(0) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' kB' : n + ' B';
  let recSel = new Set();
  function recFiles(body, S, model) {
    const F = S.files;
    if (F.supported === false) {
      body.append(h('div', null, h('h2', { text: 'Recordings' }),
        h('div', { class: 'card small muted', text: 'This StreaMonitor build has no file API. Update it to the build with /api/files to delete, merge and move recordings from here.' })));
      return;
    }
    if (F.supported === null) return;

    // one open folder
    if (F.folder) {
      const L = F.list;
      const files = (L && L.files) || [];
      const vids = files.filter(f => f.video);
      const selected = [...recSel].filter(n => files.some(f => f.name === n));
      body.append(h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `${F.folder.name}` }), h('button', { class: 'btn quiet', text: '← Folders', onclick: () => { recSel = new Set(); S.closeFolder(); } })),
        h('div', { class: 'card' },
          L && L.bot && L.bot.recording ? h('div', { class: 'small muted', style: 'margin-bottom:6px', text: 'Recording now: the newest file is protected.' }) : null,
          h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px' },
            h('button', { class: 'btn', text: selected.length ? `Merge ${selected.length} selected` : `Merge all ${vids.length} videos`, disabled: (selected.length ? selected.length : vids.length) < 2,
              title: 'Joins the clips into one file with ffmpeg (stream copy, no re-encode)', onclick: () => S.merge(selected.length ? selected : null, false) }),
            h('button', { class: 'btn', text: 'Merge + delete sources', disabled: (selected.length ? selected.length : vids.length) < 2,
              onclick: () => S.merge(selected.length ? selected : null, true) }),
            h('button', { class: 'btn', text: selected.length ? `Delete ${selected.length}` : 'Delete…', disabled: !selected.length,
              onclick: () => { if (confirmDelete(selected)) S.deleteFiles(selected); } }),
            h('button', { class: 'btn', text: 'Move folder to unprocessed', onclick: () => S.moveFolder(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn', text: 'StripHelper', title: 'Remux, repair timestamps, merge into one file and make the thumbnail sheet (runs on the recorder PC)',
              onclick: () => S.process(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn quiet', text: selected.length === files.length ? 'None' : 'All', onclick: () => { recSel = selected.length === files.length ? new Set() : new Set(files.map(f => f.name)); renderPanel(); } })),
          !L ? h('div', { class: 'muted small', text: 'Loading…' }) : L.error ? h('div', { class: 'muted small', text: `Could not list: ${L.error}` }) :
          !files.length ? h('div', { class: 'muted small', text: 'Empty folder.' }) :
          h('div', { class: 'list' }, files.map(f => h('label', { class: 'row', style: 'cursor:pointer' },
            h('input', { type: 'checkbox', checked: recSel.has(f.name), 'aria-label': `Select ${f.name}`, onchange: e => { if (e.target.checked) recSel.add(f.name); else recSel.delete(f.name); renderPanel(); } }),
            h('span', { class: 'grow', title: f.name, text: f.name }),
            h('span', { class: 'sub', text: new Date(f.mtime).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) }),
            h('span', { class: 'num', text: fmtBytes(f.bytes) })))))));
      if (F.jobs.length) body.append(jobsCard(F));
      return;
    }

    // folder overview: this room first, then everything, grouped by root
    const mine = F.folders.filter(f => f.bot && model && f.bot.username.toLowerCase() === model.toLowerCase());
    const groups = new Map();
    for (const f of F.folders) { const k = `${f.kind} · ${f.root}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    const folderRow = f => h('div', { class: 'row' },
      h('button', { class: 'btn quiet grow', style: 'text-align:left;justify-content:flex-start;height:auto;padding:4px 8px', onclick: () => { recSel = new Set(); S.openFolder(f.root, f.name); } },
        h('span', { text: f.name }), h('span', { class: 'sub', text: `  ${f.files} files · ${fmtBytes(f.bytes)}` })),
      f.bot && f.bot.recording ? h('span', { class: 'pill good', text: 'recording' }) : null,
      f.kind === 'downloads' ? h('button', { class: 'btn quiet', text: '→ unprocessed', title: 'Move this folder to unprocessed', onclick: () => S.moveFolder(f.root, f.name) })
        : h('button', { class: 'btn quiet', text: 'StripHelper', title: 'Merge + repair + thumbnails for this folder', onclick: () => S.process(f.root, f.name) }));
    body.append(h('div', null,
      h('div', { class: 'between' }, h('h2', { text: 'Recordings' }),
        h('span', null, h('button', { class: 'btn quiet', text: 'Refresh', onclick: () => S.loadFolders() }),
          h('button', { class: 'btn quiet', text: 'Move all to unprocessed', title: 'Every finished folder in downloads/', onclick: () => S.moveAll() }),
          h('button', { class: 'btn quiet', text: 'StripHelper all', title: 'Run StripHelper over every unprocessed folder: merge, repair, thumbnails', onclick: () => S.process() }))),
      mine.length ? h('div', { class: 'card list' }, h('div', { class: 'small muted', text: 'This room' }), mine.map(folderRow)) : null,
      ...[...groups].map(([k, list]) => h('div', { class: 'card list' },
        h('div', { class: 'small muted', text: `${k} · ${list.length} folders` }),
        list.slice(0, 40).map(folderRow),
        list.length > 40 ? h('div', { class: 'small muted', text: `${list.length - 40} more not shown` }) : null)),
      !F.folders.length ? h('div', { class: 'card small muted', text: 'No recording folders yet.' }) : null,
      F.note ? h('div', { class: 'small muted', text: F.note }) : null));
    if (F.jobs.length) body.append(jobsCard(F));
  }
  function jobsCard(F) {
    return h('div', null, h('h2', { text: 'Jobs on the recorder' }), h('div', { class: 'card list' }, F.jobs.slice(0, 8).map(j =>
      h('div', { class: 'row' },
        h('span', { class: 'grow' }, h('span', { text: j.kind === 'process' ? `StripHelper · ${j.folder}` : j.output }),
          h('span', { class: 'sub', text: j.kind === 'process' ? `  ${j.message || ''}` : `  ${j.folder} · ${j.inputs.length} files` })),
        h('span', { class: 'pill ' + (j.state === 'done' ? 'good' : j.state === 'failed' ? 'bad' : 'warn'), title: j.message, text: j.state })))));
  }
  function confirmDelete(names) {
    // a plain confirm is fine here: it is our own panel, not the site's flow
    try { return window.confirm(`Delete ${names.length} file${names.length > 1 ? 's' : ''} from the recorder? This cannot be undone.`); } catch (e) { return false; }
  }

  // ----- Room tab -----
  let menuSort = 'price';
  function tabRoom(body) {
    const r = SCE.room;
    if (!r.modelId) {
      body.append(h('div', { class: 'muted', text: 'Open a room to see its goal, audience, tip menu and stream details here.' }));
      return;
    }
    const name = SCE.modelNames[r.modelId] || `Model ${r.modelId}`;
    const sh = SCE.share(r.modelId);
    body.append(h('div', { class: 'between' },
      h('span', { class: 'small muted', text: sh.studio ? `${sh.name || name} keeps ${sh.pct}% of the payout (studio)` : sh.tracked ? `${sh.name || name} is independent: keeps the whole payout` : 'Not in your performer list (counted as independent)' }),
      h('button', { class: 'btn', text: 'Performer page', title: 'Income, tip menu and rates for this model, in its own tab',
        onclick: () => SCE.ui.openPerformer(r.modelId, name) })));
    const facts = [];
    if (r.stream && r.stream.height) facts.push(`${r.stream.width}×${r.stream.height}${r.stream.fps ? ` at ${r.stream.fps} fps` : ''}${r.stream.mobile ? ', mobile' : ''}`);
    if (r.kingThreshold) facts.push(`King from ${fmt.amt(r.kingThreshold)}`);
    if (r.rates && r.rates.privateRate) facts.push(`Private ${fmt.amt(r.rates.privateRate)}/min${r.privates && r.privates.privateMinDuration ? ` (min ${r.privates.privateMinDuration} min)` : ''}`);
    if (r.rates && r.rates.spyRate) facts.push(`${r.privates && !r.privates.doSpy ? 'No spying' : `Spy ${fmt.amt(r.rates.spyRate)}/min`}`);
    if (r.privates && r.privates.ratingPrivate) facts.push(`privates rated ${r.privates.ratingPrivate.toFixed(1)}/5 by ${r.privates.ratingPrivateUsers}`);
    body.append(h('div', null,
      h('h2', { text: name }),
      h('div', { class: 'card' },
        r.topic ? h('div', { style: 'margin-bottom:8px', text: r.topic }) : null,
        facts.length ? h('div', { class: 'small muted', text: facts.join(' · ') }) : null,
        r.king && r.king.name ? h('div', { class: 'small muted', text: `King: ${r.king.name} with ${fmt.amt(r.king.amount)}` }) : null,
        !r.topic && !facts.length ? h('div', { class: 'muted small', text: 'Waiting for room details…' }) : null)));

    const g = r.goal;
    if (g && g.isEnabled !== false && g.goal > 0) {
      const done = Math.max(0, g.goal - (g.left || 0));
      body.append(h('div', null, h('h2', { text: 'Goal' }),
        h('div', { class: 'card' },
          g.description ? h('div', { style: 'margin-bottom:8px', text: g.description }) : null,
          h('div', { class: 'row' },
            h('span', { class: 'bar' }, h('i', { style: `width:${Math.min(100, (done / g.goal) * 100)}%` })),
            h('span', { class: 'num', text: `${fmt.amt(done)} of ${fmt.amt(g.goal)}` })),
          h('div', { class: 'small muted', text: g.left > 0 ? `${fmt.amt(g.left)} to go` : 'Reached' }))));
    }

    const a = r.audience;
    if (a) {
      const total = (a.members || 0) + (a.guests || 0) + (a.invisibles || 0);
      const cells = [['Named', a.members], ['Guests', a.guests], ['Invisible', a.invisibles], ['Spying', a.spies],
        ['Green', a.greens], ['Gold', a.golds], ['Regular', a.regulars]];
      const tippers = (SCE.counter.models[r.modelId] || {}).tippers || {};
      const knights = r.knights || [];
      const viewers = (r.viewers || []).slice().sort((x, y) => y.level - x.level);
      body.append(h('div', null, h('h2', { text: `Audience · ${total} watching` }),
        h('div', { class: 'card' },
          h('div', { class: 'stats', style: 'grid-template-columns:repeat(4,1fr)' }, cells.map(([l, v]) =>
            h('div', null, h('div', { class: 'small muted', text: l }), h('div', { class: 'num', text: String(v || 0) })))),
          viewers.length ? h('div', { class: 'list', style: 'margin-top:10px' }, viewers.map(v => {
            const tip = tippers[v.id];
            const me = SCE.me && v.id === String(SCE.me.id);
            const extra = [
              v.league ? v.league[0].toUpperCase() + v.league.slice(1) : '',
              v.fanTier ? `fan club ${v.fanMonths ? v.fanMonths + ' mo' : v.fanTier}` : '',
              knights.includes(v.id) ? 'knight' : '',
              v.vr ? 'VR' : '', v.staff,
            ].filter(Boolean).join(' · ');
            return h('div', { class: 'row' },
              h('span', { class: 'pill', title: 'Level', text: String(v.level) }),
              h('span', { class: 'grow' }, h('span', { text: v.username + (me ? ' (you)' : '') }),
                extra && h('span', { class: 'sub', text: '  ' + extra })),
              tip && h('span', { class: 'sub', title: 'Tipped while you were counting', text: fmt.amt(tip.a) }),
              h('span', { class: 'pill ' + (v.status === 'Ultimate' ? 'warn' : v.status === 'Green' ? 'good' : ''), text: v.status }));
          })) : null,
          a.invisibles || a.guests ? h('div', { class: 'small muted', style: 'margin-top:8px',
            text: `${a.invisibles || 0} invisible and ${a.guests || 0} guest viewers are counted, but the site never sends who they are.` }) : null)));
    }

    if (r.tipMenu && r.tipMenu.length) {
      const items = r.tipMenu.slice().sort(menuSort === 'price' ? (x, y) => x.price - y.price : (x, y) => x.activity.localeCompare(y.activity));
      body.append(h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `Tip menu · ${items.length}` }),
          h('div', { class: 'seg', style: 'margin-bottom:8px' }, [['price', 'By price'], ['name', 'A to Z']].map(([v, t]) =>
            h('button', { class: menuSort === v ? 'on' : '', text: t, onclick: () => { menuSort = v; renderPanel(); } })))),
        h('div', { class: 'card list' }, items.map(it =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', title: it.activity, text: it.activity }),
            it.full > it.price ? h('span', { class: 'sub', style: 'text-decoration:line-through', text: fmt.amt(it.full) }) : null,
            h('span', { class: 'sub', text: fmt.alt(it.price) }),
            h('span', { class: 'num', text: fmt.amt(it.price) }),
            cutSpan(it.price, r.modelId))))));
    }

    body.append(h('div', null, h('h2', { text: 'Chat' }), h('div', { class: 'card' },
      option('spamFilter', 'Hide repeated messages',
        `The same line pasted again by the same sender is dropped.${SCE.spamHidden ? ` ${SCE.spamHidden} hidden on this page.` : ''}`),
      SCE.settings.spamFilter && h('div', { class: 'opt' },
        h('div', { class: 't' }, h('div', { text: 'Applies to' }), h('span', { text: 'Models run auto-posters; users paste too.' })),
        h('div', { class: 'seg' }, [['all', 'Everyone'], ['model', 'Model only']].map(([v, t]) =>
          h('button', { class: SCE.settings.spamScope === v ? 'on' : '', text: t, onclick: () => SCE.setSetting('spamScope', v) })))),
      SCE.settings.spamFilter && h('div', { class: 'opt' },
        h('div', { class: 't' }, h('div', { text: 'Show a line again after' }), h('span', { text: 'Minutes before a repeat is allowed through.' })),
        h('input', { class: 'field', style: 'width:72px', type: 'number', min: '1', max: '240', value: String(SCE.settings.spamWindowMin),
          'aria-label': 'Minutes before a repeat is shown again',
          onchange: e => { const v = Number(e.target.value); if (v >= 1) SCE.setSetting('spamWindowMin', v); } })))));

    if (SCE.isKnight()) {
      const people = Object.values(r.chatters).sort((x, y) => y.at - x.at).slice(0, 30);
      body.append(h('div', null, h('h2', { text: 'Knight · recent chatters' }),
        people.length ? h('div', { class: 'card list' }, people.map(p => {
          const muted = !!r.muted[p.id];
          return h('div', { class: 'row' },
            h('span', { class: 'grow', text: p.username }),
            muted && h('span', { class: 'pill bad', text: 'Muted' }),
            h('button', { class: 'btn', text: muted ? 'Unmute' : 'Mute', 'aria-label': `${muted ? 'Unmute' : 'Mute'} ${p.username}`,
              onclick: e => { e.currentTarget.disabled = true; (muted ? SCE.unmute : SCE.mute)(p.id); } }));
        })) : h('div', { class: 'muted small', text: 'Nobody has written in the chat yet.' }),
        h('div', { class: 'small muted', style: 'margin-top:6px', text: 'Mute acts at once, with no confirmation.' })));
    }
  }

  // one switch per item of a list setting (apps / extensions to hide)
  function listOption(key, id, title, sub, forcedOn) {
    const list = SCE.settings[key] || [];
    const on = forcedOn || list.includes(id);
    return h('div', { class: 'opt' },
      h('div', { class: 't' }, h('div', { text: title }), sub && h('span', { text: sub })),
      h('button', { class: 'sw', role: 'switch', 'aria-checked': String(on), 'aria-label': `Hide ${title}`, disabled: forcedOn,
        onclick: () => SCE.setSetting(key, on ? list.filter(x => x !== id) : list.concat(id)) }));
  }

  function renderPanel() {
    if (!root) return;
    if (!ui.open) { if (panelEl) { panelEl.remove(); panelEl = null; } return; }
    const scroll = panelEl ? panelEl.querySelector('.body').scrollTop : 0;
    const body = h('div', { class: 'body' });
    ({ tokens: tabTokens, room: tabRoom, rec: tabRec, giveaway: tabGiveaway, media: tabMedia, settings: tabSettings })[ui.tab](body);
    const el = h('div', { class: 'panel ' + SCE.settings.dockSide, role: 'dialog', 'aria-label': 'SC Enhancer' },
      h('div', { class: 'head' },
        h('h1', { text: 'SC Enhancer' }),
        h('button', { class: 'btn' + (SCE.settings.blur ? ' on' : ''), text: 'Blur', title: 'Blur all pictures and video (Alt+B)',
          'aria-pressed': String(!!SCE.settings.blur), onclick: () => SCE.privacy.toggle() }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => togglePanel(false) })),
      h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) =>
        h('button', {
          class: ui.tab === id ? 'on' : '', role: 'tab', 'aria-selected': String(ui.tab === id), text: label,
          onclick: () => { ui.tab = id; renderPanel(); },
        }))),
      body);
    if (panelEl) panelEl.replaceWith(el); else root.append(el);
    panelEl = el;
    placePanel();
    body.scrollTop = scroll;
  }

  // ----- Tokens tab -----
  function tabTokens(body) {
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    body.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat hero' },
          h('div', { class: 'l', text: 'Balance' }),
          h('div', { class: 'v', text: typeof c.balance === 'number' ? fmt.amt(c.balance) : '–' }),
          h('div', { class: 's', text: typeof c.balance === 'number' ? fmt.alt(c.balance) + (c.balanceEstimated ? ' (estimate)' : '') : 'not seen yet' })),
        h('div', { class: 'stat' },
          h('div', { class: 'l', text: 'Spent' }),
          h('div', { class: 'v', text: fmt.amt(spent) }),
          h('div', { class: 's', text: fmt.alt(spent) })),
        h('div', { class: 'stat' },
          h('div', { class: 'l', text: 'Added' }),
          h('div', { class: 'v', text: fmt.amt(c.added) }),
          h('div', { class: 's', text: fmt.alt(c.added) }))),
      h('div', { class: 'between small muted' },
        h('span', { text: `Counting since ${new Date(c.since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` }),
        h('button', { class: 'btn quiet', text: 'Clear', onclick: () => { SCE.count.clear(); SCE.toast('Counter cleared'); } })));

    if (spent > 0) {
      body.append(h('div', { class: 'card list' },
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Tips I sent' }), h('span', { class: 'num', text: fmt.amt(c.spentTips) })),
        c.spentShows > 0 && h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Private / spy shows (per minute)' }), h('span', { class: 'num', text: fmt.amt(c.spentShows) })),
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Other spending (media, …)' }), h('span', { class: 'num', text: fmt.amt(c.spentOther) }))));
    }

    // current room first, then the rest by total
    const cur = SCE.currentModelId && c.models[SCE.currentModelId];
    if (cur) body.append(roomCard(SCE.currentModelId, cur, true));
    const others = Object.entries(c.models)
      .filter(([id, m]) => id !== String(SCE.currentModelId) && m.room > 0)
      .sort((a, b) => (b[1].mine - a[1].mine) || (b[1].room - a[1].room));
    if (others.length) {
      body.append(h('div', null, h('h2', { text: 'Other rooms' }),
        h('div', { class: 'card list' }, others.slice(0, 25).map(([id, m]) =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: m.name || `Model ${id}` }),
            m.mine > 0 && h('span', { class: 'sub', text: `me ${fmt.amt(m.mine)}` }),
            h('span', { class: 'num', text: fmt.amt(m.room) }))))));
    }

    if (c.log.length) {
      const label = { tip: 'Tip sent', other: 'Other spending', added: 'Added', show: 'Show minute', showStart: 'Show started', showEnd: 'Show ended', awayStart: 'She went private', awayEnd: 'Her private ended (est.)' };
      body.append(h('div', null, h('h2', { text: 'Recent' }),
        h('div', { class: 'card list' }, c.log.slice(0, 12).map(e =>
          h('div', { class: 'row' },
            h('span', { class: 'grow' }, label[e.kind] || e.kind,
              e.modelId ? ` · ${(c.models[e.modelId] && c.models[e.modelId].name) || SCE.modelNames[e.modelId] || e.modelId}` : ''),
            e.showType ? h('span', { class: 'sub', text: fmt.showName(e.showType) + (e.sec ? ` · ${fmt.clock(e.sec)}` : '') }) : null,
            h('span', { class: 'sub', text: timeAgo(e.t) }),
            h('span', { class: 'num', text: /Start$/.test(e.kind) ? '' : e.kind === 'awayEnd' ? '~' + fmt.amt(e.amount) : (e.kind === 'added' ? '+' : '−') + fmt.amt(e.amount) }))))));
    } else if (!cur && !others.length) {
      body.append(h('div', { class: 'muted', text: 'Nothing counted yet. Open a room and tips will add up here, and stay after a reload.' }));
    }
  }

  // "→ $1.10" after an amount when the performer's cut is known
  function cutSpan(n, modelId) {
    const c = SCE.settings.showShares && fmt.cut(n, modelId);
    return c ? h('span', { class: 'cut', title: `What she keeps (${SCE.share(modelId).pct}%)`, text: '→ ' + c }) : null;
  }

  function roomCard(id, m, current) {
    const top = Object.values(m.tippers).sort((a, b) => b.a - a.a).slice(0, 5);
    const max = top.length ? top[0].a : 1;
    const sh0 = SCE.share(id), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    return h('div', null,
      h('div', { class: 'between' },
        h('h2', { text: current ? `This room · ${m.name || id}` : (m.name || id) }),
        h('button', { class: 'btn quiet small', text: 'Performer page', onclick: () => SCE.ui.openPerformer(id, m.name) })),
      h('div', { class: 'card' },
        h('div', { class: 'stats' },
          h('div', null, h('div', { class: 'small muted', text: 'Room tips' }), h('div', { class: 'num', text: fmt.amt(m.room) })),
          h('div', null, h('div', { class: 'small muted', text: 'Tips' }), h('div', { class: 'num', text: String(m.count) })),
          h('div', null, h('div', { class: 'small muted', text: 'From me' }), h('div', { class: 'num', text: fmt.amt(m.mine) }))),
        (m.showSec || m.showTokens || (SCE.counter.show && String(SCE.counter.show.modelId) === String(id))) ? (() => {
          const live = SCE.counter.show && String(SCE.counter.show.modelId) === String(id) ? SCE.counter.show : null;
          const sec = (m.showSec || 0) + (live ? SCE.showElapsed() : 0);
          const tokens = (m.showTokens || 0) + (live && !live.tokens ? SCE.showCost().tokens : 0);
          return h('div', { class: 'stats', style: 'margin-top:8px' },
            h('div', null, h('div', { class: 'small muted', text: live ? `${fmt.showName(live.type)} · running` : 'Shows with me' }), h('div', { class: 'num', text: fmt.clock(sec) })),
            h('div', null, h('div', { class: 'small muted', text: 'Per minute' }), h('div', { class: 'num', text: live && live.rate ? fmt.amt(live.rate) : (m.shows || []).length && m.shows[m.shows.length - 1].rate ? fmt.amt(m.shows[m.shows.length - 1].rate) : '–' })),
            h('div', null, h('div', { class: 'small muted', text: 'Paid' }), h('div', { class: 'num', text: (live && !live.tokens && tokens ? '~' : '') + fmt.amt(tokens) })));
        })() : null,
        (m.awaySec || SCE.away(id)) ? (() => {
          const a = SCE.away(id);
          const sec = (m.awaySec || 0) + (a ? a.sec : 0), est = (m.awayEst || 0) + (m.awaySpyEst || 0) + (a ? a.est + a.spyEst : 0);
          return h('div', { class: 'stats', style: 'margin-top:8px' },
            h('div', null, h('div', { class: 'small muted', text: a ? `${fmt.showName(a.type)} with someone · running` : 'Privates with others' }), h('div', { class: 'num', text: fmt.clock(sec) })),
            h('div', null, h('div', { class: 'small muted', text: 'Shows' }), h('div', { class: 'num', text: String((m.privates || []).length + (a ? 1 : 0)) })),
            h('div', null, h('div', { class: 'small muted', text: 'She earned (est.)' }), h('div', { class: 'num', text: '~' + fmt.amt(est) })));
        })() : null,
        sh ? h('div', { class: 'stats', style: 'margin-top:8px' },
          h('div', null, h('div', { class: 'small muted', text: 'Site pays out' }), h('div', { class: 'num', text: fmt.dollars(m.room) })),
          h('div', null, h('div', { class: 'small muted', text: `${(sh.name || 'She').split(/\s/)[0]} keeps (${sh.pct}%)` }), h('div', { class: 'num cut', text: fmt.cut(m.room, id) })),
          h('div', null, h('div', { class: 'small muted', text: 'Of your tips' }), h('div', { class: 'num cut', text: fmt.cut(m.mine, id) }))) : null,
        top.length ? h('div', { class: 'list', style: 'margin-top:10px' }, top.map(t =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', style: 'flex:0 0 38%', text: t.n }),
            h('span', { class: 'bar' }, h('i', { style: `width:${Math.max(4, (t.a / max) * 100)}%` })),
            h('span', { class: 'num', text: fmt.amt(t.a) }),
            cutSpan(t.a, id)))) : null));
  }

  // ----- the inbox: bulk advertising -----
  function inboxCard(body) {
    const IN = SCE.inbox;
    if (!IN) return;
    const mass = IN.items.filter(i => i.mass);
    const unreadMass = mass.filter(i => i.unread > 0);
    const unreadReal = IN.items.filter(i => !i.mass && i.unread > 0);
    body.append(h('div', null, h('h2', { text: 'Bulk messages' }), h('div', { class: 'card' },
      h('div', { class: 'small muted', style: 'margin-bottom:8px',
        text: 'Models send the same line to everyone at once. The site marks those, so they can be kept out of your inbox and off the unread badge. Messages written to you personally are never touched.' }),
      IN.at ? h('div', { class: 'stats', style: 'margin-bottom:8px' },
        h('div', null, h('div', { class: 'small muted', text: 'Bulk' }), h('div', { class: 'num', text: String(mass.length) }),
          unreadMass.length ? h('div', { class: 'small muted', text: `${unreadMass.length} unread` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Real conversations' }), h('div', { class: 'num', text: String(IN.items.length - mass.length) }),
          unreadReal.length ? h('div', { class: 'small muted', text: `${unreadReal.length} unread` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Marked read' }), h('div', { class: 'num', text: String(IN.cleared) }))) : null,
      option('hideMassMessages', 'Hide them from the inbox', 'They disappear from the conversation list and stop counting towards the unread badge.'),
      SCE.settings.hideMassMessages && option('hideMassOnlyTalk', 'Keep anyone you have talked with',
        'Only conversations that hold nothing but adverts are hidden. Each one is read once to find out, and the answer is remembered.'),
      option('hideMassInThread', 'Hide them inside a conversation too', 'The adverts between your real lines go, pictures included. They stay in the gallery.'),
      option('markMassRead', 'Mark them read for me', 'Checked when a page loads and every five minutes. Only when no real message is unread does it use the site\'s "mark everything read"; otherwise each bulk conversation is read on its own.'),
      h('div', { style: 'display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap' },
        h('button', { class: 'btn primary', text: IN.busy ? 'Working…' : 'Mark bulk messages read', disabled: !!IN.busy,
          onclick: () => SCE.inbox.clearMass(true) }),
        h('button', { class: 'btn quiet', text: 'Check inbox', disabled: !!IN.busy, onclick: () => SCE.inbox.rescan() }),
        h('button', { class: 'btn quiet', text: 'Sort the bulk ones', title: 'Read each bulk conversation once to see whether it holds any real talk',
          disabled: !!IN.busy, onclick: () => SCE.inbox.classify(200) }),
        h('button', { class: 'btn quiet', text: 'Remove conversations…', onclick: () => setView('purge') })),
      IN.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: IN.note }) : null)));
  }

  // ----- the VR feed, watched on a flat screen -----
  // A room that broadcasts in VR sends a second stream, the same name with
  // "_vr". It is one very wide fish-eye picture: shown flat you see all of it
  // at once, and in "look around" a piece of it is unwrapped and follows the
  // pointer, the way a headset would.
  let vrVideo, vrCanvas, vrGl, vrState, vrRaf = 0, vrHls;
  function buildVr() {
    const name = (SCE.room && SCE.room.streamName) || String(SCE.currentModelId || '');
    const who = SCE.modelNames[SCE.currentModelId] || '';
    vrState = { mode: 'look', yaw: 0, pitch: 0, fov: 1.6, drag: null, note: 'Opening the VR stream…' };
    vrVideo = h('video', { playsInline: true, muted: false, autoplay: true, controls: false, class: 'vrvid' });
    vrVideo.muted = false;
    vrCanvas = h('canvas', { class: 'vrcanvas' });
    const note = h('div', { class: 'status' });
    const modeBtn = (m, label) => h('button', { class: 'btn' + (vrState.mode === m ? ' on' : ''), text: label,
      onclick: () => { vrState.mode = m; renderVr(); } });
    viewEl = h('div', { class: 'full vrfull', role: 'dialog', 'aria-label': 'VR stream' },
      h('div', { class: 'tools' }, h('h1', { text: who ? `${who} · VR` : 'VR stream' }),
        modeBtn('look', 'Look around'), modeBtn('flat', 'Flat'),
        h('button', { class: 'btn quiet', text: 'Recentre', onclick: () => { vrState.yaw = 0; vrState.pitch = 0; } }),
        h('span', { class: 'sp' }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      note,
      h('div', { class: 'vrstage' }, vrVideo, vrCanvas));
    root.append(viewEl);
    vrNote = note;
    if (!name) { note.textContent = 'This room has no stream name, so the VR feed cannot be found.'; return; }
    const urls = (SCE.mouflon && SCE.mouflon.vrMasterUrl) ? [SCE.mouflon.vrMasterUrl(name)] : [];
    if (!urls.length) { note.textContent = 'The VR feed cannot be addressed for this room.'; return; }
    bindVrDrag();
    renderVr();
    openVrStream(urls, note);
  }
  // Rooms name their VR feed after what is in it, and a room that never said
  // keeps the old plain name. We ask for each in turn and keep the one answering.
  async function openVrStream(urls, note) {
    for (let i = 0; i < urls.length; i++) {
      if (ui.view !== 'vr') return;
      let ok = false;
      try { ok = (await fetch(urls[i], { method: 'GET', credentials: 'include' })).ok; } catch (e) { ok = false; }
      if (!ok) continue;
      vrHls = SCE.mouflon.player(vrVideo, urls[i]);
      if (!vrHls) { note.textContent = 'This browser cannot play the stream here.'; return; }
      try {
        const Hls = globalThis.Hls;
        vrHls.on(Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal) return;
          note.textContent = 'The VR stream stopped answering.';
        });
      } catch (e) {}
      vrVideo.addEventListener('loadeddata', () => {
        const g = vrGeom();
        note.textContent = 'Drag to look around · scroll to zoom' +
          (g && g.known ? ` · ${Math.round(g.hAngle)}° ${g.format.toLowerCase()}` : '');
      }, { once: true });
      vrVideo.play().catch(() => {});
      return;
    }
    note.textContent = 'No VR feed answered for this room — she is not sending one right now.';
  }
  let vrNote;
  function bindVrDrag() {
    const stage = vrCanvas;
    stage.addEventListener('pointerdown', e => { vrState.drag = { x: e.clientX, y: e.clientY, yaw: vrState.yaw, pitch: vrState.pitch }; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener('pointermove', e => {
      if (!vrState.drag) return;
      const k = vrState.fov / stage.clientHeight;
      vrState.yaw = vrState.drag.yaw - (e.clientX - vrState.drag.x) * k;
      vrState.pitch = Math.max(-1.4, Math.min(1.4, vrState.drag.pitch - (e.clientY - vrState.drag.y) * k));
    });
    const stop = () => { vrState.drag = null; };
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);
    stage.addEventListener('wheel', e => { e.preventDefault(); vrState.fov = Math.max(0.5, Math.min(2.6, vrState.fov + (e.deltaY > 0 ? 0.1 : -0.1))); }, { passive: false });
  }
  const VR_VS = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
  // The picture is a fish-eye covering `half` radians from the middle outwards,
  // and the two eyes are packed into the one frame. We take a single eye — `eye`
  // is where it sits in the picture (x, y, width, height) — and turn each ray of
  // the view into a point on that circle.
  const VR_FS = `precision highp float;varying vec2 v;uniform sampler2D tex;uniform vec2 res;
    uniform float yaw,pitch,fov,hfov,tilt,cy0;uniform vec4 eye;
    void main(){
      vec2 q=vec2(v.x*res.x/res.y,v.y)*fov;
      vec3 d=normalize(vec3(q,1.0));
      float p=pitch+tilt;
      float ccy=cos(yaw),ssy=sin(yaw),cp=cos(p),sp=sin(p);
      d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
      d=vec3(d.x*ccy+d.z*ssy,d.y,-d.x*ssy+d.z*ccy);
      float theta=acos(clamp(d.z,-1.0,1.0));
      float r=theta/hfov;
      if(r>1.0){gl_FragColor=vec4(0.03,0.03,0.04,1.0);return;}
      vec2 dir=length(d.xy)>0.0001?normalize(d.xy):vec2(0.0);
      vec2 uv=vec2(0.5)+0.5*dir*r;
      uv.y=1.0-uv.y+cy0;
      uv=clamp(uv,0.0,1.0);
      gl_FragColor=texture2D(tex,eye.xy+uv*eye.zw);
    }`;
  // Where one eye sits in the frame, and how wide the fish-eye circle reaches.
  function vrGeom() { return (SCE.room && SCE.room.vr) || null; }
  function vrEyeRect() {
    const g = vrGeom();
    const p = (g && g.packing) || 'LR';
    if (p === 'LR' || p === 'RL') return [0, 0, 0.5, 1];   // left eye: the left half
    if (p === 'TB' || p === 'BT') return [0, 0, 1, 0.5];   // top half
    return [0, 0, 1, 1];                                    // one picture, both eyes in it
  }
  function vrSetup() {
    const gl = vrCanvas.getContext('webgl', { alpha: false });
    if (!gl) return null;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VR_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, VR_FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { gl, prog, tex, u: { res: gl.getUniformLocation(prog, 'res'), yaw: gl.getUniformLocation(prog, 'yaw'),
      pitch: gl.getUniformLocation(prog, 'pitch'), fov: gl.getUniformLocation(prog, 'fov'),
      hfov: gl.getUniformLocation(prog, 'hfov'), tilt: gl.getUniformLocation(prog, 'tilt'),
      cy0: gl.getUniformLocation(prog, 'cy0'), eye: gl.getUniformLocation(prog, 'eye') } };
  }
  function renderVr() {
    if (ui.view !== 'vr' || !vrCanvas) return;
    const look = vrState.mode === 'look';
    vrCanvas.hidden = !look;
    vrVideo.hidden = look;
    vrVideo.controls = !look;
    for (const b of viewEl.querySelectorAll('.tools .btn')) {
      const want = b.textContent === 'Look around' ? 'look' : b.textContent === 'Flat' ? 'flat' : null;
      if (want) b.classList.toggle('on', vrState.mode === want);
    }
    cancelAnimationFrame(vrRaf);
    if (!look) return;
    if (!vrGl) vrGl = vrSetup();
    if (!vrGl) { if (vrNote) vrNote.textContent = 'This browser will not draw the look-around view; showing it flat instead.'; vrState.mode = 'flat'; renderVr(); return; }
    const draw = () => {
      vrRaf = requestAnimationFrame(draw);
      if (ui.view !== 'vr' || vrState.mode !== 'look') return;
      const { gl, tex, u } = vrGl;
      const w = vrCanvas.clientWidth, hgt = vrCanvas.clientHeight;
      if (vrCanvas.width !== w || vrCanvas.height !== hgt) { vrCanvas.width = w; vrCanvas.height = hgt; }
      if (vrVideo.readyState < 2) return;
      gl.viewport(0, 0, w, hgt);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, vrVideo); } catch (e) { return; }
      const g = vrGeom(), rect = vrEyeRect();
      const deg = Math.PI / 180;
      gl.uniform2f(u.res, w, hgt);
      gl.uniform1f(u.yaw, vrState.yaw);
      gl.uniform1f(u.pitch, vrState.pitch);
      gl.uniform1f(u.fov, vrState.fov);
      gl.uniform1f(u.hfov, Math.max(0.3, ((g && g.hAngle) || 180) * 0.5 * deg));
      gl.uniform1f(u.tilt, ((g && g.tilt) || 0) * deg);
      gl.uniform1f(u.cy0, (g && g.centerY) || 0);
      gl.uniform4f(u.eye, rect[0], rect[1], rect[2], rect[3]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    draw();
  }
  function closeVr() {
    cancelAnimationFrame(vrRaf); vrRaf = 0;
    try { if (vrHls && vrHls.destroy) vrHls.destroy(); } catch (e) {}
    try { if (vrVideo) { vrVideo.pause(); vrVideo.removeAttribute('src'); vrVideo.load(); } } catch (e) {}
    vrHls = null; vrGl = null; vrVideo = null; vrCanvas = null;
  }

  // ----- removing conversations -----
  // Nothing is removed until the list has been looked at and the button pressed
  // twice: the first press shows exactly what would go.
  let purgeKeep = null, purgeArmed = false, purgeEl;
  function buildPurge() {
    purgeArmed = false;
    if (!purgeKeep) purgeKeep = new Set();
    purgeEl = h('div', { class: 'body' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Remove conversations' },
      h('div', { class: 'tools' }, h('h1', { text: 'Remove conversations' }), h('span', { class: 'sp' }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      purgeEl);
    root.append(viewEl);
    const IN = SCE.inbox;
    (async () => {
      if (!IN.at) await IN.rescan();
      for (const i of IN.items) if (SCE.inbox.verdict(i.peerId) !== 'ads') purgeKeep.add(i.peerId);
      renderPurge();
      await IN.loadStatus();   // one call: who is still broadcasting
      await IN.loadNames();    // then names, a few at a time
    })();
    renderPurge();
  }
  function renderPurge() {
    if (ui.view !== 'purge' || !purgeEl) return;
    const IN = SCE.inbox;
    const items = IN.items.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const going = items.filter(i => !purgeKeep.has(i.peerId));
    const setAll = (fn) => { purgeKeep = new Set(items.filter(fn).map(i => i.peerId)); purgeArmed = false; renderPurge(); };
    purgeEl.textContent = '';
    purgeEl.append(
      h('div', { class: 'card' },
        h('div', { class: 'small', text: 'Tick what to keep. Everything left unticked is removed from your inbox on the site, and that cannot be undone.' }),
        h('div', { class: 'small muted', style: 'margin-top:6px', text: `${items.length} conversation${items.length === 1 ? '' : 's'} loaded${IN.items.length >= 200 ? ' (the newest 200)' : ''}. Bulk conversations that were sorted show what they hold; the rest show their last message.` }),
        h('div', { style: 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap' },
          h('button', { class: 'btn quiet small', text: 'Keep everything', onclick: () => setAll(() => true) }),
          h('button', { class: 'btn quiet small', text: 'Keep only real talk', onclick: () => setAll(i => SCE.inbox.verdict(i.peerId) !== 'ads' && !i.mass) }),
          h('button', { class: 'btn quiet small', text: 'Keep nothing', onclick: () => setAll(() => false) }),
          h('button', { class: 'btn quiet small', text: 'Keep only the ones still around',
            title: 'Unticks everyone whose account is gone or who has not been on in a year',
            onclick: () => setAll(i => { const s = SCE.inbox.statusOf(i.peerId); const n = SCE.inbox.nameOf(i.peerId);
              if (n === '(account gone)') return false;
              if (s && s.at && (Date.now() / 1000 - s.at) > 365 * 86400) return false;
              return true; }) }),
          h('button', { class: 'btn quiet small', text: 'Load more names', disabled: !!IN.busy, onclick: () => SCE.inbox.loadNames() }))),
      h('div', { class: 'card list', style: 'max-height:none' }, items.map(i => {
        const keep = purgeKeep.has(i.peerId);
        const v = SCE.inbox.verdict(i.peerId);
        const name = SCE.inbox.nameOf(i.peerId);
        const st = SCE.inbox.statusOf(i.peerId);
        const gone = name === '(account gone)';
        // how long since she last changed state, in plain words
        const since = st && st.at ? (() => {
          const d = Math.floor((Date.now() / 1000 - st.at) / 86400);
          return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 31 ? `${d} days ago` : d < 365 ? `${Math.round(d / 30)} months ago` : 'over a year ago';
        })() : '';
        const life = gone ? { text: 'account gone', cls: ' bad' }
          : st && st.live ? { text: 'live now', cls: ' good' }
          : st && /off/i.test(st.status) ? { text: since ? `last on ${since}` : 'offline', cls: since && /year|months/.test(since) ? ' bad' : '' }
          : st ? { text: st.status, cls: '' } : null;
        return h('div', { class: 'row' },
          h('button', { class: 'sw', role: 'switch', 'aria-checked': String(keep), 'aria-label': `Keep ${name || 'this conversation'}`,
            onclick: () => { if (keep) purgeKeep.delete(i.peerId); else purgeKeep.add(i.peerId); purgeArmed = false; renderPurge(); } }),
          h('span', { class: 'grow' },
            name && !gone
              ? h('a', { href: (SCE.site || '') + '/' + encodeURIComponent(name), target: '_blank', rel: 'noopener', style: 'color:inherit', text: name })
              : h('span', { class: gone ? 'muted' : '', text: gone ? 'account gone' : '…' }),
            h('span', { class: 'sub', text: '  ' + (i.body || '').slice(0, 40) })),
          i.unread ? h('span', { class: 'pill warn', text: 'unread' }) : null,
          life ? h('span', { class: 'pill' + life.cls, text: life.text }) : null,
          h('span', { class: 'pill' + (v === 'ads' ? '' : v === 'talk' ? ' good' : ''), text: v === 'ads' ? 'adverts only' : v === 'talk' ? 'has talk' : i.mass ? 'bulk' : 'talk' }));
      })),
      h('div', { class: 'card' },
        going.length
          ? h('div', null,
              h('div', { class: purgeArmed ? 'small' : 'small muted', text: purgeArmed
                ? `This removes ${going.length} conversation${going.length === 1 ? '' : 's'} from your inbox on the site. It cannot be undone.`
                : `${going.length} conversation${going.length === 1 ? '' : 's'} would be removed.` }),
              h('div', { style: 'display:flex;gap:8px;margin-top:10px' },
                h('button', { class: 'btn ' + (purgeArmed ? 'primary' : ''), disabled: !!IN.busy,
                  text: IN.busy ? 'Working…' : purgeArmed ? `Yes, remove ${going.length}` : `Remove ${going.length}…`,
                  onclick: async () => {
                    if (!purgeArmed) { purgeArmed = true; renderPurge(); return; }
                    purgeArmed = false;
                    await SCE.inbox.purge(going.map(i => i.peerId));
                    renderPurge();
                  } }),
                purgeArmed ? h('button', { class: 'btn quiet', text: 'Cancel', onclick: () => { purgeArmed = false; renderPurge(); } }) : null))
          : h('div', { class: 'small muted', text: 'Everything is ticked, so nothing would be removed.' }),
        IN.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: IN.note }) : null));
  }

  // ----- Giveaway tab -----
  function tabGiveaway(body) {
    const L = SCE.lottery;
    const v = L ? L.view() : null;
    if (!v || !v.cur) {
      body.append(h('div', { class: 'muted', text: 'No giveaway seen yet. It is checked every minute while a Stripchat tab is open.' }));
    } else {
      const { cur, rec, entered } = v;
      const now = Date.now();
      const open = now < Date.parse(cur.applyEndedAt);
      let pill;
      if (rec.claimed) pill = h('span', { class: 'pill good', text: 'Prize claimed' });
      else if (v.won) pill = h('span', { class: 'pill warn', text: 'You won' });
      else if (entered) pill = h('span', { class: 'pill good', text: 'Entered' });
      else if (entered === false && open) pill = h('span', { class: 'pill bad', text: 'Not entered' });
      else pill = h('span', { class: 'pill', text: open ? 'Open' : 'Closed' });
      body.append(h('div', { class: 'card' },
        h('div', { class: 'between' }, h('b', { text: `Giveaway #${cur.id}` }), pill),
        h('div', { class: 'list', style: 'margin-top:8px' },
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Entries close' }), h('span', { text: clock(cur.applyEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Claim before' }), h('span', { text: clock(cur.claimEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Winners drawn' }), h('span', { text: String((cur.winnerIds || []).length) }))),
        h('div', { style: 'display:flex;gap:8px;margin-top:10px' },
          h('button', { class: 'btn primary', text: 'Enter now', disabled: !open || entered === true, onclick: () => L.enter(true) }),
          h('button', { class: 'btn', text: 'Claim prize', disabled: !v.won || rec.claimed, onclick: () => L.claim(true) }),
          h('button', { class: 'btn quiet', text: 'Check', onclick: () => L.poll() }))));
    }
    body.append(h('div', { class: 'card' },
      option('lotteryAutoClaim', 'Claim the prize automatically', 'If you win, the prize is claimed right away, before the claim window closes.'),
      option('lotteryAutoEnter', 'Enter every giveaway automatically', 'Joins each new giveaway as soon as it is seen.'),
      option('lotteryBackground', 'Keep going with no Stripchat tab open', 'The extension itself checks every minute while the browser runs, enters and claims for you. In Edge settings → System, turn on "Continue running background extensions and apps when Microsoft Edge is closed" to keep it going after closing the windows.'),
      (() => {
        const b = SCE.bgLottery;
        const line = h('div', { class: 'small muted', style: 'margin-top:8px', text: b ? `Background service: ${b.note || '…'} · last check ${timeAgo(b.at)}` : 'Background service: not run yet (it starts a few seconds after the browser does).' });
        return h('div', null, line, h('button', { class: 'btn quiet small', style: 'margin-top:6px', text: 'Run now', onclick: () => {
          try { SCE.ext.runtime.sendMessage({ type: 'lotteryTick' }, r => { SCE.bgLottery = r || SCE.bgLottery; schedule('panel'); }); } catch (e) {}
        } }));
      })()));
    if (v && v.history.length) {
      body.append(h('div', null, h('h2', { text: 'History' }),
        h('div', { class: 'card list' }, v.history.map(r =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: `#${r.id}` }),
            h('span', { class: 'sub', text: r.t ? timeAgo(r.t) : '' }),
            h('span', { class: 'pill ' + (r.claimed ? 'good' : r.won ? 'warn' : ''), text: r.claimed ? 'Claimed' : r.won ? 'Won, not claimed' : r.entered ? 'Entered' : 'Seen' }))))));
    }
  }

  // ----- Media tab -----
  function tabMedia(body) {
    inboxCard(body);
    const s = SCE.media.state;
    if (!s.peerId) {
      body.append(h('div', { class: 'muted', text: 'Open a private conversation and its photos and videos are collected here.' }));
      return;
    }
    const all = [...s.items.values()];
    const vids = all.filter(i => i.type === 'video');
    const trailers = vids.filter(i => !i.stream && i.trailer).length;
    body.append(h('div', { class: 'card' },
      h('div', { class: 'stats' },
        h('div', null, h('div', { class: 'small muted', text: 'Videos' }), h('div', { class: 'num', text: String(vids.length) }),
          trailers ? h('div', { class: 'small muted', text: `${trailers} as trailer` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Photos' }), h('div', { class: 'num', text: String(all.length - vids.length) })),
        h('div', null, h('div', { class: 'small muted', text: 'History' }), h('div', { class: 'num', text: s.done ? 'Complete' : s.crawling ? 'Loading' : 'Partial' }))),
      h('div', { style: 'display:flex;gap:8px;margin-top:12px' },
        h('button', { class: 'btn primary', text: 'Open gallery', onclick: () => setView('gallery') }))));
  }

  // ----- Settings tab -----
  function option(key, title, desc) {
    const on = !!SCE.settings[key];
    return h('div', { class: 'opt' },
      h('div', { class: 't' }, h('div', { text: title }), desc && h('span', { text: desc })),
      h('button', {
        class: 'sw', role: 'switch', 'aria-checked': String(on), 'aria-label': title,
        onclick: () => SCE.setSetting(key, !on),
      }));
  }

  // The local performer list (independent / studio + percent), same table as
  // in the Income tab.
  function sharesCard() {
    return h('div', null, h('h2', { text: 'Performers' }), h('div', { class: 'card' },
      option('showShares', 'Show what she keeps next to prices', 'For studio models: tip menu prices, private rates and room tips show payout → her cut.'),
      h('div', { class: 'perf', style: 'padding:0;gap:0' }, SCE.performer.performersTable(SCE.currentModelId, true))));
  }


  function tabSettings(body) {
    const s = SCE.settings;
    body.append(
      h('div', null, h('h2', { text: 'Money' }), h('div', { class: 'card' },
        option('showUsd', 'Show dollars instead of tokens', 'Balances, tips and totals in this panel.'),
        option('convertSite', 'Convert amounts on the site too', 'Tip menus, chat tips and prices show their dollar value.'),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Which side of the token' }), h('span', { text: 'Payout: what the model receives. Cost: what you pay when buying packages (about double).' })),
          h('div', { class: 'seg' }, [['payout', 'Payout'], ['cost', 'My cost']].map(([v, t]) =>
            h('button', { class: s.tokenView === v ? 'on' : '', text: t, onclick: () => SCE.setSetting('tokenView', v) })))),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Payout per token' }), h('span', { text: 'US dollars the model is paid for one token.' })),
          h('input', {
            class: 'field', style: 'width:84px', type: 'number', min: '0.001', step: '0.005', value: String(s.tokenUsd),
            'aria-label': 'Payout per token in US dollars',
            onchange: e => { const v = Number(e.target.value); if (v > 0) SCE.setSetting('tokenUsd', v); },
          })),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Your cost per token' }), h('span', { text: 'From the package you usually buy: price ÷ tokens.' })),
          h('input', {
            class: 'field', style: 'width:84px', type: 'number', min: '0.001', step: '0.005', value: String(s.tokenCostUsd),
            'aria-label': 'Your cost per token',
            onchange: e => { const v = Number(e.target.value); if (v > 0) SCE.setSetting('tokenCostUsd', v); },
          })))),
      sharesCard(),
      h('div', null, h('h2', { text: 'Player' }), h('div', { class: 'card' },
        option('videoHud', 'Stream health and controls', 'A small readout on the player: live, buffering, stalled or no data, with speed, pop-out, screenshot and picture adjustments.'),
        option('videoAutoRecover', 'Reconnect automatically', 'When the stream stops: nudge the player, reopen the stream through the site\'s own controls, then ask the site to reconnect. No reload needed.'),
        option('videoReloadLastResort', 'Reload the page as a last resort', 'Only after about 75 seconds without data and every softer step has failed.'))),
      h('div', null, h('h2', { text: 'Privacy' }), h('div', { class: 'card' },
        option('blur', 'Blur pictures and video', 'Alt+B switches it. Alt+X blurs, pauses and mutes everything at once. The tab title is masked too.'),
        option('blurPeek', 'Reveal under the pointer', 'Whatever you point at is shown clearly.'),
        option('blurOnLeave', 'Blur when the window loses focus', 'Alt-tab away and everything blurs; it clears when you come back.'),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Blur strength' })),
          h('input', { type: 'range', min: '6', max: '60', step: '2', value: String(s.blurAmount), 'aria-label': 'Blur strength',
            onchange: e => SCE.setSetting('blurAmount', Number(e.target.value)) })))),
      h('div', null, h('h2', { text: 'Favorites' }), h('div', { class: 'card' },
        option('favAlerts', 'Tell me when a favorite goes live', 'Checked every two minutes while a Stripchat tab is open; click the message to open the room.'))),
      h('div', null, h('h2', { text: 'Language' }), h('div', { class: 'card' },
        option('forceEnglish', 'Always use the English site', 'Leaves language versions such as ita.stripchat.com for stripchat.com.'))),
      h('div', null, h('h2', { text: 'Counter' }), h('div', { class: 'card' },
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Spending alert' }), h('span', { text: 'Warns when spending since the counter started passes this many dollars. 0 turns it off.' })),
          h('input', { class: 'field', style: 'width:84px', type: 'number', min: '0', step: '5', value: String(s.budgetUsd),
            'aria-label': 'Spending alert in US dollars',
            onchange: e => { const v = Number(e.target.value); if (v >= 0) SCE.setSetting('budgetUsd', v); } })),
        option('counter', 'Count tokens', 'Keeps balance, spending and room tips across reloads.'),
        option('autoClearOnLoad', 'Start fresh on every page load', 'Clears the counter each time a Stripchat page loads.'))),
      (() => {
        // every app ever seen in a room, plus the ones already on the hide list
        const apps = Object.assign({}, SCE.catalog.apps);
        for (const n of s.blockedApps) if (!apps[n]) apps[n] = { title: n, category: '' };
        const names = Object.keys(apps).sort((x, y) => apps[x].title.localeCompare(apps[y].title));
        return h('div', null, h('h2', { text: 'Room apps' }), h('div', { class: 'card' },
          option('blockApps', 'App disabler', 'Removes the chosen bots, games and widgets from every room, immediately.'),
          s.blockApps && option('blockAllApps', 'Hide every app', 'Including ones not seen yet.'),
          s.blockApps && names.map(n => listOption('blockedApps', n, apps[n].title, apps[n].category || n, s.blockAllApps)),
          s.blockApps && !names.length && h('div', { class: 'small muted', text: 'Apps appear here after you open a room.' })));
      })(),
      h('div', null, h('h2', { text: 'Inbox' }), h('div', { class: 'card' },
        option('hideMassMessages', 'Hide bulk messages', 'The identical line a model sends to everyone stays out of your conversation list and off the unread badge.'),
        option('hideMassInThread', 'Hide them inside conversations', 'Adverts between the real lines of a chat, photo ones included.'),
        option('markMassRead', 'Mark bulk messages read', 'Clears their unread mark by itself. Real messages are never touched.'))),
      (() => {
        const gs = (SCE.genders || []).slice().sort();
        const pretty = g => ({ females: 'Women', males: 'Men', couples: 'Couples', trans: 'Trans',
          female: 'Women', male: 'Men', tranny: 'Trans', femaleTranny: 'Trans women', maleTranny: 'Trans men',
          maleFemale: 'Woman + man', femaleMale: 'Woman + man', femaleFemale: 'Two women',
          maleMale: 'Two men', other: 'Other' })[g] || g;
        const num = (key, label, hint) => h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: label }), h('span', { text: hint })),
          h('input', { class: 'field', style: 'width:84px', type: 'number', min: '0', max: '99', value: String(s[key] || ''),
            placeholder: 'any', 'aria-label': label,
            onchange: e => { const v = Number(e.target.value); SCE.setSetting(key, v >= 0 ? v : 0); } }));
        return h('div', null, h('h2', { text: 'What to show' }), h('div', { class: 'card' },
          option('friendsFirst', 'People you know first', 'Friends, then favourites, at the top of every list the site shows, including Related and Featured.'),
          option('hideRelated', 'Hide the Related and Featured strips', 'The rows of other models under the player.'),
          option('maxQuality', 'Always the largest picture', 'The smaller sizes are taken out of the stream, so the player cannot settle for one of them.'),
          option('hoverPreview', 'Cards move when you rest on them', 'Resting the pointer on a model shows her live stream in the card. It is the same stream clicking her would open, so nothing extra is fetched.'),
          option('ownPlayer', 'VR views in the player', 'A room that broadcasts in VR sends a second, much larger feed — up to 4320×2160 at 50 fps — that the site’s flat player cannot show. Three buttons for it are added to the player’s own row: both eyes as sent, one eye filling the screen, or the picture unwrapped to look around. The site’s own play, sound and full screen keep working as they are.'),
          SCE.settings.ownPlayer && option('vrLookDefault', 'Open VR rooms unwrapped', 'A room sending a VR picture starts in the look-around view instead of the flat one.'),
          option('vrTakeover', 'Open VR feeds here', 'The VR button in a room shows her feed on this screen, flat or to look around, instead of the notice asking you to put on a headset.'),
          num('minAge', 'Youngest to show', 'Below this age is left out. 0 for no limit.'),
          num('maxAge', 'Oldest to show', 'Above this age is left out. 0 for no limit.'),
          h('div', { class: 'small muted', style: 'margin:-2px 0 6px' },
            h('span', { text: 'The site never tells us a model’s age in its lists, only which age band she is in — teen 18–21, young 22–29, milf 30–39, mature 40–49, 50 and over. Only bands that fall wholly inside your range are asked for, so 17–30 brings teen and young and leaves the milf band out rather than letting it drag in everyone up to 39. A room that gives a real age is checked exactly.' })),
          option('logFilters', 'Say in the console what was hidden', 'The same lines go to the browser console (F12), printed as warnings so Edge shows them without changing any level. Edge greys out its "Custom levels" picker while the message sidebar is open — close that sidebar if you want to change what it shows.'),
          (() => {
            const rows = (SCE.filterLog || []).slice(0, 8);
            const when = t => {
              const s = Math.max(0, Math.round((Date.now() - t) / 1000));
              return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago';
            };
            return h('div', { class: 'card', style: 'margin-top:8px' },
              h('div', { class: 'small muted', style: 'margin-bottom:6px',
                text: 'What the filters have actually done, newest first. This is the same thing the console says, kept here so nothing can hide it.' }),
              rows.length
                ? h('div', { class: 'list' }, rows.map(r => h('div', { class: 'small', style: 'display:flex;gap:8px;justify-content:space-between' },
                  h('span', { style: 'opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap',
                    text: String(r.path || '').replace('/api/front/', '') }),
                  h('span', { style: 'flex:none',
                    text: r.ask ? 'asked for ' + r.ask.join(', ')
                      : r.before === r.after ? `${r.before} shown, none hidden`
                        : `${r.before} → ${r.after} (${Object.entries(r.gone || {}).map(([k, n]) => n + ' ' + k).join(', ')})` }),
                  h('span', { style: 'flex:none;opacity:.5', text: when(r.at) }))))
                : h('div', { class: 'small muted', text: 'Nothing yet — open a listing page and come back.' }));
          })(),
          gs.length
            ? h('div', { class: 'list', style: 'margin-top:4px' }, gs.map(g => listOption('blockGenders', g, `Hide ${pretty(g)}`, g)))
            : h('div', { class: 'small muted', text: 'The kinds the site shows you appear here as you browse, each with its own switch.' })));
      })(),
      (() => {
        const T = (SCE.inline && SCE.inline.translate) || { state: 'off', note: '' };
        const langs = [['en', 'English'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['fr', 'French'],
          ['de', 'German'], ['ru', 'Russian'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ro', 'Romanian']];
        return h('div', null, h('h2', { text: 'Messages' }), h('div', { class: 'card' },
          option('dmAlerts', 'Tell me when someone writes',
            'A message written to you, a friendship invite, a knighting. Bulk advertising never raises one. Click the message to open her page.'),
          option('translate', 'Translate what people write',
            'Uses the translator built into the browser, so the words never leave this computer. The original stays and the translation goes under it.'),
          s.translate ? h('div', { class: 'opt' },
            h('div', { class: 't' }, h('div', { text: 'Translate into' }), h('span', { text: T.note || (T.state === 'on' ? 'Working.' : 'Starts when the first foreign line arrives.') })),
            h('select', { class: 'field', 'aria-label': 'Language to translate into',
              onchange: e => SCE.setSetting('translateTo', e.target.value) },
              langs.map(([v, t]) => h('option', { value: v, text: t, selected: s.translateTo === v })))) : null));
      })(),
      (() => {
        const types = (SCE.notifTypes || []).slice().sort();
        const pretty = t => t.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
        return h('div', null, h('h2', { text: 'Notifications' }), h('div', { class: 'card' },
          option('onlyPeopleNotifications', 'Only what people did',
            'Friendship, knight, fan club and the like stay; the site talking to itself (news, offers, reminders) goes.'),
          option('syncNotifsAcrossTabs', 'Clear the bell in every tab',
            'Reading your notifications in one tab clears the badge in the others, which the site itself only does after a reload.'),
          types.length
            ? h('div', { class: 'list', style: 'margin-top:4px' }, types.map(t => listOption('blockedNotifTypes', t, pretty(t), t)))
            : h('div', { class: 'small muted', text: 'The kinds you receive appear here as they arrive, each with its own switch.' })));
      })(),
      h('div', null, h('h2', { text: 'Chat nags' }), h('div', { class: 'card' },
        option('hidePromos', 'Hide the site\'s membership adverts', 'The "Go Ultimate" sidebar banner, the upsell strips and the purchase offers.'),
        option('hideWatermark', 'Hide the watermark on the stream', 'The Stripchat logo laid over the picture. Only hidden in your own view.'),
        option('hideChatAppCards', 'Hide app cards in chat', '"Choose your way to play", "Control interactive sex toy" and similar promo cards.'),
        option('hideChatToyLines', 'Hide toy vibration lines', '"Medium vibration 6s by …" entries after each tip.'),
        option('hideChatGoalCards', 'Hide goal progress cards', 'The "$X left to reach the goal" cards.'),
        option('hideChatStreaks', 'Hide streaks and achievements', 'Tip streaks, level-ups, badges and the little games the site plays in the chat.'),
        option('hideChatMenuAnnounce', 'Hide tip menu announcements', 'The rows that repeat her menu into the chat.'),
        option('hideLotteryBanner', 'Hide the giveaway banner', 'The hourly draw strip under the chat (auto-enter keeps working).'))),
      (() => {
        const exts = SCE.catalog.exts;
        const slugs = Object.keys(exts).sort();
        return h('div', null, h('h2', { text: 'Room extensions' }), h('div', { class: 'card' },
          option('blockAllExtensions', 'Hide every extension', 'Toy controls and games that rooms load on top of the player.'),
          slugs.map(sl => listOption('blockedExtensions', sl, exts[sl].title, exts[sl].category, s.blockAllExtensions)),
          !slugs.length && h('div', { class: 'small muted', text: 'Extensions appear here after you open a room that uses one.' })));
      })(),
      h('div', null, h('h2', { text: 'Privacy and fixes' }), h('div', { class: 'card' },
        option('blockTracking', 'Block analytics and tracking',
          `Telemetry and third-party analytics calls are answered locally and never sent.${SCE.trackedCount ? ` ${SCE.trackedCount} blocked on this page.` : ''}`),
        option('knightSkipConfirm', 'Knight: skip the mute confirmation', 'Presses Mute on the site\'s "are you sure" popup for you.'),
        option('autoReload', 'Reload when the site crashes', 'Presses the site\'s "Reload Page" button on its error screen.'))),
      h('div', null, h('h2', { text: 'Interface' }), h('div', { class: 'card' },
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Panel side' }), h('span', { text: 'Alt+S opens this panel, Alt+F the model finder (also "Find" in the site header).' })),
          h('div', { class: 'seg' }, ['left', 'right'].map(side =>
            h('button', { class: s.dockSide === side ? 'on' : '', text: side === 'left' ? 'Left' : 'Right', onclick: () => SCE.setSetting('dockSide', side) })))))));
  }

  // ---------- full-screen views ----------
  function setView(name) {
    if (ui.view === 'vr' && name !== 'vr') closeVr();
    ui.view = name;
    if (viewEl) { viewEl.remove(); viewEl = null; }
    if (name === 'finder') buildFinder();
    else if (name === 'gallery') buildGallery();
    else if (name === 'performer') buildPerformer();
    else if (name === 'purge') buildPurge();
    else if (name === 'vr') buildVr();
    if (name) togglePanel(false);
    renderDock();
  }

  // ----- performer income view (inside the site, over the room) -----
  let perfBody, perfInfo = null, perfTitle;
  function buildPerformer() {
    const p = ui.performer || {};
    perfTitle = h('h1', { text: p.name || 'Performer' });
    perfBody = h('div', { class: 'perf' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Performer income' },
      h('div', { class: 'tools' }, perfTitle, h('span', { class: 'sp' }),
        h('button', { class: 'btn', text: 'Own tab', title: 'Open this view in its own tab', onclick: () => SCE.openPerformerTab(p.modelId, p.name) }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      perfBody);
    root.append(viewEl);
    if (!perfInfo || perfInfo.modelId !== String(p.modelId)) {
      perfInfo = { modelId: String(p.modelId), name: p.name || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
      renderPerformer();
      const my = perfInfo;
      SCE.performer.load(p.modelId, p.name).then(info => { if (perfInfo === my) { perfInfo = info; renderPerformer(); } });
    } else renderPerformer();
  }
  function renderPerformer() {
    if (ui.view !== 'performer' || !perfBody || !perfInfo) return;
    SCE.performer.render(perfBody, perfInfo);
    perfTitle.textContent = perfInfo.name || 'Performer';
  }

  // ----- model finder -----
  let finderGrid, finderStatus, finderCountry, finderTags, finderTagsKey = '';

  function buildFinder() {
    const f = ui.finder, B = SCE.browse;
    const rerender = () => { f.limit = 240; renderFinder(); };
    const toggle = (key, label) => {
      const b = h('button', { class: 'btn' + (f[key] ? ' on' : ''), text: label, 'aria-pressed': String(!!f[key]),
        onclick: () => { f[key] = !f[key]; b.classList.toggle('on', f[key]); b.setAttribute('aria-pressed', String(f[key])); rerender(); if (key === 'offline') scheduleSearch(); } });
      return b;
    };
    const select = (key, label, opts) => h('select', { class: 'field', 'aria-label': label,
      onchange: e => { f[key] = e.target.value; rerender(); } },
      opts.map(([v, t]) => h('option', { value: v, text: t, selected: String(f[key]) === v })));

    finderCountry = h('select', { class: 'field', 'aria-label': 'Country', onchange: e => { f.country = e.target.value; rerender(); } });
    finderStatus = h('div', { class: 'status' });
    finderGrid = h('div', { class: 'grid', onscroll: onFinderScroll });
    finderTags = h('span', { style: 'display:contents' });
    finderTagsKey = '';

    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Find models' },
      h('div', { class: 'tools' },
        h('h1', { text: 'Find models' }),
        h('input', { class: 'field', style: 'width:200px', type: 'search', placeholder: 'Search by name', value: f.q,
          'aria-label': 'Search by name', oninput: e => { f.q = e.target.value; rerender(); scheduleSearch(); } }),
        toggle('offline', 'Include offline'),
        h('input', { class: 'field', style: 'width:190px', type: 'search', placeholder: 'Tip menu contains…', value: f.menuQ,
          title: 'Finds models whose tip menu has this (menus are fetched one by one, so results fill in)',
          'aria-label': 'Tip menu contains', oninput: e => { f.menuQ = e.target.value; rerender(); } }),
        h('select', { class: 'field', 'aria-label': 'Category',
          onchange: e => { B.state.tags = {}; B.load(e.target.value); B.loadTags(); } },
          [['girls', 'Girls'], ['couples', 'Couples'], ['men', 'Guys'], ['trans', 'Trans']].map(([v, t]) =>
            h('option', { value: v, text: t, selected: B.state.category === v }))),
        (() => {
          const b = h('button', { class: 'btn' + (B.state.newOnly ? ' on' : ''), text: 'New only', 'aria-pressed': String(B.state.newOnly),
            onclick: () => {
              const on = !B.state.newOnly;
              b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
              f.limit = 240; B.load(undefined, on);
            } });
          return b;
        })(),
        finderTags,
        toggle('favOnly', 'Favorites'),
        toggle('hd', 'HD'),
        toggle('lovense', 'Interactive toy'),
        select('status', 'Show type', [['any', 'Any show'], ['public', 'Public'], ['private', 'In private'], ['groupShow', 'Group show']]),
        select('mobile', 'Device', [['any', 'Any device'], ['no', 'No mobile'], ['only', 'Mobile only']]),
        finderCountry,
        select('maxRate', 'Private price', [['0', 'Any price'], ['8', '≤ 8 tk/min'], ['16', '≤ 16 tk/min'], ['32', '≤ 32 tk/min'], ['60', '≤ 60 tk/min']]),
        select('sort', 'Sort', [['viewers', 'Most viewers'], ['quiet', 'Fewest viewers'], ['recent', 'Just started'], ['cheap', 'Cheapest private'], ['name', 'Name']]),
        h('span', { class: 'sp' }),
        h('button', { class: 'btn', text: 'Refresh', onclick: () => B.load() }),
        !SCE.site && h('button', { class: 'btn', text: 'Open in own tab ↗', title: 'The finder as its own page, away from the site',
          onclick: () => SCE.openFinderTab() }),
        !SCE.site && h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      finderStatus, finderGrid);
    root.append(viewEl);
    if (!B.state.models.size || Date.now() - B.state.loadedAt > 120000) B.load();
    B.loadTags();
    SCE.mouflon.warm();
    renderFinder();
  }

  // live preview on hover in the finder: a muted player over the thumbnail
  let live = null, liveTimer = 0;
  function startLive(tile, m) {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      stopLive();
      const v = h('video', { muted: true, playsInline: true, autoplay: true, preload: 'none' });
      v.muted = true;
      // the room's own master playlist, decoded by the mouflon loader (the
      // listing's hlsPlaylist can be the ad placeholder)
      const src = m.stream ? SCE.mouflon.masterUrl(m.stream) : m.hls;
      const inst = SCE.mouflon.player(v, src, { maxBufferLength: 6, startLevel: 0, capLevelToPlayerSize: true });
      if (!inst) return;
      tile.querySelector('.shot').append(v);
      live = { tile, v, inst };
      v.addEventListener('playing', () => tile.classList.add('live'), { once: true });
      v.play().catch(() => {});
    }, 350); // a short pause so sweeping the pointer across tiles doesn't start streams
  }
  function stopLive() {
    clearTimeout(liveTimer);
    if (!live) return;
    const { tile, v, inst } = live;
    live = null;
    tile.classList.remove('live');
    if (inst) { try { inst.destroy(); } catch (e) {} }
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    v.remove();
  }

  // site search (offline models too), debounced while typing
  let searchTimer = 0;
  function scheduleSearch() {
    clearTimeout(searchTimer);
    const f = ui.finder;
    if (!f.offline) return;
    searchTimer = setTimeout(() => SCE.browse.search(f.q.trim().length >= 2 ? f.q : ''), 400);
  }

  // infinite scroll: show more tiles as the bottom approaches
  function onFinderScroll() {
    const g = finderGrid, f = ui.finder;
    if (!g || ui.view !== 'finder') return;
    if (g.scrollTop + g.clientHeight > g.scrollHeight - 900 && finderHasMore) { f.limit += 240; renderFinderNow(); }
  }
  let finderHasMore = false;

  // while results stream in, rebuild the grid at most every 1.5 s (no flashing)
  let finderBuiltAt = 0, finderTimer = 0;
  function renderFinder() {
    if (ui.view !== 'finder' || !finderGrid) return;
    const s = SCE.browse.state;
    const since = Date.now() - finderBuiltAt;
    if (s.loading && since < 1500 && finderGrid.childElementCount) {
      if (!finderTimer) finderTimer = setTimeout(() => { finderTimer = 0; renderFinder(); }, 1500 - since);
      return;
    }
    finderBuiltAt = Date.now();
    renderFinderNow();
  }
  function renderFinderNow() {
    if (live && !live.tile.matches(':hover')) stopLive(); // keep a running preview the pointer is still on
    if (ui.view !== 'finder' || !finderGrid) return;
    const f = ui.finder, B = SCE.browse, s = B.state;
    const filters = Object.assign({}, f, { maxRate: Number(f.maxRate) || 0 });
    const searching = f.offline && f.q.trim().length >= 2;
    let items;
    if (searching) {
      // site search results (online and offline), still narrowed by the simple toggles
      const q = f.q.trim().toLowerCase();
      items = (s.search.query === f.q ? s.search.results : []).filter(m =>
        (!f.favOnly || m.isFav) && (!f.hd || m.isHd) && (!f.country || m.country === f.country));
      items.sort((a, b) => (b.online - a.online) || (b.viewers - a.viewers) || a.username.localeCompare(b.username));
      if (!items.some(m => m.username.toLowerCase() === q)) items.sort((a, b) => b.username.toLowerCase().startsWith(q) - a.username.toLowerCase().startsWith(q));
    } else items = B.list(filters);

    // tip menu search: fetch menus for the candidates (capped), keep known matches
    const menuQ = f.menuQ.trim();
    let menuPending = 0;
    if (menuQ.length >= 2) {
      const cands = items.slice(0, 400);
      B.wantMenus(cands.map(m => m.id));
      const kept = [];
      for (const m of cands) {
        const hit = B.menuMatch(m.id, menuQ);
        if (hit === undefined) menuPending++;
        else if (hit) kept.push(Object.assign({}, m, { menuHit: hit }));
      }
      items = kept;
    }

    // tag pickers come from the site's own tag list; rebuild only when that list changes
    const key = s.category + ':' + s.pickers.map(p => p.id + p.options.length).join(',') + ':' + JSON.stringify(s.tags.age || '');
    if (key !== finderTagsKey) {
      finderTagsKey = key;
      clear(finderTags);
      for (const p of s.pickers) {
        if (p.id === 'age') {
          // age is a range: pick any set of buckets (Teen + 20s = 18 to 29)
          const chosen = Array.isArray(s.tags.age) ? s.tags.age : (s.tags.age ? [s.tags.age] : []);
          finderTags.append(h('span', { class: 'agebar', role: 'group', 'aria-label': 'Age range' },
            h('span', { class: 'muted small', text: 'Age' }),
            p.options.map(o => h('button', { class: 'chip' + (chosen.includes(o.tag) ? ' on' : ''), 'aria-pressed': String(chosen.includes(o.tag)),
              title: `${o.live} online`, text: SCE.browseAgeLabel(o.tag),
              onclick: () => { f.limit = 240; B.toggleTag('age', o.tag); } }))));
          continue;
        }
        finderTags.append(h('select', { class: 'field', 'aria-label': p.label, onchange: e => { f.limit = 240; B.setTag(p.id, e.target.value); } },
          h('option', { value: '', text: p.label }),
          p.options.map(o => h('option', { value: o.tag, text: `${o.label} (${o.live})`, selected: s.tags[p.id] === o.tag }))));
      }
    }

    // country list follows what is loaded
    const want = [['', 'Any country']].concat(B.countries().map(([c, n]) => [c, `${c.toUpperCase()} (${n})`]));
    if (finderCountry.options.length !== want.length) {
      clear(finderCountry);
      for (const [v, t] of want) finderCountry.append(h('option', { value: v, text: t, selected: f.country === v }));
    }

    const first = items[0];
    const diag = first ? ` · first: ${first.username ? 'name ok' : 'NO NAME'}, ${first.thumb ? 'thumb ok' : 'NO THUMB'}${
      (!first.username || !first.thumb) && s.sampleKeys ? ' · fields: ' + s.sampleKeys.join(',') : ''}` : '';
    const menuNote = menuQ.length >= 2 ? ` · tip menus: ${items.length} match${items.length === 1 ? '' : 'es'}${menuPending ? `, ${menuPending} still loading` : ''}` : '';
    finderStatus.textContent = (searching
      ? `${items.length} result${items.length === 1 ? '' : 's'} from the site's search, offline included` +
        (s.search.loading ? ' · searching…' : '') + (s.search.note ? ` · ${s.search.note}` : '')
      : `${items.length} match${items.length === 1 ? '' : 'es'} of ${s.models.size} loaded` + diag) + menuNote +
      (s.newOnly || Object.values(s.tags).some(Boolean) ? ' · filtered by the site' : s.total ? ` · ${s.total} online, top ${Math.min(1000, s.total)} searchable` : '') +
      (s.loading ? ' · loading…' : '') + (s.note ? ` · ${s.note}` : '');

    if (!items.length) {
      clear(finderGrid);
      finderGrid.append(h('div', { class: 'empty', text: menuPending ? `Reading tip menus… ${menuPending} to go` : menuQ.length >= 2 ? 'No tip menu with that.'
        : searching ? (s.search.loading ? 'Searching…' : 'Nobody by that name.')
        : s.loading ? 'Loading models…' : 'No models match these filters. Loosen one of them.' }));
      return;
    }
    // tiles are kept per model and reordered, so thumbnails never reload
    const next = [];
    for (const m of items.slice(0, f.limit)) {
      let tile = finderTiles.get(m.id);
      if (tile && tile.dataset.v === tileVersion(m)) { next.push(tile); continue; }
      tile = finderTile(m);
      finderTiles.set(m.id, tile);
      next.push(tile);
    }
    finderHasMore = items.length > f.limit;
    if (finderHasMore) next.push(h('div', { class: 'empty', style: 'padding:24px', text: `${items.length - f.limit} more below` }));
    finderGrid.replaceChildren(...next);
    if (finderTiles.size > 3000) finderTiles.clear();
  }
  const finderTiles = new Map();
  // recorder state for a username: 'rec' (recording now), 'added' (on the recorder, idle) or ''
  const recState = username => {
    const S = SCE.streamon; if (!S || !S.models || !username) return '';
    const e = S.entries(username);
    const any = e.SC || e.SCVR; if (!any) return '';
    return (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording) ? 'rec' : 'added';
  };
  const tileVersion = m => `${m.viewers}|${m.status}|${m.thumb}|${m.privateRate}|${m.online}|${m.menuHit ? m.menuHit.activity + m.menuHit.price : ''}|${SCE.settings.showUsd}|${recState(m.username)}`;
  function finderTile(m) {
    const f = ui.finder;
    {
      const name = m.username || `#${m.id}`;
      const rs = recState(m.username);
      const img = picture([m.thumb, m.avatar], name);
      const tile = h('a', { class: 'tile', href: (SCE.site || '') + '/' + encodeURIComponent(m.username || ''), target: SCE.site ? '_blank' : null,
        rel: SCE.site ? 'noopener' : null, title: m.topic || name, 'data-v': tileVersion(m) },
        h('span', { class: 'shot' }, img),
        h('span', { class: 'tags' },
          rs && h('span', { class: 'tag ' + (rs === 'rec' ? 'recing' : 'recadded'), title: rs === 'rec' ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream', text: rs === 'rec' ? '● REC' : 'REC' }),
          m.online === false && h('span', { class: 'tag', style: 'background:#555', text: 'OFFLINE' }),
          m.isNew && h('span', { class: 'tag new', text: 'NEW' }),
          m.isFav && h('span', { class: 'tag fav', text: '♥' }),
          m.online !== false && m.status && m.status !== 'public' && !/^(off|idle)$/.test(m.status) &&
            h('span', { class: 'tag', text: m.status === 'groupShow' ? 'Group' : m.status === 'p2p' ? 'Cam2cam' : m.status === 'virtualPrivate' ? 'Private' : m.status }),
          m.isHd && h('span', { class: 'tag', text: 'HD' })),
        h('div', { class: 'cap' },
          h('div', { class: 'name', text: name }),
          h('div', { class: 'meta' },
            h('span', { text: m.online === false ? `offline${m.country ? ' · ' + m.country.toUpperCase() : ''}` : `${m.viewers} watching${m.country ? ' · ' + m.country.toUpperCase() : ''}` }),
            m.privateRate ? h('span', { text: `${fmt.amt(m.privateRate)}/min` }) : null),
          m.menuHit ? h('div', { class: 'meta', style: 'color:var(--accent)' },
            h('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: m.menuHit.activity }),
            h('span', { text: fmt.amt(m.menuHit.price) })) : null));
      if (m.hls && m.online !== false) { // hover: play the live stream silently in the tile
        tile.addEventListener('pointerenter', () => startLive(tile, m));
        tile.addEventListener('pointerleave', stopLive);
      }
      return tile;
    }
  }

  // ----- media gallery -----
  let galGrid, galStatus, galTools, galItems = [];
  const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

  function buildGallery() {
    galTools = h('div', { class: 'tools' });
    galStatus = h('div', { class: 'status' });
    galGrid = h('div', { class: 'gal' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Conversation media' }, galTools, galStatus, galGrid);
    root.append(viewEl);
    renderGallery();
    const s = SCE.media.state;
    if (SCE.settings.mediaAutoLoad && !s.crawling && !s.done) SCE.media.loadAll();
  }

  const dayKey = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
  const dayLabel = key => {
    if (!key) return 'Unknown date';
    const d = new Date(key + 'T12:00:00');
    const today = new Date(), y = new Date(); y.setDate(today.getDate() - 1);
    if (key === today.toISOString().slice(0, 10)) return 'Today';
    if (key === y.toISOString().slice(0, 10)) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };

  // hover (or focus) on a video tile plays it silently in place
  let previewing = null;
  function startPreview(tile, it) {
    const src = it.stream || it.trailer;
    if (!src || /\.m3u8(\?|$)/i.test(src)) return; // streams need hls.js; keep hover light
    stopPreview();
    const v = h('video', { muted: true, loop: true, playsInline: true, preload: 'metadata', src });
    v.muted = true;
    tile.append(v);
    previewing = { tile, v };
    v.play().then(() => tile.classList.add('playing')).catch(() => {});
  }
  function stopPreview() {
    if (!previewing) return;
    const { tile, v } = previewing;
    tile.classList.remove('playing');
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    v.remove();
    previewing = null;
  }

  function renderGallery() {
    if (ui.view !== 'gallery' || !galGrid) return;
    const M = SCE.media, s = M.state, g = ui.gallery;
    const all = [...s.items.values()];
    const counts = {
      all: all.length,
      video: all.filter(i => i.type === 'video').length,
      photo: all.filter(i => i.type === 'photo').length,
      trailer: all.filter(i => i.type === 'video' && !i.stream && i.trailer).length,
    };
    let { items, hidden } = M.list(g);
    const q = (g.q || '').trim().toLowerCase();
    if (q) items = items.filter(it => (it.title || '').toLowerCase().includes(q));
    galItems = items;
    stopPreview();

    clear(galTools);
    galTools.append(
      h('h1', { text: 'Media' }),
      // whose conversation this is, so a count is never read as somebody else's
      (() => { const who = s.peerId && SCE.inbox ? SCE.inbox.nameOf(s.peerId) : ''; const name = who || SCE.modelNames[s.peerId] || (s.peerId ? `Model ${s.peerId}` : '');
        return name ? h('span', { class: 'pill', title: 'The conversation these came from', text: name }) : null; })(),
      ...[['video', 'Videos'], ['photo', 'Photos'], ['trailer', 'Trailers'], ['all', 'Everything']].map(([v, t]) =>
        h('button', { class: 'chip' + (g.filter === v ? ' on' : ''), 'aria-pressed': String(g.filter === v),
          onclick: () => { g.filter = v; renderGallery(); } }, t, ' ', h('b', { text: String(counts[v]) }))),
      h('input', { class: 'field', style: 'width:170px', type: 'search', placeholder: 'Search titles', value: g.q || '',
        'aria-label': 'Search titles', oninput: e => { g.q = e.target.value; renderGallery(); } }),
      h('button', { class: 'chip' + (g.dedupe ? ' on' : ''), text: 'Hide resent copies', 'aria-pressed': String(g.dedupe),
        onclick: () => { g.dedupe = !g.dedupe; renderGallery(); } }),
      h('button', { class: 'chip' + (g.byDay ? ' on' : ''), text: 'By day', title: 'Group into day sections instead of one grid', 'aria-pressed': String(!!g.byDay),
        onclick: () => { g.byDay = !g.byDay; saveGalleryPrefs(); renderGallery(); } }),
      h('label', { class: 'size' }, 'Size',
        h('input', { type: 'range', min: '160', max: '420', step: '20', value: String(g.tile || 240), 'aria-label': 'Tile size',
          oninput: e => { g.tile = Number(e.target.value); galGrid.style.setProperty('--tile', g.tile + 'px'); saveGalleryPrefs(); } })),
      h('span', { class: 'sp' }),
      s.crawling
        ? h('button', { class: 'btn', text: `Stop · ${s.pages} pages`, onclick: () => M.stop() })
        : h('button', { class: 'btn' + (s.done ? '' : ' primary'), text: s.done ? 'Check for new' : 'Load whole history', onclick: () => M.resume() }),
      h('button', { class: 'btn quiet', text: 'Forget', title: 'Delete the saved list for this conversation', onclick: () => { M.forget(); SCE.toast('Saved media list deleted'); } }),
      h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) }));
    galGrid.style.setProperty('--tile', (g.tile || 240) + 'px');

    galStatus.textContent = !s.peerId ? 'Open a private conversation first.' :
      `${items.length} item${items.length === 1 ? '' : 's'}` + (hidden ? ` · ${hidden} resent cop${hidden > 1 ? 'ies' : 'y'} hidden` : '') +
      ` · ${s.crawling ? 'loading older messages…' : s.done ? 'whole conversation loaded' : 'only part of the history loaded'}` +
      (s.note ? ` · ${s.note}` : '');

    clear(galGrid);
    if (!items.length) {
      galGrid.append(h('div', { class: 'gal-empty', text: s.crawling || s.loading ? 'Loading…' :
        q ? 'No titles match.' : s.done ? 'Nothing of this kind in the conversation.' : 'Nothing yet. Load the whole history to go through every message.' }));
      return;
    }

    if (!g.byDay) {
      // one grid, newest first; each tile carries its day
      galGrid.append(h('div', { class: 'gal-grid' }, items.map((it, i) => tileFor(it, i, true))));
      return;
    }
    // group by day, newest first
    const groups = new Map();
    items.forEach((it, i) => {
      const k = dayKey(it.createdAt);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });
    for (const [k, idxs] of groups) {
      const section = h('section', null,
        h('div', { class: 'gal-day' }, h('b', { text: dayLabel(k) }), h('span', { text: `${idxs.length}` })),
        h('div', { class: 'gal-grid' }, idxs.map(i => tileFor(items[i], i))));
      galGrid.append(section);
    }
  }
  function saveGalleryPrefs() {
    const g = ui.gallery;
    try { localStorage.setItem('sce:gallery', JSON.stringify({ tile: g.tile, byDay: g.byDay, filter: g.filter, dedupe: g.dedupe })); } catch (e) {}
  }

  // A picture that falls back through what the site gave us, and ends on a
  // readable placeholder instead of an empty black square.
  function picture(cands, label) {
    const list = cands.filter(Boolean);
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '' });
    let at = 0;
    const fail = () => {
      at++;
      if (at < list.length) { img.src = list[at]; return; }
      img.remove();
      const ph = h('span', { class: 'ph' }, h('span', { text: label || '' }));
      if (img.parentElement) img.parentElement.append(ph);
    };
    img.addEventListener('error', fail);
    if (!list.length) { setTimeout(fail, 0); } else img.src = list[0];
    return img;
  }

  function tileFor(it, i, withDay) {
    const vid = it.type === 'video';
    const paid = it.access === 'paid' || it.cost > 0;
    const locked = vid && !it.stream;
    const price = paid ? (it.bought ? 'Bought' : it.cost ? fmt.amt(it.cost) : 'Paid') : 'Free';
    const tile = h('button', { class: 'gt' + (vid && it.duration > 240 ? ' wide' : ''), title: it.title || (vid ? 'Video' : 'Photo'),
      'aria-label': `${vid ? 'Video' : 'Photo'}${it.title ? ', ' + it.title : ''}, ${price}`, onclick: () => openLightbox(i) },
      picture([it.thumb, !vid && it.full, it.trailer && !vid ? it.trailer : null],
        vid ? (dur(it.duration) ? 'Video · ' + dur(it.duration) : 'Video') : 'Photo'),
      h('span', { class: 'top' },
        h('span', { class: 'tag', text: vid ? (dur(it.duration) || 'Video') : 'Photo' }),
        h('span', { class: 'tag' + (paid && !it.bought ? '' : ' new'), text: price })),
      vid && !locked && (() => { const p = h('span', { class: 'play' }); p.innerHTML = PLAY_SVG; return p; })(),
      locked && h('span', { class: 'lock' }, h('span', { text: it.trailer ? 'Trailer' : 'Locked' })),
      h('span', { class: 'bot' },
        h('span', { class: 'ttl', text: it.title || '' }),
        h('span', { class: 'tm', text: (withDay ? dayLabel(dayKey(it.createdAt)) + ' · ' : '') + clock(it.createdAt) })));
    if (vid && (it.stream || it.trailer)) {
      tile.addEventListener('pointerenter', () => startPreview(tile, it));
      tile.addEventListener('pointerleave', stopPreview);
      tile.addEventListener('focus', () => startPreview(tile, it));
      tile.addEventListener('blur', stopPreview);
    }
    return tile;
  }

  // ----- lightbox -----
  let lbIndex = 0, hls = null;

  function closeLightbox() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    if (lbEl) {
      const v = lbEl.querySelector('video');
      if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
      lbEl.remove(); lbEl = null;
    }
  }
  function stepLightbox(d) {
    const n = lbIndex + d;
    if (n >= 0 && n < galItems.length) openLightbox(n);
  }

  async function download(it, btn) {
    const M = SCE.media, url = M.downloadUrl(it);
    if (!url) return;
    if (/\.m3u8(\?|$)/i.test(url)) {
      try { await navigator.clipboard.writeText(url); SCE.toast('Stream link copied. Save it with VLC or yt-dlp.'); }
      catch (e) { window.open(url, '_blank', 'noopener'); }
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      const blob = await (await fetch(url, { credentials: 'include' })).blob();
      const a = h('a', { href: URL.createObjectURL(blob), download: M.fileName(it) });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    } catch (e) {
      window.open(url, '_blank', 'noopener');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Download'; }
    }
  }

  function openLightbox(i) {
    closeLightbox();
    lbIndex = i;
    const it = galItems[i];
    if (!it) return;
    const M = SCE.media;
    const src = it.stream || it.trailer || '';
    const stage = h('div', { class: 'stage' });
    const what = it.type === 'photo' ? 'Photo'
      : (it.title || 'Video') + (it.duration ? ` · ${dur(it.duration)}` : '') + (!it.stream && it.trailer ? ' · trailer only' : '');

    if (it.type === 'photo') {
      stage.append(h('img', { src: it.full || it.thumb, alt: '' }));
    } else if (!src) {
      stage.append(h('div', { class: 'msg', text: 'This video is locked. The site only hands out the file after you buy it in the chat.' }));
    } else {
      const v = h('video', { controls: true, autoplay: true, playsInline: true, poster: it.thumb || '' });
      stage.append(v);
      const isHls = /\.m3u8(\?|$)/i.test(src);
      if (!isHls || v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = src;
      } else if (globalThis.Hls && globalThis.Hls.isSupported()) {
        hls = new globalThis.Hls({ enableWorker: false });
        hls.loadSource(src);
        hls.attachMedia(v);
      } else {
        v.remove();
        stage.append(h('div', { class: 'msg', text: 'This browser cannot play this stream here. Use Copy link and open it in VLC.' }));
      }
    }
    stage.append(
      h('button', { class: 'nav prev', text: '‹', 'aria-label': 'Previous', disabled: i === 0, onclick: () => stepLightbox(-1) }),
      h('button', { class: 'nav next', text: '›', 'aria-label': 'Next', disabled: i >= galItems.length - 1, onclick: () => stepLightbox(1) }));

    const dl = M.downloadUrl(it) && h('button', { class: 'btn', text: 'Download', onclick: e => download(it, e.currentTarget) });
    const paid = it.access === 'paid' || it.cost > 0;
    const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { text: k }), h('span', { text: v })) : null;
    const side = h('div', { class: 'side' },
      kv('Type', it.type === 'photo' ? 'Photo' : it.stream ? (it.bought ? 'Video, bought' : 'Video') : it.trailer ? 'Video, trailer only' : 'Video, locked'),
      kv('Title', it.title),
      kv('Length', dur(it.duration)),
      kv('Price', paid ? (it.cost ? `${fmt.amt(it.cost)} (${fmt.alt(it.cost)})` : 'Paid') : 'Free'),
      kv('Sent', new Date(it.createdAt).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })),
      kv('From', it.fromMe ? 'You' : 'Them'),
      kv('Message', it.msgId ? String(it.msgId) : ''));
    // filmstrip of neighbours for quick jumping
    const strip = h('div', { class: 'strip' });
    const lo = Math.max(0, i - 12), hi = Math.min(galItems.length, i + 13);
    for (let k = lo; k < hi; k++) {
      const n = galItems[k];
      strip.append(h('button', { class: k === i ? 'cur' : '', 'aria-label': `Item ${k + 1}`, onclick: () => openLightbox(k) },
        h('img', { src: n.thumb || '', alt: '', loading: 'lazy' })));
    }
    stage.append(strip);
    lbEl = h('div', { class: 'lb' + (ui.gallery.info ? ' info' : ''), role: 'dialog', 'aria-label': 'Viewer' },
      h('div', { class: 'tools' },
        h('h1', { text: what }),
        h('span', { class: 'muted small', text: `${i + 1} of ${galItems.length} · ${new Date(it.createdAt).toLocaleDateString()}` }),
        h('span', { class: 'sp' }),
        h('button', { class: 'btn' + (ui.gallery.info ? ' on' : ''), text: 'Details', 'aria-pressed': String(!!ui.gallery.info),
          onclick: () => { ui.gallery.info = !ui.gallery.info; lbEl.classList.toggle('info', ui.gallery.info); } }),
        dl,
        src && h('button', { class: 'btn', text: 'Copy link', onclick: async e => {
          const b = e.currentTarget;
          try { await navigator.clipboard.writeText(src); b.textContent = 'Copied'; } catch (err) { b.textContent = 'Copy failed'; }
        } }),
        src && h('button', { class: 'btn', text: 'Open in tab', onclick: () => window.open(src, '_blank', 'noopener') }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: closeLightbox })),
      stage, side);
    root.append(lbEl);
    const curStrip = strip.querySelector('.cur');
    if (curStrip && curStrip.scrollIntoView) curStrip.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  // ---------- wiring ----------
  let raf = 0;
  const dirty = new Set();
  function schedule(what) {
    dirty.add(what);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (dirty.has('dock')) renderDock();
      // don't rebuild the panel under an input the user is typing in
      const typing = panelEl && panelEl.contains(host.shadowRoot.activeElement) &&
        /INPUT|SELECT/.test(host.shadowRoot.activeElement.tagName);
      if (dirty.has('panel') && !typing) renderPanel();
      if (dirty.has('finder')) renderFinder();
      if (dirty.has('gallery')) renderGallery();
      if (dirty.has('performer')) renderPerformer();
      if (dirty.has('purge')) renderPurge();
      dirty.clear();
    });
  }

  SCE.openFinderTab = () => {
    try { SCE.ext.runtime.sendMessage({ type: 'openFinderTab' }); }
    catch (e) { SCE.toast('Could not open the finder tab.', 'bad'); }
  };
  SCE.openPerformerTab = (modelId, name) => {
    try { SCE.ext.runtime.sendMessage({ type: 'openPerformerTab', modelId: String(modelId), name: name || SCE.modelNames[modelId] || '' }); }
    catch (e) { SCE.toast('Could not open the performer page.', 'bad'); }
  };
  SCE.ui = {
    mount, schedule,
    // the recorder panel rendered into a light-DOM container (the site's chat area)
    renderRecInto: container => { container.textContent = ''; tabRec(container); },
    openGallery: () => setView('gallery'),
    openPurge: () => setView('purge'),
    openVr: () => setView(ui.view === 'vr' ? null : 'vr'),
    openFinder: () => setView(ui.view === 'finder' ? null : 'finder'),
    openPerformer(modelId, name) {
      if (!modelId) return;
      if (ui.view === 'performer' && ui.performer && ui.performer.modelId === String(modelId)) { setView(null); return; }
      ui.performer = { modelId: String(modelId), name: name || SCE.modelNames[modelId] || '' };
      setView('performer');
    },
    toggle(tab) { if (tab) { ui.tab = tab; togglePanel(true); } else togglePanel(); },
  };
  SCE.on('spam', () => { if (ui.tab === 'room') schedule('panel'); });
  SCE.on('counter', () => { schedule('dock'); schedule('panel'); });
  SCE.on('show', () => { if (ui.open && ui.tab === 'tokens') schedule('panel'); });
  SCE.on('settings', () => { schedule('dock'); schedule('panel'); schedule('finder'); schedule('gallery'); schedule('performer'); });
  // the filter log is live while the panel is open on it
  SCE.on('filterLog', () => { if (ui.open) schedule('panel'); });
  SCE.on('counter', () => schedule('performer'));
  SCE.on('lottery', () => { schedule('dock'); if (ui.tab === 'giveaway') schedule('panel'); });
  SCE.on('media', () => { schedule('gallery'); if (ui.tab === 'media') schedule('panel'); });
  SCE.on('inbox', () => { if (ui.tab === 'media') schedule('panel'); if (ui.view === 'purge') schedule('purge'); });
  SCE.on('translate', () => { if (ui.tab === 'settings') schedule('panel'); });
  SCE.on('browse', () => schedule('finder'));
  SCE.on('streamon', () => schedule('finder'));
  SCE.on('room', () => { if (ui.tab === 'room') schedule('panel'); });
  SCE.on('streamon', () => { if (ui.tab === 'rec') schedule('panel'); });
  SCE.on('model', () => { if (ui.tab === 'rec') schedule('panel'); });
  SCE.on('catalog', () => { if (ui.tab === 'settings') schedule('panel'); });
  SCE.on('model', () => { if (ui.tab === 'tokens') schedule('panel'); });
})();

})();

// ---------- src/inline.js ----------
(() => {
// SC Enhancer — in-page integration. Instead of floating widgets, our controls
// are placed inside the site's own interface:
//   header (.nav-right)            → the Enhancer button that opens the panel
//   DM header (.messenger-chat-header) → "Media" opens the conversation gallery
//   room chat (.model-chat-controls)   → repeated-message filter switch
//   player (around the <video>)        → stream health pill, stats and controls
// Everything here is plain light-DOM markup that inherits the site's font and
// colours, and is re-attached whenever the site re-renders the area.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return;

  const CSS = `
    .sce-hoverfeed{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:2;
      background:#000;border-radius:inherit;pointer-events:none;animation:sce-feedin .25s ease-out}
    @keyframes sce-feedin{from{opacity:0}to{opacity:1}}
    .sce-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;margin:0 4px;border:0;
      border-radius:16px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer;
      white-space:nowrap;align-self:center;flex:none;line-height:1}
    .sce-btn:hover{background:rgba(128,128,128,.2)}
    .sce-btn:focus-visible{outline:2px solid currentColor;outline-offset:1px}
    .sce-btn svg{width:16px;height:16px;fill:currentColor;flex:none}
    .sce-btn small{font-size:.85em;font-weight:500;opacity:.7}
    .sce-btn.sce-over{color:#ff7070}
    .sce-btn.sce-sm{height:26px;padding:0 8px;font-size:12px;border-radius:13px}
    .model-chat-nav-item-wrapper .sce-media{height:22px;padding:0 7px;margin:0 0 0 6px;font-size:11px;background:rgba(128,128,128,.22)}
    .model-chat-nav-item-wrapper .sce-media:hover{background:rgba(128,128,128,.4)}
    .sce-btn .sce-led{width:7px;height:7px;border-radius:50%;background:#9aa1af}
    .sce-btn.sce-on .sce-led{background:#5fd08a}
    .sce-stats{height:36px;padding:0 6px;gap:14px;border-radius:18px;border:1px solid rgba(128,128,128,.25)}
    .sce-stat{display:inline-flex;flex-direction:column;align-items:flex-start;line-height:1.1;padding:0 6px}
    .sce-stat b{font-weight:700;font-size:13px}
    .sce-stat small{font-size:10px;opacity:.65;text-transform:uppercase;letter-spacing:.04em}
    .sce-stat-room b{color:#f2b63c}
    .sce-stat-cut b{color:#5fd08a}
    .sce-stat-show b{color:#ff6b7a;font-variant-numeric:tabular-nums}
    .sce-stats.sce-live-show{border-color:rgba(224,38,60,.6);box-shadow:0 0 0 1px rgba(224,38,60,.25)}
    .sce-priv{position:absolute;left:12px;top:12px;z-index:30;min-width:184px;padding:10px 12px;border-radius:12px;
      background:rgba(10,10,12,.82);backdrop-filter:blur(6px);border:1px solid rgba(224,38,60,.5);color:#f2f2f2;
      font:13px/1.35 system-ui,sans-serif;font-variant-numeric:tabular-nums;pointer-events:none;box-shadow:0 8px 26px rgba(0,0,0,.45)}
    .sce-priv-head{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#ff8f9a;font-weight:700}
    .sce-priv-time{font-size:30px;font-weight:800;line-height:1.05;margin:2px 0 6px}
    .sce-priv-row{display:flex;justify-content:space-between;gap:14px;padding:1px 0}
    .sce-priv-row span{opacity:.66}
    .sce-priv-row b{font-weight:700}
    .sce-priv-cost b{color:#ff6b7a}
    .sce-priv-her b{color:#5fd08a}
    .sce-priv-warn b{color:#f2b63c}
    .sce-priv-low{border-color:#f2b63c;animation:sce-blink 1.6s infinite}
    @media (prefers-reduced-motion:reduce){.sce-priv-low{animation:none}}
    .sce-tr{display:block;margin-top:2px;opacity:.82;font-style:italic;font-size:.95em}
    .sce-tr::before{content:"↳ ";opacity:.6;font-style:normal}
    .sce-stat-away b{color:#f2b63c;font-variant-numeric:tabular-nums}
    .sce-stats.sce-away-show{border-color:rgba(242,182,60,.5)}
    .sce-rec{border:1px solid rgba(128,128,128,.35);height:36px;border-radius:18px;padding:0 12px}
    .sce-rec.sce-on{border-color:#e0263c;color:#fff}
    .sce-rec.sce-on .sce-led{background:#e0263c;box-shadow:0 0 0 3px rgba(224,38,60,.25);animation:sce-blink 1.2s infinite}
    .sce-rec.sce-over{color:inherit}
    .sce-rec.sce-over .sce-led{background:#f2b63c}
    .sce-rec.sce-on{animation:sce-rec-glow 1.2s infinite}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(224,38,60,.0)}50%{box-shadow:0 0 0 4px rgba(224,38,60,.35)}}
    @keyframes sce-blink{50%{opacity:.35}}
    .sce-rec-menu{position:absolute;left:0;top:calc(100% + 6px);z-index:40;min-width:250px;padding:6px;border-radius:12px;
      background:#1c1c1e;border:1px solid rgba(255,255,255,.1);box-shadow:0 12px 40px rgba(0,0,0,.6);
      font:13px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;color:#f2f2f2;display:flex;flex-direction:column;gap:2px}
    .sce-rec-title{padding:6px 10px 8px;font-size:11px;color:#9a9a9f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-rec-item{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;padding:8px 10px;border:0;border-radius:8px;
      background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
    .sce-rec-item:hover{background:rgba(255,255,255,.08)}
    .sce-rec-item small{font-size:11px;color:#9a9a9f}
    .sce-rec-item.sce-rec-rm{color:#ff8a8a}
    @media (prefers-reduced-motion:reduce){.sce-rec.sce-on{animation:none}}
    @media (prefers-reduced-motion:reduce){.sce-rec.sce-on .sce-led{animation:none}}

    .sce-hud{position:absolute;top:8px;left:8px;z-index:30;display:flex;flex-direction:column;gap:6px;
      align-items:flex-start;font:12px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;
      font-variant-numeric:tabular-nums;pointer-events:none;text-align:left}
    .sce-hud>*{pointer-events:auto}
    .sce-hud.sce-drm .sce-pill{box-shadow:inset 0 0 0 1px rgba(122,165,255,.75)}
    .sce-hud button{font:inherit;color:#fff;cursor:pointer;border:0}
    .sce-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:12px;
      background:rgba(0,0,0,.62);opacity:.5;transition:opacity .15s}
    .sce-hud:hover .sce-pill,.sce-hud.sce-open .sce-pill,.sce-hud.sce-alert .sce-pill{opacity:1}
    .sce-dot{width:8px;height:8px;border-radius:50%;flex:none}
    .sce-good{background:#5fd08a}.sce-warn{background:#f2b63c}.sce-bad{background:#ff6b6b}.sce-idle{background:#9aa1af}
    .sce-tools{display:none;gap:4px;flex-wrap:wrap;max-width:340px}
    .sce-hud:hover .sce-tools,.sce-hud.sce-open .sce-tools{display:flex}
    .sce-tools button{padding:4px 9px;border-radius:10px;background:rgba(0,0,0,.62)}
    .sce-tools button:hover,.sce-pill:hover{background:rgba(0,0,0,.85)}
    .sce-hud button:focus-visible{outline:2px solid #fff;outline-offset:1px}
    .sce-stats,.sce-adjust{display:none;background:rgba(0,0,0,.74);border-radius:10px;padding:8px 10px;min-width:220px}
    .sce-hud.sce-open .sce-stats{display:block}
    .sce-hud.sce-adjusting .sce-adjust{display:block}
    .sce-stats div{display:flex;justify-content:space-between;gap:18px}
    .sce-stats span:first-child{opacity:.7}
    .sce-adjust label{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:2px 0}
    .sce-adjust input{width:120px}
    @media (prefers-reduced-motion:reduce){.sce-pill{transition:none}}

    .sce-aud{margin:14px 16px 20px;padding-top:12px;border-top:1px solid rgba(128,128,128,.25);font-size:13px;line-height:1.4}
    .sce-aud-title{font-weight:700;font-size:15px;margin-bottom:8px}
    .sce-aud-counts{display:flex;flex-wrap:wrap;gap:6px 14px;margin-bottom:10px;opacity:.85}
    .sce-aud-count b{font-weight:700}
    .sce-aud-row{display:flex;align-items:center;gap:8px;padding:5px 0;min-height:28px}
    .sce-aud-lvl{flex:none;min-width:26px;height:22px;padding:0 5px;border-radius:7px;background:#5b6270;color:#fff;
      font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
    .sce-league-diamond{background:#8a4cff}.sce-league-platinum{background:#3aa0d8}.sce-league-gold{background:#d49a1a}
    .sce-league-silver{background:#8e95a3}.sce-league-bronze{background:#a9663a}
    .sce-aud-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-aud-tags{display:flex;flex-wrap:wrap;gap:4px;margin-left:auto;justify-content:flex-end}
    .sce-aud-tag{padding:1px 7px;border-radius:9px;font-size:11px;font-weight:600;background:rgba(128,128,128,.22)}
    .sce-aud-tag.u{background:rgba(242,182,60,.25)}.sce-aud-tag.g{background:rgba(95,208,138,.25)}
    .sce-aud-tag.f{background:rgba(226,85,125,.3)}.sce-aud-tag.k{background:rgba(58,160,216,.3)}.sce-aud-tag.t{background:rgba(242,182,60,.35)}
    .sce-aud-note{margin-top:10px;opacity:.6;font-size:12px}

    [data-sce-usd]~.tokens-abbreviation,[data-sce-usd]~.player-tokens-button__tokens-abbreviation{display:none!important}

    html.sce-blur img,html.sce-blur video,html.sce-blur canvas,html.sce-blur [style*="background-image"]{
      filter:blur(var(--sce-blur,24px))!important}
    html.sce-blur.sce-peek img:hover,html.sce-blur.sce-peek video:hover,html.sce-blur.sce-peek canvas:hover,
    html.sce-blur.sce-peek [style*="background-image"]:hover{filter:none!important}
  `;

  const ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h6.2a2 2 0 0 0 3.6 0H14V3h-2.2a2 2 0 0 0-3.6 0H2v1Zm0 4.5h2.2a2 2 0 0 0 3.6 0H14v-1H7.8a2 2 0 0 0-3.6 0H2v1ZM2 13h6.2a2 2 0 0 0 3.6 0H14v-1h-2.2a2 2 0 0 0-3.6 0H2v1Z"/></svg>';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, label, onClick, title) {
    const b = el('button', cls, label);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  }

  const I = (SCE.inline = { anchored: false });

  // ---------- header button ----------
  let headerBtn, headerSpent;
  function ensureHeader() {
    if (headerBtn && headerBtn.isConnected && headerBtn.parentElement && headerBtn.parentElement.isConnected) return true;
    const nav = document.querySelector('.header-top .nav-right, .header-top-without-adult__nav-right, .nav-right');
    if (!nav) return false;
    headerBtn = button('sce-btn sce-header', '', () => SCE.ui.toggle(), 'SC Enhancer (Alt+S)');
    headerBtn.innerHTML = ICON; // static markup defined above
    headerBtn.append(el('span', '', 'Enhancer'));
    headerSpent = el('small');
    headerBtn.append(headerSpent);
    headerBtn.setAttribute('aria-label', 'Open SC Enhancer');
    nav.prepend(headerBtn);
    paintHeader();
    return true;
  }
  function paintHeader() {
    if (!headerBtn) return;
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    headerSpent.textContent = spent > 0 ? `−${SCE.fmt.amt(spent)}` : '';
    headerBtn.classList.toggle('sce-over', !!SCE.overBudget && SCE.overBudget());
  }

  // ---------- header nav: Find models ----------
  // Sits with the site's own left-hand links (live counter, Top Model).
  let findBtn;
  function ensureFind() {
    if (findBtn && findBtn.isConnected && findBtn.parentElement && findBtn.parentElement.isConnected) return;
    const nav = document.querySelector('.header-top .nav-left, .header-top-without-adult__nav-left');
    if (!nav) return;
    findBtn = button('sce-btn sce-find', '', e => (e.shiftKey || e.ctrlKey || e.metaKey) ? SCE.openFinderTab() : SCE.ui.openFinder(),
      'Find models: new only, country + age together, live previews. Ctrl+click opens it in its own tab.');
    findBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 1a5.5 5.5 0 0 1 4.38 8.82l3.65 3.65-1.06 1.06-3.65-3.65A5.5 5.5 0 1 1 6.5 1Zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';
    findBtn.append(el('span', '', 'Find'));
    nav.append(findBtn);
  }

  // ---------- a peek at a room from its card ----------
  // Every card the site draws carries the address of the live stream behind it,
  // so resting on one can show it moving. One player, moved from card to card.
  let peekVideo, peekHls, peekCard, peekTimer = 0, peekName = '';
  function peekStop() {
    clearTimeout(peekTimer); peekTimer = 0;
    try { if (peekHls && peekHls.destroy) peekHls.destroy(); } catch (e) {}
    peekHls = null;
    if (peekVideo) { try { peekVideo.pause(); peekVideo.removeAttribute('src'); peekVideo.load(); } catch (e) {} peekVideo.remove(); }
    peekCard = null; peekName = '';
  }
  function peekNameOf(node) {
    const a = node.closest && node.closest('a[href^="/"]');
    if (!a) return null;
    const seg = (a.getAttribute('href') || '').split('?')[0].split('/').filter(Boolean);
    if (seg.length !== 1) return null;             // /username, never /girls/vr or /cam/x
    const name = seg[0].toLowerCase();
    // The card's link carries the model id (data-model-id), which is the
    // stream's name: enough to open her stream even when the list that drew
    // this strip never passed through us (the slidable category strips).
    const id = /^\d+$/.test(a.getAttribute('data-model-id') || '') ? a.getAttribute('data-model-id') : '';
    if (!SCE.streams[name] && !id) return null;
    return { a, name, id };
  }
  function peekStart(a, name, id) {
    const src = SCE.streams[name] || (id ? SCE.mouflon && SCE.mouflon.masterUrl(id, 'media') : '');
    if (!src || !SCE.mouflon || !a.isConnected) return;
    // her stream is DRM: our player has no licence, so the peek could not play
    if (SCE.drmSeen && SCE.drmSeen.has(String(name).toLowerCase())) return;
    const box = a.querySelector('img') ? a : a;
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    peekVideo = el('video');
    peekVideo.className = 'sce-hoverfeed';
    peekVideo.muted = true; peekVideo.autoplay = true; peekVideo.playsInline = true;
    peekVideo.setAttribute('playsinline', '');
    box.append(peekVideo);
    peekCard = box; peekName = name;
    // The card still names an old-style ".../master/<id>_240p.m3u8", which the
    // site's own player no longer asks for: it opens "<id>_auto.m3u8" and takes
    // the variants (now on media-hls.../b-hls-NN/) from there. Ask exactly as
    // StreaMonitor does — the bare _auto master, no low-latency flag, so the
    // variants are the plain playlists our hls.js setup plays — at the
    // smallest size; the card's own link is the fallback.
    const m = /doppiocdn\.([a-z]+)\/(?:hls|b-hls-\d+)\/(\d+)\//.exec(src);
    const master = m ? SCE.mouflon.masterUrl(m[2], m[1]) : '';
    const open = (url, fallback) => {
      peekHls = SCE.mouflon.player(peekVideo, url, { startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 6 });
      if (!peekHls) return;
      if (fallback) try {
        peekHls.on(globalThis.Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal || !peekHls || peekName !== name) return;
          try { peekHls.destroy(); } catch (e) {}
          open(fallback, '');
        });
      } catch (e) {}
    };
    open(master || src, master ? src : '');
    if (!peekHls) { peekStop(); return; }
    peekVideo.play().catch(() => {});
  }
  function onPeekOver(ev) {
    if (!SCE.settings.hoverPreview || document.hidden) return;
    const t = ev.target;
    if (!t || t.nodeType !== 1 || isOurs(t)) return;
    const hit = peekNameOf(t);
    if (!hit) { if (peekCard && !peekCard.contains(t)) peekStop(); return; }
    if (hit.name === peekName) return;
    peekStop();
    peekTimer = setTimeout(() => peekStart(hit.a, hit.name, hit.id), 350); // a glance should not start it
  }
  function onPeekOut(ev) {
    if (!peekCard) return;
    const to = ev.relatedTarget;
    if (to && peekCard.contains(to)) return;
    peekStop();
  }

  // ---------- the site's own VR button ----------
  // Pressing it only tells you to put on a headset and go to their VR site.
  // We catch it on the way down and open our own view of the same feed, and
  // catch the notice itself in case it is opened from somewhere we missed.
  let vrNagAt = 0;
  const VR_MODAL = '[class*="VrCameraModal"], [class*="VrCameraPopup"]';
  // The room's own control is `button.watch-vr` (also player-controls-user__watch-vr).
  // The sidebar's "VR Cams" is a link to a category page and is left alone.
  function looksLikeVrControl(node) {
    const b = node.closest && node.closest('button, [role="button"], .watch-vr');
    if (!b || isOurs(b) || b.closest('a[href]')) return false;
    const cls = typeof b.className === 'string' ? b.className : String(b.className || '');
    return /watch-vr/.test(cls);
  }
  function openOurVr() {
    vrNagAt = Date.now();
    try {
      // The room's own picture, unwrapped where it already is — and pressed
      // again, flattened back. Never a window of its own: it is the same room
      // on the same screen, so nothing is opened over it.
      const P = SCE.player;
      if (!P) return;
      if (!P.on) P.tick();
      if (P.on) { P.toggleVr(); P.wake(); }
    } catch (e) { console.error('[SCE]', e); }
  }
  // Take the notice off the screen the way the site itself would.
  function dismissVrNag(modal) {
    const key = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', key));
      document.dispatchEvent(new KeyboardEvent('keyup', key));
    } catch (e) {}
    setTimeout(() => {
      if (!modal.isConnected) return;
      const shell = modal.closest('[class*="Modal"], [class*="modal"], [class*="Popup"]') || modal;
      const close = shell.parentElement &&
        shell.parentElement.querySelector('button[class*="close"], [class*="closeIcon"], [aria-label*="lose"], [class*="Modal__close"]');
      if (close) { try { close.click(); } catch (e) {} }
      setTimeout(() => { if (modal.isConnected) { const s = shell; s.style.setProperty('display', 'none', 'important'); } }, 150);
    }, 60);
  }
  function catchVrNag(node) {
    if (!SCE.settings.vrTakeover || !node || node.nodeType !== 1) return;
    const modal = node.matches && node.matches(VR_MODAL) ? node : (node.querySelector && node.querySelector(VR_MODAL));
    if (!modal) return;
    dismissVrNag(modal);
    if (Date.now() - vrNagAt > 1500) openOurVr(); // not one we opened ourselves
  }
  function onVrClick(ev) {
    if (!SCE.settings.vrTakeover) return;
    const t = ev.target;
    if (!t || t.nodeType !== 1 || !looksLikeVrControl(t)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    openOurVr();
  }

  // ---------- room controls: StreaMonitor record button ----------
  // The site leaves .view-cam-controls-wrapper__left empty; our button goes there.
  let recBtn, vrBtn;
  function ensureRec() {
    const slot = document.querySelector('.view-cam-controls-wrapper__left');
    if (!slot) return;
    if (!recBtn || !recBtn.isConnected || recBtn.parentElement !== slot) {
      if (!vrBtn || !vrBtn.isConnected) {
        vrBtn = button('sce-btn sce-vr', 'VR', () => openOurVr(),
          'Unwrap her VR picture here and drag to look around');
        slot.append(vrBtn);
      }
      recBtn = button('sce-btn sce-rec', '', () => toggleRecMenu(), 'Record this room with StreaMonitor');
      recBtn.setAttribute('aria-haspopup', 'menu');
      recBtn.append(el('span', 'sce-led'), el('span', 'sce-rec-label', 'REC'));
      slot.append(recBtn);
    }
    paintRec();
  }
  // The REC menu: asks what to record instead of guessing.
  let recMenu;
  function closeRecMenu() { if (recMenu) { recMenu.remove(); recMenu = null; } }
  function toggleRecMenu() {
    if (recMenu) return closeRecMenu();
    const S = SCE.streamon;
    const model = SCE.modelNames[SCE.currentModelId] || '';
    const inst = S.instances.find(i => i.base === S.active);
    if (!inst || !inst.token || !model) { SCE.ui.toggle('rec'); return; }
    const e = S.entries(model);
    const item = (label, sub, onClick, cls) => {
      const b = button('sce-rec-item ' + (cls || ''), '', () => { closeRecMenu(); onClick(); });
      b.append(el('span', '', label));
      if (sub) b.append(el('small', '', sub));
      return b;
    };
    // the recorder's own status for the entry: Public / Private / Offline / Error / RateLimit / … (statusToString)
    const state = m => !m ? null : m.recording ? 'recording' : !m.running ? 'stopped' : SCE.streamon.describe(m);
    recMenu = el('div', 'sce-rec-menu');
    recMenu.setAttribute('role', 'menu');
    recMenu.append(el('div', 'sce-rec-title', `${model} on ${inst.name}`));
    recMenu.append(e.SC ? item('Remove normal stream', state(e.SC), () => S.remove(model, 'SC'), 'sce-rec-rm')
      : item('Record normal stream', 'adds it, starts when live', () => S.register(model, 'SC')));
    recMenu.append(e.SCVR ? item('Remove VR stream', state(e.SCVR), () => S.remove(model, 'SCVR'), 'sce-rec-rm')
      : item('Record VR stream', 'the VR feed, if the room has one', () => S.register(model, 'SCVR')));
    if (!e.SC || !e.SCVR) recMenu.append(item('Record both', 'normal + VR', () => S.register(model, 'SC*')));
    if (e.SC && e.SCVR) recMenu.append(item('Remove both', '', () => S.remove(model, 'SC*'), 'sce-rec-rm'));
    recMenu.append(item('Open recorder panel…', 'files, other instances', () => SCE.ui.toggle('rec')));
    recBtn.parentElement.style.position = recBtn.parentElement.style.position || 'relative';
    recBtn.after(recMenu);
    const away = ev => { if (!recMenu || recMenu.contains(ev.target) || ev.target === recBtn) return; closeRecMenu(); document.removeEventListener('pointerdown', away, true); };
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  }

  function paintRec() {
    if (!recBtn || !SCE.streamon) return;
    const model = SCE.modelNames[SCE.currentModelId] || '';
    const e = model ? SCE.streamon.entries(model) : {};
    const any = e.SC || e.SCVR;
    const rec = (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording);
    recBtn.classList.toggle('sce-on', !!rec);
    recBtn.classList.toggle('sce-over', !!any && !rec);
    recBtn.querySelector('.sce-rec-label').textContent = rec ? 'REC' : any ? 'Added' : 'REC';
    recBtn.setAttribute('aria-label', rec ? 'Recording this room with StreaMonitor' : any ? 'Added on StreaMonitor' : 'Record this room');
    recBtn.title = rec ? 'StreaMonitor is recording this room (click for VR / remove)' : any ? 'Added on StreaMonitor, not recording right now (click to manage)' : 'Record this room with StreaMonitor (one click)';
  }

  // ---------- room bar: token stats strip ----------
  // The site leaves .view-cam-controls-wrapper__center empty; a compact strip
  // there shows the money picture for this room: what the room has been tipped
  // since you arrived, your share, and your balance.
  let statsEl;
  function ensureStats() {
    const slot = document.querySelector('.view-cam-controls-wrapper__center');
    if (!slot) return;
    if (!statsEl || !statsEl.isConnected || statsEl.parentElement !== slot) {
      statsEl = button('sce-btn sce-stats', '', e => (e.shiftKey || e.ctrlKey || e.metaKey) || !SCE.currentModelId
        ? SCE.ui.toggle('tokens') : SCE.ui.openPerformer(SCE.currentModelId),
      'Her income while you watched: payout, her cut, tip menu and rates (Shift+click for the token panel)');
      slot.append(statsEl);
    }
    paintStats();
  }
  function paintStats() {
    if (!statsEl) return;
    const c = SCE.counter, fmt = SCE.fmt;
    const m = c.models[SCE.currentModelId];
    const cell = (label, value, cls) => { const s = el('span', 'sce-stat ' + (cls || '')); s.append(el('b', '', value), el('small', '', label)); return s; };
    const sh0 = SCE.share(SCE.currentModelId), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    const show = c.show && String(c.show.modelId) === String(SCE.currentModelId) ? c.show : null;
    const cost = show ? SCE.showCost() : null;
    const away = !show ? SCE.away(SCE.currentModelId) : null;
    statsEl.textContent = '';
    statsEl.classList.toggle('sce-live-show', !!show);
    statsEl.classList.toggle('sce-away-show', !!away);
    statsEl.append(...[
      show ? cell(`${fmt.showName(show.type)} · ${show.rate ? fmt.amt(show.rate) + '/min' : 'per minute'}`, `${fmt.clock(SCE.showElapsed())} · ${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-stat-show') : null,
      away ? cell(`${fmt.showName(away.type)} with someone${away.rate ? ` · ${fmt.amt(away.rate)}/min` : ''}`, `${fmt.clock(away.sec)} · ~${fmt.amt(away.est + away.spyEst)}`, 'sce-stat-away') : null,
      cell('room tips', fmt.amt(m ? m.room : 0), 'sce-stat-room'),
      sh ? cell(`${(sh.name || 'she').split(/\s/)[0]} keeps`, fmt.cut(m ? m.room : 0, SCE.currentModelId), 'sce-stat-cut') : null,
      cell('from you', fmt.amt(m ? m.mine : 0)),
      cell('balance', typeof c.balance === 'number' ? (c.balanceEstimated ? '~' : '') + fmt.amt(c.balance) : '–'),
    ].filter(Boolean));
    statsEl.title = (show ? `${fmt.showName(show.type)} running for ${fmt.clock(SCE.showElapsed())}: ${cost.estimated ? 'about ' : ''}${fmt.tk(cost.tokens)} so far${m && m.showSec ? ` (earlier shows here: ${fmt.clock(m.showSec)}, ${fmt.tk(m.showTokens || 0)})` : ''}. ` : '')
      + (away ? `She is in a ${fmt.showName(away.type).toLowerCase()} with someone else for ${fmt.clock(away.sec)}: about ${fmt.tk(away.est)} at ${fmt.tk(away.rate)}/min${away.spyEst ? ` + ${fmt.tk(away.spyEst)} from spies` : ''} (estimate). ` : '')
      + `Tips this room received since you arrived (${m ? m.count : 0} tips)${sh ? `, the ${sh.pct}% she keeps of that` : ''}, what you sent, and your balance. Click for the full breakdown.`;
  }

  // ---------- bulk adverts inside a conversation ----------
  // The messages stay in the site's own data, so its "load older" keeps working;
  // only the drawn ones are taken off the screen, by id where the site puts one
  // on the element, otherwise by their exact text.
  let massIds = new Set(), massBodies = new Set(), massStyle, massSel = '';
  I.noteMassMessages = list => {
    let fresh = false;
    for (const m of list || []) {
      if (m.id && !massIds.has(m.id)) { massIds.add(m.id); fresh = true; }
      const b = String(m.body || '').trim();
      if (b.length >= 12) massBodies.add(b.toLowerCase());
    }
    if (massIds.size > 600) massIds = new Set([...massIds].slice(-400));
    if (massBodies.size > 600) massBodies = new Set([...massBodies].slice(-400));
    if (fresh) applyMassCss();
    hideMassNodes();
    hideEmptyDays();
  };
  function applyMassCss() {
    if (!massStyle) { massStyle = el('style'); massStyle.id = 'sce-mass-css'; document.documentElement.append(massStyle); }
    if (!SCE.settings.hideMassInThread || !massIds.size) { if (massSel) { massSel = ''; massStyle.textContent = ''; } return; }
    const sel = [...massIds].map(id => `[data-message-id="${id}"]`).join(',');
    if (sel === massSel) return;
    massSel = sel;
    massStyle.textContent = `${sel}{display:none!important}`;
  }
  const MSG_HOSTS = '[class*="essenger"], .model-chat-private, .private-messages, [class*="PrivateChat"]';
  function hideMassNodes() {
    if (!SCE.settings.hideMassInThread || !massBodies.size) return;
    const hosts = document.querySelectorAll(MSG_HOSTS);
    if (!hosts.length) return;
    for (const host of hosts) {
      for (const node of host.querySelectorAll('[data-message-id]')) {
        if (node.dataset.sceMass || node.children.length > 6 || isOurs(node)) continue;
        const t = (node.textContent || '').trim().toLowerCase();
        if (t.length < 12 || t.length > 400) continue;
        let hit = false;
        for (const b of massBodies) { if (t.includes(b)) { hit = true; break; } }
        if (!hit) continue;
        node.dataset.sceMass = '1';
        node.style.display = 'none';
      }
    }
  }
  // A day with nothing left under it should not announce itself. The site's
  // "8 days ago" / "Yesterday" headings carry no class we can count on, so one
  // is recognised by shape: a short, plain run of text between messages, with
  // nothing to press inside it.
  const looksLikeDay = n => {
    if (n.nodeType !== 1 || isOurs(n)) return false;
    const t = (n.textContent || '').trim();
    return t.length > 0 && t.length < 40 && !n.querySelector('button,a,input,img,video,textarea');
  };
  const isHidden = n => n.style.display === 'none' || !!n.dataset.sceMass ||
    (n.offsetParent === null && getComputedStyle(n).display === 'none');
  function hideEmptyDays() {
    const lists = new Set();
    for (const host of document.querySelectorAll(MSG_HOSTS)) {
      for (const m of host.querySelectorAll('[data-message-id]')) if (m.parentElement) lists.add(m.parentElement);
    }
    for (const list of lists) {
      let day = null, kept = false;
      const settle = () => {
        if (!day) return;
        if (kept) { if (day.dataset.sceDay) { delete day.dataset.sceDay; day.style.display = ''; } }
        else { day.dataset.sceDay = '1'; day.style.display = 'none'; }
      };
      for (const child of list.children) {
        if (isOurs(child)) continue;
        if (child.matches('[data-message-id]') || child.querySelector('[data-message-id]')) {
          if (!isHidden(child)) kept = true;
          continue;
        }
        if (child.dataset.sceDay || looksLikeDay(child)) { settle(); day = child; kept = false; }
      }
      settle();
    }
  }
  // turning it off puts them back
  function restoreMassNodes() {
    for (const n of document.querySelectorAll('[data-sce-mass]')) { n.style.display = ''; delete n.dataset.sceMass; }
    for (const n of document.querySelectorAll('[data-sce-day]')) { n.style.display = ''; delete n.dataset.sceDay; }
  }

  // ---------- the private show counter ----------
  // While a show of yours is running it sits on the player: how long, what it
  // has cost, what reaches her, and how much longer the balance lasts.
  let privBox;
  function ensurePrivate() {
    const show = SCE.counter.show;
    const on = !!show && SCE.settings.privateTimer !== false;
    if (!on) { if (privBox) { privBox.remove(); privBox = null; } return; }
    const slot = document.querySelector('.video-player, .ViewCamWrapper__video, [class*="ViewCamWrapper__video"]');
    if (!slot) return;
    if (!privBox || !privBox.isConnected || privBox.parentElement !== slot) {
      privBox = el('div', 'sce-priv');
      privBox.setAttribute('role', 'status');
      if (getComputedStyle(slot).position === 'static') slot.style.position = 'relative';
      slot.append(privBox);
    }
    paintPrivate();
  }
  function paintPrivate() {
    if (!privBox) return;
    const show = SCE.counter.show;
    if (!show) { privBox.remove(); privBox = null; return; }
    const fmt = SCE.fmt, id = show.modelId;
    const sec = SCE.showElapsed();
    const cost = SCE.showCost();
    const rate = show.rate || 0;
    const bal = typeof SCE.counter.balance === 'number' ? SCE.counter.balance : null;
    const left = rate > 0 && bal != null ? Math.floor(bal / rate) : null;
    const name = (SCE.modelNames[id] || '').split(/[\s_-]/)[0];
    const kept = fmt.kept(cost.tokens, id);
    const row = (l, v, cls) => { const d = el('div', 'sce-priv-row ' + (cls || '')); d.append(el('span', '', l), el('b', '', v)); return d; };
    privBox.textContent = '';
    privBox.append(el('div', 'sce-priv-head', `${fmt.showName(show.type)}${name ? ' · ' + name : ''}`));
    privBox.append(el('div', 'sce-priv-time', fmt.clock(sec)));
    privBox.append(row('Cost so far', `${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-priv-cost'));
    privBox.append(row('Per minute', rate ? fmt.amt(rate) : '–'));
    if (kept && SCE.settings.showShares) privBox.append(row(`${name || 'She'} gets`, kept, 'sce-priv-her'));
    if (left != null) {
      const warn = left <= 3;
      privBox.append(row('Balance lasts', left >= 120 ? 'over 2 hours' : `${left} more minute${left === 1 ? '' : 's'}`, warn ? 'sce-priv-warn' : ''));
      privBox.classList.toggle('sce-priv-low', warn);
    }
    privBox.title = `${fmt.showName(show.type)} running for ${fmt.clock(sec)}. ${cost.estimated ? 'About ' : ''}${fmt.tk(cost.tokens)} so far${rate ? ` at ${fmt.tk(rate)} a minute` : ''}.`;
  }

  // ---------- translating what people write ----------
  // The browser's own on-device translator: nothing is sent anywhere, and it
  // works on the chat and on private messages alike. The original stays; the
  // translation goes under it.
  const T = { ready: false, state: 'off', note: '', pairs: new Map(), queue: [], busy: false };
  I.translate = T;
  const tCache = new Map();
  let detector = null;
  const TR_HOSTS = '.messages, .model-chat-container, ' + MSG_HOSTS;
  const TR_TEXT = '.message-body, [class*="essageBody"], [class*="essage-text"]';

  function trApi(name) { // the API lives on window in Chromium 138+
    try { return (typeof self !== 'undefined' && self[name]) || window[name] || null; } catch (e) { return null; }
  }
  async function trFor(from, to) {
    const key = from + '>' + to;
    if (T.pairs.has(key)) return T.pairs.get(key);
    const Translator = trApi('Translator');
    if (!Translator) return null;
    const p = (async () => {
      try {
        const avail = Translator.availability ? await Translator.availability({ sourceLanguage: from, targetLanguage: to }) : 'available';
        if (avail === 'unavailable') return null;
        if (avail === 'downloadable' || avail === 'downloading') { T.state = 'downloading'; T.note = `Fetching the ${from} → ${to} language pack…`; SCE.emit('translate'); }
        const t = await Translator.create({ sourceLanguage: from, targetLanguage: to });
        T.state = 'on'; T.note = ''; SCE.emit('translate');
        return t;
      } catch (e) { T.note = 'The browser refused that language pair.'; SCE.emit('translate'); return null; }
    })();
    T.pairs.set(key, p);
    return p;
  }
  async function detect(text) {
    const LD = trApi('LanguageDetector');
    if (!LD) return '';
    try {
      if (!detector) detector = await LD.create();
      const r = await detector.detect(text);
      const best = Array.isArray(r) ? r[0] : r;
      return best && best.confidence > 0.5 ? String(best.detectedLanguage || '').split('-')[0] : '';
    } catch (e) { return ''; }
  }
  async function runQueue() {
    if (T.busy) return;
    T.busy = true;
    try {
      const to = String(SCE.settings.translateTo || 'en').split('-')[0];
      while (T.queue.length) {
        const node = T.queue.shift();
        if (!node.isConnected || node.dataset.sceTr) continue;
        const text = (node.textContent || '').trim();
        if (text.length < 2 || text.length > 900) { node.dataset.sceTr = 'skip'; continue; }
        if (tCache.has(text)) { showTranslation(node, tCache.get(text)); continue; }
        const from = await detect(text);
        if (!from || from === to) { node.dataset.sceTr = 'same'; continue; }
        const tr = await trFor(from, to);
        if (!tr) { node.dataset.sceTr = 'skip'; continue; }
        let out = '';
        try { out = await tr.translate(text); } catch (e) { node.dataset.sceTr = 'skip'; continue; }
        if (!out || out.trim().toLowerCase() === text.toLowerCase()) { node.dataset.sceTr = 'same'; continue; }
        tCache.set(text, out);
        if (tCache.size > 1500) tCache.delete(tCache.keys().next().value);
        showTranslation(node, out);
      }
    } finally { T.busy = false; }
  }
  function showTranslation(node, out) {
    if (!node.isConnected || node.dataset.sceTr) return;
    node.dataset.sceTr = 'done';
    const line = el('span', 'sce-tr', out);
    line.title = 'Translated on this computer';
    node.append(line);
  }
  function translateSoon() {
    if (!SCE.settings.translate) return;
    if (!trApi('Translator')) {
      if (T.state !== 'missing') { T.state = 'missing'; T.note = 'This browser has no built-in translator (Edge or Chrome 138 and newer have it).'; SCE.emit('translate'); }
      return;
    }
    for (const host of document.querySelectorAll(TR_HOSTS)) {
      for (const n of host.querySelectorAll(TR_TEXT)) {
        if (n.dataset.sceTr || isOurs(n) || T.queue.includes(n)) continue;
        if (T.queue.length > 120) break;
        T.queue.push(n);
      }
    }
    if (T.queue.length) runQueue();
  }
  function clearTranslations() {
    for (const n of document.querySelectorAll('.sce-tr')) n.remove();
    for (const n of document.querySelectorAll('[data-sce-tr]')) delete n.dataset.sceTr;
    T.queue.length = 0;
  }

  // ---------- conversation rows already on screen ----------
  // The list is drawn once from the answer the site got. A row that should go
  // (a model whose conversation holds nothing but adverts) is found by her name
  // and taken out here, so it does not sit there until the next load.
  let hideRows = new Set(), rowsDirty = false;
  I.setHiddenRows = names => {
    const next = new Set((names || []).map(n => String(n).toLowerCase()));
    if (next.size === hideRows.size && [...next].every(n => hideRows.has(n))) return;
    hideRows = next;
    rowsDirty = true;
    restoreRows();   // a name that left the list comes back
    hideMassRows();
  };
  function restoreRows() {
    for (const n of document.querySelectorAll('[data-sce-row]')) { n.style.display = ''; delete n.dataset.sceRow; }
  }
  function rowFor(node) {
    // climb to the element that is one entry of the list
    let e = node;
    for (let i = 0; e && i < 6; i++, e = e.parentElement) {
      const p = e.parentElement;
      if (!p) break;
      if (p.children.length >= 3 && e.textContent && e.textContent.length < 300) {
        const kids = [...p.children];
        const alike = kids.filter(k => k.className && k.className === e.className).length;
        if (alike >= 2) return e;
      }
    }
    return null;
  }
  function hideMassRows() {
    if (!hideRows.size) return;
    const lists = document.querySelectorAll('[class*="essenger"], [class*="onversation"], [class*="MessageList"], .messages-list');
    if (!lists.length) return;
    for (const list of lists) {
      for (const n of list.querySelectorAll('a, span, div')) {
        if (n.children.length || n.dataset.sceRow) continue;
        const t = (n.textContent || '').trim().toLowerCase();
        if (!t || t.length > 40 || !hideRows.has(t)) continue;
        const row = rowFor(n);
        if (!row || row.dataset.sceRow || isOurs(row)) continue;
        row.dataset.sceRow = '1';
        row.style.display = 'none';
      }
    }
    rowsDirty = false;
  }

  // ---------- the site's Messages panel: a way in to the cleaner ----------
  let cleanBtn;
  function ensureCleaner() {
    if (cleanBtn && cleanBtn.isConnected) return;
    // the panel's own heading, with the conversation list under it
    let head = null;
    for (const n of document.querySelectorAll('h1, h2, h3, [class*="itle"]')) {
      if ((n.textContent || '').trim() !== 'Messages') continue;
      if (!n.closest(MSG_HOSTS) && !n.parentElement) continue;
      head = n.parentElement && n.parentElement.children.length <= 6 ? n.parentElement : n;
      break;
    }
    if (!head) return;
    cleanBtn = button('sce-btn sce-sm sce-clean', 'Clean up', () => SCE.ui.openPurge(),
      'Pick the conversations to keep and remove the rest');
    head.append(cleanBtn);
  }

  // ---------- income section under the video ----------
  // The room page's own info block (.view-cam-info: topic, goal, king) gets the
  // performer's money picture right after it: tips → payout → her cut, where
  // your money goes, tip menu and rates. Collapsible; the state is remembered.
  let incomeBox, incomeBody, incomeTab, incomeInfo = null, incomeKey = '', incomeOpen = false;
  // Our tabs go after the site's tabs and before its trailing "…" settings
  // button, in the order Income, Recorder. Nothing is moved unless the order
  // is actually wrong: a tab that is re-inserted mid-click never gets the click.
  function placeTabs(nav) {
    const ours = [incomeTab, recTab].filter(t => t && t.isConnected !== false && t.parentElement === nav || (t && !t.parentElement));
    if (!ours.length) return;
    const settings = nav.querySelector(':scope > .chat-settings, :scope > [class*="ChatSettings"]');
    // expected: [...site tabs, ...ours, settings?]
    const kids = [...nav.children];
    const siteKids = kids.filter(k => !ours.includes(k) && k !== settings);
    const want = siteKids.concat(ours, settings ? [settings] : []);
    if (want.length === kids.length && want.every((k, i) => kids[i] === k)) return; // already right
    for (const t of ours) { if (settings) settings.before(t); else nav.append(t); }
  }
  function placeTab(nav) { placeTabs(nav); }
  function setIncomeOpen(open) {
    incomeOpen = !!open;
    if (incomeOpen && recOpen) setRecOpen(false);
    if (incomeBox) { incomeBox.classList.toggle('open', incomeOpen); if (incomeBox.parentElement) incomeBox.parentElement.classList.toggle('sce-income-open', incomeOpen || recOpen); }
    if (incomeTab) { incomeTab.classList.toggle('sce-on', incomeOpen); incomeTab.setAttribute('aria-selected', String(incomeOpen)); }
    if (incomeOpen) paintIncome();
  }

  // ---------- recorder tab in the chat bar ----------
  // The StreaMonitor panel (this room's record / remove, instances, files) as
  // a tab beside Income: the recorder lives inside the site's chat column.
  let recBox, recBody, recTab, recOpen = false, recKey = '';
  function setRecOpen(open) {
    recOpen = !!open;
    if (recOpen && incomeOpen) setIncomeOpen(false);
    if (recBox) { recBox.classList.toggle('open', recOpen); if (recBox.parentElement) recBox.parentElement.classList.toggle('sce-income-open', incomeOpen || recOpen); }
    if (recTab) { recTab.classList.toggle('sce-on', recOpen); recTab.setAttribute('aria-selected', String(recOpen)); }
    if (recOpen) { recKey = ''; paintRecTab(); }
  }
  function ensureRecTab() {
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    if (!nav || !wrapper || !SCE.streamon || !SCE.ui || !SCE.ui.renderRecInto) { if (recBox) { recBox.remove(); recBox = null; } if (recTab) { recTab.remove(); recTab = null; } return; }
    if (!recTab || !recTab.isConnected || recTab.parentElement !== nav) {
      recTab = el('div', 'model-chat-nav-item sce-rec-tab');
      recTab.setAttribute('role', 'tab'); recTab.tabIndex = 0;
      recTab.append(el('span', 'model-chat-nav-item-label', 'Recorder'));
      recTab.title = 'StreaMonitor: record this room, instances, recordings';
      recTab.addEventListener('click', e => { e.stopPropagation(); setRecOpen(!recOpen); });
      recTab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setRecOpen(!recOpen); } });
      if (!nav.dataset.sceRecNav) { nav.dataset.sceRecNav = '1'; nav.addEventListener('click', e => { if (!e.target.closest('.sce-rec-tab, .sce-income-tab')) setRecOpen(false); }); }
    }
    placeTabs(nav); // Income, then Recorder, then the site's "…"
    if (!recBox || !recBox.isConnected) {
      recBox = el('section', 'sce-income sce-rectab');
      recBox.setAttribute('role', 'tabpanel'); recBox.setAttribute('aria-label', 'Recorder');
      recBody = el('div', 'perf');
      recBox.append(recBody);
      recKey = '';
    }
    if (recBox.parentElement !== wrapper) wrapper.append(recBox);
    if (incomeBox) { recBox.style.setProperty('--sce-nav', incomeBox.style.getPropertyValue('--sce-nav')); recBox.style.setProperty('--sce-bg', incomeBox.style.getPropertyValue('--sce-bg')); }
    setRecOpen(recOpen);
    paintRecTab();
  }
  function paintRecTab() {
    if (!recBox || !recTab) return;
    const S = SCE.streamon, model = SCE.modelNames[SCE.currentModelId] || '';
    const e = model ? S.entries(model) : {};
    const rec = (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording);
    const label = recTab.querySelector('.model-chat-nav-item-label');
    label.textContent = rec ? '● Recording' : (e.SC || e.SCVR) ? 'Recorder · added' : 'Recorder';
    label.classList.toggle('sce-rec-live', !!rec);
    if (!recOpen) return;
    // the panel re-renders only when something in it changed
    const key = JSON.stringify([model, S.active, S.busy, S.note, S.scanning, (S.models || []).map(m => [m.username, m.siteSlug, m.status, m.running, m.recording]),
      S.instances.map(i => [i.base, !!i.token, i.alive]), S.files && [S.files.folder, (S.files.folders || []).length, (S.files.jobs || []).map(j => j.state)]]);
    if (key === recKey) return;
    recKey = key;
    const typing = recBody.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (typing) return;
    SCE.ui.renderRecInto(recBody);
  }

  // ---------- REC badge on the site's own model cards ----------
  // Listing cards ([data-testid="model-list-item"] with the link to /username)
  // get a small REC tag when the model is on the recorder: red while recording.
  function paintRecBadges() {
    const S = SCE.streamon;
    if (!S || !S.models || !S.models.length) return; // nothing on the recorder: no cards to mark
    for (const card of document.querySelectorAll('[data-testid="model-list-item"], .model-list-item')) {
      const a = card.querySelector('a[href^="/"]');
      const m = a && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(a.getAttribute('href') || '');
      let badge = card.querySelector(':scope > .sce-rec-badge, .sce-rec-host > .sce-rec-badge');
      if (!m) { if (badge) badge.remove(); continue; }
      const e = S.entries(m[1]);
      const any = e.SC || e.SCVR;
      if (!any) { if (badge) badge.remove(); continue; }
      const live = !!((e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording));
      const host = a.parentElement || card;
      if (!badge) { badge = el('span', 'sce-rec-badge'); host.classList.add('sce-rec-host'); host.append(badge); }
      const text = live ? '● REC' : 'REC';
      if (badge.textContent !== text) badge.textContent = text;
      badge.classList.toggle('on', live);
      badge.title = live ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream';
    }
  }
  // ---------- DRM lock on the site's own model cards ----------
  // A lock on the cards of models whose stream we have seen come in under DRM.
  // The listings carry no DRM flag, so this marks only what was actually seen
  // while watching, never a guess.
  function paintDrmBadges() {
    const seen = SCE.drmSeen;
    if (!seen || !seen.size) return;
    for (const card of document.querySelectorAll('[data-testid="model-list-item"], .model-list-item')) {
      const a = card.querySelector('a[href^="/"]');
      const m = a && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(a.getAttribute('href') || '');
      const host = (a && a.parentElement) || card;
      let badge = host.querySelector(':scope > .sce-drm-badge');
      if (!(m && seen.has(m[1].toLowerCase()))) { if (badge) badge.remove(); continue; }
      if (!badge) {
        badge = el('span', 'sce-drm-badge', '🔒 DRM');
        badge.title = 'Seen streaming under DRM: the site plays it, but it cannot be recorded, captured or opened in our own players';
        host.classList.add('sce-rec-host');
        host.append(badge);
      }
    }
  }
  function ensureIncome() {
    // An "Income" tab in the site's own chat tab bar (Public · Private · users),
    // whose content takes the chat area while it is open, exactly like the
    // site's tabs. Any site tab click closes it again.
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    const id = SCE.currentModelId;
    if (!nav || !wrapper || !id || !SCE.performer) { if (incomeBox) { incomeBox.remove(); incomeBox = null; } if (incomeTab) { incomeTab.remove(); incomeTab = null; } return; }
    if (incomeTab && incomeTab.isConnected && incomeTab.parentElement === nav) placeTabs(nav); // the site re-renders its tabs: stay in front of "…"
    if (!incomeTab || !incomeTab.isConnected || incomeTab.parentElement !== nav) {
      incomeTab = el('div', 'model-chat-nav-item sce-income-tab');
      incomeTab.setAttribute('role', 'tab'); incomeTab.tabIndex = 0;
      incomeTab.append(el('span', 'model-chat-nav-item-label', 'Income'));
      incomeTab.title = 'Her income while you watched: payout and what she keeps';
      incomeTab.addEventListener('click', e => { e.stopPropagation(); setIncomeOpen(!incomeOpen); });
      incomeTab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIncomeOpen(!incomeOpen); } });
      placeTabs(nav); // before the site's "…" settings button, never over it
      if (!nav.dataset.sceIncomeNav) {
        nav.dataset.sceIncomeNav = '1';
        nav.addEventListener('click', e => { if (!e.target.closest('.sce-income-tab')) setIncomeOpen(false); });
      }
    }
    if (!incomeBox || !incomeBox.isConnected) {
      incomeBox = el('section', 'sce-income sce-incometab');
      incomeBox.setAttribute('role', 'tabpanel'); incomeBox.setAttribute('aria-label', 'Performer income');
      incomeBody = el('div', 'perf');
      incomeBox.append(incomeBody);
      incomeKey = '';
    }
    if (incomeBox.parentElement !== wrapper) wrapper.append(incomeBox);
    const navH = Math.round(nav.getBoundingClientRect().height) || 44;
    if (incomeBox.style.getPropertyValue('--sce-nav') !== navH + 'px') incomeBox.style.setProperty('--sce-nav', navH + 'px');
    // opaque, in the chat's own colour: the panel must hide the chat under it
    let bg = '';
    for (let n = wrapper; n && n !== document.documentElement && !bg; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(\d+, \d+, \d+, 0\)/.test(c)) bg = c;
    }
    bg = bg || '#1b1b1f';
    if (incomeBox.style.getPropertyValue('--sce-bg') !== bg) incomeBox.style.setProperty('--sce-bg', bg);
    setIncomeOpen(incomeOpen);
    if (!incomeInfo || incomeInfo.modelId !== String(id)) {
      incomeInfo = { modelId: String(id), name: SCE.modelNames[id] || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
      const my = incomeInfo;
      SCE.performer.load(id, my.name).then(info => { if (incomeInfo === my) { incomeInfo = info; incomeKey = ''; paintIncome(); } });
      incomeKey = '';
    }
    paintIncome();
  }
  function paintIncome() {
    if (!incomeBox || !incomeInfo) return;
    const m = SCE.counter.models[incomeInfo.modelId];
    const sh = SCE.share(incomeInfo.modelId);
    const key = JSON.stringify([incomeInfo.loaded, incomeInfo.name, m && [m.room, m.mine, m.count, Object.keys(m.tippers).length], sh, SCE.settings.showShares,
      SCE.settings.tokenUsd, SCE.settings.tokenCostUsd, SCE.room.tipMenu && SCE.room.tipMenu.length, SCE.room.rates, SCE.room.privates, SCE.room.modelId]);
    if (key === incomeKey) return;
    incomeKey = key;
    if (SCE.room.modelId === incomeInfo.modelId && SCE.room.tipMenu && SCE.room.tipMenu.length && !incomeInfo.menu.length) incomeInfo.menu = SCE.room.tipMenu.slice();
    if (incomeTab) {
      const label = incomeTab.querySelector('.model-chat-nav-item-label');
      label.textContent = m && m.room ? `Income · ${SCE.fmt.kept(m.room, incomeInfo.modelId)}` : 'Income';
    }
    SCE.performer.render(incomeBody, incomeInfo, { side: true });
  }

  // ---------- DM header: media gallery ----------
  // Two places show a conversation: the standalone messenger (its own header)
  // and the room's "Private" tab (the Public / Private tab bar).
  let mediaBtns = [];
  function ensureMessenger(full) {
    // nothing moved and the button is where it belongs: no need to look again
    if (!full && mediaBtns.length && mediaBtns.every(b => b.isConnected) === !!SCE.media.state.peerId) return;
    // in the room, sit inside the "Private" tab label so it flows with the tab bar
    const privateTab = [...document.querySelectorAll('.model-chat-nav-item-wrapper')]
      .find(w => /^\s*(private|privato|privé|privado)\b/i.test(w.textContent));
    const hosts = [
      ...document.querySelectorAll('.messenger-chat-header'),
      ...(privateTab ? [privateTab] : []),
    ];
    for (const stray of document.querySelectorAll('.model-chat-nav > .sce-media')) stray.remove();
    const known = !!SCE.media.state.peerId;
    for (const host of hosts) {
      let b = host.querySelector(':scope > .sce-media');
      if (!known) { if (b) b.remove(); continue; }
      if (b) continue;
      b = button('sce-btn sce-sm sce-media', 'Media', () => SCE.ui.openGallery(), 'Photos and videos of this conversation');
      host.append(b);
    }
    mediaBtns = [...document.querySelectorAll('.sce-media')];
    paintMessenger();
  }
  // Which conversation is this button sitting in? In the room it is the model
  // whose room you are in; in a messenger window it is whoever that window is
  // for. The count only belongs on the button when the loaded conversation is
  // that one — otherwise it is somebody else's number.
  function hostPeer(b) {
    if (b.closest('.model-chat-nav, .model-chat-nav-item-wrapper')) return SCE.currentModelId ? String(SCE.currentModelId) : null;
    const head = b.closest('.messenger-chat-header');
    if (!head) return '*';
    // a messenger window shows the conversation the site has loaded, so its
    // count is right unless the name says otherwise
    const link = head.querySelector('a[href^="/"]');
    const m = link && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(link.getAttribute('href') || '');
    const name = m ? m[1] : '';
    if (!name) return '*';
    for (const [id, n] of Object.entries(SCE.modelNames)) if (n && n.toLowerCase() === name.toLowerCase()) return String(id);
    const known = SCE.inbox && SCE.inbox.nameOf;
    if (known) for (const i of (SCE.inbox.items || [])) if (known(i.peerId).toLowerCase() === name.toLowerCase()) return String(i.peerId);
    return '*';
  }
  function paintMessenger() {
    const st = SCE.media.state;
    const n = st.items.size;
    const loaded = st.peerId ? String(st.peerId) : null;
    for (const b of document.querySelectorAll('.sce-media')) {
      const peer = hostPeer(b);
      const mine = !!loaded && (peer === '*' || peer === loaded);
      let s = b.querySelector('small');
      if (!n || !mine) { if (s) s.remove(); b.title = mine ? 'Photos and videos of this conversation'
        : 'Photos and videos: open this conversation once and they are collected here'; continue; }
      if (!s) { s = el('small'); b.append(s); }
      s.textContent = String(n);
      b.title = 'Photos and videos of this conversation';
    }
  }

  // ---------- room users tab: full audience breakdown ----------
  // The site's tab lists a few names and "N more". Under it we add every named
  // viewer the room data carries (level, league, status, fan club, knight,
  // what they tipped while counted) plus the guest / invisible / spy counts.
  let audienceBox = null;
  function ensureAudience() {
    // Room chat markup: the tab bar is .model-chat-nav with one .model-chat-nav-item
    // per tab (the open one has .selected; the users tab sits in .users-tab-wrapper),
    // and the open tab's content is .model-chat-container.
    const usersOpen = document.querySelector('.users-tab-wrapper .model-chat-nav-item.selected');
    const container = usersOpen && document.querySelector('.model-chat-container');
    if (!usersOpen || !container) { if (audienceBox) { audienceBox.remove(); audienceBox = null; } return; }
    // put it inside the tab's scrolling area when there is one, else at the end of the tab
    const scroller = container.querySelector('.model-chat-messages-wrapper, .scroll-bar-container > div') || container;
    if (!audienceBox || !audienceBox.isConnected) { audienceBox = el('div', 'sce-aud'); audienceKey = ''; } // fresh box: paint it
    if (audienceBox.parentElement !== scroller) scroller.append(audienceBox);
    paintAudience();
  }
  let audienceKey = '';
  function paintAudience() {
    if (!audienceBox) return;
    const r = SCE.room, a = r.audience, viewers = (r.viewers || []).slice().sort((x, y) => y.level - x.level);
    const tippers = (SCE.counter.models[r.modelId] || {}).tippers || {};
    const key = JSON.stringify([r.modelId, a, viewers.map(v => v.id), Object.keys(tippers).length, r.knights, SCE.settings.showUsd]);
    if (key === audienceKey) return;
    audienceKey = key;
    audienceBox.textContent = '';
    if (!a && !viewers.length) return;
    const total = a ? (a.members || 0) + (a.guests || 0) + (a.invisibles || 0) : viewers.length;
    audienceBox.append(el('div', 'sce-aud-title', `Audience details · ${total}`));
    if (a) {
      const row = el('div', 'sce-aud-counts');
      for (const [l, v] of [['named', a.members], ['guests', a.guests], ['invisible', a.invisibles], ['spying', a.spies], ['green', a.greens], ['gold', a.golds], ['regular', a.regulars]]) {
        if (!v) continue;
        const c = el('span', 'sce-aud-count'); c.append(el('b', '', String(v)), ' ' + l); row.append(c);
      }
      audienceBox.append(row);
    }
    const knights = r.knights || [];
    for (const v of viewers) {
      const line = el('div', 'sce-aud-row');
      const lvl = el('span', 'sce-aud-lvl ' + (v.league ? 'sce-league-' + v.league : ''), String(v.level || ''));
      lvl.title = v.league ? `Level ${v.level}, ${v.league} league` : `Level ${v.level}`;
      const name = el('span', 'sce-aud-name', v.username + (SCE.me && v.id === String(SCE.me.id) ? ' (you)' : ''));
      const tags = el('span', 'sce-aud-tags');
      const tag = (t, cls) => tags.append(el('span', 'sce-aud-tag ' + (cls || ''), t));
      if (v.status && v.status !== 'Grey') tag(v.status, v.status === 'Ultimate' ? 'u' : v.status === 'Green' ? 'g' : '');
      if (v.fanTier) tag(v.fanMonths ? `fan ${v.fanMonths} mo` : 'fan club', 'f');
      if (knights.includes(v.id)) tag('knight', 'k');
      if (v.vr) tag('VR');
      if (v.staff) tag(v.staff);
      const tip = tippers[v.id];
      if (tip) tag(`tipped ${SCE.fmt.amt(tip.a)}`, 't');
      line.append(lvl, name, tags);
      audienceBox.append(line);
    }
    if (a && (a.invisibles || a.guests)) {
      audienceBox.append(el('div', 'sce-aud-note', `${a.invisibles || 0} invisible and ${a.guests || 0} guest viewers are counted by the site but never named.`));
    }
  }

  // ---------- room chat: repeated-message filter ----------
  let spamBtns = [];
  function ensureChat(full) {
    // the switch is still in the chat composer: skip the scan
    if (!full && spamBtns.length && spamBtns.every(b => b.isConnected)) return;
    const hosts = document.querySelectorAll('.model-chat-controls__chat-settings, .model-chat-controls');
    const seen = new Set();
    for (const host of hosts) {
      // prefer the settings slot; skip the outer container when the slot exists inside it
      if (host.classList.contains('model-chat-controls') && host.querySelector('.model-chat-controls__chat-settings')) continue;
      // the filter is for the public room chat, not the private conversation composer
      if (host.closest('.messenger-chat, .model-chat-private, [class*="private"]')) continue;
      const input = host.querySelector('textarea, input[type="text"], [contenteditable]');
      if (input && /private|privat/i.test(input.getAttribute('placeholder') || '')) continue;
      seen.add(host);
      if (host.querySelector(':scope > .sce-spam')) continue;
      const b = button('sce-btn sce-sm sce-spam', '', () => SCE.setSetting('spamFilter', !SCE.settings.spamFilter),
        'Hide messages that are pasted over and over');
      b.append(el('span', 'sce-led'), el('span', 'sce-spam-label'));
      b.setAttribute('role', 'switch');
      host.append(b);
    }
    spamBtns = [...document.querySelectorAll('.sce-spam')];
    paintChat();
  }
  function paintChat() {
    const on = !!SCE.settings.spamFilter;
    const n = SCE.spamHidden || 0;
    for (const b of spamBtns) {
      b.classList.toggle('sce-on', on);
      b.setAttribute('aria-checked', String(on));
      b.querySelector('.sce-spam-label').textContent = on ? (n ? `Repeats hidden · ${n}` : 'Repeats hidden') : 'Repeats shown';
    }
  }

  // ---------- player: health pill, stats, controls ----------
  let hud = null, hudFor = null, pill, pillDot, pillText, statsBox, speedBtn;

  function buildHud() {
    const V = SCE.video;
    const h = el('div', 'sce-hud');
    pill = button('sce-pill', '', () => { V.expanded = !V.expanded; h.classList.toggle('sce-open', V.expanded); }, 'Stream details');
    pillDot = el('span', 'sce-dot sce-idle');
    pillText = el('span');
    pill.append(pillDot, pillText);
    pill.setAttribute('aria-live', 'polite');

    const tools = el('div', 'sce-tools');
    speedBtn = button('', '1×', () => V.cycleSpeed(), 'Playback speed');
    tools.append(
      button('', 'Go live', () => V.toLive(), 'Jump to the newest moment of the stream'),
      speedBtn,
      button('', 'Pop out', () => V.pip(), 'Picture-in-picture'),
      button('', 'Screenshot', () => V.shot(), 'Save the current frame'),
      button('', 'Adjust', () => h.classList.toggle('sce-adjusting'), 'Brightness, contrast, colour'));

    statsBox = el('div', 'sce-stats');

    const adjust = el('div', 'sce-adjust');
    const f = Object.assign({ b: 100, c: 100, s: 100 }, SCE.settings.videoFilter);
    const sliders = {};
    for (const [key, label] of [['b', 'Brightness'], ['c', 'Contrast'], ['s', 'Colour']]) {
      const row = el('label', '', label);
      const input = el('input');
      input.type = 'range'; input.min = '50'; input.max = '200'; input.step = '5'; input.value = String(f[key]);
      input.addEventListener('input', () => {
        f[key] = Number(input.value);
        SCE.settings.videoFilter = Object.assign({}, f);
        V.applyFilter();
      });
      input.addEventListener('change', () => SCE.setSetting('videoFilter', Object.assign({}, f)));
      sliders[key] = input;
      row.append(input);
      adjust.append(row);
    }
    adjust.append(button('', 'Reset', () => {
      for (const k of ['b', 'c', 's']) { f[k] = 100; sliders[k].value = '100'; }
      SCE.setSetting('videoFilter', { b: 100, c: 100, s: 100 });
    }));

    h.append(pill, tools, statsBox, adjust);
    // keep clicks on our controls from reaching the player underneath
    for (const type of ['mousedown', 'mouseup', 'dblclick', 'pointerdown']) h.addEventListener(type, e => e.stopPropagation());
    return h;
  }

  function hostFor(v) {
    // the nearest positioned ancestor that is about the size of the video
    const vr = v.getBoundingClientRect();
    let p = v.parentElement;
    for (let i = 0; p && i < 4; i++, p = p.parentElement) {
      const pr = p.getBoundingClientRect();
      const similar = Math.abs(pr.width - vr.width) < vr.width * 0.5;
      if (getComputedStyle(p).position !== 'static' && similar) return p;
    }
    // nothing positioned nearby: make the direct parent the anchor
    const parent = v.parentElement;
    if (parent && getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    return parent;
  }

  function paintHud() {
    const V = SCE.video;
    const v = V && V.el, st = V && V.stats;
    if (!v || !st || !SCE.settings.videoHud) {
      if (hud) { hud.remove(); hud = null; hudFor = null; }
      return;
    }
    // the stream details belong with the other things we add to the player,
    // in its own control row; only without one do they sit on the picture
    const row = SCE.player && SCE.player.row && SCE.player.row();
    const host = (row && row.isConnected) ? row : hostFor(v);
    if (!host) return;
    if (!hud || hudFor !== v || hud.parentElement !== host) {
      if (hud) hud.remove();
      hud = buildHud(); hudFor = v;
      hud.classList.toggle('sce-open', V.expanded);
      if (host === row) host.insertBefore(hud, host.firstChild); else host.append(hud);
    }
    pillDot.className = 'sce-dot sce-' + st.tone;
    const res = st.height ? `${st.height}p` : '';
    const drm = SCE.room && SCE.room.drm && SCE.room.drm.on ? SCE.room.drm : null;
    pillText.textContent = [st.state, res, st.fps ? `${st.fps} fps` : '', drm ? '🔒 DRM' : ''].filter(Boolean).join(' · ');
    hud.classList.toggle('sce-alert', st.tone === 'bad' || st.tone === 'warn');
    hud.classList.toggle('sce-drm', !!drm);
    const tip = drm ? `This stream is DRM-protected${drm.keySystem ? ' (' + drm.keySystem + ')' : ''}. The site plays it, but it cannot be recorded, captured or opened in our own VR player.` : 'Stream details';
    if (pill.title !== tip) pill.title = tip;
    speedBtn.textContent = `${st.rate}×`;

    if (V.expanded) {
      const rows = [
        ['Status', st.state],
        ['Resolution', st.width ? `${st.width}×${st.height}` : '–'],
        ['Frame rate', st.fps ? `${st.fps} fps` : '–'],
        ['Dropped frames', st.frames ? `${st.dropped} of ${st.frames}` : '–'],
        ['Buffer ahead', `${st.buffer.toFixed(1)} s`],
        ['Behind live', `${st.behind.toFixed(1)} s`],
        ['Incoming', st.kbps ? `${st.kbps >= 1000 ? (st.kbps / 1000).toFixed(1) + ' Mbit/s' : st.kbps + ' kbit/s'}` : (st.segments ? 'receiving' : '–')],
        ['Last data', st.sinceData < 1.5 ? 'now' : `${st.sinceData.toFixed(0)} s ago`],
        ['Speed', `${st.rate}×`],
      ];
      // Age, when the room gave us one. An exact year if the server has it, the
      // band's range (e.g. 22–29) when it only tags a band, both when it has
      // both. Shown only when there is something real to show.
      if (drm) rows.push(['Protection', 'DRM' + (drm.keySystem ? ` · ${drm.keySystem}` : '') + (drm.via ? ` (${drm.via})` : '')]);
      const a = SCE.room && SCE.room.age;
      if (a && (a.exact || a.lo)) {
        const range = a.lo ? `${a.lo}–${a.hi}` : '';
        const txt = a.exact ? (range ? `${a.exact} (${range})` : `${a.exact}`) : range;
        rows.push(['Age', txt + (a.exact ? '' : ' · band')]);
      }
      statsBox.textContent = '';
      for (const [k, val] of rows) {
        const row = el('div');
        row.append(el('span', '', k), el('span', '', val));
        statsBox.append(row);
      }
    }
  }

  // ---------- header / player balance in dollars ----------
  const AMOUNT_SEL = '.tokens-amount, .player-tokens-button__tokens-amount';
  // `roots` null = the whole document; otherwise only those subtrees
  function pick(roots, sel) {
    if (!roots) return document.querySelectorAll(sel);
    const out = [];
    for (const r of roots) {
      if (r.nodeType !== 1) continue;
      if (r.matches(sel)) out.push(r);
      const inner = r.querySelectorAll(sel);
      for (const n of inner) out.push(n);
    }
    return out;
  }
  function convertBalances(roots) {
    const on = SCE.settings.convertSite;
    if (!on && roots) return; // restoring happens on the full pass
    for (const node of pick(roots, AMOUNT_SEL)) {
      const t = node.firstChild;
      if (node.childNodes.length !== 1 || !t || t.nodeType !== 3) continue; // animated digits: leave alone
      const text = t.nodeValue.trim();
      if (on && /^\d[\d.,\s]*$/.test(text)) {
        const n = Number(text.replace(/[.,\s]/g, ''));
        if (!Number.isFinite(n)) continue;
        node.dataset.sceUsd = String(n);
        node.dataset.sceOrig = t.nodeValue;
        node.title = `${n} tk`;
        t.nodeValue = SCE.fmt.usd(n);
      } else if (!on && node.dataset.sceUsd != null) {
        t.nodeValue = node.dataset.sceOrig || node.dataset.sceUsd;
        delete node.dataset.sceUsd; delete node.dataset.sceOrig;
        node.removeAttribute('title');
      } else if (on && node.dataset.sceUsd != null && text.startsWith('$')) {
        const want = SCE.fmt.usd(Number(node.dataset.sceUsd)); // token value changed in settings
        if (text !== want) t.nodeValue = want;
      }
    }
  }

  // ---------- bare amounts in the site's own panels ----------
  // Toy menu, tip presets, tip-menu prices, private/spy rates and goals show
  // plain numbers with no unit, so the text converter leaves them alone. These
  // places are known to hold token amounts, so they are converted by structure.
  const BARE_SEL = [
    '.interactive-toy__last-tokens-cell', '.interactive-toy td:last-child',
    '.tip-amount__predefined-item-button', '.send-tip-modal-content-predefined-item',
    '.tip-menu-item-price-cell', '.tip-menu-item__original-price',
    '.view-cam-controls__private-btn-price', '.view-cam-controls__private-btn-actual-price',
    '.epic-goal-progress__tokens', '.epic-goal-progress__total', '.king-threshold', '.king-wrapper-tooltip-tokens',
    '.tokens-left', '.pricePerPhoto', '.price', '.tip-menu-item-cell:last-child',
    '.private-modal__price', '.interactive-toy td.tokens', '.PublicMenuAnnouncementMessage__tokens',
  ].join(',');
  // the amount text node: directly in the element, or inside its first short span
  function amountText(node) {
    const direct = [...node.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim());
    if (direct.length === 1) return direct[0];
    if (direct.length) return null;
    const span = [...node.children].find(c => /^(SPAN|B|STRONG)$/.test(c.tagName) && c.childNodes.length === 1 && c.firstChild.nodeType === 3);
    return span ? span.firstChild : null;
  }
  const BARE_RE = /^\s*(\d[\d.,\s]*)\s*(?:(~|-|–)\s*(\d[\d.,\s]*|∞|infinity))?\s*(?:tk|tokens?)?\s*$/i;
  function convertBare(roots) {
    const on = SCE.settings.convertSite;
    if (!on && roots) return; // restoring happens on the full pass
    for (const node of pick(roots, BARE_SEL)) {
      const t = amountText(node);
      if (!t) continue;
      // a "tk/min" label right after the price becomes "/min"
      const unit = node.classList.contains('private-modal__price') && node.nextElementSibling &&
        /^\s*tk\s*\/\s*min\s*$/i.test(node.nextElementSibling.textContent) ? node.nextElementSibling : null;
      if (!on) {
        if (node.dataset.sceBare != null) {
          t.nodeValue = node.dataset.sceBare; delete node.dataset.sceBare; node.removeAttribute('title');
          if (unit && unit.dataset.sceUnit) { unit.textContent = unit.dataset.sceUnit; delete unit.dataset.sceUnit; }
        }
        continue;
      }
      if (unit && !unit.dataset.sceUnit) { unit.dataset.sceUnit = unit.textContent; unit.textContent = '/min'; }
      let orig = t.nodeValue;
      if (node.dataset.sceBare != null) {
        if (!t.nodeValue.includes('$')) delete node.dataset.sceBare; // the site re-rendered the number
        else orig = node.dataset.sceBare; // already converted: recompute in case the rate or share changed
      }
      const m = orig.match(BARE_RE);
      if (!m) continue;
      const a = Number(m[1].replace(/[.,\s]/g, ''));
      if (!Number.isFinite(a) || a === 0 && !m[3]) continue;
      const sh0 = SCE.share(SCE.currentModelId), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
      let out, title = orig.trim() + ' tk';
      if (m[3]) {
        const inf = /∞|infinity/i.test(m[3]);
        const b = inf ? null : Number(m[3].replace(/[.,\s]/g, ''));
        out = `${SCE.fmt.usd(a)} ~ ${inf ? '∞' : SCE.fmt.usd(b)}`;
      } else {
        out = SCE.fmt.withCut(a, SCE.currentModelId);
        if (sh) title += ` · payout ${SCE.fmt.dollars(a)} · ${sh.name || 'she'} keeps ${sh.pct}% = ${SCE.fmt.cut(a, SCE.currentModelId)}`;
      }
      if (node.dataset.sceBare != null && t.nodeValue === out) continue;
      node.dataset.sceBare = orig;
      node.title = title;
      t.nodeValue = out;
    }
  }

  // ---------- app disabler, instantly ----------
  // The API filter stops hidden apps from being delivered when a room loads;
  // for apps already on screen, their panels are hidden by name right away.
  let appStyle;
  function applyAppCss() {
    if (!appStyle) { appStyle = el('style'); appStyle.id = 'sce-apps-css'; document.documentElement.append(appStyle); }
    const s = SCE.settings;
    const names = !s.blockApps ? [] : s.blockAllApps ? null : (s.blockedApps || []).filter(n => /^[\w-]+$/.test(n));
    const sel = names === null
      ? ['.plugin-panel', '.viewcam-widget-panel', '.player-controls-layers__layer--plugin']
      : names.flatMap(n => [`.plugin-panel--${n}`, `.viewcam-widget-panel--${n}`]);
    // The cards the site drops into the chat. Their class names carry a build
    // hash and get renamed, so each one is matched by the component name as
    // well as the older class it used to have.
    const card = (...names) => names.flatMap(n => [`.messages .message:has([class*="${n}"])`, `.messages [class*="${n}"]`]);
    if (s.hideChatAppCards) sel.push(...card('ActionMessage'), '.messages .message.m-bg-action');
    if (s.hideChatToyLines) sel.push(...card('lovense-tip-message', 'LovenseMessage'),
      '.messages .message:has(.toy-message)', '.messages .message:has(.lovense-toy-message-text)');
    if (s.hideChatGoalCards) sel.push(...card('GoalUpdatedMessage'), '.messages .message.m-bg-goal-v2');
    if (s.hideChatMenuAnnounce) sel.push(...card('PublicMenuAnnouncementMessage'));
    if (s.hideChatStreaks) sel.push(...card('TipStreak', 'StreakMessage', 'Achievement', 'LevelUp', 'BattleMessage', 'GameMessage'));
    if (s.hideLotteryBanner) sel.push('.model-chat .lottery', '.lottery.lottery--new');
    // the site's own membership adverts: the sidebar banner, its pulse, and the
    // upsell strips. Class names carry a build hash, so they are matched by prefix.
    // the strips of other models under the player
    if (s.hideRelated) sel.push('[class*="ViewCamModelListSection"]', '[class*="ViewCamMultipleSectionModelList"]',
      '[class*="ViewCamContent__relatedContainer"]', '.view-cam-related, .related-models');
    if (s.hidePromos) {
      sel.push('[class*="GoUltimateBanner__"]', '[class*="SidebarBanners__go-ultimate"]',
        '.SidebarBanners', '[class*="PromoBanner"]', '[class*="UpsellBanner"]',
        '[class*="promo-banner"]', '.sidebar-promo', '[data-testid*="promo-banner"]');
    }
    // the logo the site lays over her picture; its class carries a build hash
    if (s.hideWatermark) sel.push('.watermark', '[class*="Watermark"]');
    appStyle.textContent = sel.length ? `${sel.join(',')}{display:none!important}` : '';
  }

  // ---------- privacy blur ----------
  let realTitle = null, titleTimer = 0;
  function applyBlur() {
    const s = SCE.settings, root = document.documentElement;
    root.classList.toggle('sce-blur', !!s.blur);
    root.classList.toggle('sce-peek', !!s.blur && !!s.blurPeek);
    root.style.setProperty('--sce-blur', `${Number(s.blurAmount) || 24}px`);
    clearInterval(titleTimer);
    if (s.blur) {
      const mask = () => { if (document.title !== 'New Tab') { realTitle = document.title; document.title = 'New Tab'; } };
      mask(); titleTimer = setInterval(mask, 1500);
    } else if (realTitle != null) { document.title = realTitle; realTitle = null; }
  }
  // Hands-free privacy: blur as soon as the window loses focus (someone walks
  // in, you alt-tab), and unblur when it comes back. Alt+B still forces it.
  let autoBlurred = false;
  window.addEventListener('blur', () => {
    if (!SCE.settings.blurOnLeave || SCE.settings.blur) return;
    autoBlurred = true;
    document.documentElement.classList.add('sce-blur', 'sce-peek');
  });
  window.addEventListener('focus', () => {
    if (!autoBlurred) return;
    autoBlurred = false;
    if (!SCE.settings.blur) document.documentElement.classList.remove('sce-blur');
  });

  SCE.privacy = {
    toggle() { return SCE.setSetting('blur', !SCE.settings.blur); },
    // blur everything and silence every player at once
    panic() {
      for (const v of document.querySelectorAll('video, audio')) { try { v.muted = true; v.pause(); } catch (e) {} }
      return SCE.setSetting('blur', true);
    },
  };

  // ---------- keep everything attached ----------
  // The room page mutates constantly (every chat line, every viewer count), so
  // the work this triggers has to stay small:
  //  - mutations inside our own elements are ignored, or each sweep would
  //    trigger the next one;
  //  - a light sweep re-attaches what came loose and converts only the parts of
  //    the page that changed; the whole document is scanned on a slow tick;
  //  - sweeps that find nothing to do back off, up to two seconds apart.
  let timer = 0, lastSweep = 0, quiet = 0, roots = new Set();
  const isOurs = n => {
    let e = n && n.nodeType === 1 ? n : n && n.parentElement;
    for (let i = 0; e && i < 10; i++, e = e.parentElement) {
      if (e.tagName === 'SCE-ROOT') return true;
      const c = e.className;
      if (typeof c === 'string' && c.indexOf('sce-') !== -1) return true;
      const d = e.dataset;
      if (d && (d.sceBare !== undefined || d.sceUsd !== undefined || d.sce !== undefined)) return true;
    }
    return false;
  };
  function sweep(full) {
    timer = 0;
    lastSweep = Date.now();
    const batch = roots.size ? [...roots].filter(n => n.isConnected) : null;
    roots = new Set();
    try {
      I.anchored = ensureHeader();
      ensureFind();
      ensureRec();
      ensureStats();
      ensureIncome();
      ensureRecTab();
      ensureMessenger(full);
      ensureCleaner();
      ensurePrivate();
      // these two walk the message lists, so they run on the slow pass or when
      // something new actually arrived
      if (full || (batch && batch.length) || rowsDirty) { hideMassNodes(); hideEmptyDays(); hideMassRows(); translateSoon(); }
      ensureChat(full);
      ensureAudience();
      if (SCE.player) SCE.player.tick();
      if (full) {
        paintRecBadges();
        paintDrmBadges();
        convertBalances(null);
        convertBare(null);
      } else if (batch && batch.length) {
        // only what changed: the price cells of the site live in panels that
        // open now and then, not in the chat stream
        convertBalances(batch);
        convertBare(batch);
        // a listing that just loaded more cards needs its recorder marks
        const CARD = '[data-testid="model-list-item"], .model-list-item';
        if (batch.some(n => n.matches(CARD) || n.querySelector(CARD))) { paintRecBadges(); paintDrmBadges(); }
      }
    } catch (e) { console.error('[SCE]', e); }
  }
  I.sweepSoon = () => {
    if (timer) return;
    const gap = quiet > 6 ? 2000 : quiet > 2 ? 900 : 400; // back off while nothing is changing
    const wait = Math.max(0, gap - (Date.now() - lastSweep));
    timer = setTimeout(() => sweep(false), wait);
  };
  function onDomMutations(muts) {
    let relevant = false;
    for (const m of muts) {
      if (isOurs(m.target)) continue;
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1 || isOurs(n)) continue;
          relevant = true;
          catchVrNag(n); // the notice has to go before it is seen, not on the next sweep
          if (roots.size < 40) roots.add(n);
        }
        if (!relevant) for (const n of m.removedNodes) if (n.nodeType === 1 && !isOurs(n)) { relevant = true; break; }
      } else relevant = true;
    }
    if (!relevant) return;
    quiet = 0;
    I.sweepSoon();
  }

  I.start = () => {
    const style = el('style');
    style.id = 'sce-inline-css';
    style.textContent = CSS + (SCE.performer ? SCE.performer.CSS + SCE.performer.LIGHT_CSS : '');
    document.documentElement.append(style);
    applyBlur();
    applyAppCss();
    if (SCE.player) SCE.player.start();
    sweep(true);
    // before the site's own handler, so its notice never opens
    document.addEventListener('click', onVrClick, true);
    document.addEventListener('pointerover', onPeekOver, { passive: true });
    document.addEventListener('pointerout', onPeekOut, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) peekStop(); });
    // childList only: text changes are the chat scrolling by, and nothing we
    // attach depends on them (the money converter has its own observer)
    new MutationObserver(onDomMutations).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { quiet++; sweep(true); }, 4000);
    SCE.on('counter', paintHeader);
    SCE.on('counter', paintStats);
    // the site rewrites its own balance text in place, which the sweep no longer watches
    SCE.on('counter', () => convertBalances(null));
    SCE.on('model', paintStats);
    SCE.on('show', paintStats);
    SCE.on('show', () => { ensurePrivate(); paintPrivate(); });
    SCE.on('counter', paintIncome);
    SCE.on('show', () => { if (incomeOpen) { incomeKey = ''; paintIncome(); } });
    SCE.on('room', paintIncome);
    SCE.on('model', ensureIncome);
    SCE.on('settings', paintIncome);
    SCE.on('spam', paintChat);
    SCE.on('media', () => { ensureMessenger(true); paintMessenger(); });
    SCE.on('room', () => { audienceKey = ''; ensureAudience(); });
    SCE.on('streamon', paintRec);
    SCE.on('model', paintRec);
    SCE.on('streamon', () => { paintRecTab(); paintRecBadges(); });
    SCE.on('drmSeen', () => paintDrmBadges());
    SCE.on('model', () => { recKey = ''; paintRecTab(); });
    SCE.on('counter', () => { audienceKey = ''; paintAudience(); });
    SCE.on('video', paintHud);
    SCE.on('settings', () => { applyBlur(); applyAppCss(); paintHeader(); paintStats(); paintChat(); convertBalances(null); convertBare(null); paintHud();
      applyMassCss(); if (SCE.settings.hideMassInThread) { hideMassNodes(); hideEmptyDays(); } else restoreMassNodes();
      if (SCE.settings.translate) translateSoon(); else clearTranslations();
      if (SCE.settings.hideMassMessages) { if (SCE.inbox && SCE.inbox.refreshHidden) SCE.inbox.refreshHidden(); } else { hideRows = new Set(); restoreRows(); } });
  };
})();

})();

// ---------- src/content.js ----------
(() => {
// SC Enhancer — boot. Receives data from the page-world script, feeds the
// modules, and runs the small behaviours: giveaway auto-claim, auto-reload on
// the site's error screen, and token → dollar conversion in the site's own UI.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return; // only the top page, not embedded frames

  SCE.me = null;            // { id, username }
  SCE.currentModelId = null;
  SCE.room = { modelId: null, chatters: {}, muted: {} }; // live info about the room being watched
  SCE.spamHidden = 0;       // repeated chat messages dropped on this page
  SCE.trackedCount = 0;    // telemetry calls answered locally on this page
  SCE.catalog = { apps: {}, exts: {} }; // every room app / extension ever seen, for the disabler list

  SCE.isKnight = () => !!(SCE.me && SCE.room.knights && SCE.room.knights.includes(String(SCE.me.id)));
  SCE.mute = userId => SCE.toPage('mute', { modelId: SCE.room.modelId, userId });
  SCE.unmute = userId => SCE.toPage('unmute', { modelId: SCE.room.modelId, userId });

  async function rememberCatalog(kind, list) {
    const cat = (await SCE.storage.get('catalog')) || { apps: {}, exts: {} };
    let dirty = false;
    for (const it of list) {
      const key = kind === 'apps' ? it.name : it.slug;
      const val = kind === 'apps' ? { title: it.title, category: it.category } : { title: it.name, category: it.type };
      if (!cat[kind][key] || cat[kind][key].title !== val.title) { cat[kind][key] = val; dirty = true; }
    }
    SCE.catalog = cat;
    if (dirty) { await SCE.storage.set('catalog', cat); SCE.emit('catalog'); }
  }

  // Knight: the site asks "are you sure?" before every mute. Press its Mute button
  // for you, except when the popup offers a choice that needs a human.
  let muteAt = 0;
  function skipMuteConfirm() {
    if (!SCE.settings.knightSkipConfirm) return;
    const now = Date.now();
    if (now - muteAt < 300) return; // the popup is not in a hurry; the chat is
    muteAt = now;
    const modal = document.querySelector('.mute-confirmation-modal');
    if (!modal || modal.dataset.sce || modal.classList.contains('mute-confirmation-modal--with-radio')) return;
    const btn = modal.querySelector('.mute-confirmation-controls button');
    if (!btn) return;
    modal.dataset.sce = '1';
    btn.click();
  }

  // ---------- giveaway (lottery) ----------
  const L = (SCE.lottery = {
    cur: null,        // { id, applyEndedAt, claimEndedAt, status, winnerIds }
    entered: null,    // true / false / null (unknown)
    store: {},        // id -> { id, t, entered, enterTried, won, claimTries, claimed }
    rec() {
      const id = L.cur && String(L.cur.id);
      return (id && L.store[id]) || { claimTries: 0 };
    },
    flags: null,      // { isWinner, claimed } from the site's entry record
    won() {
      if (!L.cur || !SCE.me) return false;
      const ids = (L.cur.winnerIds || []).map(String);
      const winner = (L.flags && L.flags.isWinner) || ids.includes(String(SCE.me.id));
      return winner && !L.rec().claimed && !(L.flags && L.flags.claimed);
    },
    view() {
      const history = Object.values(L.store)
        .filter(r => !L.cur || String(r.id) !== String(L.cur.id))
        .sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 10);
      return { cur: L.cur, entered: L.entered, rec: L.rec(), won: L.won(), history };
    },
    poll() { SCE.toPage('lotteryPoll', null); },
    async enter(manual) {
      if (!L.cur) return;
      await L.patch({ enterTried: true });
      SCE.toPage('lotteryEnter', { lotteryId: L.cur.id });
      if (manual) SCE.toast('Entering the giveaway…');
    },
    async claim(manual) {
      if (!L.cur) return;
      const tries = (L.rec().claimTries || 0) + 1;
      await L.patch({ claimTries: tries, won: true });
      SCE.toPage('lotteryClaim', { lotteryId: L.cur.id });
      if (manual) SCE.toast('Claiming the prize…');
    },
    // read-modify-write the record of the current giveaway
    async patch(fields) {
      if (!L.cur) return;
      const id = String(L.cur.id);
      const store = (await SCE.storage.get('lottery')) || {};
      store[id] = Object.assign({ id, t: Date.now(), claimTries: 0 }, store[id], fields);
      const ids = Object.keys(store).sort((a, b) => Number(b) - Number(a));
      for (const old of ids.slice(20)) delete store[old];
      L.store = store;
      await SCE.storage.set('lottery', store);
      SCE.emit('lottery');
    },
  });

  let deciding = false;
  async function decide() {
    if (deciding || !L.cur || !SCE.me) return;
    deciding = true;
    try {
      // work from the stored record so two open tabs don't both act
      L.store = (await SCE.storage.get('lottery')) || L.store;
      const rec = L.rec();
      const now = Date.now();
      const s = SCE.settings;
      if (L.won() && now < Date.parse(L.cur.claimEndedAt)) {
        if (!rec.won) await L.patch({ won: true });
        if (s.lotteryAutoClaim && (rec.claimTries || 0) < 3) {
          SCE.toast('You won the giveaway. Claiming the prize…', 'good');
          await L.claim(false);
        }
      } else if (s.lotteryAutoEnter && L.entered === false && !rec.enterTried &&
                 now < Date.parse(L.cur.applyEndedAt)) {
        SCE.toast(`Entering giveaway #${L.cur.id} for you…`);
        await L.enter(false);
      }
    } finally { deciding = false; }
  }

  let drawTimer = 0;
  function onLottery(data) {
    const changedId = !L.cur || String(L.cur.id) !== String(data.id);
    if (changedId) { L.entered = null; L.flags = null; }
    L.cur = {
      id: data.id, applyEndedAt: data.applyEndedAt, claimEndedAt: data.claimEndedAt,
      status: data.status, winnerIds: data.winnerIds || [],
    };
    // look again right after the draw, when winners appear
    clearTimeout(drawTimer);
    const untilDraw = Date.parse(data.applyEndedAt) - Date.now();
    if (untilDraw > 0 && untilDraw < 6 * 3600e3) {
      drawTimer = setTimeout(() => { L.poll(); setTimeout(L.poll, 20000); }, untilDraw + 4000);
    }
    SCE.emit('lottery');
    decide();
  }

  function onLotteryResult(r) {
    if (r.action === 'claim') {
      if (r.ok) {
        L.patch({ claimed: true, won: true });
        SCE.toast('Giveaway prize claimed.', 'good');
      } else {
        SCE.toast(`Could not claim the giveaway prize (${r.error || r.status}). Open the Giveaway tab to retry.`, 'bad');
      }
    } else if (r.action === 'enter') {
      if (r.ok) {
        L.entered = true; L.flags = { isWinner: !!r.isWinner, claimed: !!r.claimed };
        L.patch({ entered: true }); SCE.toast('You are in the giveaway.', 'good');
        if (r.isWinner) decide();
      }
      else SCE.toast(`Could not enter the giveaway (${r.error || r.status}).`, 'bad');
    }
    SCE.emit('lottery');
  }

  // ---------- inbox: the bulk advertising models send to everyone ----------
  // The site marks those `massMessage`; anything written to you personally is a
  // `privateMessage`. Clearing them must never clear a real one, so the whole
  // inbox is only marked read when nothing else is unread; otherwise each bulk
  // conversation is read on its own, if the site allows that (learned once).
  const IN = (SCE.inbox = { items: [], at: 0, note: '', busy: false, cleared: 0 });
  const tabId = Math.random().toString(36).slice(2, 10);
  SCE.notifTypes = []; // every notification type seen, so the settings can list them
  SCE.genders = [];    // every model type the site has shown, for the blacklist
  SCE.streams = {};    // username → live playlist, as the site's own cards carry it
  // Models whose stream we have seen play under DRM (lower-cased usernames).
  // The site's listings carry no DRM flag, so a card is marked only once we
  // have actually watched that model's stream come in protected.
  SCE.drmSeen = new Set();
  SCE.storage.get('drmSeen').then(list => {
    for (const n of Array.isArray(list) ? list : []) SCE.drmSeen.add(String(n).toLowerCase());
    if (SCE.drmSeen.size) SCE.emit('drmSeen');
  });
  let drmSaveTimer = null;
  SCE.filterLog = [];  // the last lists we filtered, newest first
  let perConvRead = null, clearing = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const unreadSplit = items => ({
    mass: items.filter(i => i.mass && i.unread > 0),
    other: items.filter(i => !i.mass && i.unread > 0),
  });

  const inboxWaiting = new Map();
  function inboxCmd(type, data, action, key) {
    return new Promise(resolve => {
      const id = action + '|' + (key || '');
      inboxWaiting.set(id, resolve);
      SCE.toPage(type, data);
      setTimeout(() => { if (inboxWaiting.delete(id)) resolve({ ok: false, error: 'no answer' }); }, 15000);
    });
  }
  function onInboxResult(r) {
    const id = r.action + '|' + (r.peerId || '');
    const fn = inboxWaiting.get(id);
    if (fn) { inboxWaiting.delete(id); fn(r); }
  }

  async function clearMass(manual) {
    if (clearing) return;
    clearing = true; IN.busy = true; IN.note = 'Looking through the inbox…'; SCE.emit('inbox');
    try {
      const scan = await inboxCmd('inboxScan', { max: 200 }, 'scan');
      if (!scan.ok) { IN.note = `Could not read the inbox (${scan.error || scan.status})`; return; }
      IN.items = scan.items; IN.at = Date.now();
      const { mass, other } = unreadSplit(scan.items);
      if (!mass.length) { IN.note = 'Nothing bulk is unread.'; return; }
      if (!other.length) {
        const m = await inboxCmd('inboxMarkAll', null, 'markAll');
        if (m.ok) { IN.cleared += mass.length; IN.note = `${mass.length} bulk message${mass.length > 1 ? 's' : ''} marked read.`; }
        else IN.note = `Could not mark them read (${m.error || m.status}).`;
      } else if (perConvRead === false) {
        IN.note = `${mass.length} bulk unread, but ${other.length} real message${other.length > 1 ? 's are' : ' is'} unread too. The site only lets the whole inbox be marked at once, so these stay until you have read the real ones.`;
      } else {
        for (const c of mass) { await inboxCmd('inboxOpen', { peerId: c.peerId }, 'open', c.peerId); await sleep(120); }
        const after = await inboxCmd('inboxScan', { max: 200 }, 'scan');
        if (after.ok) { IN.items = after.items; IN.at = Date.now(); }
        const left = after.ok ? unreadSplit(after.items).mass.length : mass.length;
        const went = mass.length - left;
        // first run tells us whether reading one conversation at a time works here
        if (perConvRead === null) { perConvRead = went > 0; await SCE.storage.set('inboxPerConv', perConvRead); }
        if (went > 0) { IN.cleared += went; IN.note = `${went} bulk message${went > 1 ? 's' : ''} marked read.`; }
        else IN.note = `${mass.length} bulk unread, but ${other.length} real message${other.length > 1 ? 's are' : ' is'} unread too, and the site will not mark one conversation on its own. They stay for now.`;
      }
      if (manual) SCE.toast(IN.note, IN.cleared ? 'good' : '');
    } finally { clearing = false; IN.busy = false; SCE.emit('inbox'); }
  }
  // Which bulk conversations have never held a word either way. Checked once
  // per model, from the conversation's own history, and remembered.
  let verdicts = {}, names = {}, statuses = {}, friends = {}, nameSaveTimer = 0;
  SCE.inbox.isFriend = peerId => !!friends[peerId];
  SCE.inbox.nameOf = peerId => names[peerId] || SCE.modelNames[peerId] || '';
  SCE.inbox.statusOf = peerId => statuses[peerId] || null;
  // one call covers the whole list
  SCE.inbox.loadStatus = async () => {
    const ids = IN.items.map(i => i.peerId);
    for (let i = 0; i < ids.length; i += 180) {
      const r = await inboxCmd('inboxStatus', { ids: ids.slice(i, i + 180) }, 'status');
      if (r.ok && r.items) Object.assign(statuses, r.items);
    }
    SCE.emit('inbox');
  };
  // names come from each conversation's own history, a few at a time
  let naming = false;
  SCE.inbox.loadNames = async (peerIds) => {
    if (naming) return;
    naming = true;
    try {
      const todo = (peerIds || IN.items.map(i => i.peerId)).filter(id => !SCE.inbox.nameOf(id)).slice(0, 40);
      for (const id of todo) {
        const r = await inboxCmd('inboxHistory', { peerId: id }, 'history', id);
        if (r.ok) {
          if (r.name) names[id] = r.name;
          if (!verdicts[id]) verdicts[id] = r.talk ? 'talk' : 'ads';
          else if (r.talk) verdicts[id] = 'talk';
        } else if (r.status === 404) names[id] = names[id] || '(account gone)';
        SCE.emit('inbox');
        await sleep(140);
      }
      await SCE.storage.set('inboxNames', names);
      await SCE.storage.set('inboxVerdicts', verdicts);
    } finally { naming = false; SCE.emit('inbox'); }
  };
  let firstLook = true;
  function pushAdsOnly() {
    SCE.toPage('inboxAdsOnly', { ids: Object.keys(verdicts).filter(k => verdicts[k] === 'ads') });
    pushHideRows();
  }
  // The site draws its list once; a verdict that arrives afterwards would only
  // show on the next load, so the rows already on screen are named here and
  // taken off by the page side.
  function pushHideRows() {
    if (!SCE.settings.hideMassMessages) { SCE.inline && SCE.inline.setHiddenRows && SCE.inline.setHiddenRows([]); return; }
    const onlyTalk = SCE.settings.hideMassOnlyTalk;
    const out = [];
    for (const i of IN.items) {
      if (!i.mass) continue;
      if (onlyTalk && verdicts[i.peerId] !== 'ads') continue;
      const name = SCE.inbox.nameOf(i.peerId);
      if (name && name !== '(account gone)') out.push(name);
    }
    if (SCE.inline && SCE.inline.setHiddenRows) SCE.inline.setHiddenRows(out);
  }
  SCE.inbox.refreshHidden = pushHideRows;
  async function classify(items, all) {
    const todo = items.filter(i => i.mass && !verdicts[i.peerId]).slice(0, all ? 60 : 20);
    if (!todo.length) return 0;
    let n = 0;
    for (const c of todo) {
      const r = await inboxCmd('inboxHistory', { peerId: c.peerId }, 'history', c.peerId);
      if (!r.ok) continue;
      verdicts[c.peerId] = r.talk ? 'talk' : 'ads';
      if (r.name) { names[c.peerId] = r.name; SCE.modelNames[c.peerId] = SCE.modelNames[c.peerId] || r.name; }
      n++;
      await sleep(150);
    }
    if (n) { await SCE.storage.set('inboxVerdicts', verdicts); await SCE.storage.set('inboxNames', names); pushAdsOnly(); SCE.emit('inbox'); }
    return n;
  }
  SCE.inbox.classify = async (max) => {
    IN.busy = true; IN.note = 'Reading the bulk conversations…'; SCE.emit('inbox');
    try {
      const scan = await inboxCmd('inboxScan', { max: max || 200 }, 'scan');
      if (scan.ok) { IN.items = scan.items; IN.at = Date.now(); }
      const n = await classify(IN.items, true);
      const ads = IN.items.filter(i => verdicts[i.peerId] === 'ads').length;
      IN.note = `${n} checked · ${ads} conversation${ads === 1 ? '' : 's'} hold nothing but adverts.`;
    } finally { IN.busy = false; SCE.emit('inbox'); }
  };
  SCE.inbox.verdict = peerId => verdicts[peerId] || '';

  // ---------- removing conversations ----------
  // Never on its own: the panel lists what would go and asks first.
  SCE.inbox.purge = async peerIds => {
    const ids = [...new Set((peerIds || []).map(String))].filter(id => /^\d+$/.test(id));
    if (!ids.length) return { ok: false, done: 0, note: 'Nothing chosen.' };
    IN.busy = true; IN.note = `Removing ${ids.length}…`; SCE.emit('inbox');
    let done = 0, failed = 0, stopped = '';
    try {
      for (const id of ids) {
        const r = await inboxCmd('inboxDelete', { peerId: id }, 'delete', id);
        if (r.ok) done++;
        else {
          failed++;
          // the first one tells us whether the site allows this at all
          if (done === 0) { stopped = `The site refused (${r.error || r.status}). Nothing else was touched.`; break; }
        }
        await sleep(200);
      }
      const after = await inboxCmd('inboxScan', { max: 200 }, 'scan');
      if (after.ok) { IN.items = after.items; IN.at = Date.now(); }
      IN.note = stopped || `${done} conversation${done === 1 ? '' : 's'} removed${failed ? `, ${failed} refused` : ''}.`;
      SCE.toast(IN.note, done ? 'good' : 'bad');
      return { ok: done > 0, done, note: IN.note };
    } finally { IN.busy = false; SCE.emit('inbox'); }
  };

  SCE.inbox.clearMass = clearMass;
  SCE.inbox.rescan = async () => {
    const scan = await inboxCmd('inboxScan', { max: 200 }, 'scan');
    if (scan.ok) { IN.items = scan.items; IN.at = Date.now(); SCE.emit('inbox'); }
    return scan;
  };

  // auto: when the site's own inbox list shows unread bulk messages
  let autoAt = 0;
  function maybeAutoClear() {
    if (!SCE.settings.markMassRead || clearing) return;
    if (Date.now() - autoAt < 60000) return;
    const { mass } = unreadSplit(IN.items);
    if (!mass.length) return;
    autoAt = Date.now();
    clearMass(false);
  }

  // ---------- someone actually wrote to you ----------
  // Bulk advertising never raises one of these; a line written to you does, and
  // so does a model inviting you as a friend or making you a knight.
  const openPeer = (peerId, name) => {
    const who = name || SCE.inbox.nameOf(peerId);
    if (who) { SCE.toPage('openUrl', null); window.open(`${location.origin}/${encodeURIComponent(who)}`, '_blank', 'noopener'); return; }
    // no name yet: the messages panel is the next best place
    const btn = document.querySelector('[href*="/messages"], [class*="essenger"] [class*="rigger"], .header-messages');
    if (btn) btn.click();
  };
  let lastDm = 0;
  function onDirectMessage(d) {
    if (!SCE.settings.dmAlerts || !d) return;
    if (SCE.media.state.peerId && String(SCE.media.state.peerId) === String(d.peerId)) return; // already looking at it
    const now = Date.now();
    if (now - lastDm < 1200) return; // a burst is one toast
    lastDm = now;
    if (d.name) SCE.modelNames[d.peerId] = SCE.modelNames[d.peerId] || d.name;
    const who = d.name || SCE.inbox.nameOf(d.peerId) || 'Someone';
    const what = d.type === 'photo' ? 'sent a photo' : d.type === 'video' ? 'sent a video' : (d.body || 'wrote to you');
    const t = SCE.toast(`${who}: ${what}`, 'good');
    if (t) { t.style.cursor = 'pointer'; t.title = 'Open the conversation'; t.addEventListener('click', () => openPeer(d.peerId, d.name)); }
  }
  const NOTIF_PEOPLE = /friend|knight|fan|follow|subscri/i;
  function onPeopleNotification(d) {
    if (!SCE.settings.dmAlerts || !d || !NOTIF_PEOPLE.test(d.type || '')) return;
    const who = d.name || SCE.inbox.nameOf(d.userId) || 'Someone';
    const kind = /knight/i.test(d.type) ? 'made you a knight'
      : /friend/i.test(d.type) ? 'wants to be friends'
      : /fan|subscri/i.test(d.type) ? 'joined your fan club'
      : 'followed you';
    const t = SCE.toast(`${who} ${kind}`, 'good');
    if (t && (d.name || d.userId)) { t.style.cursor = 'pointer'; t.title = 'Open her page'; t.addEventListener('click', () => openPeer(d.userId, d.name)); }
  }

  // ---------- private / exclusive / spy shows ----------
  // Three signals, any of them starts or ends the show for the counter:
  // the site's pushes (privateStartedV2@model#me, privateEndedV3@model,
  // spyChanged@model#me), the cam API (privateMode + isOwnShow), and the room
  // button's per-minute price gives the rate for the live estimate.
  const showType = (flat, fallback) => {
    const s = Object.entries(flat).map(([k, v]) => /type|mode|kind/i.test(k) && typeof v === 'string' ? v.toLowerCase() : '').join(' ');
    if (Object.entries(flat).some(([k, v]) => /exclusive/i.test(k) && v === true) || /exclusive/.test(s)) return 'exclusive';
    if (/p2p|cam2cam|c2c/.test(s)) return 'p2p';
    if (/spy/.test(s)) return 'spy';
    if (/group|ticket/.test(s)) return 'group';
    return fallback;
  };
  const showRate = flat => { for (const [k, v] of Object.entries(flat)) if (/rate|price|perminute|cost/i.test(k) && typeof v === 'number' && v > 0 && v < 1000) return v; return 0; };
  function onShowPush(channel, flat) {
    const m = /^([a-zA-Z0-9]+)@(\d+)(?:#(\d+))?/.exec(channel);
    if (!m) return;
    const [, name, modelId, userId] = m;
    const mine = !userId || (SCE.me && String(userId) === String(SCE.me.id));
    if (/^privateStarted/.test(name)) {
      const type = showType(flat, 'private');
      if (userId && mine) {
        SCE.count.showStart(modelId, type, showRate(flat) || roomRate(type));
        SCE.count.awayEnd(modelId); // it is with me, not with someone else
      } else if (!userId) {
        // privateStartedV3@model: the room-wide notice. Hers with someone else, unless I am the one in it
        const mineNow = SCE.counter.show && String(SCE.counter.show.modelId) === String(modelId);
        if (!mineNow) SCE.count.awayStart(modelId, type, showRate(flat) || roomRate(type));
      }
    } else if (/^privateEnded|^showEnded/.test(name)) {
      SCE.count.showEnd(modelId);
      SCE.count.awayEnd(modelId);
    } else if (/^spyChanged/.test(name) && mine) {
      const on = Object.entries(flat).some(([k, v]) => /spy|active|started|isOn|enabled/i.test(k) && v === true)
        || Object.values(flat).some(v => typeof v === 'string' && /^(started|active|on)$/i.test(v));
      const off = Object.values(flat).some(v => typeof v === 'string' && /^(stopped|ended|finished|off)$/i.test(v))
        || Object.entries(flat).some(([k, v]) => /spy|active|isOn|enabled/i.test(k) && v === false);
      if (on && !off) SCE.count.showStart(modelId, 'spy', showRate(flat) || roomRate('spy'));
      else if (off) SCE.count.showEnd(modelId);
    }
  }
  function onCamShow(modelId, show) {
    const cur = SCE.counter.show;
    const rec = show.rec;
    const running = rec && rec.createdAt && !rec.endedAt;
    const type = showType({ mode: show.mode || (rec && rec.mode) || '', type: rec && rec.type }, 'private');
    if (show.mode && show.own) { SCE.count.showStart(modelId, type, roomRate(show.mode)); SCE.count.awayEnd(modelId); }
    else if (running && show.own) { SCE.count.showStart(modelId, type, roomRate(rec.mode)); SCE.count.awayEnd(modelId); }
    else if ((running || show.mode) && !show.own && !/group|ticket/.test(type)) SCE.count.awayStart(modelId, type, roomRate(rec ? rec.mode : show.mode)); // hers with someone else
    else if (!show.mode && !running) {
      if (cur && String(cur.modelId) === String(modelId) && cur.type !== 'spy') SCE.count.showEnd(modelId);
      SCE.count.awayEnd(modelId);
    }
  }
  // per-minute price from the room (cam rates / private button), tokens
  function roomRate(kind) {
    const r = (SCE.room && SCE.room.rates) || {};
    if (/spy/.test(kind) && r.spyRate) return r.spyRate;
    if (/p2p|cam2cam/.test(kind) && r.p2pRate) return r.p2pRate;
    if (/group|ticket/.test(kind) && (r.groupRate || r.ticketRate)) return r.groupRate || r.ticketRate;
    if (r.privateRate) return r.privateRate;
    const btn = document.querySelector('.view-cam-controls__private-btn-price [title$=" tk"], .view-cam-controls__private-btn-price');
    const n = btn && parseInt((btn.getAttribute('title') || btn.dataset.sceBare || btn.textContent).replace(/[^\d]/g, ''), 10);
    return n > 0 ? n : 0;
  }
  // tick once a second while a show runs (mine, or hers with someone else), so
  // the strip / HUD count the minutes live; spies' payments accrue meanwhile
  let spyAccrued = 0;
  setInterval(() => {
    const id = SCE.currentModelId;
    const m = id && SCE.counter.models[id];
    if (m && m.away) {
      const spies = (SCE.room && SCE.room.audience && SCE.room.audience.spies) || 0;
      const rate = roomRate('spy');
      if (spies > 0 && rate > 0) spyAccrued += spies * rate / 60;
      if (spyAccrued >= 1) { SCE.count.awaySpy(id, Math.floor(spyAccrued)); spyAccrued -= Math.floor(spyAccrued); }
    }
    if (SCE.counter.show || (m && m.away)) SCE.emit('show');
  }, 1000);

  // ---------- messages from the page-world script ----------
  function handle(type, data) {
    switch (type) {
      case 'me':
        SCE.me = { id: String(data.id), username: data.username || (SCE.me && SCE.me.username) || '',
          locale: data.locale || (SCE.me && SCE.me.locale) || '' };
        if (typeof data.tokens === 'number') SCE.count.balance(data.tokens, SCE.me);
        decide();
        goEnglish();
        break;
      case 'localeResult':
        localePending = false;
        if (data.ok) { SCE.me.locale = data.locale; moveToEnglish(); }
        else SCE.toast(`Could not switch the account language (${data.error || data.status}).`, 'bad');
        break;
      case 'balance':
        SCE.count.balance(data.tokens);
        break;
      case 'tipSent':
        SCE.count.tipSent(data.amount, data.modelId);
        break;
      case 'tips':
        SCE.count.roomTips(data, SCE.me && SCE.me.id);
        break;
      case 'model':
        SCE.currentModelId = String(data.id);
        if (SCE.room.modelId !== SCE.currentModelId) SCE.room = { modelId: SCE.currentModelId, chatters: {}, muted: {} };
        if (data.username) { SCE.modelNames[data.id] = data.username; SCE.count.modelName(String(data.id), data.username); }
        SCE.emit('model');
        break;
      case 'conversation':
        SCE.media.onConversation(data);
        break;
      case 'room': {
        const id = String(data.modelId);
        if (SCE.room.modelId !== id) {
          // first payload of another room (it can arrive before the room's main data)
          SCE.room = { modelId: id, chatters: {}, muted: {} };
        }
        Object.assign(SCE.room, data, { modelId: id });
        if (data.show) onCamShow(id, data.show);
        SCE.emit('room');
        break;
      }
      case 'chatters':
        for (const c of data) {
          if (c.modelId !== SCE.room.modelId) continue;
          SCE.room.chatters[c.id] = { id: c.id, username: c.username, at: Date.parse(c.at) || Date.now() };
        }
        SCE.emit('room');
        break;
      case 'modResult': {
        const who = (SCE.room.chatters[data.userId] || {}).username || data.userId;
        if (data.ok) {
          if (data.action === 'mute') SCE.room.muted[data.userId] = true; else delete SCE.room.muted[data.userId];
          SCE.toast(data.action === 'mute' ? `${who} muted` : `${who} unmuted`, 'good');
        } else {
          SCE.toast(`Could not ${data.action} ${who} (${data.error || data.status})`, 'bad');
        }
        SCE.emit('room');
        break;
      }
      case 'appsSeen':
      case 'extsSeen':
        rememberCatalog(type === 'appsSeen' ? 'apps' : 'exts', data);
        break;
      case 'spam':
        SCE.spamHidden += data.n;
        SCE.emit('spam');
        break;
      case 'tracked':
        SCE.trackedCount += data.n;
        SCE.emit('tracked');
        break;
      case 'showPush':
        onShowPush(data.channel, data.data || {});
        break;
      case 'inbox': // the site loaded its conversation list; we see it for free
        IN.items = data.items || [];
        IN.at = Date.now();
        SCE.emit('inbox');
        maybeAutoClear();
        if (SCE.settings.hideMassMessages && SCE.settings.hideMassOnlyTalk) classify(IN.items, firstLook);
        firstLook = false;
        pushHideRows();
        break;
      case 'names': // id → username, picked up from whatever the site loaded
        for (const n of data || []) {
          if (!n || !n.id || !n.name) continue;
          if (n.gone) names[n.id] = '(account gone)';
          else { names[n.id] = n.name; SCE.modelNames[n.id] = SCE.modelNames[n.id] || n.name; }
        }
        clearTimeout(nameSaveTimer);
        nameSaveTimer = setTimeout(() => SCE.storage.set('inboxNames', names), 4000);
        break;
      case 'filterLog': // what each list had taken out of it, for the panel to show
        SCE.filterLog.unshift(data);
        if (SCE.filterLog.length > 24) SCE.filterLog.length = 24;
        SCE.emit('filterLog');
        break;
      case 'drmSeen': { // her stream came in under DRM: remember it for her cards
        const n = String((data && data.username) || '').toLowerCase();
        if (!n || SCE.drmSeen.has(n)) break;
        SCE.drmSeen.add(n);
        clearTimeout(drmSaveTimer);
        drmSaveTimer = setTimeout(() => SCE.storage.set('drmSeen', [...SCE.drmSeen].slice(-2000)), 2000);
        SCE.emit('drmSeen');
        break;
      }
      case 'streams': // username → the live stream behind her card, for the hover peek
        for (const s of data || []) {
          if (!s || !s.name || !s.hls) continue;
          SCE.streams[s.name] = s.hls;
        }
        break;
      case 'friends':
        for (const f of data || []) if (f && f.id) friends[f.id] = f.status || 'friend';
        SCE.storage.set('friends', friends);
        SCE.toPage('friendIds', { ids: Object.keys(friends) });
        SCE.emit('inbox');
        break;
      case 'genders':
        for (const g of data || []) if (!SCE.genders.includes(g)) SCE.genders.push(g);
        SCE.storage.set('genders', SCE.genders);
        SCE.emit('catalog');
        break;
      case 'notifTypes':
        for (const t of data || []) if (!SCE.notifTypes.includes(t)) SCE.notifTypes.push(t);
        SCE.storage.set('notifTypes', SCE.notifTypes);
        SCE.emit('catalog');
        break;
      case 'notifsRead': // this tab cleared the bell: tell the others
        SCE.storage.set('notifsReadAt', { at: Date.now(), from: tabId, count: 0 });
        break;
      case 'inboxResult':
        onInboxResult(data);
        break;
      case 'massMsgs': // ids of the adverts drawn in a conversation
        if (SCE.inline && SCE.inline.noteMassMessages) SCE.inline.noteMassMessages(data);
        break;
      case 'dm':
        onDirectMessage(data);
        break;
      case 'notif':
        onPeopleNotification(data);
        break;
      case 'lottery':
        onLottery(data);
        break;
      case 'lotteryEntry':
        if (L.cur && String(L.cur.id) === String(data.lotteryId)) {
          L.entered = data.entered;
          L.flags = { isWinner: !!data.isWinner, claimed: !!data.claimed };
          const rec = L.rec();
          const patch = {};
          if (data.entered && !rec.entered) patch.entered = true;
          if (data.isWinner && !rec.won) patch.won = true;
          if (data.claimed && !rec.claimed) patch.claimed = true;
          if (Object.keys(patch).length) L.patch(patch);
          SCE.emit('lottery');
          decide();
        }
        break;
      case 'lotteryChanged':
        L.poll();
        break;
      case 'lotteryResult':
        onLotteryResult(data);
        break;
    }
  }

  let ready = false;
  const backlog = [];
  window.addEventListener('message', ev => {
    if (ev.source !== window || !ev.data || ev.data.__sce !== 'page') return;
    if (!ready) { backlog.push(ev.data); return; }
    try { handle(ev.data.type, ev.data.data); } catch (e) { console.error('[SCE]', e); }
  });

  // ---------- auto-reload on the site's error screen ----------
  function checkCrash() {
    if (!SCE.settings.autoReload) return;
    // the crash screen replaces the whole page, so the room is gone when it shows
    const root = document.getElementById('body');
    if (!root || root.querySelector('.model-chat-nav, .view-cam-page')) return;
    const err = root.querySelector(':scope > div > div > div.text-error > span');
    const btn = root.querySelector(':scope > div > div > button');
    if (!err || !btn) return;
    // only ever press a button that says "reload" (English and Italian labels the site ships)
    if (!/^\s*(reload( page)?|ricarica( la pagina)?)\s*$/i.test(btn.textContent || '')) return;
    // never loop: at most 4 automatic reloads per 5 minutes in this tab
    let hist = [];
    try { hist = JSON.parse(sessionStorage.getItem('sce:reloads')) || []; } catch (e) {}
    const now = Date.now();
    hist = hist.filter(t => now - t < 300000);
    if (hist.length >= 4 || (hist.length && now - hist[hist.length - 1] < 5000)) return;
    hist.push(now);
    try { sessionStorage.setItem('sce:reloads', JSON.stringify(hist)); } catch (e) {}
    btn.click();
  }

  // ---------- token → dollar conversion in the site's own pages ----------
  // Rewrites short text like "15 tk" / "200 tokens" to its dollar value. Only
  // text that names the unit is touched; bare numbers are left alone.
  const TOKEN_RE = /(\d{1,3}(?:[.,\s]\d{3})+|\d+)\s?(?:tk|tokens?|gettoni|gettone)\b/gi;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'NOSCRIPT', 'CODE']);

  function convertNode(node) {
    const text = node.nodeValue;
    if (!text || text.length > 90 || !/\d/.test(text)) return;
    const p = node.parentElement;
    if (!p || SKIP.has(p.tagName) || p.isContentEditable) return;
    TOKEN_RE.lastIndex = 0;
    if (!TOKEN_RE.test(text)) return;
    TOKEN_RE.lastIndex = 0;
    const out = text.replace(TOKEN_RE, (m, num) => {
      const n = Number(num.replace(/[.,\s]/g, ''));
      return Number.isFinite(n) ? SCE.fmt.usd(n) : m;
    });
    if (out !== text) {
      if (!p.title) p.title = text.trim();
      node.nodeValue = out;
      converted.push({ node, from: text, to: out });
      if (converted.length > 3000) converted.splice(0, 1000);
    }
  }
  // remembered so switching the option off (or changing the token value) takes effect at once
  const converted = [];
  function restoreConverted() {
    for (const c of converted.splice(0)) {
      if (c.node.isConnected && c.node.nodeValue === c.to) c.node.nodeValue = c.from;
    }
  }
  function convertTree(rootNode) {
    if (!SCE.settings.convertSite) return;
    if (rootNode.nodeType === 3) return convertNode(rootNode);
    if (rootNode.nodeType !== 1 || rootNode.tagName === 'SCE-ROOT') return;
    const w = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) convertNode(n);
  }

  let pending = new Set(), pendingTimer = 0;
  function onMutations(muts) {
    checkCrashSoon();
    skipMuteConfirm();
    if (!SCE.settings.convertSite) return;
    for (const m of muts) {
      if (m.type === 'characterData') pending.add(m.target);
      else for (const n of m.addedNodes) pending.add(n);
    }
    if (!pendingTimer) pendingTimer = setTimeout(() => {
      pendingTimer = 0;
      const batch = pending; pending = new Set();
      for (const n of batch) if (n.isConnected) convertTree(n);
    }, 120);
  }
  let crashTimer = 0;
  function checkCrashSoon() {
    if (!crashTimer) crashTimer = setTimeout(() => { crashTimer = 0; checkCrash(); }, 500);
  }

  // ---------- English site ----------
  // Language versions live on subdomains (ita., es., de. …) and stripchat.com
  // redirects back to them while the account locale is not English. So the
  // account locale is switched first (the site's own language-menu call), then
  // the page moves to stripchat.com. Returns true when a move was started.
  let localePending = false;
  function onLanguageSubdomain() {
    const m = location.hostname.match(/^([a-z]{2,3})\.stripchat\.com$/i);
    return !!m && m[1].toLowerCase() !== 'www';
  }
  function moveToEnglish() {
    let last = 0;
    try { last = Number(sessionStorage.getItem('sce:en')) || 0; } catch (e) {}
    if (Date.now() - last < 30000) return false; // the site sent us back once already; don't bounce
    try { sessionStorage.setItem('sce:en', String(Date.now())); } catch (e) { return false; }
    location.replace('https://stripchat.com' + location.pathname + location.search + location.hash);
    return true;
  }
  function goEnglish() {
    if (!SCE.settings.forceEnglish || !onLanguageSubdomain() || localePending) return false;
    if (!SCE.me) return false;                       // wait for the account data
    if (SCE.me.locale && SCE.me.locale !== 'en') {   // change the account language first
      localePending = true;
      SCE.toPage('setLocale', { locale: 'en' });
      return false;
    }
    return moveToEnglish();
  }

  // ---------- spending alert ----------
  let budgetWarned = false;
  SCE.overBudget = () => {
    const cap = Number(SCE.settings.budgetUsd) || 0;
    const c = SCE.counter;
    return cap > 0 && (c.spentTips + c.spentOther) * (Number(SCE.settings.tokenUsd) || 0.05) >= cap;
  };
  function checkBudget() {
    const over = SCE.overBudget();
    if (over && !budgetWarned) {
      SCE.toast(`Spending alert: you passed $${Number(SCE.settings.budgetUsd)} since the counter started.`, 'bad');
    }
    budgetWarned = over;
  }

  const appsKey = () => {
    const s = SCE.settings;
    return JSON.stringify([s.blockApps, s.blockAllApps, s.blockedApps, s.blockAllExtensions, s.blockedExtensions]);
  };

  // ---------- favorites going live ----------
  // Polls the site's favorites listing and says when one of them comes online.
  let favOnline = null; // Set of ids seen online last time (null = first poll)
  async function pollFavorites() {
    if (!SCE.settings.favAlerts || !SCE.me || document.hidden && favOnline) return;
    try {
      const q = new URLSearchParams({ limit: 60, offset: 0, primaryTag: 'girls', sortBy: 'favoriteStripRanking', removeShows: 'false', userRole: 'user' });
      const res = await fetch(`/api/front/models?${q}`, { credentials: 'include', headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const d = await res.json();
      const now = new Set();
      const fresh = [];
      for (const m of d.models || []) {
        if (!m || !m.isInFavorites || !m.isLive) continue;
        now.add(m.id);
        if (favOnline && !favOnline.has(m.id)) fresh.push(m);
      }
      if (favOnline && fresh.length) {
        for (const m of fresh.slice(0, 3)) {
          const t = SCE.toast(`${m.username} just went live`, 'good');
          if (t) { t.style.cursor = 'pointer'; t.title = 'Open the room'; t.addEventListener('click', () => { location.href = '/' + encodeURIComponent(m.username); }); }
        }
        if (fresh.length > 3) SCE.toast(`${fresh.length - 3} more favorites went live`, 'good');
      }
      favOnline = now;
    } catch (e) {}
  }

  // ---------- boot ----------
  function whenBody(fn) {
    if (document.body) return fn();
    const mo = new MutationObserver(() => { if (document.body) { mo.disconnect(); fn(); } });
    mo.observe(document.documentElement, { childList: true });
  }

  SCE.ready.then(async () => {
    L.store = (await SCE.storage.get('lottery')) || {};
    SCE.catalog = (await SCE.storage.get('catalog')) || SCE.catalog;
    const pc = await SCE.storage.get('inboxPerConv');
    if (typeof pc === 'boolean') perConvRead = pc;
    verdicts = (await SCE.storage.get('inboxVerdicts')) || {};
    names = (await SCE.storage.get('inboxNames')) || {};
    friends = (await SCE.storage.get('friends')) || {};
    if (Object.keys(friends).length) SCE.toPage('friendIds', { ids: Object.keys(friends) });
    SCE.notifTypes = (await SCE.storage.get('notifTypes')) || [];
    SCE.genders = (await SCE.storage.get('genders')) || [];
    if (Object.keys(verdicts).length) pushAdsOnly();
    // another tab cleared the bell: clear it here too, without a reload
    SCE.on('notifsRead', v => { if (v && v.from !== tabId) SCE.toPage('notifsCleared', { count: v.count || 0 }); });
    SCE.on('lotteryStore', s => { L.store = s; SCE.emit('lottery'); });
    ready = true;
    for (const msg of backlog.splice(0)) {
      try { handle(msg.type, msg.data); } catch (e) { console.error('[SCE]', e); }
    }

    whenBody(() => {
      SCE.ui.mount();
      SCE.inline.start();
      try {
        const t = Number(sessionStorage.getItem('sce:streamReload')) || 0;
        if (t && Date.now() - t < 20000) { sessionStorage.removeItem('sce:streamReload'); setTimeout(() => SCE.toast('Page reloaded because the stream had been dead for over a minute.'), 2500); }
      } catch (e) {}
      setInterval(() => SCE.ui.mount(), 3000); // re-attach if the site swaps the document shell
      convertTree(document.body);
      new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true, characterData: true });
      checkCrash();
    });

    // giveaway: check now, then every minute
    setTimeout(L.poll, 4000);
    setInterval(L.poll, 60000);
    // favorites: baseline after 10 s, then every 2 minutes
    setTimeout(pollFavorites, 10000);
    setInterval(pollFavorites, 120000);
    // bulk messages: look once after the page settles, then every 5 minutes
    setTimeout(() => { if (SCE.settings.markMassRead) clearMass(false); }, 12000);
    setInterval(() => { if (SCE.settings.markMassRead) clearMass(false); }, 300000);
    // every switch takes effect immediately, without reloading the page
    let lastApps = appsKey();
    SCE.on('settings', () => {
      decide();
      restoreConverted();
      if (document.body) convertTree(document.body);
      checkBudget();
      const key = appsKey();
      if (key !== lastApps) { lastApps = key; SCE.toPage('refreshApps', { modelId: SCE.room.modelId }); }
      goEnglish();
    });
    SCE.on('counter', checkBudget);
  });
})();

})();

// ---------- src/background.js ----------
(() => {
// SC Enhancer — background. Opens the finder tab, and talks to StreaMonitor
// instances on the local network (an https page may not call plain-http LAN
// addresses itself; the extension's worker may, and StreaMonitor's API allows
// any origin).
const ext = globalThis.browser || globalThis.chrome;

// Requests are kept "simple" (no JSON content type, no Authorization header),
// so the browser sends no CORS preflight: Chromium blocks preflights to LAN
// addresses unless the server opts in, and older StreaMonitor builds do not.
// The session token travels as ?token= (StreaMonitor accepts it there), and the
// body is JSON text sent as text/plain, which the server parses all the same.
// The userscript build (tools/build-userscript.js) swaps in a GM_xmlhttpRequest-based fetch here.
const netFetch = (...a) => (globalThis.__sceNetFetch || fetch)(...a);
async function smFetch({ url, method = 'GET', token, body, timeout = 8000 }) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const u = new URL(url);
    if (token) u.searchParams.set('token', token);
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'text/plain;charset=UTF-8';
    const res = await netFetch(u.href, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, credentials: 'omit' });
    let data = null;
    const text = await res.text();
    try { data = JSON.parse(text); } catch (e) { data = text ? { text: text.slice(0, 200) } : null; }
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : 'unreachable (' + String(e.message || e).slice(0, 80) + ')' };
  } finally { clearTimeout(timer); }
}

// Probe one address: StreaMonitor answers /api/status with JSON (401 when not logged in).
async function smProbe(base) {
  const r = await smFetch({ url: base + '/api/status', timeout: 1500 });
  if (r.status === 200 && r.data && typeof r.data === 'object' && 'totalModels' in r.data) return { base, auth: false, info: r.data };
  if (r.status === 401 && r.data && typeof r.data === 'object') return { base, auth: true };
  return null;
}

// The /24 subnets to sweep. Extensions cannot read the machine's interfaces
// (chrome.system.network is for packaged apps only, and WebRTC hides local
// addresses behind mDNS names), so: the subnets of recorders found before,
// then the ranges home routers hand out.
const COMMON_SUBNETS = ['192.168.1', '192.168.0', '192.168.2', '192.168.178', '192.168.100', '192.168.10', '10.0.0', '10.0.1', '10.1.1', '172.16.0'];
async function localSubnets() {
  const out = new Set();
  try {
    const d = (await ext.storage.local.get('streamon')).streamon || {};
    for (const i of d.instances || []) {
      const m = /^https?:\/\/(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}/.exec(i.base || '');
      if (m) out.add(m[1]);
    }
  } catch (e) {}
  for (const s of COMMON_SUBNETS) out.add(s);
  return [...out];
}

// Scan candidate hosts for StreaMonitor web servers: localhost, every local
// subnet this machine sits on, plus any ranges given by hand.
async function smScan({ bases = [], ports = [5000] }) {
  const targets = [];
  const seen = new Set();
  const push = host => { for (const p of ports) { const u = `http://${host}:${p}`; if (!seen.has(u)) { seen.add(u); targets.push(u); } } };
  push('127.0.0.1'); push('localhost');
  const subnets = await localSubnets();
  for (const b of [...subnets, ...bases]) {
    const m = String(b).trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?$/);
    if (!m) continue;
    if (m[4]) { push(`${m[1]}.${m[2]}.${m[3]}.${m[4]}`); continue; }
    for (let i = 1; i < 255; i++) push(`${m[1]}.${m[2]}.${m[3]}.${i}`);
  }
  // Sweep subnet by subnet: a quick look at the usual router/host addresses
  // tells whether a range is alive at all; dead ranges are skipped.
  const found = [];
  const probeAll = async list => {
    let i = 0;
    await Promise.all(Array.from({ length: 64 }, async () => {
      while (i < list.length) {
        const t = list[i++];
        const hit = await smProbe(t);
        if (hit && !found.some(f => f.base === hit.base)) found.push(hit);
      }
    }));
  };
  const alive = async subnet => {
    const quick = [1, 254, 2, 100, 10].flatMap(n => ports.map(p => `http://${subnet}.${n}:${p}`));
    const rs = await Promise.all(quick.map(u => smFetch({ url: u, timeout: 900 })));
    // an answer, or a quick refusal, means a machine is there; silence (timeouts) means no such range
    return rs.some(r => r.status > 0 || (r.error && r.error !== 'timeout'));
  };
  const fixed = targets.filter(t => !subnets.some(s => t.includes(`://${s}.`)));
  await probeAll(fixed);
  let probed = fixed.length;
  const swept = [];
  for (const s of subnets) {
    const hosts = targets.filter(t => t.includes(`://${s}.`));
    const known = bases.some(b => String(b).startsWith(s)) || (await alive(s));
    if (!known) continue;
    swept.push(s);
    await probeAll(hosts);
    probed += hosts.length;
  }
  return { found, probed, subnets: swept };
}

ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'openFinderTab') {
    const url = ext.runtime.getURL('finder.html');
    ext.tabs.query({ url }).then(tabs => {
      if (tabs && tabs[0]) return ext.tabs.update(tabs[0].id, { active: true });
      return ext.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined });
    }).catch(() => ext.tabs.create({ url }));
    return;
  }
  if (msg.type === 'openPerformerTab' && /^\d+$/.test(String(msg.modelId))) {
    const url = ext.runtime.getURL('performer.html') + `?model=${msg.modelId}&name=${encodeURIComponent(msg.name || '')}`;
    const prefix = ext.runtime.getURL('performer.html') + `?model=${msg.modelId}`;
    ext.tabs.query({ url: ext.runtime.getURL('performer.html') + '*' }).then(tabs => {
      const same = (tabs || []).find(t => (t.url || '').startsWith(prefix));
      if (same) return ext.tabs.update(same.id, { active: true });
      return ext.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined });
    }).catch(() => ext.tabs.create({ url }));
    return;
  }
  if (msg.type === 'openUrl' && /^https?:\/\//.test(String(msg.url))) { ext.tabs.create({ url: msg.url }); return; }
  if (msg.type === 'smFetch') { smFetch(msg).then(sendResponse); return true; }
  if (msg.type === 'smProbe') { smProbe(msg.base).then(sendResponse); return true; }
  if (msg.type === 'smScan') { smScan(msg).then(sendResponse); return true; }
  if (msg.type === 'lotteryTick') { lotteryTick().then(() => readStore('bgLottery')).then(r => sendResponse(r.bgLottery || null)); return true; }
});
ext.action && ext.action.onClicked && ext.action.onClicked.addListener(() => {
  ext.tabs.create({ url: ext.runtime.getURL('finder.html') });
});

// ---------- giveaway service ----------
// Runs on an alarm every minute while the browser is up, with no Stripchat
// tab needed: the same calls the page makes, with the site's login cookies.
// It stands down while a Stripchat tab is open (the page script does it there)
// and shares the per-giveaway record in storage, so nothing is done twice.
const SITE = 'https://stripchat.com';
const LOTTERY_ALARM = 'sce-lottery';
let bgSession = null; // { meId, csrf, auth, fv, at }

async function readStore(keys) { try { return await ext.storage.local.get(keys); } catch (e) { return {}; } }
async function writeStore(obj) { try { await ext.storage.local.set(obj); } catch (e) {} }

function uniq() { let s = ''; while (s.length < 16) s += Math.random().toString(36).slice(2); return s.slice(0, 16); }

// login + csrf + jwt from the site's config call; release version from the page html
async function bgLogin(force) {
  if (bgSession && !force && Date.now() - bgSession.at < 20 * 60e3) return bgSession;
  const r = await fetch(`${SITE}/api/front/v3/config/initial-dynamic?timezoneOffset=0&triggerRequest=sce`, { credentials: 'include', headers: { Accept: '*/*' } });
  if (!r.ok) throw new Error(`config ${r.status}`);
  const j = await r.json();
  const d = (j && j.initialDynamic) || j || {};
  const u = d.user;
  if (!u || u.id == null) { bgSession = null; return null; } // not logged in
  let fv = bgSession && bgSession.fv;
  if (!fv) {
    try {
      const html = await (await fetch(`${SITE}/`, { credentials: 'include' })).text();
      const m = html.match(/release_version:\s*([\d.]+)/);
      if (m) fv = m[1];
    } catch (e) {}
  }
  bgSession = { meId: String(u.id), auth: d.jwtToken || '', fv: fv || '',
    csrf: d.csrfToken ? { csrfToken: d.csrfToken, csrfTimestamp: d.csrfTimestamp, csrfNotifyTimestamp: d.csrfNotifyTimestamp } : null, at: Date.now() };
  return bgSession;
}

async function bgApi(method, path, extra) {
  const s = bgSession;
  const headers = { Accept: '*/*' };
  if (s.fv) headers['front-version'] = s.fv;
  if (s.auth) headers.authorization = s.auth;
  const opts = { method, credentials: 'include', headers };
  if (method !== 'GET') {
    if (!s.csrf) return { ok: false, status: 0, error: 'no csrf' };
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(Object.assign({}, extra, s.csrf, { uniq: uniq() }));
  }
  const res = await fetch(SITE + path, opts);
  let data = null;
  try { data = await res.json(); } catch (e) {}
  return { ok: res.ok, status: res.status, data, error: res.ok ? '' : (data && (data.error || data.message)) || `HTTP ${res.status}` };
}

function notify(title, message) {
  try { ext.notifications && ext.notifications.create('sce-lottery-' + Date.now(), { type: 'basic', iconUrl: 'icon.png', title, message }); } catch (e) {}
}

async function lotteryTick() {
  const { settings = {}, lottery = {} } = await readStore(['settings', 'lottery']);
  const status = { at: Date.now(), note: '' };
  const done = async note => { status.note = note; await writeStore({ bgLottery: status }); };
  if (settings.lotteryBackground === false) return done('off');
  if (!settings.lotteryAutoEnter && !settings.lotteryAutoClaim) return done('auto-enter and auto-claim are off');
  try {
    const open = await ext.tabs.query({ url: '*://*.stripchat.com/*' });
    if (open && open.length) return done('a Stripchat tab is open; it does the work');
  } catch (e) {}
  try {
    let s = await bgLogin(false);
    if (!s) return done('not signed in to the site');
    let cur = await bgApi('GET', '/api/front/v2/lottery');
    if (cur.status === 401) { s = await bgLogin(true); if (!s) return done('not signed in to the site'); cur = await bgApi('GET', '/api/front/v2/lottery'); }
    if (!cur.ok || !cur.data || cur.data.id == null) return done(`no giveaway (${cur.status})`);
    const g = cur.data;
    const id = String(g.id);
    const rec = Object.assign({ id, t: Date.now(), claimTries: 0 }, lottery[id]);
    const now = Date.now();
    const entry = await bgApi('GET', `/api/front/v2/lottery/${id}/users/${s.meId}`);
    const u = entry.ok && entry.data && entry.data.user;
    const entered = !!u;
    const won = !!(u && u.isWinner) || (Array.isArray(g.winnerIds) && g.winnerIds.map(String).includes(s.meId));
    const claimed = !!(u && u.isClaimedPrize);
    if (entered) rec.entered = true;
    if (won) rec.won = true;
    if (claimed) rec.claimed = true;
    let note = entered ? `#${id}: entered` : `#${id}: not entered`;
    if (won && !claimed && now < Date.parse(g.claimEndedAt) && settings.lotteryAutoClaim && (rec.claimTries || 0) < 3) {
      rec.claimTries = (rec.claimTries || 0) + 1;
      const c = await bgApi('PUT', `/api/front/v2/lottery/users/${s.meId}/prize`);
      if (c.ok) { rec.claimed = true; note = `#${id}: won and claimed`; notify('SC Enhancer: giveaway won', 'The prize was claimed for you.'); }
      else note = `#${id}: won, claim failed (${c.error})`;
    } else if (!entered && settings.lotteryAutoEnter && !rec.enterTried && now < Date.parse(g.applyEndedAt)) {
      rec.enterTried = true;
      const e = await bgApi('POST', `/api/front/v2/lottery/${id}/users/${s.meId}`);
      if (e.ok) { rec.entered = true; note = `#${id}: entered just now`; if (e.data && e.data.user && e.data.user.isWinner) { rec.won = true; note += ', and won'; } }
      else note = `#${id}: entering failed (${e.error})`;
    } else if (won && claimed) note = `#${id}: won, prize claimed`;
    lottery[id] = rec;
    for (const old of Object.keys(lottery).sort((a, b) => Number(b) - Number(a)).slice(20)) delete lottery[old];
    await writeStore({ lottery });
    status.giveaway = { id, applyEndedAt: g.applyEndedAt, claimEndedAt: g.claimEndedAt, entered: rec.entered, won: rec.won, claimed: rec.claimed };
    return done(note);
  } catch (e) {
    bgSession = null;
    return done(`error: ${String(e.message || e).slice(0, 80)}`);
  }
}

function scheduleLottery() {
  try { ext.alarms && ext.alarms.create(LOTTERY_ALARM, { periodInMinutes: 1, delayInMinutes: 0.2 }); } catch (e) {}
}
if (ext.alarms) {
  ext.alarms.onAlarm.addListener(a => { if (a.name === LOTTERY_ALARM) lotteryTick(); });
  ext.runtime.onInstalled.addListener(scheduleLottery);
  ext.runtime.onStartup.addListener(scheduleLottery);
  scheduleLottery();
}

})();
