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
