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
