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
    failed: false,        // the last page did not load (the note says why)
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
  // width / height as the site states it ("0.5625" on photos, a number on videos)
  const ratio = v => { const n = Number(v); return n > 0.05 && n < 20 ? Math.round(n * 10000) / 10000 : null; };
  const colour = v => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? v : '');
  function normVideo(v) {
    const thumb = v.coverUrl || (Array.isArray(v.coverUrls) && v.coverUrls[0]) ||
      v.fullCoverUrl || v.microCoverUrl || '';
    const trailer = v.trailerUrl || '';
    const stream = v.videoUrl || v.hlsUrl || v.mp4Url || v.url || '';
    return {
      type: 'video', thumb, micro: v.microCoverUrl || '', trailer, stream, full: stream || trailer || thumb,
      isHls: /\.m3u8(\?|$)/i.test(stream), duration: v.duration || null,
      title: v.title || '', bought: !!(v.isBought || v.isPurchased),
      ar: ratio(v.aspectRatio), color: colour(v.primaryColor), hasFull: !!stream,
    };
  }
  function normPhoto(p) {
    const thumb = p.urlPreview || p.urlThumb || p.urlThumbMicro || '';
    return {
      type: 'photo', thumb, micro: p.urlThumb || p.urlThumbMicro || '', trailer: '', stream: '', full: p.url || p.urlPreview || thumb,
      isHls: false, duration: null, title: '', bought: !!p.isBought,
      ar: ratio(p.aspectRatio), color: colour(p.primaryColor), hasFull: !!p.url,
    };
  }
  const isPaid = it => (!!it.access && it.access !== 'free') || it.cost > 0;
  // Locked: the site has not handed out the file. A video without its stream
  // (a trailer at most), or a paid photo that came without its full picture.
  function isLocked(it) {
    if (it.type === 'video') return !it.stream;
    if (!(it.full || it.thumb)) return true;
    return it.hasFull === false && isPaid(it) && !it.bought;
  }
  function extractItems(m, peerId) {
    const media = m.media;
    if (!media || !media.type) return [];
    const base = {
      msgId: m.id, createdAt: m.createdAt, access: media.accessMode, cost: media.cost,
      fromMe: !!m.senderId && String(m.senderId) === String(state.userId),
      mass: m.kind === 'massMessage', peerId: String(peerId || state.peerId || ''),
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
  // The same message read again carries fresh links (and maybe a purchase):
  // take those, keep what was learned about the item since.
  function renew(old, fresh) {
    const ar = old.ar;
    Object.assign(old, fresh);
    if (!old.ar && ar) old.ar = ar;
    return old;
  }

  // ---------- persistence ----------
  const PREFIX = 'sc-media:';
  const myId = () => state.userId || (SCE.me && SCE.me.id ? String(SCE.me.id) : null);
  const cacheKey = () => `${PREFIX}${state.userId}:${state.peerId}`;
  let saveTimer = 0;
  // The saved catalog covers one stretch of the conversation, per kind of
  // message (p private, m bulk): from its oldest id (lo) to its newest (hi).
  // Messages that came in since lie above it. A new visit reads down from the
  // newest message until it meets the saved stretch ("joined"), then carries
  // on below it — so nothing between two visits is ever skipped, and nothing
  // already read is read again.
  const KINDS = ['p', 'm'];
  const saved = { lo: { p: null, m: null }, hi: { p: null, m: null }, joined: { p: false, m: false }, done: false };
  const top = { p: null, m: null }; // newest id seen on this visit
  const cursor = k => (k === 'p' ? state.cursorPrivate : state.cursorMass);
  const setCursor = (k, v) => { if (k === 'p') state.cursorPrivate = v; else state.cursorMass = v; };
  const least = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));
  const most = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
  function forgetSaved() {
    for (const k of KINDS) { saved.lo[k] = saved.hi[k] = top[k] = null; saved.joined[k] = false; }
    saved.done = false;
  }
  function join() {
    for (const k of KINDS) {
      const cur = cursor(k);
      if (saved.joined[k] || saved.hi[k] == null || cur == null || cur > saved.hi[k]) continue;
      saved.joined[k] = true;
      setCursor(k, least(cur, saved.lo[k]));
    }
    const kept = KINDS.filter(k => saved.hi[k] != null);
    if (saved.done && kept.length && kept.every(k => saved.joined[k])) state.done = true;
  }
  function writeCache() {
    clearTimeout(saveTimer); saveTimer = 0;
    try {
      if (!state.userId || !state.peerId) return;
      // not joined yet: the saved stretch is still the one that is whole
      const span = k => (saved.hi[k] != null && !saved.joined[k] ? [saved.lo[k], saved.hi[k]] : [cursor(k), most(top[k], saved.hi[k])]);
      const p = span('p'), m = span('m');
      localStorage.setItem(cacheKey(), JSON.stringify({
        v: 1, cursorPrivate: p[0], cursorMass: m[0], topPrivate: p[1], topMass: m[1],
        done: state.done, savedAt: Date.now(), items: [...state.items.values()],
      }));
    } catch (e) { /* quota — the catalog simply won't persist */ }
  }
  function saveCache() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeCache, 400);
  }
  function readCache(key, peerId) {
    try {
      const p = JSON.parse(localStorage.getItem(key));
      if (!p || !Array.isArray(p.items)) return null;
      for (const it of p.items) {
        if (!it.type && it.kind) it.type = it.kind; // old userscript format
        if (!it.sig) it.sig = sig(it);
        if (!it.peerId) it.peerId = String(peerId);
      }
      return p;
    } catch (e) { return null; }
  }
  function loadCache() {
    const p = readCache(cacheKey(), state.peerId);
    if (!p) return;
    for (const it of p.items) if (!state.items.has(it.key)) state.items.set(it.key, it);
    // catalogs saved before the newest id was kept: the newest item stands in
    // for it, or the oldest id (then that kind is simply read through again)
    const newest = { p: null, m: null };
    for (const it of p.items) {
      const id = Number(it.msgId);
      if (!(id > 0)) continue;
      const k = (it.mass != null ? it.mass : id < 1e9) ? 'm' : 'p';
      newest[k] = most(newest[k], id);
    }
    const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
    saved.lo.p = num(p.cursorPrivate); saved.lo.m = num(p.cursorMass);
    saved.hi.p = saved.lo.p == null ? null : (num(p.topPrivate) != null ? num(p.topPrivate) : most(newest.p, saved.lo.p));
    saved.hi.m = saved.lo.m == null ? null : (num(p.topMass) != null ? num(p.topMass) : most(newest.m, saved.lo.m));
    saved.done = !!p.done;
  }

  // Every conversation that was collected before, straight from the saved
  // catalogs: the gallery can show another person without her chat being open.
  let shelf = null; // peerId -> items[]
  function library() {
    const uid = myId();
    if (!uid) return new Map();
    if (shelf && shelf.uid === uid) return shelf.map;
    const map = new Map(), pre = `${PREFIX}${uid}:`;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(pre)) continue;
        const peer = k.slice(pre.length);
        if (!/^\d+$/.test(peer)) continue;
        const p = readCache(k, peer);
        if (p && p.items.length) map.set(peer, p.items);
      }
    } catch (e) {}
    shelf = { uid, map };
    return map;
  }
  const itemsOf = peer => (state.peerId && String(peer) === String(state.peerId) ? [...state.items.values()] : (library().get(String(peer)) || []));

  function reset(keepIds) {
    state.items.clear();
    state.cursorPrivate = state.cursorMass = null;
    state.done = false; state.pages = 0; state.note = ''; state.failed = false;
    forgetSaved();
    if (!keepIds) state.userId = state.peerId = null;
  }

  function setConversation(userId, peerId, url) {
    const same = state.userId === userId && state.peerId === peerId;
    if (!same) {
      stopRequested = true; // abort a crawl of the previous conversation
      if (saveTimer) writeCache(); // what was found in the one being left
      shelf = null;
      reset(false);
      state.userId = userId; state.peerId = peerId;
      loadCache();
    }
    try { state.apiOrigin = new URL(url, location.href).origin; } catch (e) {}
  }

  function ingest(data, keepCursor) {
    if (!data || !Array.isArray(data.messages)) return 0;
    let added = 0, touched = 0;
    for (const m of data.messages) {
      if (!keepCursor && typeof m.id === 'number') {
        const k = m.kind === 'massMessage' ? 'm' : 'p';
        setCursor(k, least(cursor(k), m.id));
        top[k] = most(top[k], m.id);
      }
      for (const it of extractItems(m)) {
        const old = state.items.get(it.key);
        if (!old) { state.items.set(it.key, it); added++; }
        else if (old.full !== it.full || old.thumb !== it.thumb || old.stream !== it.stream || old.bought !== it.bought || old.mass == null) { renew(old, it); touched++; }
      }
    }
    if (!keepCursor) join();
    if (added || touched) saveCache();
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
    const fail = note => { if (convo === cacheKey()) { state.note = note; state.failed = true; } return -1; };
    try {
      const res = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
      if (convo !== cacheKey()) return 0; // conversation switched mid-request
      if (!res.ok) return fail(`The site answered ${res.status}`);
      const d = await res.json();
      if (convo !== cacheKey()) return 0;
      if (!d || !Array.isArray(d.messages)) return fail('The site sent something unexpected');
      const added = ingest(d);
      state.pages++; state.note = ''; state.failed = false;
      const stuck = before.p === state.cursorPrivate && before.m === state.cursorMass;
      if (d.messages.length === 0 || stuck) { state.done = true; saveCache(); }
      return added;
    } catch (e) {
      return fail('Could not reach the site');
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
          if (++errors >= 6) { state.note = (state.note ? state.note + '. ' : '') + 'Stopped after several tries.'; break; }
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

  // ---------- a link that stopped working ----------
  // The files are served from signed links that run out. The message is read
  // again (one page, ending at it) and the item takes the new links. Each
  // message is asked for at most once in half a minute.
  const renewing = new Map();
  function refresh(it) {
    const uid = myId(), peer = it && (it.peerId || state.peerId);
    if (!uid || !peer || !it.msgId) return Promise.resolve(null);
    const k = `${peer}:${it.msgId}`;
    if (renewing.has(k)) return renewing.get(k);
    const job = (async () => {
      try {
        const isMass = x => (x.mass != null ? !!x.mass : Number(x.msgId) < 1e9); // bulk messages count from a far smaller number
        const mass = isMass(it), live = String(peer) === String(state.peerId);
        const own = mass ? 'beforeMassMessageId' : 'beforeMessageId', other = mass ? 'beforeMessageId' : 'beforeMassMessageId';
        // A page is the newest messages below both marks, of both kinds. The
        // mark of the other kind starts at the nearest item of that kind sent
        // after this one; if the page still ends above the message, it is
        // moved down by what came back — three pages at most.
        const at = time(it);
        let mark = null;
        for (const x of itemsOf(peer)) {
          if (isMass(x) === mass || time(x) < at) continue;
          if (!mark || time(x) < time(mark)) mark = x;
        }
        let markId = mark ? Number(mark.msgId) + 1 : null, m = null;
        // taken now: the page read below renews this very item on its way in
        const was = it.full + '|' + it.thumb + '|' + it.stream + '|' + it.trailer;
        for (let turn = 0; turn < 3 && !m; turn++) {
          const p = new URLSearchParams();
          p.set(own, String(Number(it.msgId) + 1));
          if (markId != null) p.set(other, String(markId));
          p.set('uniq', Math.random().toString(36).slice(2, 12));
          const res = await fetch(`${state.apiOrigin}/api/front/v2/users/${uid}/conversations/${peer}?${p}`,
            { credentials: 'include', headers: { Accept: 'application/json' } });
          if (!res.ok) return null;
          const d = await res.json();
          if (!d || !Array.isArray(d.messages) || !d.messages.length) return null;
          if (live && String(peer) === String(state.peerId)) ingest(d, true); // the neighbours' links are as old: renew them on the way
          m = d.messages.find(x => String(x.id) === String(it.msgId) && (x.kind === 'massMessage') === mass) || null;
          const low = d.messages.filter(x => (x.kind === 'massMessage') !== mass && typeof x.id === 'number').reduce((a, x) => Math.min(a, x.id), Infinity);
          if (!isFinite(low) || low === markId) break;
          markId = low;
        }
        const fresh = m && extractItems(m, peer).find(x => x.key === it.key);
        if (!fresh) return null;
        renew(it, fresh);
        if (live && String(peer) === String(state.peerId)) { saveCache(); changed(); }
        return { item: it, changed: was !== it.full + '|' + it.thumb + '|' + it.stream + '|' + it.trailer };
      } catch (e) { return null; }
    })();
    renewing.set(k, job);
    setTimeout(() => renewing.delete(k), 30000);
    return job;
  }

  const nameOf = peer => (SCE.inbox && SCE.inbox.nameOf && SCE.inbox.nameOf(peer)) || (SCE.modelNames && SCE.modelNames[peer]) || '';
  const MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'application/vnd.apple.mpegurl': 'm3u8', 'application/x-mpegurl': 'm3u8' };
  const time = it => { const t = Date.parse(it.createdAt); return isNaN(t) ? 0 : t; };

  SCE.media = {
    state,
    urlPath,
    isLocked, isPaid, nameOf,
    onConversation({ url, userId, peerId, data }) {
      setConversation(String(userId), String(peerId), url);
      ingest(data);
      changed();
    },
    loadAll,
    // one more page of older messages (the gallery asks as its end comes near)
    more() { return state.crawling ? Promise.resolve(0) : loadPage(); },
    resume() { state.done = false; state.note = ''; state.failed = false; return loadAll(); },
    stop() { stopRequested = true; },
    forget(peer) {
      const other = peer && String(peer) !== String(state.peerId);
      try { localStorage.removeItem(other ? `${PREFIX}${myId()}:${peer}` : cacheKey()); } catch (e) {}
      shelf = null;
      if (!other) { stopRequested = true; clearTimeout(saveTimer); saveTimer = 0; reset(true); }
      changed();
    },
    refresh,
    // Everybody whose media is known: the open conversation first, then the
    // saved ones, biggest first.
    people() {
      const out = [], cur = state.peerId ? String(state.peerId) : '';
      if (cur) out.push({ peerId: cur, name: nameOf(cur), count: state.items.size, live: true });
      const rest = [];
      for (const [peer, items] of library()) if (peer !== cur) rest.push({ peerId: peer, name: nameOf(peer), count: items.length, live: false });
      rest.sort((a, b) => b.count - a.count);
      return out.concat(rest);
    },
    // Items for display.
    //   filter  all | photo | video | locked | trailer
    //   peer    null: the open conversation · '*': everybody · an id: that person (from the saved catalog)
    //   from    any | them | me
    //   sort    new | old
    // counts are per kind for what the other choices leave, so a badge is the
    // number its chip would show.
    list({ filter = 'all', dedupe = true, sort = 'new', peer = null, from = 'any', q = '' } = {}) {
      let arr;
      if (peer === '*') {
        arr = [...state.items.values()];
        const cur = state.peerId ? String(state.peerId) : '';
        for (const [p, items] of library()) if (p !== cur) arr = arr.concat(items);
      } else arr = itemsOf(peer || state.peerId || '');
      if (from === 'me') arr = arr.filter(it => it.fromMe);
      else if (from === 'them') arr = arr.filter(it => !it.fromMe);
      const needle = String(q || '').trim().toLowerCase();
      if (needle) arr = arr.filter(it => (it.title || '').toLowerCase().includes(needle) || (nameOf(it.peerId) || '').toLowerCase().includes(needle));
      arr.sort((a, b) => time(b) - time(a) || (Number(b.msgId) - Number(a.msgId)) || (a.key < b.key ? -1 : 1));
      let hidden = 0;
      if (dedupe) {
        const seen = new Set(), out = [];
        for (const it of arr) {
          if (seen.has(it.sig)) continue;
          seen.add(it.sig); out.push(it);
        }
        hidden = arr.length - out.length;
        arr = out;
      }
      const counts = { all: arr.length, photo: 0, video: 0, locked: 0, trailer: 0 };
      for (const it of arr) {
        counts[it.type === 'video' ? 'video' : 'photo']++;
        if (isLocked(it)) counts.locked++;
        if (it.type === 'video' && !it.stream && it.trailer) counts.trailer++;
      }
      if (filter === 'trailer') arr = arr.filter(it => it.type === 'video' && !it.stream && it.trailer);
      else if (filter === 'locked') arr = arr.filter(isLocked);
      else if (filter !== 'all') arr = arr.filter(it => it.type === filter);
      if (sort === 'old') arr.reverse();
      return { items: arr, hidden, counts };
    },
    // the file itself: the full picture, the video, or — locked — its trailer
    downloadUrl(it) {
      return it.type === 'photo' ? (it.full || it.thumb || '') : (it.stream || it.trailer || '');
    },
    // sc_<who>_<date>_<time>_<title or kind>_<id>.<ext>; the type the server
    // names (mime) decides the extension when it is known
    fileName(it, mime) {
      const url = SCE.media.downloadUrl(it);
      let ext = MIME[String(mime || '').split(';')[0].trim().toLowerCase()];
      if (!ext) ext = (urlPath(url).match(/\.(jpe?g|png|webp|gif|avif|mp4|m4v|mov|webm|m3u8)$/i) || [])[1];
      if (!ext) ext = it.type === 'photo' ? 'jpg' : (/\.m3u8(\?|$)/i.test(url) ? 'm3u8' : 'mp4');
      const clean = s => String(s || '').normalize('NFKD').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
      const d = new Date(it.createdAt), two = n => String(n).padStart(2, '0');
      const stamp = isNaN(d) ? '' : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
      const id = clean(String(it.key || it.msgId || '').replace(':', '-'));
      const what = clean(it.title) || (it.type === 'photo' ? 'photo' : it.stream ? 'video' : 'trailer');
      return ['sc', clean(nameOf(it.peerId)), stamp, what, id].filter(Boolean).join('_') + '.' + ext.toLowerCase().replace('jpeg', 'jpg');
    },
  };
})();
