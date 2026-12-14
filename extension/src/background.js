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
// LAN hosts are not in host_permissions, so every call is a real cross-origin
// request and the browser adds `Origin: chrome-extension://<id>` (moz-extension://
// in Firefox). StreaMonitor's extension sign-in (POST /api/auth/extension, see
// streamon.js) relies on that header, so nothing here may be routed through a
// page or a proxy that would replace it.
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
  // this machine answers under both of its names: keep one
  for (let i = found.length - 1; i >= 0; i--) {
    if (found[i].base.includes('://localhost:') && found.some(f => f.base === found[i].base.replace('://localhost:', '://127.0.0.1:'))) found.splice(i, 1);
  }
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
  if (msg.type === 'lotteryTick') { lotteryTick('manual').then(() => readStore('bgLottery')).then(r => sendResponse(r.bgLottery || null)); return true; }
  // a Stripchat tab reports what its own giveaway calls did, so the status log and the notifications cover both paths
  if (msg.type === 'lotteryLog') { lotteryLog(String(msg.text || '').slice(0, 200), !!msg.bad); return; }
  if (msg.type === 'lotteryNotify') { lotteryNotify(msg); return; }
});
ext.action && ext.action.onClicked && ext.action.onClicked.addListener(() => {
  ext.tabs.create({ url: ext.runtime.getURL('finder.html') });
});

// ---------- giveaway service ----------
// Runs on an alarm every minute while the browser is up, with no Stripchat
// tab needed: the same calls the page makes, with the site's login cookies
// plus the account token and csrf fields. Those come from the last Stripchat
// tab (content.js stores them in `lotteryAuth`) and are renewed here from the
// site's config call, so the worker can be killed and restarted at any time.
//
// An open Stripchat tab does the same work from the page itself. Both share
// the per-giveaway record in storage (`lottery`), stamp their attempts there
// and leave each other a short head start, so nothing is done twice. A tab
// that is merely open (asleep, discarded, crashed) no longer stops the worker.
//
// storage written here:
//   bgLottery    { at, note, ok, auth: 'ok'|'expired'|'', authNotified, authFailAt,
//                  giveaway: { id, applyEndedAt, claimEndedAt, status, entered, won, claimed },
//                  log: [{ at, text, bad, n }] }      what the Giveaway tab shows
//   lottery      id -> { id, t, entered, enterTried, enterTries, enterAt, enterErr,
//                        won, claimTries, claimAt, claimErr, claimed, by, wonNotified }
//   lotteryAuth  { meId, auth, csrf, fv, xcsrf, at, src }
//   lotteryEvent { at, id, kind, text, tone, from }   open tabs show it as a toast
const SITE = 'https://stripchat.com';
const SITE_TABS = '*://*.stripchat.com/*';
const LOTTERY_ALARM = 'sce-lottery';
const LOTTERY_DRAW_ALARM = 'sce-lottery-draw';
const LOTTERY_MAX_ENTER = 6;      // attempts per giveaway, spaced out
const LOTTERY_MAX_CLAIM = 8;      // the claim window is ten minutes: one try a minute
const LOTTERY_TAB_FRESH = 100e3;  // a tab polled this recently: it is alive
const LOTTERY_TAB_GRACE = 120e3;  // how long a live tab gets to enter a new giveaway first
const LOTTERY_AUTH_RETRY = 10 * 60e3; // signed out: look again this often, not every minute
let bgSession = null; // { meId, csrf, auth, fv, xcsrf, at, src }

async function readStore(keys) { try { return await ext.storage.local.get(keys); } catch (e) { return {}; } }
async function writeStore(obj) { try { await ext.storage.local.set(obj); } catch (e) {} }

function uniq() { let s = ''; while (s.length < 16) s += Math.random().toString(36).slice(2); return s.slice(0, 16); }

// when the account token (a JWT) runs out, in ms; 0 if it cannot be read
function jwtExp(token) {
  try {
    const p = JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p && p.exp ? p.exp * 1000 : 0;
  } catch (e) { return 0; }
}

