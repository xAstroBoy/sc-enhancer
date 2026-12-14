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

  // ---------- session ----------
  // auth = the site's own "authorization" header value. Kept in memory; the one
  // exception is shareAuth(), which hands the giveaway service its copy.
  const session = { meId: null, csrf: null, frontVersion: null, auth: null };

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
    notifReadAll: /\/api\/front\/(?:v\d+\/)?users\/\d+\/notifications\/all(\?|$)/,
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
      if (method !== 'GET' && R.notifAny.test(String(url))) {
        if (method === 'PUT' && R.notifReadAll.test(String(url))) bellReadAll();
        post('notifsRead', { at: Date.now() });
      }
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
    // unreadPrivateMessagesCount is a count of messages, not of conversations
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
    // notifications we hide must not keep the bell lit
    if (typeof data.unreadCount === 'number') data.unreadCount = Math.max(0, data.unreadCount - hiddenIds.size);
    if (cfg.onlyPeopleNotifications && typeof data.unreadNewsCount === 'number') data.unreadNewsCount = 0;
    if (typeof data.unreadCount === 'number') {
      bell.unread = data.unreadCount;
      bell.news = Number(data.unreadNewsCount) || 0;
      bell.known = true;
      bell.seq++;
      // Which of the unread ones are a hidden kind is only known from the
      // list, and the site asks for that only when the bell is opened.
      if (bell.unread > 0) syncBellSoon();
    }
    return data;
  }

  // ---------- the bell's count ----------
  // The "(n)" in the tab title and the number on the bell are one value in the
  // site's store: unreadCount + unreadNewsCount. The site asks the server for
  // it once, when the page loads, and from then on only keeps its own tally:
  //   newNotification#me              +1
  //   notificationDeleted#me          -1, but only when the push says isRead:false
  //   PUT …/notifications/all         =0 (sent when the bell is opened with
  //                                       unread ones and at least one card)
  // So a tab that did not read the invite itself never counts it down: another
  // tab opens the bell, the invite is answered, the push arrives isRead:true,
  // and the "(1)" stays until a reload. The same happens when the count is for
  // something the list does not show, because the read-all is never sent.
  // The tally is mirrored here, compared with the server whenever it may have
  // drifted, and brought down through the site's own channel.
  const bell = { unread: 0, news: 0, known: false, seq: 0 };
  // Unread notifications of a kind we keep from the site: the server counts
  // them, the site neither lists nor counts them.
  const hiddenIds = new Set();
  // The site's own readout of its count, on the pages that put it in the title.
  function titleCount() {
    const m = /^\((\d+)\)\s/.exec(String(document.title || ''));
    return m ? Number(m[1]) : 0;
  }
  // The bell was opened: the site marks everything read and zeroes its count.
  function bellReadAll() {
    bell.unread = 0;
    bell.news = 0;
    bell.seq++;
    hiddenIds.clear();
  }
  // What the site does with a push on its two notification channels, followed
  // here so the tally stays the same as its own. False: it must not see it.
  function bellPush(push) {
    const ch = push && push.channel;
    const data = push && push.pub && push.pub.data;
    if (typeof ch !== 'string' || !data || typeof data !== 'object') return true;
    if (ch.startsWith('newNotification#')) {
      const n = data.notification && typeof data.notification === 'object' ? data.notification : data;
      const type = String(n.type || '');
      if (type && !notifTypeShown(type)) {
        if (n.id != null) hiddenIds.add(n.id);
        return false;
      }
      // the site skips the count for "she is online" when you are in her room
      const name = data.user && data.user.username;
      let room = '';
      try { room = decodeURIComponent(location.pathname.split('/')[1] || ''); } catch (e) {}
      if (!(type === 'modelOnline' && name && String(name) === room)) bell.unread++;
      bell.seq++;
      return true;
    }
    if (ch.startsWith('notificationDeleted#')) {
      if (hiddenIds.delete(data.notificationId)) return false;
      bell.seq++;
      if (!data.isRead) bell.unread = Math.max(0, bell.unread - 1);
      // read somewhere else: the site leaves its count where it is
      else if (bell.unread > 0 || titleCount()) syncBellSoon();
      return true;
    }
    return true;
  }
  // Take `extra` off the site's count. `notificationDeleted` with isRead:false
  // is its only way down by one; id 0 matches no card, so nothing is removed
  // from the panel. One open socket only, or a stale one would count twice.
  function lowerBell(extra) {
    if (extra <= 0 || session.meId == null) return false;
    let deliver = null;
    for (const d of sockets) {
      if (!d.ws || d.ws.readyState !== 1) { if (d.ws && d.ws.readyState === 3) sockets.delete(d); continue; }
      if (d.main || !deliver || !deliver.main) deliver = d; // the site's socket, not the room extensions' one
    }
    if (!deliver) return false;
    const frame = JSON.stringify({ push: { channel: `notificationDeleted#${session.meId}`,
      pub: { data: { additionalData: {}, isRead: false, notificationId: 0 } } } });
    for (let i = 0; i < extra; i++) deliver(frame);
    return true;
  }
  let bellSyncing = false, bellSyncAgain = false, bellSyncTimer = 0, bellSyncAt = 0;
  function syncBellSoon(delay) {
    if (bellSyncTimer) return;
    bellSyncTimer = setTimeout(() => { bellSyncTimer = 0; syncBell(); }, delay == null ? 400 : delay);
  }
  // Ask the server what is really unread and bring the site's count down to
  // it. Never up: a notification the site has not heard of has no card to show.
  async function syncBell() {
    if (session.meId == null) return;
    if (bellSyncing) { bellSyncAgain = true; return; }
    bellSyncing = true;
    bellSyncAt = Date.now();
    const seq = bell.seq;
    try {
      const base = `/api/front/v2/users/${session.meId}/notifications`;
      const [c, l] = await Promise.all([apiCall('GET', `${base}/counters`), apiCall('GET', base)]);
      if (seq !== bell.seq) bellSyncAgain = true; // the count moved while we asked: this answer is stale
      else if (c.ok && l.ok && c.data && typeof c.data.unreadCount === 'number' && l.data && Array.isArray(l.data.notifications)) {
        const hidden = l.data.notifications.filter(n => n && !n.isRead && !notifKept(n));
        hiddenIds.clear();
        for (const n of hidden) if (n.id != null) hiddenIds.add(n.id);
        const target = Math.max(0, c.data.unreadCount - hidden.length);
        // where the title shows the count, that is the site's own figure
        const shown = titleCount();
        if (shown) bell.unread = Math.max(0, shown - bell.news);
        const extra = bell.unread - target;
        if (extra > 0 && lowerBell(extra)) bell.unread = target;
      }
    } catch (e) {}
    bellSyncing = false;
    if (bellSyncAgain) { bellSyncAgain = false; syncBellSoon(); }
  }
  // Coming back to a tab that still shows a count: it may have been read on
  // another device, which no tab of this browser can tell us.
  try {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || Date.now() - bellSyncAt < 20000) return;
      if (bell.unread > 0 || titleCount()) syncBellSoon();
    });
  } catch (e) {}
  // Another tab read or cleared the bell. The request that did it may still be
  // on its way, so the server is asked a moment later, and once more after.
  function notifsClearedElsewhere() {
    syncBellSoon(1500);
    setTimeout(() => { if (bell.unread > 0 || titleCount()) syncBellSoon(0); }, 7000);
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
    // What a person did is never "empty": a friend invite arrives with
    // `payload: []` and its sender in the `friendships` / `users` lists beside it.
    if (NOTIF_ALWAYS.has(String(n.type)) || PEOPLE_NOTIF.test(String(n.type))) return false;
    const hasBody = (Array.isArray(n.payload) ? n.payload.length : n.payload && typeof n.payload === 'object' && Object.keys(n.payload).length) ||
      n.recordId != null || (n.offlineTip && Object.keys(n.offlineTip).length);
    return !hasBody;
  }
  // A request that waits for your answer. No switch hides these: the type list
  // in the settings reads like "which ones do I want", and switching "Friendship
  // invited" on there used to take the invite out of the bell.
  const NOTIF_ALWAYS = new Set(['friendshipInvited', 'modelToStudioConnectionRequest']);
  function notifTypeShown(type) {
    if (NOTIF_ALWAYS.has(type)) return true;
    if ((cfg.blockedNotifTypes || []).includes(type)) return false;
    if (!cfg.onlyPeopleNotifications) return true;
    return PEOPLE_NOTIF.test(type);
  }
  function notifKept(n) {
    if (notifEmpty(n)) return false;
    return notifTypeShown(String((n && n.type) || ''));
  }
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
    // empty/invalid ones are always dropped, even with no filter on, since they
    // show as a blank card and light the bell for nothing
    const keep = data.notifications.filter(notifKept);
    // The site marks all read only when its count is up *and* a card is drawn.
    // A count for more than the list is about to show would stay for good.
    if (bell.unread > keep.filter(n => !n.isRead).length) syncBellSoon();
    // Only `notifications` (and `news`) are cut. `friendships`, `users` and
    // `fanClubSubscriptions` are what the cards are drawn from — an invite's
    // card is its friendship (by recordId) and that record's inviter — so
    // they go through whole.
    if (keep.length !== data.notifications.length) data.notifications = keep;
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
        // an error body ({ title, description }) is not an answer about the entry
        if (!data || typeof data !== 'object' || !('user' in data)) return;
        const u = data.user;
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
          // { notification, user, friendship, … }: the sender is `user`, beside
          // the notification — `notification.userId` is you, the one notified.
          const n = (data.notification && data.notification.type) ? data.notification : data;
          const u = data.user || n.userData || n.user || {};
          if (u.id != null) harvestNames([u], 1);
          if (notifTypeShown(String(n.type || ''))) {
            post('notif', { type: String(n.type || ''), name: String(u.username || ''), userId: String(u.id || '') });
          }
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
      const bellOn = typeof out === 'string' && (out.indexOf('newNotification#') !== -1 || out.indexOf('notificationDeleted#') !== -1);
      if (spamOn || readEcho || bellOn) {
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
          else if (bellOn && push && !bellPush(push)) { echoes++; continue; } // a kind you switched off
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
    const deliver = text => {
      const ev = new MessageEvent('message', { data: text });
      filtered.set(ev, text);
      if (user) { try { user.call(ws, ev); } catch (e) {} }
      for (const fn of listeners) { try { fn.call(ws, ev); } catch (e) {} }
    };
    deliver.ws = ws;
    deliver.main = !/extensions/i.test(String(ws.url || ''));
    sockets.add(deliver);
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

  // The newer session scheme: the csrf value sits in a readable cookie and the
  // site repeats it in a header on the calls it has moved over.
  function sessionCsrf() {
    try { const m = document.cookie.match(/(?:^|;\s*)__Secure-csrf_token=([^;]+)/); return m ? m[1] : ''; } catch (e) { return ''; }
  }

  async function apiOnce(method, path, extra, xs) {
    const headers = { Accept: '*/*' };
    const fv = frontVersion();
    if (fv) headers['front-version'] = fv;
    if (session.auth) headers.authorization = session.auth;
    if (xs) { headers['X-Session-CSRF'] = xs; headers['X-Session-Verify'] = '1'; }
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
      // the site's errors read { title, description }
      let error = !res.ok && data && typeof data === 'object' ? String(data.description || data.error || data.message || (data.errors && JSON.stringify(data.errors)) || '').slice(0, 120) : '';
      if (!res.ok) error = error ? `${error}, HTTP ${res.status}` : `HTTP ${res.status}`;
      return { ok: res.ok, status: res.status, data, error };
    } catch (e) {
      return { ok: false, status: 0, error: 'network' };
    }
  }

  // Refused (401 / 403) the plain way: once more with the newer session headers.
  async function apiCall(method, path, extra) {
    const r = await apiOnce(method, path, extra, '');
    if (r.status !== 401 && r.status !== 403) return r;
    const xs = sessionCsrf();
    if (!xs) return r;
    const r2 = await apiOnce(method, path, extra, xs);
    return r2.status === 401 || r2.status === 403 || r2.status === 0 ? r : r2;
  }

  // What the extension's background needs to keep entering giveaways with no
  // Stripchat tab open. Sent when it changes; content.js stores it.
  let authSent = '';
  function shareAuth() {
    if (session.meId == null || !session.auth || !session.csrf) return;
    const a = { meId: String(session.meId), auth: session.auth, csrf: session.csrf, fv: frontVersion() || '', xcsrf: sessionCsrf() };
    const key = JSON.stringify(a);
    if (key === authSent) return;
    authSent = key;
    post('lotteryAuth', a);
  }

  async function lotteryPoll() {
    shareAuth();
    const r = await apiCall('GET', '/api/front/v2/lottery');
    if (!r.ok || !r.data || r.data.id == null) {
      if (r.status !== 404 && !r.ok) post('lotteryError', { text: `could not read the giveaway (${r.error})` });
      return;
    }
    post('lottery', r.data);
    if (session.meId != null) {
      const e = await apiCall('GET', `/api/front/v2/lottery/${r.data.id}/users/${session.meId}`);
      const u = e.ok && e.data && e.data.user;
      // Only a 200 says whether you are in: { user: {…} } entered, { user: null } not.
      // A refusal (401 "access denied") or a network failure says nothing, and
      // must not be taken for "not entered": the entry call would fail the same way.
      if (e.ok) post('lotteryEntry', { lotteryId: String(r.data.id), entered: !!u, isWinner: !!(u && u.isWinner), claimed: !!(u && u.isClaimedPrize) });
      else post('lotteryError', { lotteryId: String(r.data.id), text: `#${r.data.id}: could not read your entry (${e.error})` });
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
    if (type === 'settings') {
      cfg = data || {};
      if (bell.unread > 0) syncBellSoon(); // a kind just switched off may be what the bell is counting
    } else if (type === 'lotteryPoll') lotteryPoll();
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
