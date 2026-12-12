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