function sessionStale(s, now) {
  if (!s || !s.meId || !s.auth || !s.csrf) return true;
  const exp = jwtExp(s.auth);
  if (exp && exp - now < 10 * 60e3) return true;
  const renew = s.csrf.csrfNotifyTimestamp ? Date.parse(s.csrf.csrfNotifyTimestamp) : 0;
  if (renew && now > renew) return true;
  return now - (s.at || 0) > 6 * 3600e3;
}

// The newer session scheme keeps its csrf value in a readable cookie and
// repeats it in a header. Needs the "cookies" permission; without it the value
// the last tab saw is used.
async function csrfCookie() {
  try {
    if (!ext.cookies) return '';
    const c = await ext.cookies.get({ url: SITE + '/', name: '__Secure-csrf_token' });
    return (c && c.value) || '';
  } catch (e) { return ''; }
}

// login + csrf + jwt from the site's config call; release version from the page html.
// Returns null when the site says nobody is signed in; throws when it cannot be asked.
async function bgLogin() {
  const prev = bgSession || {};
  const headers = { Accept: '*/*' };
  if (prev.fv) headers['front-version'] = prev.fv;
  const r = await fetch(`${SITE}/api/front/v3/config/initial-dynamic?requestPath=%2F&timezoneOffset=${new Date().getTimezoneOffset()}`, { credentials: 'include', headers });
  if (!r.ok) { const e = new Error(`sign-in check refused (HTTP ${r.status})`); e.status = r.status; throw e; }
  const j = await r.json();
  const d = (j && j.initialDynamic) || j || {};
  const u = d.user;
  if (!u || u.id == null) { bgSession = null; return null; } // not logged in
  let fv = prev.fv;
  if (!fv) {
    try {
      const html = await (await fetch(`${SITE}/`, { credentials: 'include' })).text();
      const m = html.match(/release_version:\s*([\d.]+)/);
      if (m) fv = m[1];
    } catch (e) {}
  }
  bgSession = { meId: String(u.id), auth: d.jwtToken || prev.auth || '', fv: fv || '', xcsrf: (await csrfCookie()) || prev.xcsrf || '',
    csrf: d.csrfToken ? { csrfToken: d.csrfToken, csrfTimestamp: d.csrfTimestamp, csrfNotifyTimestamp: d.csrfNotifyTimestamp } : (prev.csrf || null),
    at: Date.now(), src: 'bg', fresh: true };
  const keep = Object.assign({}, bgSession); delete keep.fresh;
  await writeStore({ lotteryAuth: keep });
  return bgSession;
}

// One call, the way the site makes it. `xs` adds the newer session headers.
async function bgFetch(method, path, xs) {
  const s = bgSession || {};
  const headers = { Accept: '*/*', 'Content-Type': 'application/json' };
  if (s.fv) headers['front-version'] = s.fv;
  if (s.auth) headers.authorization = s.auth;
  if (xs && s.xcsrf) { headers['X-Session-CSRF'] = s.xcsrf; headers['X-Session-Verify'] = '1'; }
  const opts = { method, credentials: 'include', headers };
  if (method !== 'GET') {
    if (!s.csrf) return { ok: false, status: 0, error: 'no csrf token' };
    opts.body = JSON.stringify(Object.assign({}, s.csrf, { uniq: uniq() }));
  }
  try {
    const res = await fetch(SITE + path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) {}
    let error = '';
    if (!res.ok) {
      const d = data && typeof data === 'object' ? data : {};
      error = String(d.description || d.error || d.message || '').slice(0, 100);
      error = error ? `${error}, HTTP ${res.status}` : `HTTP ${res.status}`;
    }
    // the newer session scheme names its refusals here (invalid_token, revoked, stale, csrf)
    let sessionError = '';
    try { sessionError = (res.headers && res.headers.get('x-session-error')) || ''; } catch (e) {}
    if (sessionError) error += ` [session: ${sessionError}]`;
    return { ok: res.ok, status: res.status, data, error, sessionError };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: 'network: ' + String((e && e.message) || e).slice(0, 60) };
  }
}

