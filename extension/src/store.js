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
          if (at && m.since && at < m.since) continue; // before this model was reset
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
    // Start one model's numbers again from zero: her room tips, tippers, the
    // shows with me and her estimated earnings from shows with others. Tip ids
    // already seen are kept so the chat history replayed on reload can't count
    // them again; a show running right now keeps going from this moment.
    resetModel(id) {
      id = String(id);
      mutate(c => {
        const old = c.models[id];
        if (!old) return;
        const m = { name: old.name || '', room: 0, count: 0, mine: 0, tippers: {}, seen: old.seen || [], since: Date.now() };
        if (old.away) m.away = Object.assign({}, old.away, { start: Date.now(), spyEst: 0 });
        c.models[id] = m;
        if (c.show && String(c.show.modelId) === id) { c.show.start = Date.now(); c.show.tokens = 0; }
        c.log = c.log.filter(e => String(e.modelId) !== id);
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
      if (changes.lotteryEvent && changes.lotteryEvent.newValue) SCE.emit('lotteryEvent', changes.lotteryEvent.newValue);
      if (changes.notifsReadAt && changes.notifsReadAt.newValue) SCE.emit('notifsRead', changes.notifsReadAt.newValue);
      if (changes.bgLottery && changes.bgLottery.newValue) { SCE.bgLottery = changes.bgLottery.newValue; SCE.emit('lottery'); }
    });
  } catch (e) {}
})();
