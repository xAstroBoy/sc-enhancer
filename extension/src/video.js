// SC Enhancer — video enhancer. Watches the main player and shows, like YouTube's
// "stats for nerds", whether the stream is actually alive: receiving data,
// buffering, stalled or frozen. Adds the controls the site's player lacks:
// jump to live, speed, picture-in-picture, screenshot and picture adjustments.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return;

  const V = (SCE.video = {
    el: null,          // the video element being watched
    stats: null,       // latest reading (see read())
    expanded: false,   // full stats table open
  });

  // ---------- network: media segments arriving ----------
  // Stream segments are plain HTTP downloads; the Performance timeline tells us
  // when each one landed and how big it was, which gives a real bitrate.
  const SEG_RE = /\.(m4s|ts|mp4|m4v|m4a|aac|cmfv|cmfa)(\?|$)|\/(media|edge)-hls\b|doppiocdn/i;
  const segs = []; // { t, bytes }
  let lastSegAt = 0;
  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (!SEG_RE.test(e.name) || /\.(jpe?g|png|webp|gif|css|js)(\?|$)/i.test(e.name)) continue;
        if (/\.m3u8(\?|$)/i.test(e.name)) continue; // playlists are not media
        const bytes = e.transferSize || e.encodedBodySize || 0;
        const t = performance.timeOrigin + e.responseEnd;
        segs.push({ t, bytes });
        lastSegAt = Math.max(lastSegAt, t);
      }
      const cut = Date.now() - 30000;
      while (segs.length && segs[0].t < cut) segs.shift();
    }).observe({ type: 'resource', buffered: false });
  } catch (e) {}

  // ---------- finding the player ----------
  function pick() {
    let best = null, bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width < 240 || r.height < 135 || r.bottom < 0 || r.top > innerHeight) continue;
      if (area > bestArea) { best = v; bestArea = area; }
    }
    return best;
  }

  // ---------- reading the player ----------
  let prev = null; // previous tick: { t, time, frames, bufEnd }
  let frozenSince = 0, noDataSince = 0, lastProgressAt = 0, recoveredAt = 0, warnedDead = false;

  function read(v) {
    const now = Date.now();
    const time = v.currentTime;
    let bufEnd = 0;
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= time + 0.25 && v.buffered.end(i) >= time) bufEnd = v.buffered.end(i);
    }
    if (!bufEnd && v.buffered.length) bufEnd = v.buffered.end(v.buffered.length - 1);
    const liveEdge = v.seekable.length ? v.seekable.end(v.seekable.length - 1) : bufEnd;
    const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
    const frames = q ? q.totalVideoFrames : 0;

    let fps = 0, moving = true, bufGrew = false;
    if (prev) {
      const dt = (now - prev.t) / 1000;
      if (dt > 0) fps = Math.max(0, (frames - prev.frames) / dt);
      moving = Math.abs(time - prev.time) > 0.05;
      bufGrew = bufEnd > prev.bufEnd + 0.01;
    }
    prev = { t: now, time, frames, bufEnd };

    // data flow: either the buffer grew or a segment landed recently
    if (bufGrew || (lastSegAt && now - lastSegAt < 1500)) lastProgressAt = now;
    if (!lastProgressAt) lastProgressAt = now;
    const sinceData = (now - lastProgressAt) / 1000;
    noDataSince = sinceData > 4 ? (noDataSince || now) : 0;

    if (!v.paused && !moving) frozenSince = frozenSince || now; else frozenSince = 0;
    const frozenFor = frozenSince ? (now - frozenSince) / 1000 : 0;

    const recent = segs.filter(s => s.t > now - 10000);
    const bytes = recent.reduce((a, s) => a + s.bytes, 0);
    const kbps = recent.length && bytes ? Math.round((bytes * 8) / 10 / 1000) : 0;

    const hasMedia = v.readyState > 0 || v.buffered.length > 0;
    let state, tone;
    if (!hasMedia) { state = 'Connecting'; tone = 'warn'; }
    else if (v.paused) { state = 'Paused'; tone = 'idle'; }
    else if (frozenFor > 2 && sinceData > 4) { state = 'No data'; tone = 'bad'; }
    else if (frozenFor > 2) { state = 'Stalled'; tone = 'bad'; }
    else if (v.readyState < 3) { state = 'Buffering'; tone = 'warn'; }
    else if (sinceData > 6) { state = 'Playing from buffer'; tone = 'warn'; }
    else { state = 'Live'; tone = 'good'; }

    return {
      state, tone,
      width: v.videoWidth, height: v.videoHeight,
      fps: Math.round(fps),
      dropped: q ? q.droppedVideoFrames : 0,
      frames,
      buffer: Math.max(0, bufEnd - time),
      behind: Math.max(0, liveEdge - time),
      sinceData, frozenFor, kbps,
      segments: recent.length,
      rate: v.playbackRate,
      volume: v.muted ? 0 : Math.round(v.volume * 100),
      readyState: v.readyState, networkState: v.networkState,
    };
  }

  // ---------- actions ----------
  const liveEdgeOf = v => (v.seekable.length ? v.seekable.end(v.seekable.length - 1)
    : v.buffered.length ? v.buffered.end(v.buffered.length - 1) : v.currentTime);

  V.toLive = () => {
    const v = V.el; if (!v) return;
    try { v.currentTime = Math.max(0, liveEdgeOf(v) - 0.5); v.playbackRate = 1; v.play().catch(() => {}); } catch (e) {}
  };
  const SPEEDS = [1, 1.25, 1.5, 2, 0.5, 0.75];
  V.cycleSpeed = () => {
    const v = V.el; if (!v) return;
    const i = SPEEDS.indexOf(v.playbackRate);
    v.playbackRate = SPEEDS[(i + 1) % SPEEDS.length];
    tick();
  };
  V.pip = async () => {
    const v = V.el; if (!v) return;
    try {
      if (document.pictureInPictureElement) return void (await document.exitPictureInPicture());
      v.removeAttribute('disablepictureinpicture');
      await v.requestPictureInPicture();
    } catch (e) { SCE.toast('Picture-in-picture is not available for this player.', 'bad'); }
  };
  V.shot = () => {
    const v = V.el; if (!v || !v.videoWidth) return;
    try {
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      c.toBlob(blob => {
        if (!blob) return SCE.toast('This stream does not allow screenshots.', 'bad');
        const name = (SCE.modelNames[SCE.currentModelId] || 'stream').replace(/[^\w-]+/g, '_');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sc_${name}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        SCE.toast('Screenshot saved');
      }, 'image/png');
    } catch (e) { SCE.toast('This stream does not allow screenshots.', 'bad'); }
  };
  V.applyFilter = () => {
    const v = V.el; if (!v) return;
    const f = SCE.settings.videoFilter || {};
    const b = f.b || 100, c = f.c || 100, s = f.s || 100;
    v.style.filter = (b === 100 && c === 100 && s === 100) ? '' : `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
  };

  // ---------- recovery ----------
  // Escalating, so the page is never reloaded for a hiccup:
  //   level 0  (no data ≥ 8 s)   play() + jump to the live edge
  //   level 1  (≥ 16 s)          toggle the site's low-latency switch (re-opens the stream)
  //   level 2  (≥ 26 s)          re-pick "Auto" quality in the site's menu (new player session)
  //   level 3  (≥ 40 s)          fire the online / visibility events the site reconnects on
  //   level 4  (≥ 75 s)          reload the page (only if "reload as last resort" is on)
  let level = 0, levelAt = 0, deadSince = 0;
  const clickIf = sel => { const b = document.querySelector(sel); if (b) { b.click(); return true; } return false; };
  const RECOVERY = [
    { after: 8, name: 'nudging the player', run: v => { try { v.currentTime = Math.max(0, liveEdgeOf(v) - 0.5); v.play().catch(() => {}); } catch (e) {} } },
    { after: 16, name: 'reopening the stream', run: () => {
      const b = document.querySelector('.player-low-latency-button, .player-low-latency-toggler');
      if (b) { b.click(); setTimeout(() => b.click(), 1200); return true; }
      return false; } },
    { after: 26, name: 'restarting the player', run: () => {
      if (!clickIf('.player-resolution, button[title*="Quality" i]')) return false;
      setTimeout(() => { clickIf('.player-resolution-tooltip__auto-resolution button, .player-resolution-tooltip__auto-resolution') || clickIf('.player-resolution-tooltip__button--resolution'); }, 400);
      setTimeout(() => clickIf('.player-resolution'), 1400); // close the menu again
      return true; } },
    { after: 40, name: 'asking the site to reconnect', run: () => {
      try { window.dispatchEvent(new Event('offline')); setTimeout(() => window.dispatchEvent(new Event('online')), 300); } catch (e) {}
      try { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); } catch (e) {}
      return true; } },
    { after: 75, name: 'reloading the page', run: () => {
      if (!SCE.settings.videoReloadLastResort) return false;
      try { sessionStorage.setItem('sce:streamReload', String(Date.now())); } catch (e) {}
      location.reload(); return true; } },
  ];
  function recoverDead(v, st) {
    const now = Date.now();
    const dead = st.state === 'No data' || (st.state === 'Stalled' && st.frozenFor > 6);
    if (!dead) { if (deadSince && level > 0) SCE.toast('Stream is back.', 'good'); deadSince = 0; level = 0; return; }
    if (!deadSince) deadSince = now;
    const deadFor = (now - deadSince) / 1000;
    const step = RECOVERY[level];
    if (!step || deadFor < step.after || now - levelAt < 3000) return;
    levelAt = now;
    level++;
    let did = false;
    try { did = step.run(v) !== false; } catch (e) {}
    if (did && level > 1) SCE.toast(`Stream dead for ${Math.round(deadFor)} s, ${step.name}…`);
  }

  function recover(v, st) {
    if (!SCE.settings.videoAutoRecover) return;
    recoverDead(v, st);
    const now = Date.now();
    // frozen although there is media ahead: skip forward over the gap
    if (st.frozenFor > 5 && st.buffer > 1 && now - recoveredAt > 8000) {
      recoveredAt = now;
      try { v.currentTime = Math.max(v.currentTime + 0.3, liveEdgeOf(v) - 0.5); v.play().catch(() => {}); } catch (e) {}
      return;
    }
    // drifted far behind the live edge (after a long pause or a hiccup)
    if (!v.paused && st.behind > 20 && v.seekable.length && now - recoveredAt > 15000) {
      recoveredAt = now;
      V.toLive();
    }
    if (st.state === 'No data' && st.sinceData > 20 && !warnedDead) {
      warnedDead = true;
      SCE.toast('The stream stopped sending data. The model may be offline or the connection dropped.', 'bad');
    }
    if (st.state === 'Live') warnedDead = false;
  }

  // ---------- loop ----------
  function tick() {
    if (!SCE.settings.videoHud) {
      if (V.el) { V.el = null; V.stats = null; SCE.emit('video'); }
      return;
    }
    const v = pick();
    if (v !== V.el) {
      V.el = v; prev = null; frozenSince = noDataSince = 0; lastProgressAt = 0; warnedDead = false;
      deadSince = 0; level = 0; // a new player element: start the escalation over
      if (v) V.applyFilter();
    }
    if (!v) { if (V.stats) { V.stats = null; SCE.emit('video'); } return; }
    V.stats = read(v);
    recover(v, V.stats);
    SCE.emit('video');
  }

  SCE.ready.then(() => {
    setInterval(tick, 1000);
    SCE.on('settings', () => V.applyFilter());
  });
})();