const refused = r => r.status === 401 || r.status === 403;

// A call that needs the account. Refused → renew what we hold, one step at a
// time, and try again: (1) a fresh token + csrf from the config call, (2) the
// newer session headers, (3) the site's own token refresh, then those headers.
// `authLost` is set when the site says nobody is signed in, or all of it failed.
async function bgAuthed(method, path) {
  let r = await bgFetch(method, path, false);
  if (!refused(r)) return r;
  // A write refused with 403 while the token and csrf are recent is the site's
  // answer about the giveaway (closed, not allowed), not a lost sign-in: the
  // read just before it was accepted. Repeating it four ways would only spam.
  const write = method !== 'GET';
  if (write && r.status === 403 && !r.sessionError && bgSession && Date.now() - (bgSession.at || 0) < 10 * 60e3) return r;
  if (!(bgSession && bgSession.fresh)) {
    let s = null;
    try { s = await bgLogin(); } catch (e) { r.error += `; ${e.message}`; s = bgSession; }
    if (!s) { r.authLost = true; return r; }
    r = await bgFetch(method, path, false);
    if (!refused(r)) return r;
  }
  if (write && r.status === 403 && !r.sessionError) return r;
  bgSession.xcsrf = (await csrfCookie()) || bgSession.xcsrf || '';
  if (bgSession.xcsrf) {
    r = await bgFetch(method, path, true);
    if (!refused(r)) return r;
    try {
      const headers = { Accept: '*/*', 'Content-Type': 'application/json' };
      if (bgSession.fv) headers['front-version'] = bgSession.fv;
      const t = await fetch(SITE + '/oauth2/token', { method: 'POST', credentials: 'include', headers, body: '{}' });
      if (t.ok) {
        bgSession.xcsrf = (await csrfCookie()) || bgSession.xcsrf;
        r = await bgFetch(method, path, true);
        if (!refused(r)) return r;
      }
    } catch (e) {}
  }
  r.authLost = true;
  return r;
}

