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
  // This tab enters and claims from the page itself. The extension's background
  // does the same on its alarm when no tab is around; both stamp their attempts
  // in the shared record (`lottery` in storage), so neither repeats the other.
  const LOT_MAX_ENTER = 6, LOT_MAX_CLAIM = 8; // the same limits as background.js
  const lotTab = Math.random().toString(36).slice(2, 10);
  // the background keeps the status log the Giveaway tab shows, and owns the browser notifications
  const toBg = msg => { try { const p = SCE.ext.runtime.sendMessage(msg); if (p && p.catch) p.catch(() => {}); } catch (e) {} };
  const lotLog = (text, bad) => toBg({ type: 'lotteryLog', text, bad: !!bad });

  // Giveaway toasts wait until the panel is mounted and the tab is being looked
  // at: a toast shown in a background tab is gone before anyone sees it.
  const lotToasts = [];
  function flushLotToasts() {
    if (document.visibilityState !== 'visible') return;
    while (lotToasts.length) {
      const t = lotToasts[0];
      if (Date.now() - t.at > 15 * 60e3) { lotToasts.shift(); continue; }
      if (!SCE.toast || !SCE.toast(t.text, t.kind)) { setTimeout(flushLotToasts, 1500); return; } // not mounted yet
      lotToasts.shift();
    }
  }
  function lotToast(text, kind) { lotToasts.push({ text, kind, at: Date.now() }); flushLotToasts(); }
  document.addEventListener('visibilitychange', flushLotToasts);

  // Something happened to a giveaway: say it here and in every other open tab.
  const lotSaid = new Set();
  function announce(id, kind, text, tone) {
    lotSaid.add(`${id}:${kind}`);
    lotToast(text, tone);
    SCE.storage.set('lotteryEvent', { at: Date.now(), id: String(id), kind, text, tone: tone || '', from: lotTab });
  }
  // …and hear it from the background or another tab
  function onLotteryEvent(ev) {
    if (!ev || ev.from === lotTab || !ev.text || Date.now() - (ev.at || 0) > 15 * 60e3) return;
    const key = `${ev.id}:${ev.kind}`;
    if (lotSaid.has(key)) return;
    lotSaid.add(key);
    lotToast(ev.text, ev.tone);
  }

  const L = (SCE.lottery = {
    cur: null,        // { id, applyEndedAt, claimEndedAt, status, winnerIds }
    entered: null,    // true / false / null (unknown)
    store: {},        // id -> { id, t, entered, enterTried, enterTries, enterAt, enterErr, won, claimTries, claimAt, claimErr, claimed, by }
    manual: false,    // the last enter / claim was asked for by hand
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
      const id = L.cur.id;
      L.manual = !!manual;
      await L.patch({ enterTried: true, enterTries: (L.rec().enterTries || 0) + 1, enterAt: Date.now() }, id);
      SCE.toPage('lotteryEnter', { lotteryId: id });
      if (manual) SCE.toast('Entering the giveaway…');
    },
    async claim(manual) {
      if (!L.cur) return;
      const id = L.cur.id;
      L.manual = !!manual;
      const tries = (L.rec().claimTries || 0) + 1;
      await L.patch({ claimTries: tries, claimAt: Date.now(), won: true }, id);
      SCE.toPage('lotteryClaim', { lotteryId: id });
      if (manual) SCE.toast('Claiming the prize…');
    },
    // read-modify-write the record of a giveaway (the current one unless told)
    async patch(fields, forId) {
      if (forId == null && !L.cur) return;
      const id = String(forId != null ? forId : L.cur.id);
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
      const id = L.cur.id;
      if (L.won() && now < Date.parse(L.cur.claimEndedAt)) {
        if (!rec.won) await L.patch({ won: true }, id);
        const tries = rec.claimTries || 0;
        if (s.lotteryAutoClaim) {
          // one try, then again on the next checks (every minute, and on the site's own pushes)
          if (tries < LOT_MAX_CLAIM && now - (rec.claimAt || 0) > 15e3) {
            if (!tries) lotToast(`You won giveaway #${id}. Claiming the prize…`, 'good');
            await L.claim(false);
          }
        } else if (!rec.wonNotified) {
          await L.patch({ wonNotified: true }, id);
          toBg({ type: 'lotteryNotify', kind: 'won', id: String(id) });
          announce(id, 'won', `You won giveaway #${id}. Claim the prize in the Giveaway tab.`, 'good');
        }
      } else if (s.lotteryAutoEnter && L.entered === false && now < Date.parse(L.cur.applyEndedAt)) {
        // A failed try is not the end: it is repeated, spaced out, up to the limit.
        // (It used to be tried once per giveaway, by whoever got there first.)
        const tries = rec.enterTries || 0;
        if (tries < LOT_MAX_ENTER && now - (rec.enterAt || 0) >= (tries ? Math.min(tries, 4) * 50e3 : 0)) await L.enter(false);
      }
    } finally { deciding = false; }
  }

  let drawTimer = 0, beatAt = 0;
  function onLottery(data) {
    const changedId = !L.cur || String(L.cur.id) !== String(data.id);
    if (changedId) { L.entered = null; L.flags = null; }
    // tell the background this tab is alive and looking, so it lets us go first
    if (Date.now() - beatAt > 30e3) { beatAt = Date.now(); SCE.storage.set('lotteryTab', { at: beatAt }); }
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

  async function onLotteryResult(r) {
    const id = String(r.lotteryId);
    const isCur = !!L.cur && String(L.cur.id) === id;
    const err = r.error || `HTTP ${r.status}`;
    const manual = L.manual;
    L.manual = false;
    if (r.action === 'claim') {
      if (r.ok) {
        await L.patch({ claimed: true, won: true, claimErr: '', by: 'tab' }, id);
        announce(id, 'claimed', `You won giveaway #${id}. The prize was claimed for you.`, 'good');
        toBg({ type: 'lotteryNotify', kind: 'claimed', id });
        lotLog(`#${id}: won, prize claimed (open tab)`);
      } else {
        const rec = L.store[id] || {};
        const first = !rec.wonNotified;
        await L.patch({ claimErr: err, wonNotified: true }, id);
        lotLog(`#${id}: won; claiming failed, try ${rec.claimTries || 1} of ${LOT_MAX_CLAIM} (${err})`, true);
        if (first) toBg({ type: 'lotteryNotify', kind: 'claimFailed', id, error: err });
        if (first || manual) lotToast(`Could not claim the prize of giveaway #${id} (${err}). It is tried again every minute; the Giveaway tab has a Claim button.`, 'bad');
      }
    } else if (r.action === 'enter') {
      if (r.ok) {
        if (isCur) { L.entered = true; L.flags = { isWinner: !!r.isWinner, claimed: !!r.claimed }; }
        await L.patch({ entered: true, enterErr: '', by: 'tab' }, id);
        announce(id, 'entered', `Entered giveaway #${id}`, 'good');
        lotLog(`Entered giveaway #${id} (open tab)`);
        if (r.isWinner) decide();
      } else {
        const rec = L.store[id] || {};
        const tries = rec.enterTries || 1;
        await L.patch({ enterErr: err }, id);
        lotLog(`#${id}: entering failed, try ${tries} of ${LOT_MAX_ENTER} (${err})`, true);
        if (tries === 1 || manual) lotToast(`Could not enter giveaway #${id} (${err}). It is tried again shortly.`, 'bad');
      }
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
      : /friendshipAccepted/i.test(d.type) ? 'accepted your friend request'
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
        if (SCE.settings.syncNotifsAcrossTabs === false) break;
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
      case 'lotteryError': // a giveaway call of ours was refused: into the status log
        if (data && data.text) lotLog(data.text, true);
        break;
      case 'lotteryAuth': // what the background needs to carry on with no tab open
        if (data && data.meId && data.auth) SCE.storage.set('lotteryAuth', Object.assign({}, data, { at: Date.now(), src: 'tab' }));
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
    // another tab read or cleared the bell: this one asks the server what is
    // still unread and brings its own count down to that, without a reload.
    // Nothing is taken out of the panel here — read is not deleted.
    SCE.on('notifsRead', v => {
      if (!v || v.from === tabId || SCE.settings.syncNotifsAcrossTabs === false) return;
      SCE.toPage('notifsCleared', { count: v.count || 0 });
    });
    SCE.on('lotteryStore', s => { L.store = s; SCE.emit('lottery'); });
    SCE.on('lotteryEvent', onLotteryEvent);
    // something the background did while no tab was looking (kept for 15 minutes)
    onLotteryEvent(await SCE.storage.get('lotteryEvent'));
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
