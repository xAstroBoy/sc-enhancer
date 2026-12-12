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
