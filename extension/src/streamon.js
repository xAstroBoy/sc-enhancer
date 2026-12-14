// SC Enhancer — StreaMonitor remote control.
// Finds StreaMonitor web servers on the local network, keeps one selected, and
// registers / removes models on it (normal "SC", VR "SCVR", or both "SC*").
// All HTTP goes through the background worker (see background.js).
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const ext = SCE.ext;

  // Per instance, for the panel (ui.js):
  //   auth      'ok' | 'trying' | 'pending' | 'failed' | 'offline'
  //             ('pending' = StreaMonitor shows its approval popup and waits for a click)
  //   authError short text for 'pending' / 'failed' / 'offline'
  //   authVia   'token' (saved session) | 'extension' (approved on StreaMonitor) | 'default' (admin / admin)
  const S = (SCE.streamon = {
    instances: [],   // [{ base, name, user, token, lastSeen, info, auth, authError, authVia }]
    active: '',      // base url of the chosen instance
    picked: false,   // the user chose `active` (S.select); otherwise the first signed-in one is taken
    models: null,    // models on the active instance (from /api/models)
    busy: false,
    note: '',
    scanning: false,
    scanBases: '',   // "192.168.1, 10.0.0" — /24 ranges to probe besides localhost
    scanPorts: [5000],
  });
  const changed = () => SCE.emit('streamon');
  const send = msg => new Promise(resolve => {
    try { ext.runtime.sendMessage(msg, r => resolve(ext.runtime.lastError ? { ok: false, status: 0, error: 'extension' } : r)); }
    catch (e) { resolve({ ok: false, status: 0, error: 'extension' }); }
  });
  const norm = u => String(u || '').trim().replace(/\/+$/, '').replace(/^(?!https?:\/\/)/, 'http://');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const short = (t, n = 150) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  const SCAN_EVERY = 5 * 60e3;      // look for new recorders
  const RETRY_FAILED = 30 * 60e3;   // try a refused sign-in again
  const APPROVAL_WAIT = 120e3;      // how long one request waits for the click on StreaMonitor
  const APPROVAL_POLL = 2000;
  const DENIED_FOR = 24 * 3600e3;   // after "Deny", ask again only on Rescan
  const timing = (S.timing = { SCAN_EVERY, RETRY_FAILED, APPROVAL_WAIT, APPROVAL_POLL });

  async function save() {
    // the sign-in progress is of this page only; the result (token, authVia) is kept
    const instances = S.instances.map(i => Object.assign({}, i, { auth: undefined, authError: undefined }));
    await SCE.storage.set('streamon', { instances, active: S.active, picked: S.picked, scanBases: S.scanBases });
  }
  let loaded = false;
  async function load() {
    const d = (await SCE.storage.get('streamon')) || {};
    S.instances = d.instances || [];
    for (const i of S.instances) { i.auth = 'trying'; i.authError = ''; }
    S.active = d.active || (S.instances[0] && S.instances[0].base) || '';
    S.picked = !!d.picked;
    S.scanBases = d.scanBases || '';
    loaded = true;
  }
  const inst = base => S.instances.find(i => i.base === (base || S.active));
  // the same server under its two local names
  const alias = base => /\/\/127\.0\.0\.1(?=[:/]|$)/.test(base) ? base.replace('//127.0.0.1', '//localhost')
    : /\/\/localhost(?=[:/]|$)/.test(base) ? base.replace('//localhost', '//127.0.0.1') : '';

  async function api(method, path, body, base, retried) {
    const i = inst(base);
    if (!i) return { ok: false, status: 0, error: 'no-instance' };
    const r = await send({ type: 'smFetch', url: i.base + path, method, token: i.token, body });
    // session gone (StreaMonitor restarted, password changed): sign in again without a word, then repeat
    if (r.status === 401 && !retried) {
      i.token = ''; await save();
      if (await connect(i.base)) return api(method, path, body, base, true);
    }
    return r;
  }

  // ---------- automatic sign-in ----------
  const setAuth = (i, auth, error, via) => {
    i.auth = auth; i.authError = error || '';
    if (via) i.authVia = via;
    if (auth === 'ok') { i.failedAt = 0; i.alive = true; i.lastSeen = Date.now(); }
    if (auth === 'failed') i.failedAt = Date.now();
    changed();
  };
  // The first signed-in recorder becomes the active one, unless the user chose one that works.
  async function pickActive() {
    const cur = inst(S.active);
    if (cur && (cur.auth === 'ok' || (S.picked && cur.auth !== 'failed' && cur.auth !== 'offline'))) return;
    const first = S.instances.find(i => i.auth === 'ok');
    if (!first || first === cur) return;
    S.active = first.base; S.models = null;
    await save(); changed();
    S.refresh();
  }

  // This browser's key for StreaMonitor's "Always allow" list: made once, kept.
  let clientId = '';
  async function getClientId() {
    if (clientId) return clientId;
    let id = await SCE.storage.get('streamonClient');
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(id || '')) {
      const b = new Uint8Array(24);
      crypto.getRandomValues(b);
      id = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      await SCE.storage.set('streamonClient', id);
    }
    return (clientId = id);
  }

  const tokenWorks = async (i, token) => {
    const r = await send({ type: 'smFetch', url: i.base + '/api/status', token, timeout: 4000 });
    return r.status === 200 && !!r.data && typeof r.data === 'object';
  };
  // Another tab may have signed in to this recorder already: take its session.
  async function adoptStored(i) {
    const d = (await SCE.storage.get('streamon')) || {};
    const o = (d.instances || []).find(x => x.base === i.base);
    if (!o || !o.token || o.token === i.token || o.token === 'open') return false;
    if (!(await tokenWorks(i, o.token))) return false;
    i.token = o.token; i.user = o.user || i.user;
    return true;
  }

  async function viaDefault(i) {
    for (const user of [...new Set([i.user || 'admin', 'admin'])]) {
      const r = await send({ type: 'smFetch', url: i.base + '/api/auth/login', method: 'POST', body: { username: user, password: 'admin' } });
      if (r.ok && r.data && r.data.token) { i.token = r.data.token; i.user = user; return true; }
      if (r.status !== 401) break;
    }
    return false;
  }

  // POST /api/auth/extension: StreaMonitor gives a session at once to a browser on its
  // "Always allow" list; for any other it shows a popup and answers 202 until
  // somebody clicks. Builds without the route answer 404.
  // -> true | { error } | { missing: true }
  async function viaExtension(i, user) {
    if (!user && i.extDenied && Date.now() - i.extDenied < DENIED_FOR) return { error: 'The request was denied on StreaMonitor. Press Rescan to ask again.' };
    if (!user && i.extTimedOut && Date.now() - i.extTimedOut < timing.RETRY_FAILED) return { error: 'Nobody approved the request on StreaMonitor. Press Rescan to ask again.' };
    const body = { clientId: await getClientId(), name: 'SC Enhancer' };
    const until = Date.now() + timing.APPROVAL_WAIT;
    for (;;) {
      const r = await send({ type: 'smFetch', url: i.base + '/api/auth/extension', method: 'POST', body });
      const msg = r.data && (r.data.error || r.data.message);
      if (r.status === 200 && r.data && r.data.token) {
        i.token = r.data.token; i.user = r.data.username || i.user; i.extDenied = 0; i.extTimedOut = 0;
        return true;
      }
      if (r.status === 202) {
        if (Date.now() > until) { i.extTimedOut = Date.now(); return { error: 'Nobody approved the request on StreaMonitor in time. Press Rescan to ask again.' }; }
        setAuth(i, 'pending', `Approve the request on StreaMonitor (${i.name})`);
        await sleep(timing.APPROVAL_POLL);
        if (await adoptStored(i)) return true;
        continue;
      }
      if (r.status === 404 || r.status === 405) return { missing: true };
      if (r.status === 403 && /denied/i.test(msg || '')) i.extDenied = Date.now();
      return { error: short(msg || (r.status ? `HTTP ${r.status}` : r.error || 'not reachable')) };
    }
  }

  // One recorder: is it there, does a saved session still work, else sign in.
  // Order: saved session, the default login (silent, covers an untouched
  // StreaMonitor), then the extension sign-in, which may need one click on
  // StreaMonitor. A browser that was approved before asks that way first.
  async function chain(i, user) {
    const p = await send({ type: 'smProbe', base: i.base });
    if (!p) { i.alive = false; setAuth(i, 'offline', 'Not reachable'); return false; }
    i.alive = true; i.lastSeen = Date.now();
    if (p.info) i.info = p.info;
    if (i.auth !== 'ok') setAuth(i, 'trying');
    const done = async via => { setAuth(i, 'ok', '', via); await save(); await pickActive(); return true; };

    if (!p.auth) { // no password set on this recorder: every call is accepted
      if (!i.token) i.token = 'open';
      return done('token');
    }
    if (i.token === 'open') i.token = '';
    if (i.token) {
      const r = await send({ type: 'smFetch', url: i.base + '/api/status', token: i.token, timeout: 4000 });
      if (r.status === 200) return done(i.authVia === 'extension' || i.authVia === 'default' ? i.authVia : 'token');
      // no answer is not a refusal: keep the session for the next try
      if (r.status !== 401) { setAuth(i, 'offline', short(r.error || `HTTP ${r.status}`)); return false; }
    }
    if (await adoptStored(i)) return done('token');
    i.token = '';

    let ext = null;
    if (i.authVia === 'extension') { ext = await viaExtension(i, user); if (ext === true) return done('extension'); }
    if (await viaDefault(i)) return done('default');
    if (!ext) { ext = await viaExtension(i, user); if (ext === true) return done('extension'); }

    setAuth(i, 'failed', ext.missing ? 'This StreaMonitor build cannot approve extensions and the default login was refused. Enter its password.' : ext.error);
    await save(); await pickActive();
    return false;
  }
  const chains = new Map();
  function connect(base, user) {
    const i = inst(base);
    if (!i) return Promise.resolve(false);
    if (!chains.has(i.base)) {
      chains.set(i.base, chain(i, !!user).catch(e => { setAuth(i, 'failed', short(e && e.message || e)); return false; }).finally(() => chains.delete(i.base)));
    }
    return chains.get(i.base);
  }

  // Sweep localhost and the local subnets (background.js smScan) and add what answers.
  async function discover(user) {
    if (S.scanning) return [];
    S.scanning = true; if (user) S.note = ''; changed();
    try {
      await SCE.storage.set('streamonScanAt', Date.now());
      const bases = S.scanBases.split(/[,\s]+/).filter(Boolean);
      const r = await send({ type: 'smScan', bases, ports: S.scanPorts });
      const found = ((r && r.found) || []).filter(f => inst(f.base) || !inst(alias(f.base)));
      let added = 0;
      for (const f of found) if (!inst(f.base)) { S.instances.push({ base: f.base, name: f.base.replace(/^https?:\/\//, ''), user: 'admin', token: '', lastSeen: Date.now(), alive: true, info: f.info, auth: 'trying', authError: '' }); added++; }
      for (const f of found) { const i = inst(f.base); i.alive = true; i.lastSeen = Date.now(); }
      if (!S.active && S.instances[0]) S.active = S.instances[0].base;
      if (user) {
        const nets = (r && r.subnets && r.subnets.length) ? ` on ${r.subnets.map(x => x + '.0/24').join(', ')}` : '';
        S.note = found.length ? `${found.length} instance${found.length > 1 ? 's' : ''} found${nets}${added ? `, ${added} new` : ''}` :
          `Nothing answered on port ${S.scanPorts.join('/')}${nets} (${r ? r.probed : 0} addresses tried). If the recorder is on another subnet, add its range below or its address by hand.`;
      }
      await save();
      return found;
    } finally { S.scanning = false; changed(); }
  }

  // Entry point, no input needed: sign in to every known recorder, look for
  // new ones (at most once a minute across tabs here, every 5 minutes after),
  // sign in to those too, and show the active one.
  let connecting = null;
  S.autoConnect = (opts = {}) => {
    if (connecting) return connecting;
    return (connecting = (async () => {
      if (!loaded) await load();
      changed();
      // the active recorder shows its models as soon as it is signed in, whatever the others do
      const signIn = base => connect(base, opts.user).then(ok => { if (ok && base === S.active) S.refresh(); return ok; });
      const known = Promise.all(S.instances.map(i => signIn(i.base)));
      const last = Number(await SCE.storage.get('streamonScanAt')) || 0;
      const due = opts.scan === true || (opts.scan !== false && (!S.instances.length ? Date.now() - last > 20e3 : Date.now() - last > (opts.every || 60e3)));
      if (due) {
        const found = await discover(false);
        await Promise.all(found.map(f => signIn(f.base)));
      }
      await known;
      await pickActive();
      const cur = inst();
      if (cur && cur.auth === 'ok') await S.refresh();
      return S.instances.filter(i => i.auth === 'ok').length;
    })().finally(() => { connecting = null; }));
  };
  // Every minute: recorders that were offline, sign-ins that failed a while ago, and the 5-minute sweep.
  async function upkeep() {
    if (connecting || S.scanning || (typeof document !== 'undefined' && document.hidden)) return;
    for (const i of S.instances) {
      if (i.auth === 'offline' || (i.auth === 'failed' && Date.now() - (i.failedAt || 0) > timing.RETRY_FAILED)) connect(i.base);
    }
    const last = Number(await SCE.storage.get('streamonScanAt')) || 0;
    if (Date.now() - last >= timing.SCAN_EVERY) S.autoConnect({ scan: true });
  }

  S.addInstance = async (url, name) => {
    const base = norm(url);
    if (!/^https?:\/\/[^/\s]+$/.test(base)) { S.note = 'Enter a URL like http://192.168.1.20:5000'; changed(); return false; }
    let i = inst(base);
    if (!i) { i = { base, name: name || base.replace(/^https?:\/\//, ''), user: 'admin', token: '', lastSeen: 0, auth: 'trying', authError: '' }; S.instances.push(i); }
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
  S.select = async base => { S.active = base; S.picked = true; S.models = null; await save(); changed(); S.refresh(); };

  // Sign in to one recorder (saved session, default login, extension approval).
  // Both names are kept for older callers.
  S.autoLogin = base => connect(base);
  S.probe = async base => {
    const ok = await connect(base);
    if (ok && inst(base) === inst()) S.refresh();
  };

  // "Rescan": the sweep, with its result as a note, and a new try (popup
  // included) for every recorder that is not signed in.
  S.scan = async () => {
    if (S.scanning) return;
    for (const i of S.instances) { i.extDenied = 0; i.extTimedOut = 0; }
    await discover(true);
    await Promise.all(S.instances.filter(i => i.auth !== 'ok').map(i => connect(i.base, true)));
    await pickActive();
    const cur = inst();
    if (cur && cur.auth === 'ok') S.refresh();
  };

  // Manual fallback: the user types the StreaMonitor credentials into the panel; only the token is kept.
  S.login = async (base, user, password, silent) => {
    const i = inst(base); if (!i) return false;
    S.busy = true; changed();
    try {
      const r = await send({ type: 'smFetch', url: i.base + '/api/auth/login', method: 'POST', body: { username: user, password } });
      if (r.ok && r.data && r.data.token) {
        i.token = r.data.token; i.user = user; S.note = '';
        setAuth(i, 'ok', '', 'token');
        await save(); await pickActive(); S.refresh();
        return true;
      }
      if (!silent) S.note = r.status === 401 ? 'Wrong username or password' : `Login failed (${r.error || r.status})`;
      return false;
    } finally { S.busy = false; changed(); }
  };

  // One refresh at a time per recorder; callers that overlap share it.
  let refreshing = null;
  S.refresh = () => {
    if (refreshing && refreshing.base === S.active) return refreshing.done;
    const mine = (refreshing = { base: S.active, done: null });
    mine.done = refreshNow().finally(() => { if (refreshing === mine) refreshing = null; });
    return mine.done;
  };
  const refreshNow = async () => {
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

  // Starts by itself: nothing else has to call autoConnect.
  SCE.ready.then(async () => {
    await load();
    changed();
    S.autoConnect();
    setInterval(() => { if (S.active && !document.hidden) S.refresh(); }, 30000);
    setInterval(upkeep, 60000);
  });
})();