// Browser notifications. One id per subject, so a repeat replaces instead of piling up.
// The icon path is resolved from the extension root: the worker lives in src/,
// and a path that does not load makes the browser drop the whole notification.
function notify(key, title, message) {
  try {
    if (!ext.notifications) return;
    const p = ext.notifications.create('sce-lottery-' + key, { type: 'basic', iconUrl: ext.runtime.getURL('icon.png'), title, message, priority: 2 });
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
function unnotify(key) {
  try { const p = ext.notifications && ext.notifications.clear('sce-lottery-' + key); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}

// Everything that touches `bgLottery` runs one after the other.
let lotteryQueue = Promise.resolve();
const lotterySerial = fn => { const p = lotteryQueue.then(fn, fn); lotteryQueue = p.catch(() => {}); return p; };

function pushLog(status, text, bad) {
  const log = Array.isArray(status.log) ? status.log : (status.log = []);
  const last = log[log.length - 1];
  if (last && last.text === text) { last.at = Date.now(); last.n = (last.n || 1) + 1; }
  else log.push({ at: Date.now(), text, bad: !!bad });
  if (log.length > 30) log.splice(0, log.length - 30);
}

// a line from a tab's own giveaway calls
function lotteryLog(text, bad) {
  if (!text) return Promise.resolve();
  return lotterySerial(async () => {
    const status = (await readStore('bgLottery')).bgLottery || { at: 0, note: '' };
    pushLog(status, text, bad);
    await writeStore({ bgLottery: status });
  });
}

// a tab claimed (or failed to claim) a prize: the browser notification is ours to show
function lotteryNotify(msg) {
  const id = String(msg.id || '');
  if (msg.kind === 'claimed') notify('won-' + id, `You won giveaway #${id}`, 'The prize was claimed for you.');
  else if (msg.kind === 'claimFailed') notify('won-' + id, `You won giveaway #${id}`, `The prize could not be claimed (${String(msg.error || 'unknown error').slice(0, 80)}). Claim it on Stripchat before the window closes.`);
  else if (msg.kind === 'won') notify('won-' + id, `You won giveaway #${id}`, 'Claim the prize on Stripchat before the window closes.');
}

// read-modify-write one giveaway's record, so a tab's own writes are never lost
async function patchLottery(id, fields) {
  const lottery = (await readStore('lottery')).lottery || {};
  lottery[id] = Object.assign({ id, t: Date.now(), claimTries: 0 }, lottery[id], fields);
  for (const old of Object.keys(lottery).sort((a, b) => Number(b) - Number(a)).slice(20)) delete lottery[old];
  await writeStore({ lottery });
  return lottery[id];
}

const hhmm = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function lotteryTick(reason) { return lotterySerial(() => lotteryRun(reason)); }

async function lotteryRun(reason) {
  const now = Date.now();
  const st = await readStore(['settings', 'lotteryAuth', 'bgLottery', 'lotteryTab']);
  const settings = st.settings || {};
  const prev = st.bgLottery || {};
  const status = { at: now, note: '', ok: true, auth: prev.auth || '', authNotified: !!prev.authNotified, authFailAt: prev.authFailAt || 0,
    giveaway: prev.giveaway, log: Array.isArray(prev.log) ? prev.log.slice(-30) : [] };
  const done = async (note, bad) => {
    status.note = note; status.ok = !bad;
    if (bad) pushLog(status, note, true);
    await writeStore({ bgLottery: status });
    return status;
  };
  const say = (id, kind, text, tone) => { pushLog(status, text, tone === 'bad'); return writeStore({ lotteryEvent: { at: Date.now(), id, kind, text, tone: tone || '', from: 'bg' } }); };
  const authLost = why => {
    status.auth = 'expired'; status.authFailAt = now;
    if (!status.authNotified) {
      status.authNotified = true;
      notify('auth', 'SC Enhancer: giveaways are paused', 'Your Stripchat sign-in ran out. Open stripchat.com once and the extension carries on entering giveaways.');
    }
    return done(`${why}: open Stripchat once to sign in again`, true);
  };
  const autoEnter = settings.lotteryAutoEnter !== false, autoClaim = settings.lotteryAutoClaim !== false;
  if (settings.lotteryBackground === false) return done('off');
  if (!autoEnter && !autoClaim) return done('auto-enter and auto-claim are off');

  // what a tab stored since we last looked wins over what we hold
  const stored = st.lotteryAuth;
  if (stored && stored.meId && (!bgSession || (stored.at || 0) > (bgSession.at || 0))) bgSession = Object.assign({}, stored);
  if (bgSession) bgSession.fresh = false; // "renewed during this run", see bgAuthed
  const tabJustSignedIn = !!(stored && stored.src === 'tab' && now - (stored.at || 0) < 10 * 60e3);
  if (status.auth === 'expired' && reason !== 'manual' && now - status.authFailAt < LOTTERY_AUTH_RETRY && !(stored && (stored.at || 0) > status.authFailAt)) {
    status.note = prev.note || 'signed out: open Stripchat once to sign in again'; status.ok = false;
    await writeStore({ bgLottery: status });
    return status;
  }
  try {
    if (sessionStale(bgSession, now)) {
      const had = bgSession;
      let s = null;
      try { s = await bgLogin(); }
      catch (e) {
        if (e.status === 401 || e.status === 403) return authLost(e.message);
        if (!had || !had.meId || !had.auth) return done(`${e.message || e}`.slice(0, 120), true);
        bgSession = had; s = had; // the site could not be asked: carry on with what we hold
      }
      if (!s) return authLost(tabJustSignedIn ? 'a tab is signed in, but the site does not see the sign-in from the extension (its cookies are not sent to the background)' : 'not signed in to Stripchat');
    }
    const meId = String(bgSession.meId);
    const cur = await bgFetch('GET', '/api/front/v2/lottery', false);
    if (cur.status === 404 || (cur.ok && (!cur.data || cur.data.id == null))) return done('no giveaway is running right now');
    if (!cur.ok) return done(`could not read the giveaway (${cur.error})`, true);
    const g = cur.data;
    const id = String(g.id);
    const applyEnd = Date.parse(g.applyEndedAt), claimEnd = Date.parse(g.claimEndedAt);
    // look again right after the draw, without waiting for the next minute
    try { if (ext.alarms && applyEnd > now && applyEnd - now < 6 * 3600e3) ext.alarms.create(LOTTERY_DRAW_ALARM, { when: applyEnd + 8000 }); } catch (e) {}

    const entry = await bgAuthed('GET', `/api/front/v2/lottery/${id}/users/${meId}`);
    let rec = await patchLottery(id, {});
    status.giveaway = { id, applyEndedAt: g.applyEndedAt, claimEndedAt: g.claimEndedAt, status: g.status, entered: rec.entered, won: rec.won, claimed: rec.claimed };
    if (entry.authLost) return authLost(`#${id}: the site refused the account (${entry.error})`);
    if (!entry.ok) return done(`#${id}: could not read your entry (${entry.error})`, true);
    status.auth = 'ok'; status.authFailAt = 0;
    if (status.authNotified) { status.authNotified = false; unnotify('auth'); }

    const u = entry.data && entry.data.user;
    const entered = !!u;
    const won = !!(u && u.isWinner) || (Array.isArray(g.winnerIds) && g.winnerIds.map(String).includes(meId));
    const claimed = !!(u && u.isClaimedPrize);
    const seen = {};
    if (entered && !rec.entered) seen.entered = true;
    if (won && !rec.won) seen.won = true;
    if (claimed && !rec.claimed) seen.claimed = true;
    if (Object.keys(seen).length) rec = await patchLottery(id, seen);
    const tabAlive = now - ((st.lotteryTab && st.lotteryTab.at) || 0) < LOTTERY_TAB_FRESH;
    const drawn = g.status === 'finished' || now >= applyEnd;
    let note = entered ? (drawn ? `#${id}: drawn, not a winner this time` : `#${id}: entered, draw at ${hhmm(g.applyEndedAt)}`)
      : (drawn ? `#${id}: closed, was not entered` : `#${id}: not entered`);
    let bad = false;

    if (won && (claimed || rec.claimed)) note = `#${id}: won, prize claimed`;
    else if (won) {
      const tries = rec.claimTries || 0;
      if (!autoClaim) {
        note = `#${id}: won; claim it before ${hhmm(g.claimEndedAt)} (auto-claim is off)`;
        if (!rec.wonNotified) { await patchLottery(id, { wonNotified: true }); lotteryNotify({ kind: 'won', id }); await say(id, 'won', `You won giveaway #${id}. Claim the prize before ${hhmm(g.claimEndedAt)}.`, 'good'); }
      } else if (!(now < claimEnd)) { note = `#${id}: won, but the claim window closed${rec.claimErr ? ` (${rec.claimErr})` : ''}`; bad = true; }
      else if (tries >= LOTTERY_MAX_CLAIM) { note = `#${id}: won; claiming failed ${tries} times (${rec.claimErr || 'unknown error'})`; bad = true; }
      else if (now - (rec.claimAt || 0) < 15e3) note = `#${id}: won; the prize is being claimed`;
      else {
        await patchLottery(id, { won: true, claimTries: tries + 1, claimAt: now });
        const c = await bgAuthed('PUT', `/api/front/v2/lottery/users/${meId}/prize`);
        if (c.ok) {
          rec = await patchLottery(id, { claimed: true, claimErr: '', by: rec.by || 'bg' });
          note = `#${id}: won, prize claimed`;
          lotteryNotify({ kind: 'claimed', id });
          await say(id, 'claimed', `You won giveaway #${id}. The prize was claimed for you.`, 'good');
        } else {
          rec = await patchLottery(id, { claimErr: c.error });
          note = `#${id}: won; claiming failed, try ${tries + 1} of ${LOTTERY_MAX_CLAIM} (${c.error})`; bad = true;
          if (!rec.wonNotified) {
            await patchLottery(id, { wonNotified: true });
            lotteryNotify({ kind: 'claimFailed', id, error: c.error });
            await say(id, 'claimFailed', `You won giveaway #${id}, but the prize could not be claimed (${c.error}). Trying again.`, 'bad');
          }
        }
      }
    } else if (!entered && !drawn && autoEnter) {
      const tries = rec.enterTries || 0;
      if (tabAlive && !tries && now - (rec.t || now) < LOTTERY_TAB_GRACE) note = `#${id}: not entered yet; the open Stripchat tab goes first`;
      else if (tries >= LOTTERY_MAX_ENTER) { note = `#${id}: entering failed ${tries} times (${rec.enterErr || 'unknown error'})`; bad = true; }
      else if (now - (rec.enterAt || 0) < Math.min(tries, 4) * 50e3) note = rec.enterErr ? `#${id}: entering failed (${rec.enterErr}); next try shortly` : `#${id}: being entered right now`;
      else {
        await patchLottery(id, { enterTried: true, enterTries: tries + 1, enterAt: now });
        const e = await bgAuthed('POST', `/api/front/v2/lottery/${id}/users/${meId}`);
        if (e.ok) {
          rec = await patchLottery(id, { entered: true, enterErr: '', by: 'bg' });
          note = `#${id}: entered just now, draw at ${hhmm(g.applyEndedAt)}`;
          await say(id, 'entered', `Entered giveaway #${id}`, 'good');
        } else {
          rec = await patchLottery(id, { enterErr: e.error });
          note = `#${id}: entering failed, try ${tries + 1} of ${LOTTERY_MAX_ENTER} (${e.error})`; bad = true;
        }
      }
    }
    status.giveaway.entered = rec.entered; status.giveaway.won = rec.won; status.giveaway.claimed = rec.claimed;
    return done(note, bad);
  } catch (e) {
    return done(`error: ${String((e && e.message) || e).slice(0, 100)}`, true);
  }
}

// MV3 stops the worker after ~30 s idle; the alarm starts it again. It is
// created only when missing, so waking up does not push the next run back.
async function scheduleLottery() {
  try {
    if (!ext.alarms) return;
    let have = null;
    try { have = await ext.alarms.get(LOTTERY_ALARM); } catch (e) {}
    if (!have || have.periodInMinutes !== 1) ext.alarms.create(LOTTERY_ALARM, { periodInMinutes: 1, delayInMinutes: 0.5 });
  } catch (e) {}
}
if (ext.alarms) {
  ext.alarms.onAlarm.addListener(a => { if (a.name === LOTTERY_ALARM || a.name === LOTTERY_DRAW_ALARM) lotteryTick(a.name); });
  ext.runtime.onInstalled.addListener(() => { scheduleLottery(); lotteryTick('installed'); });
  ext.runtime.onStartup.addListener(() => { scheduleLottery(); lotteryTick('startup'); });
  scheduleLottery();
}
// a click on one of our notifications opens the site (or shows the tab that is already there)
try {
  ext.notifications && ext.notifications.onClicked && ext.notifications.onClicked.addListener(async nid => {
    if (!String(nid).startsWith('sce-lottery-')) return;
    try {
      const tabs = await ext.tabs.query({ url: SITE_TABS });
      if (tabs && tabs[0]) { await ext.tabs.update(tabs[0].id, { active: true }); if (ext.windows && tabs[0].windowId != null) ext.windows.update(tabs[0].windowId, { focused: true }); }
      else await ext.tabs.create({ url: SITE + '/' });
      ext.notifications.clear(nid);
    } catch (e) {}
  });
} catch (e) {}
