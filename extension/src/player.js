// SC Enhancer — our controls on the room's own picture.
//
// The site plays a room over WebRTC into one <video> inside .ViewCamPlayer.
// That stream is already the right one for whatever is running — public,
// private, exclusive, group, spy — and it is already authenticated, already
// playing, already carrying her sound. So this does not open a second one.
// It takes that very element over: our bar drives it, our canvas can unwrap it,
// and the site's own furniture is put away.
(() => {
  const SCE = window.SCE;
  if (!SCE) return;

  const P = (SCE.player = { on: false, note: '', mode: 'flat' });

  const CSS = `
    /* the picture layer only: it sits over her video but under the site's own
       controls, which stay on top and keep working */
    :where([data-sce-host]){position:relative}
    .sce-stage{position:absolute;inset:0;pointer-events:none;border-radius:inherit;overflow:hidden}
    .sce-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block;background:#000;
      pointer-events:auto;touch-action:none;cursor:grab;z-index:1}
    .sce-stage canvas.sce-dragging{cursor:grabbing}
    /* Our VR choices sit in the layer the site always keeps on show, in one
       row that starts right after the site's own VR button and is drawn like
       it (8px corners, small bold capitals on half-black). The row is only
       there while her VR feed is on, or while there is something to say; it
       is one line that scrolls sideways rather than wrap over the picture,
       and it steps aside entirely (the room menu has the same choices) when
       it would touch one of the site's controls. */
    /* the site's control layers are see-through to the pointer, with only its
       own pieces taking clicks, so ours have to say they take them too */
    .sce-prow{position:absolute;left:14px;bottom:14px;z-index:1;display:flex;align-items:center;gap:6px;
      flex-wrap:nowrap;max-width:calc(100% - 28px);overflow-x:auto;overflow-y:hidden;scrollbar-width:none;
      pointer-events:none;font-family:inherit}
    .sce-prow::-webkit-scrollbar{display:none}
    .sce-prow>*{pointer-events:auto;flex:none}
    .sce-prow.sce-prow--idle,.sce-prow.sce-prow--aside{display:none}
    .sce-vrbtn{appearance:none;box-sizing:border-box;border:0;background:rgba(0,0,0,.5);color:#fff;font:inherit;font-weight:700;
      font-size:12px;text-transform:uppercase;cursor:pointer;height:34px;padding:0 12px;border-radius:8px;line-height:1;
      white-space:nowrap;pointer-events:auto;-webkit-tap-highlight-color:transparent;transition:background-color .12s}
    .sce-vrbtn:hover{background:rgba(0,0,0,.75)}
    .sce-vrbtn:active{background:rgba(255,255,255,.35)}
    .sce-vrbtn.on{background:#f8f8f8;color:#101010}
    .sce-vrbtn:focus-visible{outline:2px solid #fff;outline-offset:1px}
    .sce-vrbtn[hidden],.sce-vrtag[hidden]{display:none}
    .sce-vrtag{font-size:12px;line-height:1.35;color:#fff;opacity:.8;
      white-space:nowrap;align-self:center;padding:4px 8px;border-radius:8px;background:rgba(0,0,0,.5);pointer-events:none}
    .sce-vrtag:empty{display:none}
    .sce-vrmsg{font-size:12px;line-height:1.35;color:#fff;max-width:min(420px,70vw);white-space:normal;
      padding:6px 10px;border-radius:8px;background:rgba(195,51,67,.94);pointer-events:none}
    .sce-vrmsg:empty{display:none}
    @media (max-width:1023px),(pointer:coarse){.sce-vrbtn{height:40px;padding:0 14px}.sce-vrtag{display:none}}
    @media (max-width:479px){.sce-prow{gap:4px}.sce-vrbtn{padding:0 8px;font-size:11px;letter-spacing:0;min-width:40px}}
    /* her VR feed shown as it is sent: both eyes, the way the two cameras saw
       it. While we are unwrapping instead, it only feeds the canvas. */
    .sce-vrraw{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;
      z-index:1;pointer-events:none}
    .sce-vrraw.sce-feeding{width:1px;height:1px;inset:auto;opacity:0}
    .sce-vrraw.sce-eye-l{object-view-box:inset(0 50% 0 0)}
    .sce-vrraw.sce-eye-r{object-view-box:inset(0 0 0 50%)}
  `;

  const STAGE = '.ViewCamPlayer, [class*="ViewCamPlayer"], .player-wrapper';
  const SITE_VIDEO = 'video.video-element, video.web-rtc-video-element, .video-element-wrapper video, .video-player__video';
  const siteStage = () => document.querySelector(STAGE);
  const siteVideo = () => document.querySelector(SITE_VIDEO);

  let stage, canvas, bar, msg, video, prow, mountedIn = null, raf = 0, gl = null;
  let look = { yaw: 0, pitch: 0, fov: 1.6, drag: null };

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  // What we have to say goes in our row on the player (and the room menu shows
  // it too). A note left after falling back to the flat room has nothing to
  // stay beside, so it leaves by itself.
  let sayTimer = 0;
  const say = t => {
    P.note = t || '';
    if (msg) msg.textContent = P.note;
    clearTimeout(sayTimer);
    if (P.note) sayTimer = setTimeout(() => { if (P.mode === 'flat') say(''); }, 9000);
    layoutRow();
    if (SCE.emit) SCE.emit('player');
  };

  // What she is sending, when the room says so: a fish-eye picture with both
  // eyes in the one frame. Only then is unwrapping it worth offering.
  function geom() {
    const vr = SCE.room && SCE.room.vr;
    return vr && (vr.on || vr.known) ? vr : null;
  }

  // ---------- unwrapping a VR picture ----------
  const VS = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
  const FS = `precision highp float;varying vec2 v;uniform sampler2D tex;uniform vec2 res;
    uniform float yaw,pitch,fov,hfov,vfov,tilt,cy0;uniform vec4 eye;
    void main(){
      vec2 q=vec2(v.x*res.x/res.y,v.y)*fov;
      vec3 d=normalize(vec3(q,1.0));
      float p=pitch+tilt;
      float cy=cos(yaw),sy=sin(yaw),cp=cos(p),sp=sin(p);
      d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
      d=vec3(d.x*cy+d.z*sy,d.y,-d.x*sy+d.z*cy);
      float theta=acos(clamp(d.z,-1.0,1.0));
      vec2 dir=length(d.xy)>0.0001?normalize(d.xy):vec2(0.0);
      // the picture reaches a different angle across than it does up and down,
      // so the circle it fills is really an ellipse
      vec2 r=vec2(theta/hfov,theta/vfov);
      if(theta>max(hfov,vfov)){gl_FragColor=vec4(0.02,0.02,0.03,1.0);return;}
      vec2 uv=vec2(0.5)+dir*r*0.5;
      uv.y=1.0-uv.y-cy0;
      uv=clamp(uv,0.0,1.0);
      gl_FragColor=texture2D(tex,eye.xy+uv*eye.zw);
    }`;
  function eyeRect() {
    const g = geom();
    const p = (g && g.packing) || 'LR';
    if (p === 'LR' || p === 'RL') return [0, 0, 0.5, 1];
    if (p === 'TB' || p === 'BT') return [0, 0, 1, 0.5];
    return [0, 0, 1, 1];
  }
  function glSetup() {
    let c = null;
    // some browsers throw here rather than answer with nothing
    try { c = canvas.getContext('webgl', { alpha: false }) || canvas.getContext('experimental-webgl', { alpha: false }); }
    catch (e) { c = null; }
    if (!c) return null;
    const sh = (t, src) => { const s = c.createShader(t); c.shaderSource(s, src); c.compileShader(s); return s; };
    const prog = c.createProgram();
    c.attachShader(prog, sh(c.VERTEX_SHADER, VS));
    c.attachShader(prog, sh(c.FRAGMENT_SHADER, FS));
    c.linkProgram(prog);
    if (!c.getProgramParameter(prog, c.LINK_STATUS)) return null;
    c.useProgram(prog);
    const buf = c.createBuffer();
    c.bindBuffer(c.ARRAY_BUFFER, buf);
    c.bufferData(c.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), c.STATIC_DRAW);
    const p = c.getAttribLocation(prog, 'p');
    c.enableVertexAttribArray(p);
    c.vertexAttribPointer(p, 2, c.FLOAT, false, 0, 0);
    const tex = c.createTexture();
    c.bindTexture(c.TEXTURE_2D, tex);
    for (const [k, v] of [[c.TEXTURE_WRAP_S, c.CLAMP_TO_EDGE], [c.TEXTURE_WRAP_T, c.CLAMP_TO_EDGE],
      [c.TEXTURE_MIN_FILTER, c.LINEAR], [c.TEXTURE_MAG_FILTER, c.LINEAR]]) c.texParameteri(c.TEXTURE_2D, k, v);
    const u = n => c.getUniformLocation(prog, n);
    return { c, tex, u: { res: u('res'), yaw: u('yaw'), pitch: u('pitch'), fov: u('fov'), hfov: u('hfov'),
      vfov: u('vfov'), tilt: u('tilt'), cy0: u('cy0'), eye: u('eye') } };
  }
  function paintLoop() {
    cancelAnimationFrame(raf);
    if (P.mode !== 'look' || !P.vrOk) return;
    const step = () => {
      raf = requestAnimationFrame(step);
      const v = source();
      if (!gl || P.mode !== 'look' || !v || v.readyState < 2) return;
      const { c, tex, u } = gl;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      c.viewport(0, 0, w, h);
      c.bindTexture(c.TEXTURE_2D, tex);
      try { c.texImage2D(c.TEXTURE_2D, 0, c.RGB, c.RGB, c.UNSIGNED_BYTE, v); } catch (e) { return; }
      const g = geom(), r = eyeRect(), deg = Math.PI / 180;
      c.uniform2f(u.res, w, h);
      c.uniform1f(u.yaw, look.yaw);
      c.uniform1f(u.pitch, look.pitch);
      c.uniform1f(u.fov, look.fov);
      c.uniform1f(u.hfov, Math.max(0.3, ((g && g.hAngle) || 180) * 0.5 * deg));
      c.uniform1f(u.vfov, Math.max(0.3, ((g && (g.vAngle || g.hAngle)) || 180) * 0.5 * deg));
      c.uniform1f(u.tilt, ((g && g.tilt) || 0) * deg);
      c.uniform1f(u.cy0, (g && g.centerY) || 0);
      c.uniform4f(u.eye, r[0], r[1], r[2], r[3]);
      c.drawArrays(c.TRIANGLE_STRIP, 0, 4);
    };
    step();
  }
  // ---------- her VR feed ----------
  // A room broadcasting in VR sends a second stream, "<id>_vr", holding the
  // wide fish-eye picture with both eyes in it — and it is offered far larger
  // than the flat room (2880x1440 and 4320x2160). The flat player cannot show
  // it, so "look around" fetches that one and we unwrap it ourselves.
  let vrVideo = null, vrHls = null;
  function vrSource() {
    const name = (SCE.room && SCE.room.streamName) || '';
    return name && SCE.mouflon && SCE.mouflon.vrMasterUrl ? SCE.mouflon.vrMasterUrl(name) : '';
  }
  // Nothing is taken away from you until the replacement is actually playing:
  // the room keeps its picture and its sound while her VR feed is opening, and
  // only hands over once a frame has arrived. A feed that never comes leaves
  // the room exactly as it was, and says so.
  function vrReady() {
    if (!vrVideo) return;
    P.vrOk = true;
    // the room's own picture steps back, and its sound with it; the site's own
    // volume control still rules, mirrored onto the feed that is now playing
    try { video.pause(); } catch (e) {}
    mirrorVolume();
    say('');
    applyView();
    paintLoop();
    paintBar();
  }
  function vrFailed(why) {
    // A DRM room's feeds are encrypted and our own player holds no licence for
    // them, so say that rather than leave it looking like a fault.
    const drm = SCE.room && SCE.room.drm && SCE.room.drm.on;
    say(drm ? 'Her stream is DRM-protected, so her VR feed cannot open in our player — the room’s own picture is back.' : why);
    stopVrFeed();
    P.mode = 'flat';
    applyView();
    paintBar();
  }
  // The site's volume button is the one you reach for, so whatever it says goes
  // for her VR feed as well.
  function mirrorVolume() {
    if (!vrVideo || !video) return;
    try { vrVideo.volume = video.volume; vrVideo.muted = !!video.muted; } catch (e) {}
  }
  function startVrFeed() {
    const src = vrSource();
    if (!src) return false;
    if (vrVideo) return true;
    P.vrOk = false;
    vrVideo = el('video');
    vrVideo.autoplay = true; vrVideo.playsInline = true; vrVideo.muted = false;
    vrVideo.setAttribute('playsinline', '');
    vrVideo.className = 'sce-vrraw';
    try { vrVideo.volume = video ? video.volume : 0.6; } catch (e) {}
    stage.append(vrVideo);
    vrHls = SCE.mouflon && SCE.mouflon.player ? SCE.mouflon.player(vrVideo, src) : null;
    if (!vrHls) {
      if (vrVideo.canPlayType('application/vnd.apple.mpegurl')) vrVideo.src = src;
      else { stopVrFeed(); return false; }
    } else {
      try {
        const Hls = globalThis.Hls;
        vrHls.on(Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal) return;
          const what = (d.response && d.response.code) || d.details || d.type || 'no answer';
          vrFailed('Her VR feed will not play (' + what + ') — the room’s own picture is back.');
        });
      } catch (e) {}
    }
    vrVideo.play().catch(() => {});
    say('Opening her VR feed…');
    vrVideo.addEventListener('loadeddata', vrReady, { once: true });
    vrVideo.addEventListener('error', () => vrFailed('Her VR feed would not open — the room’s own picture is back.'), { once: true });
    clearTimeout(vrWait);
    vrWait = setTimeout(() => {
      if (!P.vrOk && vrVideo) vrFailed('Her VR feed did not answer in time — the room’s own picture is back.');
    }, 12000);
    return true;
  }
  let vrWait = 0;
  function stopVrFeed() {
    clearTimeout(vrWait); vrWait = 0;
    P.vrOk = false;
    try { if (vrHls && vrHls.destroy) vrHls.destroy(); } catch (e) {}
    vrHls = null;
    if (vrVideo) {
      try { vrVideo.pause(); vrVideo.removeAttribute('src'); vrVideo.load(); } catch (e) {}
      vrVideo.remove();
      vrVideo = null;
    }
    if (video) { try { video.play().catch(() => {}); } catch (e) {} }
  }
  // what the canvas draws from: her VR feed when we have it, the room otherwise
  const source = () => vrVideo || video;

  // Four ways to watch, and only the last one bends the picture:
  //   flat  the room as the site plays it
  //   pair  her VR feed exactly as it is sent, both eyes beside each other
  //   eye   one of those two cameras, filling the screen, still untouched
  //   look  the fish-eye unwrapped, dragging to look about
  const RAW = { pair: '', eye: 'sce-eye-l' };
  function setMode(m) {
    if (m === 'look') {
      if (!gl) gl = glSetup();
      if (!gl) { say('This browser will not draw the look-around view; showing both eyes instead.'); m = 'pair'; }
    }
    // "one eye" is only a crop of the same untouched picture, so a browser that
    // cannot crop simply shows the pair — nothing to test for, nothing to warn about
    const wantsFeed = m !== 'flat';
    if (wantsFeed && !startVrFeed()) { m = 'flat'; say('This room sends no VR feed.'); }
    P.mode = m;
    if (!wantsFeed) { stopVrFeed(); say(''); }
    applyView();
    paintLoop();
    paintBar();
  }
  // which of the two cameras to show in "one eye"
  P.eye = 'l';
  function swapEye() {
    P.eye = P.eye === 'r' ? 'l' : 'r';
    if (P.mode === 'eye') setMode('eye');
  }
  // Dragging and the wheel are taken on the player itself, before anything
  // else sees them. The site lays its own catchers over the picture, so
  // listening on our canvas alone would hand us nothing — and its controls,
  // and ours, must still work while looking about.
  const looking = () => P.mode === 'look' && P.vrOk && !!canvas && !canvas.hidden;
  const onControls = t => !!(t && t.closest &&
    t.closest('.sce-prow, .player-controls-user, .sce-hud, button, input, a, select, [role="button"]'));
  let lookBoundTo = null;
  function bindLook(host) {
    if (!host || lookBoundTo === host) return;
    lookBoundTo = host;
    const mine = ev => looking() && !onControls(ev.target);
    host.addEventListener('pointerdown', ev => {
      if (!mine(ev) || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      look.drag = { x: ev.clientX, y: ev.clientY, yaw: look.yaw, pitch: look.pitch, id: ev.pointerId };
      canvas.classList.add('sce-dragging');
      try { host.setPointerCapture(ev.pointerId); } catch (e) {}
    }, true);
    host.addEventListener('pointermove', ev => {
      if (!look.drag) return;
      ev.preventDefault();
      ev.stopPropagation();
      const k = look.fov / Math.max(1, canvas.clientHeight || 1);
      look.yaw = look.drag.yaw - (ev.clientX - look.drag.x) * k;
      look.pitch = Math.max(-1.3, Math.min(1.3, look.drag.pitch - (ev.clientY - look.drag.y) * k));
    }, true);
    const end = ev => {
      if (!look.drag) return;
      try { host.releasePointerCapture(look.drag.id); } catch (e) {}
      look.drag = null;
      canvas.classList.remove('sce-dragging');
      if (ev) ev.stopPropagation();
    };
    host.addEventListener('pointerup', end, true);
    host.addEventListener('pointercancel', end, true);
    // the wheel zooms the view instead of scrolling the page, but only over
    // the picture and only while it is ours
    host.addEventListener('wheel', ev => {
      if (!mine(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      look.fov = Math.max(0.35, Math.min(3.2, look.fov * (ev.deltaY > 0 ? 1.12 : 0.89)));
    }, { capture: true, passive: false });
    // double-click fills the screen, as it does on the site's own picture
    host.addEventListener('dblclick', ev => {
      if (!mine(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      try { document.fullscreenElement ? document.exitFullscreen() : host.requestFullscreen(); } catch (e) {}
    }, true);
    // a flick of the wheel back to the middle
    host.addEventListener('auxclick', ev => {
      if (!mine(ev) || ev.button !== 1) return;
      ev.preventDefault();
      recentre();
    }, true);
  }
  function recentre() { look.yaw = 0; look.pitch = 0; look.fov = 1.6; }

  // ---------- our bar, driving the site's own element ----------
  let tag, btnVr, btnLook, btnPair, btnEye, btnCentre;
  P.sub = 'look';   // how her VR feed was last shown
  // The one place that decides what is on screen, so a view can never be left
  // half-applied — an opaque canvas over a hidden picture, for instance.
  function applyView() {
    const handed = P.mode !== 'flat' && P.vrOk && !!vrVideo;
    if (canvas) canvas.hidden = !(handed && P.mode === 'look');
    if (video) video.style.visibility = handed ? 'hidden' : '';
    if (vrVideo) {
      vrVideo.className = 'sce-vrraw' +
        (!handed || P.mode === 'look' ? ' sce-feeding' : '') +
        (handed && P.mode === 'eye' ? (P.eye === 'r' ? ' sce-eye-r' : ' sce-eye-l') : '');
    }
    if (!handed) { cancelAnimationFrame(raf); raf = 0; }
  }
  function paintBar() {
    if (!bar || !video) return;
    const isVr = isVrRoom();
    const onVr = P.mode !== 'flat';
    // first the choice between the flat room and her VR feed. The site's own
    // VR button makes that choice when we answer it, so ours only shows where
    // the site has none (or its button is left to the site).
    btnVr.hidden = !isVr || (!!siteVrButton() && !!SCE.settings.vrTakeover);
    btnVr.classList.toggle('on', onVr);
    btnVr.title = onVr ? 'Back to the flat room' : 'Watch her VR feed instead of the flat room';
    // … then, only once it is on, how to show it
    for (const [b, m] of [[btnLook, 'look'], [btnPair, 'pair'], [btnEye, 'eye']]) {
      b.hidden = !(isVr && onVr);
      b.classList.toggle('on', P.mode === m);
    }
    btnEye.textContent = P.mode === 'eye' ? (P.eye === 'r' ? 'Right eye' : 'Left eye') : 'One eye';
    btnEye.title = P.mode === 'eye' ? 'Press again for the other camera'
      : 'One of the two cameras, filling the screen, still untouched';
    // only of use while there is something to look around
    btnCentre.hidden = !(isVr && P.mode === 'look');
    const v = source();
    const h = (v && v.videoHeight) || 0, g = geom();
    const w = (v && v.videoWidth) || 0;
    tag.textContent = (h ? (vrVideo && w ? w + '×' + h : h + 'p') : '') +
      (vrVideo ? ' · her VR feed' : '') +
      (g && g.known ? ` · ${Math.round(g.hAngle)}°` : '');
    // nothing to say about the flat room: the room button has its size
    tag.hidden = !onVr;
    layoutRow();
  }
  // Every control is a named action, so the one handler at the top of the page
  // can run it no matter what the site does with the event on the way down.
  const ACTIONS = {
    // the first choice: her VR feed, or the room as the site plays it
    vr() { setMode(P.mode === 'flat' ? (P.sub || 'look') : 'flat'); },
    // and inside VR, how to show it
    look() { P.sub = 'look'; setMode('look'); },
    pair() { P.sub = 'pair'; setMode('pair'); },
    eye() { if (P.mode === 'eye') swapEye(); else { P.sub = 'eye'; setMode('eye'); } },
    centre() { recentre(); },
  };
  function run(name) {
    const fn = ACTIONS[name];
    if (!fn) return;
    try { fn(); } catch (e) { console.error('[SCE]', e); }
    paintBar();
    if (SCE.emit) SCE.emit('player');
  }
  // The site's own row of buttons, where ours belong. Its play, sound, quality
  // and full-screen already drive the element we are driving, so we add only
  // what it has no button for: the three ways to watch her VR feed.
  // The site keeps its main row in a layer it hides until you reach for it, and
  // a second layer that is always on show — that is where its own VR button
  // lives, and where ours belong beside it.
  const BTN_ROWS = [
    '.player-controls-layers__layer--permanent-controls',
    '.player-controls-user__right-buttons',
    '.player-controls-user__buttons',
  ];
  function buildButtons() {
    const press = (label, title, act) => {
      const x = el('button', 'sce-vrbtn', label);
      x.title = title;
      x.type = 'button';
      x.setAttribute('data-sce-act', act);
      x.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); run(act); });
      return x;
    };
    // Anything we have to say belongs in the row with the buttons. Inside the
    // picture layer it would sit under the site's own controls and never be
    // read — which is how a quiet fall back to "both eyes" looks like a bug.
    msg = el('span', 'sce-vrmsg');
    tag = el('span', 'sce-vrtag');
    btnVr = press('VR', 'Watch her VR feed instead of the flat room', 'vr');
    btnLook = press('Flat VR', 'The fish-eye opened out flat — drag to look about, wheel to zoom', 'look');
    btnPair = press('Both eyes', 'Exactly as it is sent: the two cameras side by side, nothing bent', 'pair');
    btnEye = press('One eye', 'One of the two cameras, filling the screen, still untouched', 'eye');
    btnCentre = press('Recentre', 'Back to the middle, at the usual width (or press the wheel)', 'centre');
    bar = [btnVr, btnLook, btnPair, btnEye, btnCentre, tag, msg];
  }
  // The site redraws its controls as it pleases, so ours are put back whenever
  // they go missing — and only where they belong: one row of our own, inside
  // the layer the site always keeps on show, beside its own VR button.
  function placeButtons() {
    if (!bar) buildButtons();
    let layer = null;
    for (const sel of BTN_ROWS) { layer = document.querySelector(sel); if (layer) break; }
    if (!layer) return false;
    if (!prow || !prow.isConnected || prow.parentElement !== layer) {
      if (!prow) {
        prow = el('div', 'sce-prow sce-prow--idle');
        prow.setAttribute('data-sce', 'playerrow');
      }
      layer.append(prow);
    }
    for (const n of bar) if (n.parentElement !== prow) prow.append(n);
    layoutRow();
    return true;
  }
  const siteVrButton = () => {
    const b = document.querySelector('.player-controls-user__watch-vr, .ViewCamPlayer .watch-vr, .player-wrapper .watch-vr');
    return b && b.getClientRects().length ? b : null;
  };
  // Where the row goes, and whether it shows at all. It starts where the
  // site's own VR button ends, on that button's line; without one it takes the
  // corner that button would have had. Then it is checked against every one of
  // the site's controls in the player: touching any of them, it steps aside.
  const SITE_CONTROLS = 'button, a[href], [role="button"], input, select, .player-controls-user__button';
  const hits = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  function layoutRow() {
    if (!prow || !prow.isConnected) return;
    const idle = !bar.some(n => !n.hidden && (n.tagName === 'BUTTON' || n.textContent));
    prow.classList.toggle('sce-prow--idle', idle);
    prow.classList.remove('sce-prow--aside');
    if (idle) return;
    const layer = prow.parentElement, lr = layer.getBoundingClientRect();
    if (!lr.width || !lr.height) return;
    const vr = siteVrButton();
    const s = prow.style;
    if (vr) {
      const r = vr.getBoundingClientRect();
      const left = Math.round(r.right - lr.left + 8);
      s.left = left + 'px';
      s.bottom = Math.max(4, Math.round(lr.bottom - r.bottom - (prow.offsetHeight - r.height) / 2)) + 'px';
      s.maxWidth = Math.max(0, Math.round(lr.width - left - 14)) + 'px';
    } else { s.left = ''; s.bottom = ''; s.maxWidth = ''; }
    const pr = prow.getBoundingClientRect();
    // no room for even one choice beside the site's button: the menu has them
    let aside = pr.width < 96 && prow.scrollWidth > pr.width + 1;
    if (!aside) {
      const host = layer.closest('.player-controls-user, .player-controls-layers') || layer;
      // every control the site has in the player counts, shown or not: the
      // ones it fades in on hover or tap must find their place free too
      for (const c of (host.parentElement || host).querySelectorAll(SITE_CONTROLS)) {
        if (prow.contains(c) || !c.getClientRects().length) continue;
        if (hits(pr, c.getBoundingClientRect())) { aside = true; break; }
      }
    }
    prow.classList.toggle('sce-prow--aside', aside);
    watchControls(layer);
  }
  // The site shows, hides and redraws its controls on hover and tap; each time
  // it does, the row is measured against them again.
  let ctlWatch = null, ctlFor = null, ctlTimer = 0;
  function watchControls(layer) {
    const root = layer.closest('.player-controls-user, .player-controls-layers') || layer;
    const host = root.parentElement || root;
    if (ctlFor === host) return;
    if (ctlWatch) ctlWatch.disconnect();
    ctlFor = host;
    ctlWatch = new MutationObserver(muts => {
      if (muts.every(m => prow && (prow === m.target || prow.contains(m.target)))) return;
      clearTimeout(ctlTimer);
      ctlTimer = setTimeout(layoutRow, 30);
    });
    ctlWatch.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  }
  P.row = () => prow;
  P.act = name => run(name);
  P.isVr = () => isVrRoom();
  // Whether this room is in VR. The cam answer says so outright, but it may not
  // have come yet after a reload — and the site putting its own VR button on
  // the player is the same statement, made in the DOM.
  function isVrRoom() {
    if (geom()) return true;
    return !!document.querySelector('.watch-vr, [class*="watch-vr"]');
  }
  // ---------- mounting ----------
  function build() {
    stage = el('div', 'sce-stage');
    stage.setAttribute('data-sce', 'player');
    canvas = el('canvas');
    canvas.hidden = true;
    stage.append(canvas);
    // Our buttons sit among the site's own, and the site's layer stops clicks
    // from travelling on. Taking them at the top of the trip down keeps them
    // working wherever the site decides to put that row.
    window.addEventListener('click', ev => {
      const t = ev.target;
      const act = t && t.closest && t.closest('[data-sce-act]');
      if (!act) return;
      ev.preventDefault();
      ev.stopPropagation();
      run(act.getAttribute('data-sce-act'));
    }, true);
  }
  function watchVideo(v) {
    if (!v || v.__sceWatched) return;
    v.__sceWatched = true;
    for (const ev of ['play', 'pause', 'loadedmetadata', 'resize', 'emptied']) v.addEventListener(ev, paintBar);
    v.addEventListener('volumechange', () => { mirrorVolume(); paintBar(); });
  }
  // Only the key the site has no button for: "v" turns her VR feed on and off.
  function keys(e) {
    if (!P.on || !video || e.key !== 'v' || !isVrRoom()) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    run('vr');
  }

  // Our picture layer belongs above her video but below the site's controls.
  // The controls can sit at any depth, and insertBefore only takes a direct
  // child, so we climb to the child of `host` that holds them.
  function placeStage(host) {
    try {
      let ref = host.querySelector('.player-controls-layers');
      while (ref && ref.parentElement && ref.parentElement !== host) ref = ref.parentElement;
      if (ref && ref.parentElement === host) host.insertBefore(stage, ref);
      else host.append(stage);
    } catch (e) {
      try { host.append(stage); } catch (e2) {}
    }
  }

  function mount() {
    const host = siteStage(), v = siteVideo();
    if (!host || !v) return false;
    if (!stage) build();
    const fresh = video !== v;
    video = v;
    watchVideo(v);
    // the picture layer goes above her video but before the site's controls,
    // so its own buttons stay on top and keep working
    if (mountedIn !== host || !stage.isConnected) {
      // (a zero-weight rule, see the stylesheet: an inline style set while the
      // site's own stylesheet is still loading would override its positioning
      // for good and push the player over the room bar)
      host.dataset.sceHost = 'stage';
      placeStage(host);
      mountedIn = host;
    }
    bindLook(host);
    placeButtons();
    if (fresh) {
      // a different room: nothing of the last one carries over
      if (P.mode !== 'flat') { stopVrFeed(); P.mode = 'flat'; }
      if (isVrRoom() && SCE.settings.vrLookDefault) setMode('look');
    }
    applyView();
    paintBar();
    return true;
  }
  function unmount() {
    cancelAnimationFrame(raf); raf = 0;
    stopVrFeed();
    P.mode = 'flat';
    if (video) video.style.visibility = '';
    if (bar) for (const n of bar) n.remove();
    if (prow) { prow.remove(); prow = null; }
    if (stage) stage.remove();
    mountedIn = null;
    gl = null;
  }

  P.tick = () => {
    if (!SCE.settings.ownPlayer) {
      if (P.on) { P.on = false; unmount(); }
      return;
    }
    const was = P.on;
    // one bad pass must not take the player out for the rest of the session
    try { P.on = mount(); }
    catch (e) { P.on = false; console.error('[SCE] player', e); }
    if (!was && P.on && SCE.emit) SCE.emit('player');
  };
  P.stop = () => { P.on = false; unmount(); };
  P.setLook = setMode;
  P.toggleVr = () => run('vr');
  P.view = () => ({ yaw: look.yaw, pitch: look.pitch, fov: look.fov });
  P.wake = () => {};  // the site's own controls fade themselves now

  P.start = () => {
    const style = document.createElement('style');
    style.id = 'sce-player-css';
    style.textContent = CSS;
    document.documentElement.append(style);
    document.addEventListener('keydown', keys);
    SCE.on('room', () => { if (P.on) paintBar(); });
    SCE.on('show', () => P.tick());
    SCE.on('settings', () => P.tick());
  };
})();
