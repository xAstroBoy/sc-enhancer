// SC Enhancer — in-page integration. Instead of floating widgets, our controls
// are placed inside the site's own interface:
//   header (.nav-right)            → the Enhancer button that opens the panel
//   DM header (.messenger-chat-header) → "Media" opens the conversation gallery
//   room chat (.model-chat-controls)   → repeated-message filter switch
//   player (around the <video>)        → stream health pill, stats and controls
// Everything here is plain light-DOM markup that inherits the site's font and
// colours, and is re-attached whenever the site re-renders the area.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return;

  const CSS = `
    .sce-hoverfeed{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:2;
      background:#000;border-radius:inherit;pointer-events:none;animation:sce-feedin .25s ease-out}
    @keyframes sce-feedin{from{opacity:0}to{opacity:1}}
    .sce-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;margin:0 4px;border:0;
      border-radius:16px;background:transparent;color:inherit;font:inherit;font-weight:600;cursor:pointer;
      white-space:nowrap;align-self:center;flex:none;line-height:1}
    .sce-btn:hover{background:rgba(128,128,128,.2)}
    .sce-btn:focus-visible{outline:2px solid currentColor;outline-offset:1px}
    .sce-btn svg{width:16px;height:16px;fill:currentColor;flex:none}
    .sce-btn small{font-size:.85em;font-weight:500;opacity:.7}
    .sce-btn.sce-over{color:#ff7070}
    .sce-btn.sce-sm{height:26px;padding:0 8px;font-size:12px;border-radius:13px}
    .model-chat-nav-item-wrapper .sce-media{height:22px;padding:0 7px;margin:0 0 0 6px;font-size:11px;background:rgba(128,128,128,.22)}
    .model-chat-nav-item-wrapper .sce-media:hover{background:rgba(128,128,128,.4)}
    .sce-btn .sce-led{width:7px;height:7px;border-radius:50%;background:#9aa1af}
    .sce-btn.sce-on .sce-led{background:#5fd08a}
    .sce-stats{height:36px;padding:0 6px;gap:14px;border-radius:18px;border:1px solid rgba(128,128,128,.25)}
    .sce-stat{display:inline-flex;flex-direction:column;align-items:flex-start;line-height:1.1;padding:0 6px}
    .sce-stat b{font-weight:700;font-size:13px}
    .sce-stat small{font-size:10px;opacity:.65;text-transform:uppercase;letter-spacing:.04em}
    .sce-stat-room b{color:#f2b63c}
    .sce-stat-cut b{color:#5fd08a}
    .sce-stat-show b{color:#ff6b7a;font-variant-numeric:tabular-nums}
    .sce-stats.sce-live-show{border-color:rgba(224,38,60,.6);box-shadow:0 0 0 1px rgba(224,38,60,.25)}
    .sce-priv{position:absolute;left:12px;top:12px;z-index:30;min-width:184px;padding:10px 12px;border-radius:12px;
      background:rgba(10,10,12,.82);backdrop-filter:blur(6px);border:1px solid rgba(224,38,60,.5);color:#f2f2f2;
      font:13px/1.35 system-ui,sans-serif;font-variant-numeric:tabular-nums;pointer-events:none;box-shadow:0 8px 26px rgba(0,0,0,.45)}
    .sce-priv-head{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#ff8f9a;font-weight:700}
    .sce-priv-time{font-size:30px;font-weight:800;line-height:1.05;margin:2px 0 6px}
    .sce-priv-row{display:flex;justify-content:space-between;gap:14px;padding:1px 0}
    .sce-priv-row span{opacity:.66}
    .sce-priv-row b{font-weight:700}
    .sce-priv-cost b{color:#ff6b7a}
    .sce-priv-her b{color:#5fd08a}
    .sce-priv-warn b{color:#f2b63c}
    .sce-priv-low{border-color:#f2b63c;animation:sce-blink 1.6s infinite}
    @media (prefers-reduced-motion:reduce){.sce-priv-low{animation:none}}
    .sce-tr{display:block;margin-top:2px;opacity:.82;font-style:italic;font-size:.95em}
    .sce-tr::before{content:"↳ ";opacity:.6;font-style:normal}
    .sce-stat-away b{color:#f2b63c;font-variant-numeric:tabular-nums}
    .sce-stats.sce-away-show{border-color:rgba(242,182,60,.5)}
    .sce-rec{border:1px solid rgba(128,128,128,.35);height:36px;border-radius:18px;padding:0 12px}
    .sce-rec.sce-on{border-color:#e0263c;color:#fff}
    .sce-rec.sce-on .sce-led{background:#e0263c;box-shadow:0 0 0 3px rgba(224,38,60,.25);animation:sce-blink 1.2s infinite}
    .sce-rec.sce-over{color:inherit}
    .sce-rec.sce-over .sce-led{background:#f2b63c}
    .sce-rec.sce-on{animation:sce-rec-glow 1.2s infinite}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(224,38,60,.0)}50%{box-shadow:0 0 0 4px rgba(224,38,60,.35)}}
    @keyframes sce-blink{50%{opacity:.35}}
    .sce-rec-menu{position:absolute;left:0;top:calc(100% + 6px);z-index:40;min-width:250px;padding:6px;border-radius:12px;
      background:#1c1c1e;border:1px solid rgba(255,255,255,.1);box-shadow:0 12px 40px rgba(0,0,0,.6);
      font:13px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;color:#f2f2f2;display:flex;flex-direction:column;gap:2px}
    .sce-rec-title{padding:6px 10px 8px;font-size:11px;color:#9a9a9f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-rec-item{display:flex;flex-direction:column;align-items:flex-start;gap:1px;width:100%;padding:8px 10px;border:0;border-radius:8px;
      background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
    .sce-rec-item:hover{background:rgba(255,255,255,.08)}
    .sce-rec-item small{font-size:11px;color:#9a9a9f}
    .sce-rec-item.sce-rec-rm{color:#ff8a8a}
    @media (prefers-reduced-motion:reduce){.sce-rec.sce-on{animation:none}}
    @media (prefers-reduced-motion:reduce){.sce-rec.sce-on .sce-led{animation:none}}

    .sce-hud{position:absolute;top:8px;left:8px;z-index:30;display:flex;flex-direction:column;gap:6px;
      align-items:flex-start;font:12px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;
      font-variant-numeric:tabular-nums;pointer-events:none;text-align:left}
    .sce-hud>*{pointer-events:auto}
    .sce-hud.sce-drm .sce-pill{box-shadow:inset 0 0 0 1px rgba(122,165,255,.75)}
    .sce-hud button{font:inherit;color:#fff;cursor:pointer;border:0}
    .sce-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:12px;
      background:rgba(0,0,0,.62);opacity:.5;transition:opacity .15s}
    .sce-hud:hover .sce-pill,.sce-hud.sce-open .sce-pill,.sce-hud.sce-alert .sce-pill{opacity:1}
    .sce-dot{width:8px;height:8px;border-radius:50%;flex:none}
    .sce-good{background:#5fd08a}.sce-warn{background:#f2b63c}.sce-bad{background:#ff6b6b}.sce-idle{background:#9aa1af}
    .sce-tools{display:none;gap:4px;flex-wrap:wrap;max-width:340px}
    .sce-hud:hover .sce-tools,.sce-hud.sce-open .sce-tools{display:flex}
    .sce-tools button{padding:4px 9px;border-radius:10px;background:rgba(0,0,0,.62)}
    .sce-tools button:hover,.sce-pill:hover{background:rgba(0,0,0,.85)}
    .sce-hud button:focus-visible{outline:2px solid #fff;outline-offset:1px}
    .sce-stats,.sce-adjust{display:none;background:rgba(0,0,0,.74);border-radius:10px;padding:8px 10px;min-width:220px}
    .sce-hud.sce-open .sce-stats{display:block}
    .sce-hud.sce-adjusting .sce-adjust{display:block}
    .sce-stats div{display:flex;justify-content:space-between;gap:18px}
    .sce-stats span:first-child{opacity:.7}
    .sce-adjust label{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:2px 0}
    .sce-adjust input{width:120px}
    @media (prefers-reduced-motion:reduce){.sce-pill{transition:none}}

    .sce-aud{margin:14px 16px 20px;padding-top:12px;border-top:1px solid rgba(128,128,128,.25);font-size:13px;line-height:1.4}
    .sce-aud-title{font-weight:700;font-size:15px;margin-bottom:8px}
    .sce-aud-counts{display:flex;flex-wrap:wrap;gap:6px 14px;margin-bottom:10px;opacity:.85}
    .sce-aud-count b{font-weight:700}
    .sce-aud-row{display:flex;align-items:center;gap:8px;padding:5px 0;min-height:28px}
    .sce-aud-lvl{flex:none;min-width:26px;height:22px;padding:0 5px;border-radius:7px;background:#5b6270;color:#fff;
      font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
    .sce-league-diamond{background:#8a4cff}.sce-league-platinum{background:#3aa0d8}.sce-league-gold{background:#d49a1a}
    .sce-league-silver{background:#8e95a3}.sce-league-bronze{background:#a9663a}
    .sce-aud-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-aud-tags{display:flex;flex-wrap:wrap;gap:4px;margin-left:auto;justify-content:flex-end}
    .sce-aud-tag{padding:1px 7px;border-radius:9px;font-size:11px;font-weight:600;background:rgba(128,128,128,.22)}
    .sce-aud-tag.u{background:rgba(242,182,60,.25)}.sce-aud-tag.g{background:rgba(95,208,138,.25)}
    .sce-aud-tag.f{background:rgba(226,85,125,.3)}.sce-aud-tag.k{background:rgba(58,160,216,.3)}.sce-aud-tag.t{background:rgba(242,182,60,.35)}
    .sce-aud-note{margin-top:10px;opacity:.6;font-size:12px}

    [data-sce-usd]~.tokens-abbreviation,[data-sce-usd]~.player-tokens-button__tokens-abbreviation{display:none!important}

    html.sce-blur img,html.sce-blur video,html.sce-blur canvas,html.sce-blur [style*="background-image"]{
      filter:blur(var(--sce-blur,24px))!important}
    html.sce-blur.sce-peek img:hover,html.sce-blur.sce-peek video:hover,html.sce-blur.sce-peek canvas:hover,
    html.sce-blur.sce-peek [style*="background-image"]:hover{filter:none!important}
  `;

  const ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h6.2a2 2 0 0 0 3.6 0H14V3h-2.2a2 2 0 0 0-3.6 0H2v1Zm0 4.5h2.2a2 2 0 0 0 3.6 0H14v-1H7.8a2 2 0 0 0-3.6 0H2v1ZM2 13h6.2a2 2 0 0 0 3.6 0H14v-1h-2.2a2 2 0 0 0-3.6 0H2v1Z"/></svg>';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, label, onClick, title) {
    const b = el('button', cls, label);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  }

  const I = (SCE.inline = { anchored: false });

  // ---------- header button ----------
  let headerBtn, headerSpent;
  function ensureHeader() {
    if (headerBtn && headerBtn.isConnected && headerBtn.parentElement && headerBtn.parentElement.isConnected) return true;
    const nav = document.querySelector('.header-top .nav-right, .header-top-without-adult__nav-right, .nav-right');
    if (!nav) return false;
    headerBtn = button('sce-btn sce-header', '', () => SCE.ui.toggle(), 'SC Enhancer (Alt+S)');
    headerBtn.innerHTML = ICON; // static markup defined above
    headerBtn.append(el('span', '', 'Enhancer'));
    headerSpent = el('small');
    headerBtn.append(headerSpent);
    headerBtn.setAttribute('aria-label', 'Open SC Enhancer');
    nav.prepend(headerBtn);
    paintHeader();
    return true;
  }
  function paintHeader() {
    if (!headerBtn) return;
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    headerSpent.textContent = spent > 0 ? `−${SCE.fmt.amt(spent)}` : '';
    headerBtn.classList.toggle('sce-over', !!SCE.overBudget && SCE.overBudget());
  }

  // ---------- header nav: Find models ----------
  // Sits with the site's own left-hand links (live counter, Top Model).
  let findBtn;
  function ensureFind() {
    if (findBtn && findBtn.isConnected && findBtn.parentElement && findBtn.parentElement.isConnected) return;
    const nav = document.querySelector('.header-top .nav-left, .header-top-without-adult__nav-left');
    if (!nav) return;
    findBtn = button('sce-btn sce-find', '', e => (e.shiftKey || e.ctrlKey || e.metaKey) ? SCE.openFinderTab() : SCE.ui.openFinder(),
      'Find models: new only, country + age together, live previews. Ctrl+click opens it in its own tab.');
    findBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 1a5.5 5.5 0 0 1 4.38 8.82l3.65 3.65-1.06 1.06-3.65-3.65A5.5 5.5 0 1 1 6.5 1Zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/></svg>';
    findBtn.append(el('span', '', 'Find'));
    nav.append(findBtn);
  }

  // ---------- a peek at a room from its card ----------
  // Every card the site draws carries the address of the live stream behind it,
  // so resting on one can show it moving. One player, moved from card to card.
  let peekVideo, peekHls, peekCard, peekTimer = 0, peekName = '';
  function peekStop() {
    clearTimeout(peekTimer); peekTimer = 0;
    try { if (peekHls && peekHls.destroy) peekHls.destroy(); } catch (e) {}
    peekHls = null;
    if (peekVideo) { try { peekVideo.pause(); peekVideo.removeAttribute('src'); peekVideo.load(); } catch (e) {} peekVideo.remove(); }
    peekCard = null; peekName = '';
  }
  function peekNameOf(node) {
    const a = node.closest && node.closest('a[href^="/"]');
    if (!a) return null;
    const seg = (a.getAttribute('href') || '').split('?')[0].split('/').filter(Boolean);
    if (seg.length !== 1) return null;             // /username, never /girls/vr or /cam/x
    const name = seg[0].toLowerCase();
    // The card's link carries the model id (data-model-id), which is the
    // stream's name: enough to open her stream even when the list that drew
    // this strip never passed through us (the slidable category strips).
    const id = /^\d+$/.test(a.getAttribute('data-model-id') || '') ? a.getAttribute('data-model-id') : '';
    if (!SCE.streams[name] && !id) return null;
    return { a, name, id };
  }
  function peekStart(a, name, id) {
    const src = SCE.streams[name] || (id ? SCE.mouflon && SCE.mouflon.masterUrl(id, 'media') : '');
    if (!src || !SCE.mouflon || !a.isConnected) return;
    // her stream is DRM: our player has no licence, so the peek could not play
    if (SCE.drmSeen && SCE.drmSeen.has(String(name).toLowerCase())) return;
    const box = a.querySelector('img') ? a : a;
    if (getComputedStyle(box).position === 'static') box.style.position = 'relative';
    peekVideo = el('video');
    peekVideo.className = 'sce-hoverfeed';
    peekVideo.muted = true; peekVideo.autoplay = true; peekVideo.playsInline = true;
    peekVideo.setAttribute('playsinline', '');
    box.append(peekVideo);
    peekCard = box; peekName = name;
    // The card still names an old-style ".../master/<id>_240p.m3u8", which the
    // site's own player no longer asks for: it opens "<id>_auto.m3u8" and takes
    // the variants (now on media-hls.../b-hls-NN/) from there. Ask exactly as
    // StreaMonitor does — the bare _auto master, no low-latency flag, so the
    // variants are the plain playlists our hls.js setup plays — at the
    // smallest size; the card's own link is the fallback.
    const m = /doppiocdn\.([a-z]+)\/(?:hls|b-hls-\d+)\/(\d+)\//.exec(src);
    const master = m ? SCE.mouflon.masterUrl(m[2], m[1]) : '';
    const open = (url, fallback) => {
      peekHls = SCE.mouflon.player(peekVideo, url, { startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 6 });
      if (!peekHls) return;
      if (fallback) try {
        peekHls.on(globalThis.Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal || !peekHls || peekName !== name) return;
          try { peekHls.destroy(); } catch (e) {}
          open(fallback, '');
        });
      } catch (e) {}
    };
    open(master || src, master ? src : '');
    if (!peekHls) { peekStop(); return; }
    peekVideo.play().catch(() => {});
  }
  function onPeekOver(ev) {
    if (!SCE.settings.hoverPreview || document.hidden) return;
    const t = ev.target;
    if (!t || t.nodeType !== 1 || isOurs(t)) return;
    const hit = peekNameOf(t);
    if (!hit) { if (peekCard && !peekCard.contains(t)) peekStop(); return; }
    if (hit.name === peekName) return;
    peekStop();
    peekTimer = setTimeout(() => peekStart(hit.a, hit.name, hit.id), 350); // a glance should not start it
  }
  function onPeekOut(ev) {
    if (!peekCard) return;
    const to = ev.relatedTarget;
    if (to && peekCard.contains(to)) return;
    peekStop();
  }

  // ---------- the site's own VR button ----------
  // Pressing it only tells you to put on a headset and go to their VR site.
  // We catch it on the way down and open our own view of the same feed, and
  // catch the notice itself in case it is opened from somewhere we missed.
  let vrNagAt = 0;
  const VR_MODAL = '[class*="VrCameraModal"], [class*="VrCameraPopup"]';
  // The room's own control is `button.watch-vr` (also player-controls-user__watch-vr).
  // The sidebar's "VR Cams" is a link to a category page and is left alone.
  function looksLikeVrControl(node) {
    const b = node.closest && node.closest('button, [role="button"], .watch-vr');
    if (!b || isOurs(b) || b.closest('a[href]')) return false;
    const cls = typeof b.className === 'string' ? b.className : String(b.className || '');
    return /watch-vr/.test(cls);
  }
  function openOurVr() {
    vrNagAt = Date.now();
    try {
      // The room's own picture, unwrapped where it already is — and pressed
      // again, flattened back. Never a window of its own: it is the same room
      // on the same screen, so nothing is opened over it.
      const P = SCE.player;
      if (!P) return;
      if (!P.on) P.tick();
      if (P.on) { P.toggleVr(); P.wake(); }
    } catch (e) { console.error('[SCE]', e); }
  }
  // Take the notice off the screen the way the site itself would.
  function dismissVrNag(modal) {
    const key = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
    try {
      document.dispatchEvent(new KeyboardEvent('keydown', key));
      document.dispatchEvent(new KeyboardEvent('keyup', key));
    } catch (e) {}
    setTimeout(() => {
      if (!modal.isConnected) return;
      const shell = modal.closest('[class*="Modal"], [class*="modal"], [class*="Popup"]') || modal;
      const close = shell.parentElement &&
        shell.parentElement.querySelector('button[class*="close"], [class*="closeIcon"], [aria-label*="lose"], [class*="Modal__close"]');
      if (close) { try { close.click(); } catch (e) {} }
      setTimeout(() => { if (modal.isConnected) { const s = shell; s.style.setProperty('display', 'none', 'important'); } }, 150);
    }, 60);
  }
  function catchVrNag(node) {
    if (!SCE.settings.vrTakeover || !node || node.nodeType !== 1) return;
    const modal = node.matches && node.matches(VR_MODAL) ? node : (node.querySelector && node.querySelector(VR_MODAL));
    if (!modal) return;
    dismissVrNag(modal);
    if (Date.now() - vrNagAt > 1500) openOurVr(); // not one we opened ourselves
  }
  function onVrClick(ev) {
    if (!SCE.settings.vrTakeover) return;
    const t = ev.target;
    if (!t || t.nodeType !== 1 || !looksLikeVrControl(t)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    openOurVr();
  }

  // ---------- room controls: StreaMonitor record button ----------
  // The site leaves .view-cam-controls-wrapper__left empty; our button goes there.
  let recBtn, vrBtn;
  function ensureRec() {
    const slot = document.querySelector('.view-cam-controls-wrapper__left');
    if (!slot) return;
    if (!recBtn || !recBtn.isConnected || recBtn.parentElement !== slot) {
      if (!vrBtn || !vrBtn.isConnected) {
        vrBtn = button('sce-btn sce-vr', 'VR', () => openOurVr(),
          'Unwrap her VR picture here and drag to look around');
        slot.append(vrBtn);
      }
      recBtn = button('sce-btn sce-rec', '', () => toggleRecMenu(), 'Record this room with StreaMonitor');
      recBtn.setAttribute('aria-haspopup', 'menu');
      recBtn.append(el('span', 'sce-led'), el('span', 'sce-rec-label', 'REC'));
      slot.append(recBtn);
    }
    paintRec();
  }
  // The REC menu: asks what to record instead of guessing.
  let recMenu;
  function closeRecMenu() { if (recMenu) { recMenu.remove(); recMenu = null; } }
  function toggleRecMenu() {
    if (recMenu) return closeRecMenu();
    const S = SCE.streamon;
    const model = SCE.modelNames[SCE.currentModelId] || '';
    const inst = S.instances.find(i => i.base === S.active);
    if (!inst || !inst.token || !model) { SCE.ui.toggle('rec'); return; }
    const e = S.entries(model);
    const item = (label, sub, onClick, cls) => {
      const b = button('sce-rec-item ' + (cls || ''), '', () => { closeRecMenu(); onClick(); });
      b.append(el('span', '', label));
      if (sub) b.append(el('small', '', sub));
      return b;
    };
    // the recorder's own status for the entry: Public / Private / Offline / Error / RateLimit / … (statusToString)
    const state = m => !m ? null : m.recording ? 'recording' : !m.running ? 'stopped' : SCE.streamon.describe(m);
    recMenu = el('div', 'sce-rec-menu');
    recMenu.setAttribute('role', 'menu');
    recMenu.append(el('div', 'sce-rec-title', `${model} on ${inst.name}`));
    recMenu.append(e.SC ? item('Remove normal stream', state(e.SC), () => S.remove(model, 'SC'), 'sce-rec-rm')
      : item('Record normal stream', 'adds it, starts when live', () => S.register(model, 'SC')));
    recMenu.append(e.SCVR ? item('Remove VR stream', state(e.SCVR), () => S.remove(model, 'SCVR'), 'sce-rec-rm')
      : item('Record VR stream', 'the VR feed, if the room has one', () => S.register(model, 'SCVR')));
    if (!e.SC || !e.SCVR) recMenu.append(item('Record both', 'normal + VR', () => S.register(model, 'SC*')));
    if (e.SC && e.SCVR) recMenu.append(item('Remove both', '', () => S.remove(model, 'SC*'), 'sce-rec-rm'));
    recMenu.append(item('Open recorder panel…', 'files, other instances', () => SCE.ui.toggle('rec')));
    recBtn.parentElement.style.position = recBtn.parentElement.style.position || 'relative';
    recBtn.after(recMenu);
    const away = ev => { if (!recMenu || recMenu.contains(ev.target) || ev.target === recBtn) return; closeRecMenu(); document.removeEventListener('pointerdown', away, true); };
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  }

  function paintRec() {
    if (!recBtn || !SCE.streamon) return;
    const model = SCE.modelNames[SCE.currentModelId] || '';
    const e = model ? SCE.streamon.entries(model) : {};
    const any = e.SC || e.SCVR;
    const rec = (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording);
    recBtn.classList.toggle('sce-on', !!rec);
    recBtn.classList.toggle('sce-over', !!any && !rec);
    recBtn.querySelector('.sce-rec-label').textContent = rec ? 'REC' : any ? 'Added' : 'REC';
    recBtn.setAttribute('aria-label', rec ? 'Recording this room with StreaMonitor' : any ? 'Added on StreaMonitor' : 'Record this room');
    recBtn.title = rec ? 'StreaMonitor is recording this room (click for VR / remove)' : any ? 'Added on StreaMonitor, not recording right now (click to manage)' : 'Record this room with StreaMonitor (one click)';
  }

  // ---------- room bar: token stats strip ----------
  // The site leaves .view-cam-controls-wrapper__center empty; a compact strip
  // there shows the money picture for this room: what the room has been tipped
  // since you arrived, your share, and your balance.
  let statsEl;
  function ensureStats() {
    const slot = document.querySelector('.view-cam-controls-wrapper__center');
    if (!slot) return;
    if (!statsEl || !statsEl.isConnected || statsEl.parentElement !== slot) {
      statsEl = button('sce-btn sce-stats', '', e => (e.shiftKey || e.ctrlKey || e.metaKey) || !SCE.currentModelId
        ? SCE.ui.toggle('tokens') : SCE.ui.openPerformer(SCE.currentModelId),
      'Her income while you watched: payout, her cut, tip menu and rates (Shift+click for the token panel)');
      slot.append(statsEl);
    }
    paintStats();
  }
  function paintStats() {
    if (!statsEl) return;
    const c = SCE.counter, fmt = SCE.fmt;
    const m = c.models[SCE.currentModelId];
    const cell = (label, value, cls) => { const s = el('span', 'sce-stat ' + (cls || '')); s.append(el('b', '', value), el('small', '', label)); return s; };
    const sh0 = SCE.share(SCE.currentModelId), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    const show = c.show && String(c.show.modelId) === String(SCE.currentModelId) ? c.show : null;
    const cost = show ? SCE.showCost() : null;
    const away = !show ? SCE.away(SCE.currentModelId) : null;
    statsEl.textContent = '';
    statsEl.classList.toggle('sce-live-show', !!show);
    statsEl.classList.toggle('sce-away-show', !!away);
    statsEl.append(...[
      show ? cell(`${fmt.showName(show.type)} · ${show.rate ? fmt.amt(show.rate) + '/min' : 'per minute'}`, `${fmt.clock(SCE.showElapsed())} · ${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-stat-show') : null,
      away ? cell(`${fmt.showName(away.type)} with someone${away.rate ? ` · ${fmt.amt(away.rate)}/min` : ''}`, `${fmt.clock(away.sec)} · ~${fmt.amt(away.est + away.spyEst)}`, 'sce-stat-away') : null,
      cell('room tips', fmt.amt(m ? m.room : 0), 'sce-stat-room'),
      sh ? cell(`${(sh.name || 'she').split(/\s/)[0]} keeps`, fmt.cut(m ? m.room : 0, SCE.currentModelId), 'sce-stat-cut') : null,
      cell('from you', fmt.amt(m ? m.mine : 0)),
      cell('balance', typeof c.balance === 'number' ? (c.balanceEstimated ? '~' : '') + fmt.amt(c.balance) : '–'),
    ].filter(Boolean));
    statsEl.title = (show ? `${fmt.showName(show.type)} running for ${fmt.clock(SCE.showElapsed())}: ${cost.estimated ? 'about ' : ''}${fmt.tk(cost.tokens)} so far${m && m.showSec ? ` (earlier shows here: ${fmt.clock(m.showSec)}, ${fmt.tk(m.showTokens || 0)})` : ''}. ` : '')
      + (away ? `She is in a ${fmt.showName(away.type).toLowerCase()} with someone else for ${fmt.clock(away.sec)}: about ${fmt.tk(away.est)} at ${fmt.tk(away.rate)}/min${away.spyEst ? ` + ${fmt.tk(away.spyEst)} from spies` : ''} (estimate). ` : '')
      + `Tips this room received since you arrived (${m ? m.count : 0} tips)${sh ? `, the ${sh.pct}% she keeps of that` : ''}, what you sent, and your balance. Click for the full breakdown.`;
  }

  // ---------- bulk adverts inside a conversation ----------
  // The messages stay in the site's own data, so its "load older" keeps working;
  // only the drawn ones are taken off the screen, by id where the site puts one
  // on the element, otherwise by their exact text.
  let massIds = new Set(), massBodies = new Set(), massStyle, massSel = '';
  I.noteMassMessages = list => {
    let fresh = false;
    for (const m of list || []) {
      if (m.id && !massIds.has(m.id)) { massIds.add(m.id); fresh = true; }
      const b = String(m.body || '').trim();
      if (b.length >= 12) massBodies.add(b.toLowerCase());
    }
    if (massIds.size > 600) massIds = new Set([...massIds].slice(-400));
    if (massBodies.size > 600) massBodies = new Set([...massBodies].slice(-400));
    if (fresh) applyMassCss();
    hideMassNodes();
    hideEmptyDays();
  };
  function applyMassCss() {
    if (!massStyle) { massStyle = el('style'); massStyle.id = 'sce-mass-css'; document.documentElement.append(massStyle); }
    if (!SCE.settings.hideMassInThread || !massIds.size) { if (massSel) { massSel = ''; massStyle.textContent = ''; } return; }
    const sel = [...massIds].map(id => `[data-message-id="${id}"]`).join(',');
    if (sel === massSel) return;
    massSel = sel;
    massStyle.textContent = `${sel}{display:none!important}`;
  }
  const MSG_HOSTS = '[class*="essenger"], .model-chat-private, .private-messages, [class*="PrivateChat"]';
  function hideMassNodes() {
    if (!SCE.settings.hideMassInThread || !massBodies.size) return;
    const hosts = document.querySelectorAll(MSG_HOSTS);
    if (!hosts.length) return;
    for (const host of hosts) {
      for (const node of host.querySelectorAll('[data-message-id]')) {
        if (node.dataset.sceMass || node.children.length > 6 || isOurs(node)) continue;
        const t = (node.textContent || '').trim().toLowerCase();
        if (t.length < 12 || t.length > 400) continue;
        let hit = false;
        for (const b of massBodies) { if (t.includes(b)) { hit = true; break; } }
        if (!hit) continue;
        node.dataset.sceMass = '1';
        node.style.display = 'none';
      }
    }
  }
  // A day with nothing left under it should not announce itself. The site's
  // "8 days ago" / "Yesterday" headings carry no class we can count on, so one
  // is recognised by shape: a short, plain run of text between messages, with
  // nothing to press inside it.
  const looksLikeDay = n => {
    if (n.nodeType !== 1 || isOurs(n)) return false;
    const t = (n.textContent || '').trim();
    return t.length > 0 && t.length < 40 && !n.querySelector('button,a,input,img,video,textarea');
  };
  const isHidden = n => n.style.display === 'none' || !!n.dataset.sceMass ||
    (n.offsetParent === null && getComputedStyle(n).display === 'none');
  function hideEmptyDays() {
    const lists = new Set();
    for (const host of document.querySelectorAll(MSG_HOSTS)) {
      for (const m of host.querySelectorAll('[data-message-id]')) if (m.parentElement) lists.add(m.parentElement);
    }
    for (const list of lists) {
      let day = null, kept = false;
      const settle = () => {
        if (!day) return;
        if (kept) { if (day.dataset.sceDay) { delete day.dataset.sceDay; day.style.display = ''; } }
        else { day.dataset.sceDay = '1'; day.style.display = 'none'; }
      };
      for (const child of list.children) {
        if (isOurs(child)) continue;
        if (child.matches('[data-message-id]') || child.querySelector('[data-message-id]')) {
          if (!isHidden(child)) kept = true;
          continue;
        }
        if (child.dataset.sceDay || looksLikeDay(child)) { settle(); day = child; kept = false; }
      }
      settle();
    }
  }
  // turning it off puts them back
  function restoreMassNodes() {
    for (const n of document.querySelectorAll('[data-sce-mass]')) { n.style.display = ''; delete n.dataset.sceMass; }
    for (const n of document.querySelectorAll('[data-sce-day]')) { n.style.display = ''; delete n.dataset.sceDay; }
  }

  // ---------- the private show counter ----------
  // While a show of yours is running it sits on the player: how long, what it
  // has cost, what reaches her, and how much longer the balance lasts.
  let privBox;
  function ensurePrivate() {
    const show = SCE.counter.show;
    const on = !!show && SCE.settings.privateTimer !== false;
    if (!on) { if (privBox) { privBox.remove(); privBox = null; } return; }
    const slot = document.querySelector('.video-player, .ViewCamWrapper__video, [class*="ViewCamWrapper__video"]');
    if (!slot) return;
    if (!privBox || !privBox.isConnected || privBox.parentElement !== slot) {
      privBox = el('div', 'sce-priv');
      privBox.setAttribute('role', 'status');
      if (getComputedStyle(slot).position === 'static') slot.style.position = 'relative';
      slot.append(privBox);
    }
    paintPrivate();
  }
  function paintPrivate() {
    if (!privBox) return;
    const show = SCE.counter.show;
    if (!show) { privBox.remove(); privBox = null; return; }
    const fmt = SCE.fmt, id = show.modelId;
    const sec = SCE.showElapsed();
    const cost = SCE.showCost();
    const rate = show.rate || 0;
    const bal = typeof SCE.counter.balance === 'number' ? SCE.counter.balance : null;
    const left = rate > 0 && bal != null ? Math.floor(bal / rate) : null;
    const name = (SCE.modelNames[id] || '').split(/[\s_-]/)[0];
    const kept = fmt.kept(cost.tokens, id);
    const row = (l, v, cls) => { const d = el('div', 'sce-priv-row ' + (cls || '')); d.append(el('span', '', l), el('b', '', v)); return d; };
    privBox.textContent = '';
    privBox.append(el('div', 'sce-priv-head', `${fmt.showName(show.type)}${name ? ' · ' + name : ''}`));
    privBox.append(el('div', 'sce-priv-time', fmt.clock(sec)));
    privBox.append(row('Cost so far', `${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-priv-cost'));
    privBox.append(row('Per minute', rate ? fmt.amt(rate) : '–'));
    if (kept && SCE.settings.showShares) privBox.append(row(`${name || 'She'} gets`, kept, 'sce-priv-her'));
    if (left != null) {
      const warn = left <= 3;
      privBox.append(row('Balance lasts', left >= 120 ? 'over 2 hours' : `${left} more minute${left === 1 ? '' : 's'}`, warn ? 'sce-priv-warn' : ''));
      privBox.classList.toggle('sce-priv-low', warn);
    }
    privBox.title = `${fmt.showName(show.type)} running for ${fmt.clock(sec)}. ${cost.estimated ? 'About ' : ''}${fmt.tk(cost.tokens)} so far${rate ? ` at ${fmt.tk(rate)} a minute` : ''}.`;
  }

  // ---------- translating what people write ----------
  // The browser's own on-device translator: nothing is sent anywhere, and it
  // works on the chat and on private messages alike. The original stays; the
  // translation goes under it.
  const T = { ready: false, state: 'off', note: '', pairs: new Map(), queue: [], busy: false };
  I.translate = T;
  const tCache = new Map();
  let detector = null;
  const TR_HOSTS = '.messages, .model-chat-container, ' + MSG_HOSTS;
  const TR_TEXT = '.message-body, [class*="essageBody"], [class*="essage-text"]';

  function trApi(name) { // the API lives on window in Chromium 138+
    try { return (typeof self !== 'undefined' && self[name]) || window[name] || null; } catch (e) { return null; }
  }
  async function trFor(from, to) {
    const key = from + '>' + to;
    if (T.pairs.has(key)) return T.pairs.get(key);
    const Translator = trApi('Translator');
    if (!Translator) return null;
    const p = (async () => {
      try {
        const avail = Translator.availability ? await Translator.availability({ sourceLanguage: from, targetLanguage: to }) : 'available';
        if (avail === 'unavailable') return null;
        if (avail === 'downloadable' || avail === 'downloading') { T.state = 'downloading'; T.note = `Fetching the ${from} → ${to} language pack…`; SCE.emit('translate'); }
        const t = await Translator.create({ sourceLanguage: from, targetLanguage: to });
        T.state = 'on'; T.note = ''; SCE.emit('translate');
        return t;
      } catch (e) { T.note = 'The browser refused that language pair.'; SCE.emit('translate'); return null; }
    })();
    T.pairs.set(key, p);
    return p;
  }
  async function detect(text) {
    const LD = trApi('LanguageDetector');
    if (!LD) return '';
    try {
      if (!detector) detector = await LD.create();
      const r = await detector.detect(text);
      const best = Array.isArray(r) ? r[0] : r;
      return best && best.confidence > 0.5 ? String(best.detectedLanguage || '').split('-')[0] : '';
    } catch (e) { return ''; }
  }
  async function runQueue() {
    if (T.busy) return;
    T.busy = true;
    try {
      const to = String(SCE.settings.translateTo || 'en').split('-')[0];
      while (T.queue.length) {
        const node = T.queue.shift();
        if (!node.isConnected || node.dataset.sceTr) continue;
        const text = (node.textContent || '').trim();
        if (text.length < 2 || text.length > 900) { node.dataset.sceTr = 'skip'; continue; }
        if (tCache.has(text)) { showTranslation(node, tCache.get(text)); continue; }
        const from = await detect(text);
        if (!from || from === to) { node.dataset.sceTr = 'same'; continue; }
        const tr = await trFor(from, to);
        if (!tr) { node.dataset.sceTr = 'skip'; continue; }
        let out = '';
        try { out = await tr.translate(text); } catch (e) { node.dataset.sceTr = 'skip'; continue; }
        if (!out || out.trim().toLowerCase() === text.toLowerCase()) { node.dataset.sceTr = 'same'; continue; }
        tCache.set(text, out);
        if (tCache.size > 1500) tCache.delete(tCache.keys().next().value);
        showTranslation(node, out);
      }
    } finally { T.busy = false; }
  }
  function showTranslation(node, out) {
    if (!node.isConnected || node.dataset.sceTr) return;
    node.dataset.sceTr = 'done';
    const line = el('span', 'sce-tr', out);
    line.title = 'Translated on this computer';
    node.append(line);
  }
  function translateSoon() {
    if (!SCE.settings.translate) return;
    if (!trApi('Translator')) {
      if (T.state !== 'missing') { T.state = 'missing'; T.note = 'This browser has no built-in translator (Edge or Chrome 138 and newer have it).'; SCE.emit('translate'); }
      return;
    }
    for (const host of document.querySelectorAll(TR_HOSTS)) {
      for (const n of host.querySelectorAll(TR_TEXT)) {
        if (n.dataset.sceTr || isOurs(n) || T.queue.includes(n)) continue;
        if (T.queue.length > 120) break;
        T.queue.push(n);
      }
    }
    if (T.queue.length) runQueue();
  }
  function clearTranslations() {
    for (const n of document.querySelectorAll('.sce-tr')) n.remove();
    for (const n of document.querySelectorAll('[data-sce-tr]')) delete n.dataset.sceTr;
    T.queue.length = 0;
  }

  // ---------- conversation rows already on screen ----------
  // The list is drawn once from the answer the site got. A row that should go
  // (a model whose conversation holds nothing but adverts) is found by her name
  // and taken out here, so it does not sit there until the next load.
  let hideRows = new Set(), rowsDirty = false;
  I.setHiddenRows = names => {
    const next = new Set((names || []).map(n => String(n).toLowerCase()));
    if (next.size === hideRows.size && [...next].every(n => hideRows.has(n))) return;
    hideRows = next;
    rowsDirty = true;
    restoreRows();   // a name that left the list comes back
    hideMassRows();
  };
  function restoreRows() {
    for (const n of document.querySelectorAll('[data-sce-row]')) { n.style.display = ''; delete n.dataset.sceRow; }
  }
  function rowFor(node) {
    // climb to the element that is one entry of the list
    let e = node;
    for (let i = 0; e && i < 6; i++, e = e.parentElement) {
      const p = e.parentElement;
      if (!p) break;
      if (p.children.length >= 3 && e.textContent && e.textContent.length < 300) {
        const kids = [...p.children];
        const alike = kids.filter(k => k.className && k.className === e.className).length;
        if (alike >= 2) return e;
      }
    }
    return null;
  }
  function hideMassRows() {
    if (!hideRows.size) return;
    const lists = document.querySelectorAll('[class*="essenger"], [class*="onversation"], [class*="MessageList"], .messages-list');
    if (!lists.length) return;
    for (const list of lists) {
      for (const n of list.querySelectorAll('a, span, div')) {
        if (n.children.length || n.dataset.sceRow) continue;
        const t = (n.textContent || '').trim().toLowerCase();
        if (!t || t.length > 40 || !hideRows.has(t)) continue;
        const row = rowFor(n);
        if (!row || row.dataset.sceRow || isOurs(row)) continue;
        row.dataset.sceRow = '1';
        row.style.display = 'none';
      }
    }
    rowsDirty = false;
  }

  // ---------- the site's Messages panel: a way in to the cleaner ----------
  let cleanBtn;
  function ensureCleaner() {
    if (cleanBtn && cleanBtn.isConnected) return;
    // the panel's own heading, with the conversation list under it
    let head = null;
    for (const n of document.querySelectorAll('h1, h2, h3, [class*="itle"]')) {
      if ((n.textContent || '').trim() !== 'Messages') continue;
      if (!n.closest(MSG_HOSTS) && !n.parentElement) continue;
      head = n.parentElement && n.parentElement.children.length <= 6 ? n.parentElement : n;
      break;
    }
    if (!head) return;
    cleanBtn = button('sce-btn sce-sm sce-clean', 'Clean up', () => SCE.ui.openPurge(),
      'Pick the conversations to keep and remove the rest');
    head.append(cleanBtn);
  }

  // ---------- income section under the video ----------
  // The room page's own info block (.view-cam-info: topic, goal, king) gets the
  // performer's money picture right after it: tips → payout → her cut, where
  // your money goes, tip menu and rates. Collapsible; the state is remembered.
  let incomeBox, incomeBody, incomeTab, incomeInfo = null, incomeKey = '', incomeOpen = false;
  // Our tabs go after the site's tabs and before its trailing "…" settings
  // button, in the order Income, Recorder. Nothing is moved unless the order
  // is actually wrong: a tab that is re-inserted mid-click never gets the click.
  function placeTabs(nav) {
    const ours = [incomeTab, recTab].filter(t => t && t.isConnected !== false && t.parentElement === nav || (t && !t.parentElement));
    if (!ours.length) return;
    const settings = nav.querySelector(':scope > .chat-settings, :scope > [class*="ChatSettings"]');
    // expected: [...site tabs, ...ours, settings?]
    const kids = [...nav.children];
    const siteKids = kids.filter(k => !ours.includes(k) && k !== settings);
    const want = siteKids.concat(ours, settings ? [settings] : []);
    if (want.length === kids.length && want.every((k, i) => kids[i] === k)) return; // already right
    for (const t of ours) { if (settings) settings.before(t); else nav.append(t); }
  }
  function placeTab(nav) { placeTabs(nav); }
  function setIncomeOpen(open) {
    incomeOpen = !!open;
    if (incomeOpen && recOpen) setRecOpen(false);
    if (incomeBox) { incomeBox.classList.toggle('open', incomeOpen); if (incomeBox.parentElement) incomeBox.parentElement.classList.toggle('sce-income-open', incomeOpen || recOpen); }
    if (incomeTab) { incomeTab.classList.toggle('sce-on', incomeOpen); incomeTab.setAttribute('aria-selected', String(incomeOpen)); }
    if (incomeOpen) paintIncome();
  }

  // ---------- recorder tab in the chat bar ----------
  // The StreaMonitor panel (this room's record / remove, instances, files) as
  // a tab beside Income: the recorder lives inside the site's chat column.
  let recBox, recBody, recTab, recOpen = false, recKey = '';
  function setRecOpen(open) {
    recOpen = !!open;
    if (recOpen && incomeOpen) setIncomeOpen(false);
    if (recBox) { recBox.classList.toggle('open', recOpen); if (recBox.parentElement) recBox.parentElement.classList.toggle('sce-income-open', incomeOpen || recOpen); }
    if (recTab) { recTab.classList.toggle('sce-on', recOpen); recTab.setAttribute('aria-selected', String(recOpen)); }
    if (recOpen) { recKey = ''; paintRecTab(); }
  }
  function ensureRecTab() {
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    if (!nav || !wrapper || !SCE.streamon || !SCE.ui || !SCE.ui.renderRecInto) { if (recBox) { recBox.remove(); recBox = null; } if (recTab) { recTab.remove(); recTab = null; } return; }
    if (!recTab || !recTab.isConnected || recTab.parentElement !== nav) {
      recTab = el('div', 'model-chat-nav-item sce-rec-tab');
      recTab.setAttribute('role', 'tab'); recTab.tabIndex = 0;
      recTab.append(el('span', 'model-chat-nav-item-label', 'Recorder'));
      recTab.title = 'StreaMonitor: record this room, instances, recordings';
      recTab.addEventListener('click', e => { e.stopPropagation(); setRecOpen(!recOpen); });
      recTab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setRecOpen(!recOpen); } });
      if (!nav.dataset.sceRecNav) { nav.dataset.sceRecNav = '1'; nav.addEventListener('click', e => { if (!e.target.closest('.sce-rec-tab, .sce-income-tab')) setRecOpen(false); }); }
    }
    placeTabs(nav); // Income, then Recorder, then the site's "…"
    if (!recBox || !recBox.isConnected) {
      recBox = el('section', 'sce-income sce-rectab');
      recBox.setAttribute('role', 'tabpanel'); recBox.setAttribute('aria-label', 'Recorder');
      recBody = el('div', 'perf');
      recBox.append(recBody);
      recKey = '';
    }
    if (recBox.parentElement !== wrapper) wrapper.append(recBox);
    if (incomeBox) { recBox.style.setProperty('--sce-nav', incomeBox.style.getPropertyValue('--sce-nav')); recBox.style.setProperty('--sce-bg', incomeBox.style.getPropertyValue('--sce-bg')); }
    setRecOpen(recOpen);
    paintRecTab();
  }
  function paintRecTab() {
    if (!recBox || !recTab) return;
    const S = SCE.streamon, model = SCE.modelNames[SCE.currentModelId] || '';
    const e = model ? S.entries(model) : {};
    const rec = (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording);
    const label = recTab.querySelector('.model-chat-nav-item-label');
    label.textContent = rec ? '● Recording' : (e.SC || e.SCVR) ? 'Recorder · added' : 'Recorder';
    label.classList.toggle('sce-rec-live', !!rec);
    if (!recOpen) return;
    // the panel re-renders only when something in it changed
    const key = JSON.stringify([model, S.active, S.busy, S.note, S.scanning, (S.models || []).map(m => [m.username, m.siteSlug, m.status, m.running, m.recording]),
      S.instances.map(i => [i.base, !!i.token, i.alive]), S.files && [S.files.folder, (S.files.folders || []).length, (S.files.jobs || []).map(j => j.state)]]);
    if (key === recKey) return;
    recKey = key;
    const typing = recBody.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (typing) return;
    SCE.ui.renderRecInto(recBody);
  }

  // ---------- REC badge on the site's own model cards ----------
  // Listing cards ([data-testid="model-list-item"] with the link to /username)
  // get a small REC tag when the model is on the recorder: red while recording.
  function paintRecBadges() {
    const S = SCE.streamon;
    if (!S || !S.models || !S.models.length) return; // nothing on the recorder: no cards to mark
    for (const card of document.querySelectorAll('[data-testid="model-list-item"], .model-list-item')) {
      const a = card.querySelector('a[href^="/"]');
      const m = a && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(a.getAttribute('href') || '');
      let badge = card.querySelector(':scope > .sce-rec-badge, .sce-rec-host > .sce-rec-badge');
      if (!m) { if (badge) badge.remove(); continue; }
      const e = S.entries(m[1]);
      const any = e.SC || e.SCVR;
      if (!any) { if (badge) badge.remove(); continue; }
      const live = !!((e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording));
      const host = a.parentElement || card;
      if (!badge) { badge = el('span', 'sce-rec-badge'); host.classList.add('sce-rec-host'); host.append(badge); }
      const text = live ? '● REC' : 'REC';
      if (badge.textContent !== text) badge.textContent = text;
      badge.classList.toggle('on', live);
      badge.title = live ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream';
    }
  }
  // ---------- DRM lock on the site's own model cards ----------
  // A lock on the cards of models whose stream we have seen come in under DRM.
  // The listings carry no DRM flag, so this marks only what was actually seen
  // while watching, never a guess.
  function paintDrmBadges() {
    const seen = SCE.drmSeen;
    if (!seen || !seen.size) return;
    for (const card of document.querySelectorAll('[data-testid="model-list-item"], .model-list-item')) {
      const a = card.querySelector('a[href^="/"]');
      const m = a && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(a.getAttribute('href') || '');
      const host = (a && a.parentElement) || card;
      let badge = host.querySelector(':scope > .sce-drm-badge');
      if (!(m && seen.has(m[1].toLowerCase()))) { if (badge) badge.remove(); continue; }
      if (!badge) {
        badge = el('span', 'sce-drm-badge', '🔒 DRM');
        badge.title = 'Seen streaming under DRM: the site plays it, but it cannot be recorded, captured or opened in our own players';
        host.classList.add('sce-rec-host');
        host.append(badge);
      }
    }
  }
  function ensureIncome() {
    // An "Income" tab in the site's own chat tab bar (Public · Private · users),
    // whose content takes the chat area while it is open, exactly like the
    // site's tabs. Any site tab click closes it again.
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    const id = SCE.currentModelId;
    if (!nav || !wrapper || !id || !SCE.performer) { if (incomeBox) { incomeBox.remove(); incomeBox = null; } if (incomeTab) { incomeTab.remove(); incomeTab = null; } return; }
    if (incomeTab && incomeTab.isConnected && incomeTab.parentElement === nav) placeTabs(nav); // the site re-renders its tabs: stay in front of "…"
    if (!incomeTab || !incomeTab.isConnected || incomeTab.parentElement !== nav) {
      incomeTab = el('div', 'model-chat-nav-item sce-income-tab');
      incomeTab.setAttribute('role', 'tab'); incomeTab.tabIndex = 0;
      incomeTab.append(el('span', 'model-chat-nav-item-label', 'Income'));
      incomeTab.title = 'Her income while you watched: payout and what she keeps';
      incomeTab.addEventListener('click', e => { e.stopPropagation(); setIncomeOpen(!incomeOpen); });
      incomeTab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setIncomeOpen(!incomeOpen); } });
      placeTabs(nav); // before the site's "…" settings button, never over it
      if (!nav.dataset.sceIncomeNav) {
        nav.dataset.sceIncomeNav = '1';
        nav.addEventListener('click', e => { if (!e.target.closest('.sce-income-tab')) setIncomeOpen(false); });
      }
    }
    if (!incomeBox || !incomeBox.isConnected) {
      incomeBox = el('section', 'sce-income sce-incometab');
      incomeBox.setAttribute('role', 'tabpanel'); incomeBox.setAttribute('aria-label', 'Performer income');
      incomeBody = el('div', 'perf');
      incomeBox.append(incomeBody);
      incomeKey = '';
    }
    if (incomeBox.parentElement !== wrapper) wrapper.append(incomeBox);
    const navH = Math.round(nav.getBoundingClientRect().height) || 44;
    if (incomeBox.style.getPropertyValue('--sce-nav') !== navH + 'px') incomeBox.style.setProperty('--sce-nav', navH + 'px');
    // opaque, in the chat's own colour: the panel must hide the chat under it
    let bg = '';
    for (let n = wrapper; n && n !== document.documentElement && !bg; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(\d+, \d+, \d+, 0\)/.test(c)) bg = c;
    }
    bg = bg || '#1b1b1f';
    if (incomeBox.style.getPropertyValue('--sce-bg') !== bg) incomeBox.style.setProperty('--sce-bg', bg);
    setIncomeOpen(incomeOpen);
    if (!incomeInfo || incomeInfo.modelId !== String(id)) {
      incomeInfo = { modelId: String(id), name: SCE.modelNames[id] || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
      const my = incomeInfo;
      SCE.performer.load(id, my.name).then(info => { if (incomeInfo === my) { incomeInfo = info; incomeKey = ''; paintIncome(); } });
      incomeKey = '';
    }
    paintIncome();
  }
  function paintIncome() {
    if (!incomeBox || !incomeInfo) return;
    const m = SCE.counter.models[incomeInfo.modelId];
    const sh = SCE.share(incomeInfo.modelId);
    const key = JSON.stringify([incomeInfo.loaded, incomeInfo.name, m && [m.room, m.mine, m.count, Object.keys(m.tippers).length], sh, SCE.settings.showShares,
      SCE.settings.tokenUsd, SCE.settings.tokenCostUsd, SCE.room.tipMenu && SCE.room.tipMenu.length, SCE.room.rates, SCE.room.privates, SCE.room.modelId]);
    if (key === incomeKey) return;
    incomeKey = key;
    if (SCE.room.modelId === incomeInfo.modelId && SCE.room.tipMenu && SCE.room.tipMenu.length && !incomeInfo.menu.length) incomeInfo.menu = SCE.room.tipMenu.slice();
    if (incomeTab) {
      const label = incomeTab.querySelector('.model-chat-nav-item-label');
      label.textContent = m && m.room ? `Income · ${SCE.fmt.kept(m.room, incomeInfo.modelId)}` : 'Income';
    }
    SCE.performer.render(incomeBody, incomeInfo, { side: true });
  }

  // ---------- DM header: media gallery ----------
  // Two places show a conversation: the standalone messenger (its own header)
  // and the room's "Private" tab (the Public / Private tab bar).
  let mediaBtns = [];
  function ensureMessenger(full) {
    // nothing moved and the button is where it belongs: no need to look again
    if (!full && mediaBtns.length && mediaBtns.every(b => b.isConnected) === !!SCE.media.state.peerId) return;
    // in the room, sit inside the "Private" tab label so it flows with the tab bar
    const privateTab = [...document.querySelectorAll('.model-chat-nav-item-wrapper')]
      .find(w => /^\s*(private|privato|privé|privado)\b/i.test(w.textContent));
    const hosts = [
      ...document.querySelectorAll('.messenger-chat-header'),
      ...(privateTab ? [privateTab] : []),
    ];
    for (const stray of document.querySelectorAll('.model-chat-nav > .sce-media')) stray.remove();
    const known = !!SCE.media.state.peerId;
    for (const host of hosts) {
      let b = host.querySelector(':scope > .sce-media');
      if (!known) { if (b) b.remove(); continue; }
      if (b) continue;
      b = button('sce-btn sce-sm sce-media', 'Media', () => SCE.ui.openGallery(), 'Photos and videos of this conversation');
      host.append(b);
    }
    mediaBtns = [...document.querySelectorAll('.sce-media')];
    paintMessenger();
  }
  // Which conversation is this button sitting in? In the room it is the model
  // whose room you are in; in a messenger window it is whoever that window is
  // for. The count only belongs on the button when the loaded conversation is
  // that one — otherwise it is somebody else's number.
  function hostPeer(b) {
    if (b.closest('.model-chat-nav, .model-chat-nav-item-wrapper')) return SCE.currentModelId ? String(SCE.currentModelId) : null;
    const head = b.closest('.messenger-chat-header');
    if (!head) return '*';
    // a messenger window shows the conversation the site has loaded, so its
    // count is right unless the name says otherwise
    const link = head.querySelector('a[href^="/"]');
    const m = link && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(link.getAttribute('href') || '');
    const name = m ? m[1] : '';
    if (!name) return '*';
    for (const [id, n] of Object.entries(SCE.modelNames)) if (n && n.toLowerCase() === name.toLowerCase()) return String(id);
    const known = SCE.inbox && SCE.inbox.nameOf;
    if (known) for (const i of (SCE.inbox.items || [])) if (known(i.peerId).toLowerCase() === name.toLowerCase()) return String(i.peerId);
    return '*';
  }
  function paintMessenger() {
    const st = SCE.media.state;
    const n = st.items.size;
    const loaded = st.peerId ? String(st.peerId) : null;
    for (const b of document.querySelectorAll('.sce-media')) {
      const peer = hostPeer(b);
      const mine = !!loaded && (peer === '*' || peer === loaded);
      let s = b.querySelector('small');
      if (!n || !mine) { if (s) s.remove(); b.title = mine ? 'Photos and videos of this conversation'
        : 'Photos and videos: open this conversation once and they are collected here'; continue; }
      if (!s) { s = el('small'); b.append(s); }
      s.textContent = String(n);
      b.title = 'Photos and videos of this conversation';
    }
  }

  // ---------- room users tab: full audience breakdown ----------
  // The site's tab lists a few names and "N more". Under it we add every named
  // viewer the room data carries (level, league, status, fan club, knight,
  // what they tipped while counted) plus the guest / invisible / spy counts.
  let audienceBox = null;
  function ensureAudience() {
    // Room chat markup: the tab bar is .model-chat-nav with one .model-chat-nav-item
    // per tab (the open one has .selected; the users tab sits in .users-tab-wrapper),
    // and the open tab's content is .model-chat-container.
    const usersOpen = document.querySelector('.users-tab-wrapper .model-chat-nav-item.selected');
    const container = usersOpen && document.querySelector('.model-chat-container');
    if (!usersOpen || !container) { if (audienceBox) { audienceBox.remove(); audienceBox = null; } return; }
    // put it inside the tab's scrolling area when there is one, else at the end of the tab
    const scroller = container.querySelector('.model-chat-messages-wrapper, .scroll-bar-container > div') || container;
    if (!audienceBox || !audienceBox.isConnected) { audienceBox = el('div', 'sce-aud'); audienceKey = ''; } // fresh box: paint it
    if (audienceBox.parentElement !== scroller) scroller.append(audienceBox);
    paintAudience();
  }
  let audienceKey = '';
  function paintAudience() {
    if (!audienceBox) return;
    const r = SCE.room, a = r.audience, viewers = (r.viewers || []).slice().sort((x, y) => y.level - x.level);
    const tippers = (SCE.counter.models[r.modelId] || {}).tippers || {};
    const key = JSON.stringify([r.modelId, a, viewers.map(v => v.id), Object.keys(tippers).length, r.knights, SCE.settings.showUsd]);
    if (key === audienceKey) return;
    audienceKey = key;
    audienceBox.textContent = '';
    if (!a && !viewers.length) return;
    const total = a ? (a.members || 0) + (a.guests || 0) + (a.invisibles || 0) : viewers.length;
    audienceBox.append(el('div', 'sce-aud-title', `Audience details · ${total}`));
    if (a) {
      const row = el('div', 'sce-aud-counts');
      for (const [l, v] of [['named', a.members], ['guests', a.guests], ['invisible', a.invisibles], ['spying', a.spies], ['green', a.greens], ['gold', a.golds], ['regular', a.regulars]]) {
        if (!v) continue;
        const c = el('span', 'sce-aud-count'); c.append(el('b', '', String(v)), ' ' + l); row.append(c);
      }
      audienceBox.append(row);
    }
    const knights = r.knights || [];
    for (const v of viewers) {
      const line = el('div', 'sce-aud-row');
      const lvl = el('span', 'sce-aud-lvl ' + (v.league ? 'sce-league-' + v.league : ''), String(v.level || ''));
      lvl.title = v.league ? `Level ${v.level}, ${v.league} league` : `Level ${v.level}`;
      const name = el('span', 'sce-aud-name', v.username + (SCE.me && v.id === String(SCE.me.id) ? ' (you)' : ''));
      const tags = el('span', 'sce-aud-tags');
      const tag = (t, cls) => tags.append(el('span', 'sce-aud-tag ' + (cls || ''), t));
      if (v.status && v.status !== 'Grey') tag(v.status, v.status === 'Ultimate' ? 'u' : v.status === 'Green' ? 'g' : '');
      if (v.fanTier) tag(v.fanMonths ? `fan ${v.fanMonths} mo` : 'fan club', 'f');
      if (knights.includes(v.id)) tag('knight', 'k');
      if (v.vr) tag('VR');
      if (v.staff) tag(v.staff);
      const tip = tippers[v.id];
      if (tip) tag(`tipped ${SCE.fmt.amt(tip.a)}`, 't');
      line.append(lvl, name, tags);
      audienceBox.append(line);
    }
    if (a && (a.invisibles || a.guests)) {
      audienceBox.append(el('div', 'sce-aud-note', `${a.invisibles || 0} invisible and ${a.guests || 0} guest viewers are counted by the site but never named.`));
    }
  }

  // ---------- room chat: repeated-message filter ----------
  let spamBtns = [];
  function ensureChat(full) {
    // the switch is still in the chat composer: skip the scan
    if (!full && spamBtns.length && spamBtns.every(b => b.isConnected)) return;
    const hosts = document.querySelectorAll('.model-chat-controls__chat-settings, .model-chat-controls');
    const seen = new Set();
    for (const host of hosts) {
      // prefer the settings slot; skip the outer container when the slot exists inside it
      if (host.classList.contains('model-chat-controls') && host.querySelector('.model-chat-controls__chat-settings')) continue;
      // the filter is for the public room chat, not the private conversation composer
      if (host.closest('.messenger-chat, .model-chat-private, [class*="private"]')) continue;
      const input = host.querySelector('textarea, input[type="text"], [contenteditable]');
      if (input && /private|privat/i.test(input.getAttribute('placeholder') || '')) continue;
      seen.add(host);
      if (host.querySelector(':scope > .sce-spam')) continue;
      const b = button('sce-btn sce-sm sce-spam', '', () => SCE.setSetting('spamFilter', !SCE.settings.spamFilter),
        'Hide messages that are pasted over and over');
      b.append(el('span', 'sce-led'), el('span', 'sce-spam-label'));
      b.setAttribute('role', 'switch');
      host.append(b);
    }
    spamBtns = [...document.querySelectorAll('.sce-spam')];
    paintChat();
  }
  function paintChat() {
    const on = !!SCE.settings.spamFilter;
    const n = SCE.spamHidden || 0;
    for (const b of spamBtns) {
      b.classList.toggle('sce-on', on);
      b.setAttribute('aria-checked', String(on));
      b.querySelector('.sce-spam-label').textContent = on ? (n ? `Repeats hidden · ${n}` : 'Repeats hidden') : 'Repeats shown';
    }
  }

  // ---------- player: health pill, stats, controls ----------
  let hud = null, hudFor = null, pill, pillDot, pillText, statsBox, speedBtn;

  function buildHud() {
    const V = SCE.video;
    const h = el('div', 'sce-hud');
    pill = button('sce-pill', '', () => { V.expanded = !V.expanded; h.classList.toggle('sce-open', V.expanded); }, 'Stream details');
    pillDot = el('span', 'sce-dot sce-idle');
    pillText = el('span');
    pill.append(pillDot, pillText);
    pill.setAttribute('aria-live', 'polite');

    const tools = el('div', 'sce-tools');
    speedBtn = button('', '1×', () => V.cycleSpeed(), 'Playback speed');
    tools.append(
      button('', 'Go live', () => V.toLive(), 'Jump to the newest moment of the stream'),
      speedBtn,
      button('', 'Pop out', () => V.pip(), 'Picture-in-picture'),
      button('', 'Screenshot', () => V.shot(), 'Save the current frame'),
      button('', 'Adjust', () => h.classList.toggle('sce-adjusting'), 'Brightness, contrast, colour'));

    statsBox = el('div', 'sce-stats');

    const adjust = el('div', 'sce-adjust');
    const f = Object.assign({ b: 100, c: 100, s: 100 }, SCE.settings.videoFilter);
    const sliders = {};
    for (const [key, label] of [['b', 'Brightness'], ['c', 'Contrast'], ['s', 'Colour']]) {
      const row = el('label', '', label);
      const input = el('input');
      input.type = 'range'; input.min = '50'; input.max = '200'; input.step = '5'; input.value = String(f[key]);
      input.addEventListener('input', () => {
        f[key] = Number(input.value);
        SCE.settings.videoFilter = Object.assign({}, f);
        V.applyFilter();
      });
      input.addEventListener('change', () => SCE.setSetting('videoFilter', Object.assign({}, f)));
      sliders[key] = input;
      row.append(input);
      adjust.append(row);
    }
    adjust.append(button('', 'Reset', () => {
      for (const k of ['b', 'c', 's']) { f[k] = 100; sliders[k].value = '100'; }
      SCE.setSetting('videoFilter', { b: 100, c: 100, s: 100 });
    }));

    h.append(pill, tools, statsBox, adjust);
    // keep clicks on our controls from reaching the player underneath
    for (const type of ['mousedown', 'mouseup', 'dblclick', 'pointerdown']) h.addEventListener(type, e => e.stopPropagation());
    return h;
  }

  function hostFor(v) {
    // the nearest positioned ancestor that is about the size of the video
    const vr = v.getBoundingClientRect();
    let p = v.parentElement;
    for (let i = 0; p && i < 4; i++, p = p.parentElement) {
      const pr = p.getBoundingClientRect();
      const similar = Math.abs(pr.width - vr.width) < vr.width * 0.5;
      if (getComputedStyle(p).position !== 'static' && similar) return p;
    }
    // nothing positioned nearby: make the direct parent the anchor
    const parent = v.parentElement;
    if (parent && getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    return parent;
  }

  function paintHud() {
    const V = SCE.video;
    const v = V && V.el, st = V && V.stats;
    if (!v || !st || !SCE.settings.videoHud) {
      if (hud) { hud.remove(); hud = null; hudFor = null; }
      return;
    }
    // the stream details belong with the other things we add to the player,
    // in its own control row; only without one do they sit on the picture
    const row = SCE.player && SCE.player.row && SCE.player.row();
    const host = (row && row.isConnected) ? row : hostFor(v);
    if (!host) return;
    if (!hud || hudFor !== v || hud.parentElement !== host) {
      if (hud) hud.remove();
      hud = buildHud(); hudFor = v;
      hud.classList.toggle('sce-open', V.expanded);
      if (host === row) host.insertBefore(hud, host.firstChild); else host.append(hud);
    }
    pillDot.className = 'sce-dot sce-' + st.tone;
    const res = st.height ? `${st.height}p` : '';
    const drm = SCE.room && SCE.room.drm && SCE.room.drm.on ? SCE.room.drm : null;
    pillText.textContent = [st.state, res, st.fps ? `${st.fps} fps` : '', drm ? '🔒 DRM' : ''].filter(Boolean).join(' · ');
    hud.classList.toggle('sce-alert', st.tone === 'bad' || st.tone === 'warn');
    hud.classList.toggle('sce-drm', !!drm);
    const tip = drm ? `This stream is DRM-protected${drm.keySystem ? ' (' + drm.keySystem + ')' : ''}. The site plays it, but it cannot be recorded, captured or opened in our own VR player.` : 'Stream details';
    if (pill.title !== tip) pill.title = tip;
    speedBtn.textContent = `${st.rate}×`;

    if (V.expanded) {
      const rows = [
        ['Status', st.state],
        ['Resolution', st.width ? `${st.width}×${st.height}` : '–'],
        ['Frame rate', st.fps ? `${st.fps} fps` : '–'],
        ['Dropped frames', st.frames ? `${st.dropped} of ${st.frames}` : '–'],
        ['Buffer ahead', `${st.buffer.toFixed(1)} s`],
        ['Behind live', `${st.behind.toFixed(1)} s`],
        ['Incoming', st.kbps ? `${st.kbps >= 1000 ? (st.kbps / 1000).toFixed(1) + ' Mbit/s' : st.kbps + ' kbit/s'}` : (st.segments ? 'receiving' : '–')],
        ['Last data', st.sinceData < 1.5 ? 'now' : `${st.sinceData.toFixed(0)} s ago`],
        ['Speed', `${st.rate}×`],
      ];
      // Age, when the room gave us one. An exact year if the server has it, the
      // band's range (e.g. 22–29) when it only tags a band, both when it has
      // both. Shown only when there is something real to show.
      if (drm) rows.push(['Protection', 'DRM' + (drm.keySystem ? ` · ${drm.keySystem}` : '') + (drm.via ? ` (${drm.via})` : '')]);
      const a = SCE.room && SCE.room.age;
      if (a && (a.exact || a.lo)) {
        const range = a.lo ? `${a.lo}–${a.hi}` : '';
        const txt = a.exact ? (range ? `${a.exact} (${range})` : `${a.exact}`) : range;
        rows.push(['Age', txt + (a.exact ? '' : ' · band')]);
      }
      statsBox.textContent = '';
      for (const [k, val] of rows) {
        const row = el('div');
        row.append(el('span', '', k), el('span', '', val));
        statsBox.append(row);
      }
    }
  }

  // ---------- header / player balance in dollars ----------
  const AMOUNT_SEL = '.tokens-amount, .player-tokens-button__tokens-amount';
  // `roots` null = the whole document; otherwise only those subtrees
  function pick(roots, sel) {
    if (!roots) return document.querySelectorAll(sel);
    const out = [];
    for (const r of roots) {
      if (r.nodeType !== 1) continue;
      if (r.matches(sel)) out.push(r);
      const inner = r.querySelectorAll(sel);
      for (const n of inner) out.push(n);
    }
    return out;
  }
  function convertBalances(roots) {
    const on = SCE.settings.convertSite;
    if (!on && roots) return; // restoring happens on the full pass
    for (const node of pick(roots, AMOUNT_SEL)) {
      const t = node.firstChild;
      if (node.childNodes.length !== 1 || !t || t.nodeType !== 3) continue; // animated digits: leave alone
      const text = t.nodeValue.trim();
      if (on && /^\d[\d.,\s]*$/.test(text)) {
        const n = Number(text.replace(/[.,\s]/g, ''));
        if (!Number.isFinite(n)) continue;
        node.dataset.sceUsd = String(n);
        node.dataset.sceOrig = t.nodeValue;
        node.title = `${n} tk`;
        t.nodeValue = SCE.fmt.usd(n);
      } else if (!on && node.dataset.sceUsd != null) {
        t.nodeValue = node.dataset.sceOrig || node.dataset.sceUsd;
        delete node.dataset.sceUsd; delete node.dataset.sceOrig;
        node.removeAttribute('title');
      } else if (on && node.dataset.sceUsd != null && text.startsWith('$')) {
        const want = SCE.fmt.usd(Number(node.dataset.sceUsd)); // token value changed in settings
        if (text !== want) t.nodeValue = want;
      }
    }
  }

  // ---------- bare amounts in the site's own panels ----------
  // Toy menu, tip presets, tip-menu prices, private/spy rates and goals show
  // plain numbers with no unit, so the text converter leaves them alone. These
  // places are known to hold token amounts, so they are converted by structure.
  const BARE_SEL = [
    '.interactive-toy__last-tokens-cell', '.interactive-toy td:last-child',
    '.tip-amount__predefined-item-button', '.send-tip-modal-content-predefined-item',
    '.tip-menu-item-price-cell', '.tip-menu-item__original-price',
    '.view-cam-controls__private-btn-price', '.view-cam-controls__private-btn-actual-price',
    '.epic-goal-progress__tokens', '.epic-goal-progress__total', '.king-threshold', '.king-wrapper-tooltip-tokens',
    '.tokens-left', '.pricePerPhoto', '.price', '.tip-menu-item-cell:last-child',
    '.private-modal__price', '.interactive-toy td.tokens', '.PublicMenuAnnouncementMessage__tokens',
  ].join(',');
  // the amount text node: directly in the element, or inside its first short span
  function amountText(node) {
    const direct = [...node.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim());
    if (direct.length === 1) return direct[0];
    if (direct.length) return null;
    const span = [...node.children].find(c => /^(SPAN|B|STRONG)$/.test(c.tagName) && c.childNodes.length === 1 && c.firstChild.nodeType === 3);
    return span ? span.firstChild : null;
  }
  const BARE_RE = /^\s*(\d[\d.,\s]*)\s*(?:(~|-|–)\s*(\d[\d.,\s]*|∞|infinity))?\s*(?:tk|tokens?)?\s*$/i;
  function convertBare(roots) {
    const on = SCE.settings.convertSite;
    if (!on && roots) return; // restoring happens on the full pass
    for (const node of pick(roots, BARE_SEL)) {
      const t = amountText(node);
      if (!t) continue;
      // a "tk/min" label right after the price becomes "/min"
      const unit = node.classList.contains('private-modal__price') && node.nextElementSibling &&
        /^\s*tk\s*\/\s*min\s*$/i.test(node.nextElementSibling.textContent) ? node.nextElementSibling : null;
      if (!on) {
        if (node.dataset.sceBare != null) {
          t.nodeValue = node.dataset.sceBare; delete node.dataset.sceBare; node.removeAttribute('title');
          if (unit && unit.dataset.sceUnit) { unit.textContent = unit.dataset.sceUnit; delete unit.dataset.sceUnit; }
        }
        continue;
      }
      if (unit && !unit.dataset.sceUnit) { unit.dataset.sceUnit = unit.textContent; unit.textContent = '/min'; }
      let orig = t.nodeValue;
      if (node.dataset.sceBare != null) {
        if (!t.nodeValue.includes('$')) delete node.dataset.sceBare; // the site re-rendered the number
        else orig = node.dataset.sceBare; // already converted: recompute in case the rate or share changed
      }
      const m = orig.match(BARE_RE);
      if (!m) continue;
      const a = Number(m[1].replace(/[.,\s]/g, ''));
      if (!Number.isFinite(a) || a === 0 && !m[3]) continue;
      const sh0 = SCE.share(SCE.currentModelId), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
      let out, title = orig.trim() + ' tk';
      if (m[3]) {
        const inf = /∞|infinity/i.test(m[3]);
        const b = inf ? null : Number(m[3].replace(/[.,\s]/g, ''));
        out = `${SCE.fmt.usd(a)} ~ ${inf ? '∞' : SCE.fmt.usd(b)}`;
      } else {
        out = SCE.fmt.withCut(a, SCE.currentModelId);
        if (sh) title += ` · payout ${SCE.fmt.dollars(a)} · ${sh.name || 'she'} keeps ${sh.pct}% = ${SCE.fmt.cut(a, SCE.currentModelId)}`;
      }
      if (node.dataset.sceBare != null && t.nodeValue === out) continue;
      node.dataset.sceBare = orig;
      node.title = title;
      t.nodeValue = out;
    }
  }

  // ---------- app disabler, instantly ----------
  // The API filter stops hidden apps from being delivered when a room loads;
  // for apps already on screen, their panels are hidden by name right away.
  let appStyle;
  function applyAppCss() {
    if (!appStyle) { appStyle = el('style'); appStyle.id = 'sce-apps-css'; document.documentElement.append(appStyle); }
    const s = SCE.settings;
    const names = !s.blockApps ? [] : s.blockAllApps ? null : (s.blockedApps || []).filter(n => /^[\w-]+$/.test(n));
    const sel = names === null
      ? ['.plugin-panel', '.viewcam-widget-panel', '.player-controls-layers__layer--plugin']
      : names.flatMap(n => [`.plugin-panel--${n}`, `.viewcam-widget-panel--${n}`]);
    // The cards the site drops into the chat. Their class names carry a build
    // hash and get renamed, so each one is matched by the component name as
    // well as the older class it used to have.
    const card = (...names) => names.flatMap(n => [`.messages .message:has([class*="${n}"])`, `.messages [class*="${n}"]`]);
    if (s.hideChatAppCards) sel.push(...card('ActionMessage'), '.messages .message.m-bg-action');
    if (s.hideChatToyLines) sel.push(...card('lovense-tip-message', 'LovenseMessage'),
      '.messages .message:has(.toy-message)', '.messages .message:has(.lovense-toy-message-text)');
    if (s.hideChatGoalCards) sel.push(...card('GoalUpdatedMessage'), '.messages .message.m-bg-goal-v2');
    if (s.hideChatMenuAnnounce) sel.push(...card('PublicMenuAnnouncementMessage'));
    if (s.hideChatStreaks) sel.push(...card('TipStreak', 'StreakMessage', 'Achievement', 'LevelUp', 'BattleMessage', 'GameMessage'));
    if (s.hideLotteryBanner) sel.push('.model-chat .lottery', '.lottery.lottery--new');
    // the site's own membership adverts: the sidebar banner, its pulse, and the
    // upsell strips. Class names carry a build hash, so they are matched by prefix.
    // the strips of other models under the player
    if (s.hideRelated) sel.push('[class*="ViewCamModelListSection"]', '[class*="ViewCamMultipleSectionModelList"]',
      '[class*="ViewCamContent__relatedContainer"]', '.view-cam-related, .related-models');
    if (s.hidePromos) {
      sel.push('[class*="GoUltimateBanner__"]', '[class*="SidebarBanners__go-ultimate"]',
        '.SidebarBanners', '[class*="PromoBanner"]', '[class*="UpsellBanner"]',
        '[class*="promo-banner"]', '.sidebar-promo', '[data-testid*="promo-banner"]');
    }
    // the logo the site lays over her picture; its class carries a build hash
    if (s.hideWatermark) sel.push('.watermark', '[class*="Watermark"]');
    appStyle.textContent = sel.length ? `${sel.join(',')}{display:none!important}` : '';
  }

  // ---------- privacy blur ----------
  let realTitle = null, titleTimer = 0;
  function applyBlur() {
    const s = SCE.settings, root = document.documentElement;
    root.classList.toggle('sce-blur', !!s.blur);
    root.classList.toggle('sce-peek', !!s.blur && !!s.blurPeek);
    root.style.setProperty('--sce-blur', `${Number(s.blurAmount) || 24}px`);
    clearInterval(titleTimer);
    if (s.blur) {
      const mask = () => { if (document.title !== 'New Tab') { realTitle = document.title; document.title = 'New Tab'; } };
      mask(); titleTimer = setInterval(mask, 1500);
    } else if (realTitle != null) { document.title = realTitle; realTitle = null; }
  }
  // Hands-free privacy: blur as soon as the window loses focus (someone walks
  // in, you alt-tab), and unblur when it comes back. Alt+B still forces it.
  let autoBlurred = false;
  window.addEventListener('blur', () => {
    if (!SCE.settings.blurOnLeave || SCE.settings.blur) return;
    autoBlurred = true;
    document.documentElement.classList.add('sce-blur', 'sce-peek');
  });
  window.addEventListener('focus', () => {
    if (!autoBlurred) return;
    autoBlurred = false;
    if (!SCE.settings.blur) document.documentElement.classList.remove('sce-blur');
  });

  SCE.privacy = {
    toggle() { return SCE.setSetting('blur', !SCE.settings.blur); },
    // blur everything and silence every player at once
    panic() {
      for (const v of document.querySelectorAll('video, audio')) { try { v.muted = true; v.pause(); } catch (e) {} }
      return SCE.setSetting('blur', true);
    },
  };

  // ---------- keep everything attached ----------
  // The room page mutates constantly (every chat line, every viewer count), so
  // the work this triggers has to stay small:
  //  - mutations inside our own elements are ignored, or each sweep would
  //    trigger the next one;
  //  - a light sweep re-attaches what came loose and converts only the parts of
  //    the page that changed; the whole document is scanned on a slow tick;
  //  - sweeps that find nothing to do back off, up to two seconds apart.
  let timer = 0, lastSweep = 0, quiet = 0, roots = new Set();
  const isOurs = n => {
    let e = n && n.nodeType === 1 ? n : n && n.parentElement;
    for (let i = 0; e && i < 10; i++, e = e.parentElement) {
      if (e.tagName === 'SCE-ROOT') return true;
      const c = e.className;
      if (typeof c === 'string' && c.indexOf('sce-') !== -1) return true;
      const d = e.dataset;
      if (d && (d.sceBare !== undefined || d.sceUsd !== undefined || d.sce !== undefined)) return true;
    }
    return false;
  };
  function sweep(full) {
    timer = 0;
    lastSweep = Date.now();
    const batch = roots.size ? [...roots].filter(n => n.isConnected) : null;
    roots = new Set();
    try {
      I.anchored = ensureHeader();
      ensureFind();
      ensureRec();
      ensureStats();
      ensureIncome();
      ensureRecTab();
      ensureMessenger(full);
      ensureCleaner();
      ensurePrivate();
      // these two walk the message lists, so they run on the slow pass or when
      // something new actually arrived
      if (full || (batch && batch.length) || rowsDirty) { hideMassNodes(); hideEmptyDays(); hideMassRows(); translateSoon(); }
      ensureChat(full);
      ensureAudience();
      if (SCE.player) SCE.player.tick();
      if (full) {
        paintRecBadges();
        paintDrmBadges();
        convertBalances(null);
        convertBare(null);
      } else if (batch && batch.length) {
        // only what changed: the price cells of the site live in panels that
        // open now and then, not in the chat stream
        convertBalances(batch);
        convertBare(batch);
        // a listing that just loaded more cards needs its recorder marks
        const CARD = '[data-testid="model-list-item"], .model-list-item';
        if (batch.some(n => n.matches(CARD) || n.querySelector(CARD))) { paintRecBadges(); paintDrmBadges(); }
      }
    } catch (e) { console.error('[SCE]', e); }
  }
  I.sweepSoon = () => {
    if (timer) return;
    const gap = quiet > 6 ? 2000 : quiet > 2 ? 900 : 400; // back off while nothing is changing
    const wait = Math.max(0, gap - (Date.now() - lastSweep));
    timer = setTimeout(() => sweep(false), wait);
  };
  function onDomMutations(muts) {
    let relevant = false;
    for (const m of muts) {
      if (isOurs(m.target)) continue;
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1 || isOurs(n)) continue;
          relevant = true;
          catchVrNag(n); // the notice has to go before it is seen, not on the next sweep
          if (roots.size < 40) roots.add(n);
        }
        if (!relevant) for (const n of m.removedNodes) if (n.nodeType === 1 && !isOurs(n)) { relevant = true; break; }
      } else relevant = true;
    }
    if (!relevant) return;
    quiet = 0;
    I.sweepSoon();
  }

  I.start = () => {
    const style = el('style');
    style.id = 'sce-inline-css';
    style.textContent = CSS + (SCE.performer ? SCE.performer.CSS + SCE.performer.LIGHT_CSS : '');
    document.documentElement.append(style);
    applyBlur();
    applyAppCss();
    if (SCE.player) SCE.player.start();
    sweep(true);
    // before the site's own handler, so its notice never opens
    document.addEventListener('click', onVrClick, true);
    document.addEventListener('pointerover', onPeekOver, { passive: true });
    document.addEventListener('pointerout', onPeekOut, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) peekStop(); });
    // childList only: text changes are the chat scrolling by, and nothing we
    // attach depends on them (the money converter has its own observer)
    new MutationObserver(onDomMutations).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { quiet++; sweep(true); }, 4000);
    SCE.on('counter', paintHeader);
    SCE.on('counter', paintStats);
    // the site rewrites its own balance text in place, which the sweep no longer watches
    SCE.on('counter', () => convertBalances(null));
    SCE.on('model', paintStats);
    SCE.on('show', paintStats);
    SCE.on('show', () => { ensurePrivate(); paintPrivate(); });
    SCE.on('counter', paintIncome);
    SCE.on('show', () => { if (incomeOpen) { incomeKey = ''; paintIncome(); } });
    SCE.on('room', paintIncome);
    SCE.on('model', ensureIncome);
    SCE.on('settings', paintIncome);
    SCE.on('spam', paintChat);
    SCE.on('media', () => { ensureMessenger(true); paintMessenger(); });
    SCE.on('room', () => { audienceKey = ''; ensureAudience(); });
    SCE.on('streamon', paintRec);
    SCE.on('model', paintRec);
    SCE.on('streamon', () => { paintRecTab(); paintRecBadges(); });
    SCE.on('drmSeen', () => paintDrmBadges());
    SCE.on('model', () => { recKey = ''; paintRecTab(); });
    SCE.on('counter', () => { audienceKey = ''; paintAudience(); });
    SCE.on('video', paintHud);
    SCE.on('settings', () => { applyBlur(); applyAppCss(); paintHeader(); paintStats(); paintChat(); convertBalances(null); convertBare(null); paintHud();
      applyMassCss(); if (SCE.settings.hideMassInThread) { hideMassNodes(); hideEmptyDays(); } else restoreMassNodes();
      if (SCE.settings.translate) translateSoon(); else clearTranslations();
      if (SCE.settings.hideMassMessages) { if (SCE.inbox && SCE.inbox.refreshHidden) SCE.inbox.refreshHidden(); } else { hideRows = new Set(); restoreRows(); } });
  };
})();
