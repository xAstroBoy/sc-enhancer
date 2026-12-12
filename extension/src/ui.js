// SC Enhancer — the interface. One shadow-root host holds everything we draw:
// the dock pill, the side panel (Tokens / Giveaway / Media / Settings), and the
// two full-screen views (model finder, DM media gallery). Site CSS can't leak in.
(() => {
  'use strict';
  const SCE = globalThis.SCE;

  // ---------- element helper (textContent only — no HTML from site data) ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const clear = el => { while (el.firstChild) el.firstChild.remove(); };
  const fmt = SCE.fmt;
  const timeAgo = t => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return new Date(t).toLocaleDateString();
  };
  const clock = iso => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  const dur = s => (s || s === 0) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '';

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .root{--bg:#121212;--surface:#1c1c1e;--raise:#272729;--line:#333336;--text:#f2f2f2;--dim:#9a9a9f;
      --accent:#e0263c;--accent-ink:#fff;--good:#5fd08a;--bad:#ff7070;--r:12px;
      font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--text);
      font-variant-numeric:tabular-nums}
    button,input,select{font:inherit;color:inherit}
    button{cursor:pointer}
    :focus-visible{outline:2px solid var(--accent);outline-offset:2px}

    .dock{position:fixed;bottom:16px;z-index:2147483600;display:flex;align-items:center;gap:8px;
      height:36px;padding:0 14px 0 10px;border-radius:18px;border:1px solid var(--line);
      background:var(--bg);box-shadow:0 6px 24px rgba(0,0,0,.45);white-space:nowrap}
    .dock.right{right:16px}.dock.left{left:16px}
    .dock:hover{border-color:var(--accent)}
    .coin{width:16px;height:16px;border-radius:50%;background:var(--accent);
      box-shadow:inset 0 0 0 3px rgba(0,0,0,.18);flex:none}
    .dock b{font-weight:650}
    .dock .spent{color:var(--dim);font-size:12px}
    .dock .flag{width:8px;height:8px;border-radius:50%;background:var(--good)}

    .panel{position:fixed;top:12px;bottom:12px;width:min(390px,calc(100vw - 24px));z-index:2147483601;
      display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);
      border-radius:16px;box-shadow:0 16px 60px rgba(0,0,0,.6);overflow:hidden}
    .panel.right{right:12px}.panel.left{left:12px}
    .head{display:flex;align-items:center;gap:10px;padding:14px 14px 10px 16px}
    .head h1{margin:0;font-size:15px;font-weight:650;flex:1;letter-spacing:.01em}
    .x{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:var(--dim);font-size:16px}
    .x:hover{background:var(--raise);color:var(--text)}
    .tabs{display:flex;gap:4px;padding:0 12px 10px;border-bottom:1px solid var(--line)}
    .field.grow{flex:1;min-width:0}
    .btn.grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tabs button{flex:1;padding:7px 2px;font-size:12.5px;border:0;border-radius:8px;background:transparent;color:var(--dim);font-weight:550}
    .tabs button:hover{color:var(--text)}
    .tabs button.on{background:var(--raise);color:var(--text)}
    .body{flex:1;overflow:auto;padding:14px 16px 20px;display:flex;flex-direction:column;gap:16px}

    .stats{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
    .stat{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:10px 12px;min-width:0}
    .stat .l{font-size:11.5px;color:var(--dim)}
    .stat .v{font-size:19px;font-weight:650;margin-top:2px;overflow-wrap:anywhere}
    .stat .s{font-size:11.5px;color:var(--dim)}
    .stat.hero .v{color:var(--accent)}
    h2{margin:0 0 8px;font-size:12px;font-weight:600;color:var(--dim);text-transform:none}
    .card{background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:12px}
    .row{display:flex;align-items:center;gap:10px;min-height:30px}
    .row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .row .num{font-weight:600}
    .row .sub{color:var(--dim);font-size:12px}
    .cut{color:var(--good);font-weight:600;font-size:12.5px;white-space:nowrap}
    .btn.small{height:26px;padding:0 8px;font-size:12px}
    .list>.row+.row{border-top:1px solid var(--line)}
    .muted{color:var(--dim)}
    .small{font-size:12px}
    .between{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .btn{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--raise);font-weight:550}
    .btn:hover{border-color:#444b59}
    .btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
    .btn.primary:hover{filter:brightness(1.07)}
    .btn.quiet{background:transparent}
    .btn:disabled{opacity:.45;cursor:default}
    .btn.on{border-color:var(--accent);color:var(--accent)}
    .bar{height:6px;border-radius:3px;background:var(--raise);overflow:hidden;flex:1}
    .bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
    .pill{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11.5px;font-weight:600;background:var(--raise);color:var(--dim)}
    .pill.good{background:rgba(95,208,138,.14);color:var(--good)}
    .pill.warn{background:rgba(242,182,60,.14);color:var(--accent)}
    .pill.bad{background:rgba(255,112,112,.14);color:var(--bad)}

    .opt{display:flex;gap:12px;align-items:flex-start;padding:10px 0}
    .opt+.opt{border-top:1px solid var(--line)}
    .opt .t{flex:1}
    .opt .t div{font-weight:550}
    .opt .t span{display:block;color:var(--dim);font-size:12px;margin-top:1px}
    .sw{position:relative;width:38px;height:22px;flex:none;border-radius:11px;border:0;background:#3a404c;margin-top:2px;padding:0}
    .sw::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .12s}
    .sw[aria-checked="true"]{background:var(--accent)}
    .sw[aria-checked="true"]::after{transform:translateX(16px)}
    @media (prefers-reduced-motion:reduce){.sw::after{transition:none}}
    .field{height:32px;padding:0 10px;border-radius:16px;border:1px solid var(--line);background:var(--surface);min-width:0}
    .tools .field,.tools .btn,.tools .chip{border-radius:16px}
    .tools .btn.on,.tools .chip.on{background:rgba(224,38,60,.18);border-color:var(--accent);color:#fff}
    .tools .x{border-radius:50%}
    .agebar{display:inline-flex;gap:4px;align-items:center}
    .agebar .chip{height:30px;padding:0 10px}
    .field::placeholder{color:#737b89}
    select.field{padding-right:4px}

    .full{position:fixed;inset:0;z-index:2147483602;background:var(--bg);display:flex;flex-direction:column;overflow:hidden}
    .tools{flex:none}.status{flex:none}
    .body{min-height:0;overscroll-behavior:contain}
    .tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
    .tools h1{margin:0 8px 0 0;font-size:15px;font-weight:650}
    .tools .sp{flex:1}
    .seg{display:flex;border:1px solid var(--line);border-radius:8px;overflow:hidden}
    .seg button{height:30px;padding:0 12px;border:0;background:transparent;color:var(--dim);font-weight:550}
    .seg button.on{background:var(--raise);color:var(--text)}
    .status{padding:8px 16px;color:var(--dim);font-size:12.5px;border-bottom:1px solid var(--line)}
    .grid{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;display:grid;gap:10px;padding:16px;align-content:start;
      grid-auto-rows:max-content;
      grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
    .empty{grid-column:1/-1;text-align:center;color:var(--dim);padding:56px 16px}
    .tile{position:relative;display:block;border-radius:10px;overflow:hidden;background:var(--surface);
      border:1px solid var(--line);color:inherit;text-decoration:none;padding:0;text-align:left}
    .tile:hover{border-color:var(--accent)}
    .root.blur .tile img,.root.blur .stage img,.root.blur .stage video{filter:blur(22px)}
    .root.blur.peek .tile:hover img,.root.blur.peek .stage img:hover,.root.blur.peek .stage video:hover{filter:none}
    .tile .shot{position:relative;display:block;width:100%;aspect-ratio:4/3;background:#07080a;overflow:hidden}
    .tile .shot img,.tile .shot video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:var(--surface)}
    .tile .shot video{opacity:0;transition:opacity .25s}
    .tile.live .shot video{opacity:1}
    .tag.recing{background:#e5484d;color:#fff;animation:sce-rec-glow 1.4s ease-in-out infinite}
    .tag.recadded{background:#3a3f4a;color:#d9dce3;border:1px solid #5b6270}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,.6)}50%{box-shadow:0 0 0 4px rgba(229,72,77,0)}}
    .tile.live::before{content:"LIVE";position:absolute;right:8px;top:8px;z-index:2;padding:1px 6px;border-radius:5px;
      font-size:10px;font-weight:800;background:#e5484d;color:#fff;letter-spacing:.04em}
    .gal{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 20px 40px}
    .gal-day{position:sticky;top:0;z-index:2;margin:0 -20px;padding:14px 20px 8px;background:linear-gradient(var(--bg) 70%,transparent);
      font-size:13px;font-weight:600;color:var(--dim);display:flex;gap:10px;align-items:baseline}
    .gal-day b{color:var(--text);font-size:15px}
    .gal-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(var(--tile,220px),1fr));grid-auto-flow:dense;grid-auto-rows:max-content}
    .gt{position:relative;display:block;border:0;padding:0;border-radius:12px;overflow:hidden;background:var(--surface);
      color:inherit;text-align:left;cursor:pointer;aspect-ratio:3/4;transform:translateZ(0)}
    .gt.wide{grid-column:span 2;aspect-ratio:3/2}
    .gt img,.gt video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:var(--surface)}
    /* nothing to show: say so, never leave a black hole in the grid */
    .vrfull .vrstage{flex:1;min-height:0;position:relative;background:#06070a}
    .vrstage .vrvid,.vrstage .vrcanvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    .vrstage .vrvid{object-fit:contain;background:#06070a}
    .vrstage .vrcanvas{cursor:grab;touch-action:none}
    .vrstage .vrcanvas:active{cursor:grabbing}
    .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:10px;text-align:center;
      background:repeating-linear-gradient(135deg,var(--surface),var(--surface) 10px,var(--raise) 10px,var(--raise) 20px);
      color:var(--dim);font-size:12px;font-weight:600;overflow:hidden}
    .ph span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
    .gt video{opacity:0;transition:opacity .2s}
    .gt.playing video{opacity:1}
    .gt::after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06);border-radius:12px;pointer-events:none}
    .gt:hover::after,.gt:focus-visible::after{box-shadow:inset 0 0 0 2px var(--accent)}
    .gt .top{position:absolute;top:8px;left:8px;right:8px;display:flex;justify-content:space-between;gap:6px;pointer-events:none}
    .gt .bot{position:absolute;left:0;right:0;bottom:0;padding:26px 10px 9px;display:flex;justify-content:space-between;align-items:end;gap:8px;
      font-size:12px;background:linear-gradient(transparent,rgba(0,0,0,.82));pointer-events:none}
    .gt .ttl{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .gt .tm{color:#cfd3db;white-space:nowrap}
    .gt .play{position:absolute;top:50%;left:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
      background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;pointer-events:none;
      backdrop-filter:blur(4px);transition:transform .15s,opacity .15s}
    .gt .play svg{width:18px;height:18px;fill:#fff;margin-left:3px}
    .gt:hover .play{transform:scale(1.08)}
    .gt.playing .play{opacity:0}
    .gt .lock{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
    .gt .lock span{padding:5px 10px;border-radius:8px;background:rgba(0,0,0,.6);font-size:12px;font-weight:600}
    .gal-empty{text-align:center;color:var(--dim);padding:80px 16px}
    .chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:15px;border:1px solid var(--line);
      background:transparent;color:var(--dim);font-weight:550;font-size:13px}
    .chip.on{background:var(--raise);color:var(--text);border-color:#454c5a}
    .chip b{font-weight:600;color:var(--text)}
    .chip.on b{color:var(--accent)}
    .size{display:flex;align-items:center;gap:8px;color:var(--dim);font-size:12px}
    .size input{width:90px}
    .lb .side{position:absolute;right:0;top:0;bottom:0;width:300px;padding:70px 20px 20px;background:rgba(10,11,14,.9);
      border-left:1px solid var(--line);overflow:auto;display:none}
    .lb.info .side{display:block}
    .lb.info .stage{padding-right:356px}
    .kv{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--line);font-size:13px}
    .kv span:first-child{color:var(--dim)}
    .strip{position:absolute;left:0;right:0;bottom:0;display:flex;gap:6px;padding:10px 16px;overflow-x:auto;
      background:linear-gradient(transparent,rgba(0,0,0,.8));scrollbar-width:none}
    .lb.info .strip{right:300px}
    .strip button{flex:none;width:54px;height:72px;border-radius:6px;border:2px solid transparent;padding:0;overflow:hidden;background:#000;opacity:.55}
    .strip button img{width:100%;height:100%;object-fit:cover;display:block}
    .strip button.cur{border-color:var(--accent);opacity:1}
    .strip button:hover{opacity:1}
    @media (prefers-reduced-motion:reduce){.gt video,.gt .play{transition:none}}
    .tile .cap{padding:7px 9px 8px}
    .tile .name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tile .meta{color:var(--dim);font-size:12px;display:flex;justify-content:space-between;gap:6px}
    .tags{position:absolute;top:6px;left:6px;display:flex;gap:4px;flex-wrap:wrap}
    .tag{padding:1px 6px;border-radius:5px;font-size:11px;font-weight:650;background:rgba(0,0,0,.72);color:#fff}
    .tag.new{background:#f2b63c;color:#1b1403}
    .tag.fav{background:#e2557d}
    .more{grid-column:1/-1;justify-self:center;margin:8px 0 24px}
    .overlaycap{position:absolute;left:0;right:0;bottom:0;padding:18px 9px 7px;font-size:12px;
      display:flex;justify-content:space-between;gap:6px;background:linear-gradient(transparent,rgba(0,0,0,.85))}

    .lb{position:fixed;inset:0;z-index:2147483603;background:rgba(5,6,8,.94);display:flex;flex-direction:column}
    .lb .tools{border:0}
    .stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:0 56px 100px;position:relative}
    .stage video,.stage img{max-width:100%;max-height:100%;border-radius:8px;background:#000}
    .stage .msg{max-width:460px;text-align:center;color:var(--dim)}
    .nav{position:absolute;top:50%;transform:translateY(-50%);width:40px;height:64px;border-radius:10px;
      border:1px solid var(--line);background:var(--surface);font-size:20px}
    .nav.prev{left:8px}.nav.next{right:8px}
    .nav:disabled{opacity:.3}

    .toasts{position:fixed;left:50%;bottom:64px;transform:translateX(-50%);z-index:2147483604;
      display:flex;flex-direction:column;gap:8px;align-items:center}
    .toast{background:var(--raise);border:1px solid var(--line);border-radius:10px;padding:9px 14px;
      box-shadow:0 8px 30px rgba(0,0,0,.5);max-width:80vw}
    .toast.good{border-color:var(--good)}.toast.bad{border-color:var(--bad)}
  `;

  // ---------- state ----------
  const ui = {
    open: false,
    tab: 'tokens',
    view: null, // null | 'finder' | 'gallery'
    gallery: Object.assign({ filter: 'video', dedupe: true, q: '', tile: 240, info: false, byDay: false },
      (() => { try { return JSON.parse(localStorage.getItem('sce:gallery') || '{}'); } catch (e) { return {}; } })()),
    finder: { q: '', newOnly: false, favOnly: false, hd: false, lovense: false, mobile: 'any',
      status: 'any', country: '', maxRate: 0, sort: 'viewers', limit: 240, offline: false, menuQ: '' },
  };

  let host, root, dockEl, panelEl, viewEl, lbEl, toastsEl, mountedAt = 0;

  function mount() {
    if (host) {
      if (!host.isConnected) document.documentElement.append(host); // the site replaced the page shell
      return;
    }
    host = document.createElement('sce-root');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(h('style', { text: CSS + (SCE.performer ? SCE.performer.CSS : '') }));
    root = h('div', { class: 'root' });
    // The site's hotkeys see keys typed in our shadow root as coming from the
    // host element (not an input) and swallow them. Window capture runs before
    // the site's document listeners, so stop ours there.
    // Outside the shadow root a listener sees the real target, and inside it the
    // target is retargeted to the host, so this one comparison answers it: no
    // composedPath() walk on every keystroke and every wheel tick of the page.
    for (const type of ['keydown', 'keyup', 'keypress', 'wheel', 'touchmove']) {
      window.addEventListener(type, e => {
        if (e.target !== host) return;
        if (type !== 'keydown' || !(e.altKey && !e.ctrlKey && /^[sbxf]$/i.test(e.key))) e.stopImmediatePropagation();
      }, { capture: true, passive: type === 'wheel' || type === 'touchmove' });
    }
    toastsEl = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    root.append(toastsEl);
    shadow.append(root);
    document.documentElement.append(host);
    document.addEventListener('keydown', onKey, true);
    mountedAt = Date.now();
    setTimeout(renderDock, 6500);
  }

  function onKey(e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); togglePanel(); return; }
      if (k === 'f') { e.preventDefault(); SCE.ui.openFinder(); return; }
      if (k === 'b') { e.preventDefault(); SCE.privacy.toggle(); return; }
      if (k === 'x') { e.preventDefault(); SCE.privacy.panic(); return; }
    }
    if (e.key === 'Escape') {
      if (lbEl) { closeLightbox(); e.stopPropagation(); }
      else if (ui.view) { setView(null); e.stopPropagation(); }
      else if (ui.open) { togglePanel(false); }
    } else if (lbEl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); stepLightbox(e.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  SCE.toast = (text, kind) => {
    if (!toastsEl) return null;
    const t = h('div', { class: 'toast ' + (kind || ''), text });
    toastsEl.append(t);
    setTimeout(() => t.remove(), kind === 'good' ? 9000 : 5000);
    return t;
  };

  // ---------- dock ----------
  // The entry point normally lives in the site's header (see inline.js). This
  // small pill only appears when the header could not be found.
  function renderDock() {
    if (!root) return;
    if (SCE.inline && SCE.inline.anchored) {
      if (dockEl) { dockEl.remove(); dockEl = null; }
      return;
    }
    if (Date.now() - mountedAt < 6000) return; // give the page time to render its header
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    const el = h('button', {
      class: 'dock ' + SCE.settings.dockSide, title: 'SC Enhancer (Alt+S)',
      'aria-label': 'Open SC Enhancer', onclick: () => togglePanel(),
    },
      h('span', { class: 'coin' }),
      h('b', { text: typeof c.balance === 'number' ? (c.balanceEstimated ? '~' : '') + fmt.amt(c.balance) : 'SC' }),
      spent > 0 && h('span', { class: 'spent', text: `spent ${fmt.amt(spent)}` }),
      SCE.lottery && SCE.lottery.won() && h('span', { class: 'flag', title: 'Giveaway won' }));
    if (dockEl) dockEl.replaceWith(el); else root.append(el);
    dockEl = el;
    dockEl.hidden = !!ui.view;
  }

  // The panel drops down from the header, on the side where the header button is.
  function placePanel() {
    if (!panelEl) return;
    const head = document.querySelector('.header-top, .header-top-without-adult, header');
    const bottom = head ? Math.max(0, head.getBoundingClientRect().bottom) : 0;
    panelEl.style.top = `${Math.round(bottom + 8)}px`;
    root.classList.toggle('blur', !!SCE.settings.blur);
    root.classList.toggle('peek', !!SCE.settings.blurPeek);
  }

  // ---------- panel ----------
  function togglePanel(force) {
    ui.open = force == null ? !ui.open : force;
    renderPanel();
  }

  const TABS = [['tokens', 'Tokens'], ['room', 'Room'], ['rec', 'Record'], ['giveaway', 'Giveaway'], ['media', 'Media'], ['settings', 'Settings']];

  // ----- Record tab (StreaMonitor) -----
  let recForm = { url: '', user: '', pass: '' };
  function tabRec(body) {
    const S = SCE.streamon;
    const cur = S.instances.find(i => i.base === S.active);
    const model = SCE.modelNames[SCE.currentModelId] || '';

    // current room actions
    if (model) {
      const e = S.entries(model);
      const sc = e.SC, vr = e.SCVR;
      const stateOf = m => !m ? 'not added' : S.describe(m);
      body.append(h('div', null, h('h2', { text: `This room · ${model}` }),
        h('div', { class: 'card' },
          cur && cur.token ? h('div', { class: 'list' },
            h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Normal stream' }),
              h('span', { class: 'pill ' + (sc && sc.recording ? 'good' : sc ? 'warn' : ''), text: stateOf(sc) }),
              sc ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SC') })
                 : h('button', { class: 'btn primary', text: 'Record', disabled: S.busy, onclick: () => S.register(model, 'SC') })),
            h('div', { class: 'row' }, h('span', { class: 'grow', text: 'VR stream' }),
              h('span', { class: 'pill ' + (vr && vr.recording ? 'good' : vr ? 'warn' : ''), text: stateOf(vr) }),
              vr ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SCVR') })
                 : h('button', { class: 'btn primary', text: 'Record VR', disabled: S.busy, onclick: () => S.register(model, 'SCVR') })),
            h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Both at once' }),
              (sc && vr) ? h('button', { class: 'btn', text: 'Remove both', disabled: S.busy, onclick: () => S.remove(model, 'SC*') })
                         : h('button', { class: 'btn', text: 'Record both', disabled: S.busy, onclick: () => S.register(model, 'SC*') })))
          : h('div', { class: 'muted small', text: cur ? 'Log in to the instance below to control it.' : 'Pick or find a StreaMonitor instance below.' }))));
    } else {
      body.append(h('div', { class: 'muted', text: 'Open a room to add or remove it on StreaMonitor.' }));
    }

    // instances
    body.append(h('div', null, h('div', { class: 'between' }, h('h2', { text: 'StreaMonitor instances' }),
        h('button', { class: 'btn quiet', text: S.scanning ? 'Scanning…' : 'Scan network', disabled: S.scanning, onclick: () => S.scan() })),
      h('div', { class: 'card list' },
        S.instances.length ? S.instances.map(i => h('div', { class: 'row' },
          h('input', { type: 'radio', name: 'sce-inst', checked: i.base === S.active, 'aria-label': `Use ${i.name}`, onchange: () => S.select(i.base) }),
          h('span', { class: 'grow' }, h('span', { text: i.name }),
            h('span', { class: 'sub', text: `  ${i.base}${i.info ? ` · ${i.info.totalModels} models, ${i.info.recordingModels} recording` : ''}` })),
          i.update && i.update.pending ? h('button', { class: 'btn primary', text: 'Restart & update', title: `New build from ${i.update.modified}; running build ${i.update.build}`,
            onclick: () => S.applyUpdate(i.base) }) : null,
          h('span', { class: 'pill ' + (i.alive ? 'good' : i.lastSeen ? 'warn' : ''), title: i.update ? `build ${i.update.build}` : '', text: i.alive ? (i.token ? 'connected' : 'login needed') : 'offline' }),
          h('button', { class: 'btn quiet', text: 'Open ↗', title: 'Open the StreaMonitor dashboard', onclick: () => S.openDashboard(i.base) }),
          h('button', { class: 'x', text: '✕', 'aria-label': `Forget ${i.name}`, onclick: () => S.removeInstance(i.base) })))
        : h('div', { class: 'muted small', text: 'None yet. Scan the network (localhost and the ranges below) or add an address.' }),
        h('div', { class: 'row', style: 'gap:6px' },
          h('input', { class: 'field grow', placeholder: 'http://192.168.1.20:5000', value: recForm.url, 'aria-label': 'Instance address',
            oninput: e => { recForm.url = e.target.value; } }),
          h('button', { class: 'btn', text: 'Add', onclick: () => { if (S.addInstance(recForm.url)) recForm.url = ''; } })),
        h('div', { class: 'row', style: 'gap:6px' },
          h('span', { class: 'small muted', text: 'Extra ranges' }),
          h('input', { class: 'field grow', placeholder: 'optional, e.g. 10.0.0 — common home ranges are scanned automatically', value: S.scanBases, 'aria-label': 'Extra ranges to scan',
            onchange: e => { S.scanBases = e.target.value; SCE.storage.set('streamon', { instances: S.instances, active: S.active, scanBases: S.scanBases }); } })))));

    // login for the active instance
    if (cur && !cur.token) {
      body.append(h('div', null, h('h2', { text: `Log in to ${cur.name}` }),
        h('form', { class: 'card', onsubmit: e => { e.preventDefault(); S.login(cur.base, recForm.user || cur.user || 'admin', recForm.pass).then(ok => { if (ok) recForm.pass = ''; }); } },
          h('div', { class: 'row', style: 'gap:6px' },
            h('input', { class: 'field grow', placeholder: 'username', value: recForm.user || cur.user || 'admin', autocomplete: 'username', 'aria-label': 'StreaMonitor username', oninput: e => { recForm.user = e.target.value; } }),
            h('input', { class: 'field grow', type: 'password', placeholder: 'password', value: recForm.pass, autocomplete: 'current-password', 'aria-label': 'StreaMonitor password', oninput: e => { recForm.pass = e.target.value; } }),
            h('button', { class: 'btn primary', type: 'submit', text: 'Log in', disabled: S.busy })),
          h('div', { class: 'small muted', text: 'Only the session token is stored, never the password.' }))));
    }

    // models on the instance: this site's (SC / SCVR) are managed here; other
    // sites' entries are only counted, the recorder's own dashboard handles them
    if (cur && cur.token && S.models) {
      const isSC = m => /^SC(VR)?$/i.test(String(m.siteSlug || m.site || ''));
      const list = S.models.filter(isSC).sort((a, b) => (b.recording - a.recording) || a.username.localeCompare(b.username));
      const others = S.models.filter(m => !isSC(m));
      const otherRec = others.filter(m => m.recording).length;
      body.append(h('div', null, h('h2', { text: `On ${cur.name} · ${list.length} Stripchat` }),
        h('div', { class: 'card list' }, list.slice(0, 60).map(m => h('div', { class: 'row' },
          h('span', { class: 'grow' }, h('a', { href: (SCE.site || '') + '/' + encodeURIComponent(m.username), target: SCE.site ? '_blank' : null, style: 'color:inherit', text: m.username }),
            h('span', { class: 'sub', text: `  ${m.siteSlug === 'SCVR' ? 'VR' : 'normal'}` })),
          h('span', { class: 'pill ' + (m.recording ? 'good' : m.running ? 'warn' : ''), text: S.describe(m) }),
          h('button', { class: 'x', type: 'button', text: '✕', title: 'Remove from the recorder', 'aria-label': `Remove ${m.username} (${m.siteSlug})`, disabled: S.busy,
            onclick: e => { e.preventDefault(); e.stopPropagation(); S.remove(m.username, m.siteSlug); } }))),
          !list.length ? h('div', { class: 'small muted', text: 'No Stripchat models on this recorder yet.' }) : null),
        others.length ? h('div', { class: 'small muted', style: 'margin-top:6px' },
          h('span', { text: `${others.length} on other sites (${[...new Set(others.map(m => m.site || m.siteSlug))].join(', ')})${otherRec ? `, ${otherRec} recording` : ''} · ` }),
          h('a', { href: '#', style: 'color:inherit', text: 'open the recorder dashboard', onclick: e => { e.preventDefault(); S.openDashboard(cur.base); } })) : null));
    }
    if (S.note) body.append(h('div', { class: 'small muted', text: S.note }));

    // recordings on disk
    if (cur && cur.token) recFiles(body, S, model);
  }

  const fmtBytes = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(0) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' kB' : n + ' B';
  let recSel = new Set();
  function recFiles(body, S, model) {
    const F = S.files;
    if (F.supported === false) {
      body.append(h('div', null, h('h2', { text: 'Recordings' }),
        h('div', { class: 'card small muted', text: 'This StreaMonitor build has no file API. Update it to the build with /api/files to delete, merge and move recordings from here.' })));
      return;
    }
    if (F.supported === null) return;

    // one open folder
    if (F.folder) {
      const L = F.list;
      const files = (L && L.files) || [];
      const vids = files.filter(f => f.video);
      const selected = [...recSel].filter(n => files.some(f => f.name === n));
      body.append(h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `${F.folder.name}` }), h('button', { class: 'btn quiet', text: '← Folders', onclick: () => { recSel = new Set(); S.closeFolder(); } })),
        h('div', { class: 'card' },
          L && L.bot && L.bot.recording ? h('div', { class: 'small muted', style: 'margin-bottom:6px', text: 'Recording now: the newest file is protected.' }) : null,
          h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px' },
            h('button', { class: 'btn', text: selected.length ? `Merge ${selected.length} selected` : `Merge all ${vids.length} videos`, disabled: (selected.length ? selected.length : vids.length) < 2,
              title: 'Joins the clips into one file with ffmpeg (stream copy, no re-encode)', onclick: () => S.merge(selected.length ? selected : null, false) }),
            h('button', { class: 'btn', text: 'Merge + delete sources', disabled: (selected.length ? selected.length : vids.length) < 2,
              onclick: () => S.merge(selected.length ? selected : null, true) }),
            h('button', { class: 'btn', text: selected.length ? `Delete ${selected.length}` : 'Delete…', disabled: !selected.length,
              onclick: () => { if (confirmDelete(selected)) S.deleteFiles(selected); } }),
            h('button', { class: 'btn', text: 'Move folder to unprocessed', onclick: () => S.moveFolder(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn', text: 'StripHelper', title: 'Remux, repair timestamps, merge into one file and make the thumbnail sheet (runs on the recorder PC)',
              onclick: () => S.process(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn quiet', text: selected.length === files.length ? 'None' : 'All', onclick: () => { recSel = selected.length === files.length ? new Set() : new Set(files.map(f => f.name)); renderPanel(); } })),
          !L ? h('div', { class: 'muted small', text: 'Loading…' }) : L.error ? h('div', { class: 'muted small', text: `Could not list: ${L.error}` }) :
          !files.length ? h('div', { class: 'muted small', text: 'Empty folder.' }) :
          h('div', { class: 'list' }, files.map(f => h('label', { class: 'row', style: 'cursor:pointer' },
            h('input', { type: 'checkbox', checked: recSel.has(f.name), 'aria-label': `Select ${f.name}`, onchange: e => { if (e.target.checked) recSel.add(f.name); else recSel.delete(f.name); renderPanel(); } }),
            h('span', { class: 'grow', title: f.name, text: f.name }),
            h('span', { class: 'sub', text: new Date(f.mtime).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) }),
            h('span', { class: 'num', text: fmtBytes(f.bytes) })))))));
      if (F.jobs.length) body.append(jobsCard(F));
      return;
    }

    // folder overview: this room first, then everything, grouped by root
    const mine = F.folders.filter(f => f.bot && model && f.bot.username.toLowerCase() === model.toLowerCase());
    const groups = new Map();
    for (const f of F.folders) { const k = `${f.kind} · ${f.root}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    const folderRow = f => h('div', { class: 'row' },
      h('button', { class: 'btn quiet grow', style: 'text-align:left;justify-content:flex-start;height:auto;padding:4px 8px', onclick: () => { recSel = new Set(); S.openFolder(f.root, f.name); } },
        h('span', { text: f.name }), h('span', { class: 'sub', text: `  ${f.files} files · ${fmtBytes(f.bytes)}` })),
      f.bot && f.bot.recording ? h('span', { class: 'pill good', text: 'recording' }) : null,
      f.kind === 'downloads' ? h('button', { class: 'btn quiet', text: '→ unprocessed', title: 'Move this folder to unprocessed', onclick: () => S.moveFolder(f.root, f.name) })
        : h('button', { class: 'btn quiet', text: 'StripHelper', title: 'Merge + repair + thumbnails for this folder', onclick: () => S.process(f.root, f.name) }));
    body.append(h('div', null,
      h('div', { class: 'between' }, h('h2', { text: 'Recordings' }),
        h('span', null, h('button', { class: 'btn quiet', text: 'Refresh', onclick: () => S.loadFolders() }),
          h('button', { class: 'btn quiet', text: 'Move all to unprocessed', title: 'Every finished folder in downloads/', onclick: () => S.moveAll() }),
          h('button', { class: 'btn quiet', text: 'StripHelper all', title: 'Run StripHelper over every unprocessed folder: merge, repair, thumbnails', onclick: () => S.process() }))),
      mine.length ? h('div', { class: 'card list' }, h('div', { class: 'small muted', text: 'This room' }), mine.map(folderRow)) : null,
      ...[...groups].map(([k, list]) => h('div', { class: 'card list' },
        h('div', { class: 'small muted', text: `${k} · ${list.length} folders` }),
        list.slice(0, 40).map(folderRow),
        list.length > 40 ? h('div', { class: 'small muted', text: `${list.length - 40} more not shown` }) : null)),
      !F.folders.length ? h('div', { class: 'card small muted', text: 'No recording folders yet.' }) : null,
      F.note ? h('div', { class: 'small muted', text: F.note }) : null));
    if (F.jobs.length) body.append(jobsCard(F));
  }
  function jobsCard(F) {
    return h('div', null, h('h2', { text: 'Jobs on the recorder' }), h('div', { class: 'card list' }, F.jobs.slice(0, 8).map(j =>
      h('div', { class: 'row' },
        h('span', { class: 'grow' }, h('span', { text: j.kind === 'process' ? `StripHelper · ${j.folder}` : j.output }),
          h('span', { class: 'sub', text: j.kind === 'process' ? `  ${j.message || ''}` : `  ${j.folder} · ${j.inputs.length} files` })),
        h('span', { class: 'pill ' + (j.state === 'done' ? 'good' : j.state === 'failed' ? 'bad' : 'warn'), title: j.message, text: j.state })))));
  }
  function confirmDelete(names) {
    // a plain confirm is fine here: it is our own panel, not the site's flow
    try { return window.confirm(`Delete ${names.length} file${names.length > 1 ? 's' : ''} from the recorder? This cannot be undone.`); } catch (e) { return false; }
  }

  // ----- Room tab -----
  let menuSort = 'price';
  function tabRoom(body) {
    const r = SCE.room;
    if (!r.modelId) {
      body.append(h('div', { class: 'muted', text: 'Open a room to see its goal, audience, tip menu and stream details here.' }));
      return;
    }
    const name = SCE.modelNames[r.modelId] || `Model ${r.modelId}`;
    const sh = SCE.share(r.modelId);
    body.append(h('div', { class: 'between' },
      h('span', { class: 'small muted', text: sh.studio ? `${sh.name || name} keeps ${sh.pct}% of the payout (studio)` : sh.tracked ? `${sh.name || name} is independent: keeps the whole payout` : 'Not in your performer list (counted as independent)' }),
      h('button', { class: 'btn', text: 'Performer page', title: 'Income, tip menu and rates for this model, in its own tab',
        onclick: () => SCE.ui.openPerformer(r.modelId, name) })));
    const facts = [];
    if (r.stream && r.stream.height) facts.push(`${r.stream.width}×${r.stream.height}${r.stream.fps ? ` at ${r.stream.fps} fps` : ''}${r.stream.mobile ? ', mobile' : ''}`);
    if (r.kingThreshold) facts.push(`King from ${fmt.amt(r.kingThreshold)}`);
    if (r.rates && r.rates.privateRate) facts.push(`Private ${fmt.amt(r.rates.privateRate)}/min${r.privates && r.privates.privateMinDuration ? ` (min ${r.privates.privateMinDuration} min)` : ''}`);
    if (r.rates && r.rates.spyRate) facts.push(`${r.privates && !r.privates.doSpy ? 'No spying' : `Spy ${fmt.amt(r.rates.spyRate)}/min`}`);
    if (r.privates && r.privates.ratingPrivate) facts.push(`privates rated ${r.privates.ratingPrivate.toFixed(1)}/5 by ${r.privates.ratingPrivateUsers}`);
    body.append(h('div', null,
      h('h2', { text: name }),
      h('div', { class: 'card' },
        r.topic ? h('div', { style: 'margin-bottom:8px', text: r.topic }) : null,
        facts.length ? h('div', { class: 'small muted', text: facts.join(' · ') }) : null,
        r.king && r.king.name ? h('div', { class: 'small muted', text: `King: ${r.king.name} with ${fmt.amt(r.king.amount)}` }) : null,
        !r.topic && !facts.length ? h('div', { class: 'muted small', text: 'Waiting for room details…' }) : null)));

    const g = r.goal;
    if (g && g.isEnabled !== false && g.goal > 0) {
      const done = Math.max(0, g.goal - (g.left || 0));
      body.append(h('div', null, h('h2', { text: 'Goal' }),
        h('div', { class: 'card' },
          g.description ? h('div', { style: 'margin-bottom:8px', text: g.description }) : null,
          h('div', { class: 'row' },
            h('span', { class: 'bar' }, h('i', { style: `width:${Math.min(100, (done / g.goal) * 100)}%` })),
            h('span', { class: 'num', text: `${fmt.amt(done)} of ${fmt.amt(g.goal)}` })),
          h('div', { class: 'small muted', text: g.left > 0 ? `${fmt.amt(g.left)} to go` : 'Reached' }))));
    }

    const a = r.audience;
    if (a) {
      const total = (a.members || 0) + (a.guests || 0) + (a.invisibles || 0);
      const cells = [['Named', a.members], ['Guests', a.guests], ['Invisible', a.invisibles], ['Spying', a.spies],
        ['Green', a.greens], ['Gold', a.golds], ['Regular', a.regulars]];
      const tippers = (SCE.counter.models[r.modelId] || {}).tippers || {};
      const knights = r.knights || [];
      const viewers = (r.viewers || []).slice().sort((x, y) => y.level - x.level);
      body.append(h('div', null, h('h2', { text: `Audience · ${total} watching` }),
        h('div', { class: 'card' },
          h('div', { class: 'stats', style: 'grid-template-columns:repeat(4,1fr)' }, cells.map(([l, v]) =>
            h('div', null, h('div', { class: 'small muted', text: l }), h('div', { class: 'num', text: String(v || 0) })))),
          viewers.length ? h('div', { class: 'list', style: 'margin-top:10px' }, viewers.map(v => {
            const tip = tippers[v.id];
            const me = SCE.me && v.id === String(SCE.me.id);
            const extra = [
              v.league ? v.league[0].toUpperCase() + v.league.slice(1) : '',
              v.fanTier ? `fan club ${v.fanMonths ? v.fanMonths + ' mo' : v.fanTier}` : '',
              knights.includes(v.id) ? 'knight' : '',
              v.vr ? 'VR' : '', v.staff,
            ].filter(Boolean).join(' · ');
            return h('div', { class: 'row' },
              h('span', { class: 'pill', title: 'Level', text: String(v.level) }),
              h('span', { class: 'grow' }, h('span', { text: v.username + (me ? ' (you)' : '') }),
                extra && h('span', { class: 'sub', text: '  ' + extra })),
              tip && h('span', { class: 'sub', title: 'Tipped while you were counting', text: fmt.amt(tip.a) }),
              h('span', { class: 'pill ' + (v.status === 'Ultimate' ? 'warn' : v.status === 'Green' ? 'good' : ''), text: v.status }));
          })) : null,
          a.invisibles || a.guests ? h('div', { class: 'small muted', style: 'margin-top:8px',
            text: `${a.invisibles || 0} invisible and ${a.guests || 0} guest viewers are counted, but the site never sends who they are.` }) : null)));
    }

    if (r.tipMenu && r.tipMenu.length) {
      const items = r.tipMenu.slice().sort(menuSort === 'price' ? (x, y) => x.price - y.price : (x, y) => x.activity.localeCompare(y.activity));
      body.append(h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `Tip menu · ${items.length}` }),
          h('div', { class: 'seg', style: 'margin-bottom:8px' }, [['price', 'By price'], ['name', 'A to Z']].map(([v, t]) =>
            h('button', { class: menuSort === v ? 'on' : '', text: t, onclick: () => { menuSort = v; renderPanel(); } })))),
        h('div', { class: 'card list' }, items.map(it =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', title: it.activity, text: it.activity }),
            it.full > it.price ? h('span', { class: 'sub', style: 'text-decoration:line-through', text: fmt.amt(it.full) }) : null,
            h('span', { class: 'sub', text: fmt.alt(it.price) }),
            h('span', { class: 'num', text: fmt.amt(it.price) }),
            cutSpan(it.price, r.modelId))))));
    }

    body.append(h('div', null, h('h2', { text: 'Chat' }), h('div', { class: 'card' },
      option('spamFilter', 'Hide repeated messages',
        `The same line pasted again by the same sender is dropped.${SCE.spamHidden ? ` ${SCE.spamHidden} hidden on this page.` : ''}`),
      SCE.settings.spamFilter && h('div', { class: 'opt' },
        h('div', { class: 't' }, h('div', { text: 'Applies to' }), h('span', { text: 'Models run auto-posters; users paste too.' })),
        h('div', { class: 'seg' }, [['all', 'Everyone'], ['model', 'Model only']].map(([v, t]) =>
          h('button', { class: SCE.settings.spamScope === v ? 'on' : '', text: t, onclick: () => SCE.setSetting('spamScope', v) })))),
      SCE.settings.spamFilter && h('div', { class: 'opt' },
        h('div', { class: 't' }, h('div', { text: 'Show a line again after' }), h('span', { text: 'Minutes before a repeat is allowed through.' })),
        h('input', { class: 'field', style: 'width:72px', type: 'number', min: '1', max: '240', value: String(SCE.settings.spamWindowMin),
          'aria-label': 'Minutes before a repeat is shown again',
          onchange: e => { const v = Number(e.target.value); if (v >= 1) SCE.setSetting('spamWindowMin', v); } })))));

    if (SCE.isKnight()) {
      const people = Object.values(r.chatters).sort((x, y) => y.at - x.at).slice(0, 30);
      body.append(h('div', null, h('h2', { text: 'Knight · recent chatters' }),
        people.length ? h('div', { class: 'card list' }, people.map(p => {
          const muted = !!r.muted[p.id];
          return h('div', { class: 'row' },
            h('span', { class: 'grow', text: p.username }),
            muted && h('span', { class: 'pill bad', text: 'Muted' }),
            h('button', { class: 'btn', text: muted ? 'Unmute' : 'Mute', 'aria-label': `${muted ? 'Unmute' : 'Mute'} ${p.username}`,
              onclick: e => { e.currentTarget.disabled = true; (muted ? SCE.unmute : SCE.mute)(p.id); } }));
        })) : h('div', { class: 'muted small', text: 'Nobody has written in the chat yet.' }),
        h('div', { class: 'small muted', style: 'margin-top:6px', text: 'Mute acts at once, with no confirmation.' })));
    }
  }

  // one switch per item of a list setting (apps / extensions to hide)
  function listOption(key, id, title, sub, forcedOn) {
    const list = SCE.settings[key] || [];
    const on = forcedOn || list.includes(id);
    return h('div', { class: 'opt' },
      h('div', { class: 't' }, h('div', { text: title }), sub && h('span', { text: sub })),
      h('button', { class: 'sw', role: 'switch', 'aria-checked': String(on), 'aria-label': `Hide ${title}`, disabled: forcedOn,
        onclick: () => SCE.setSetting(key, on ? list.filter(x => x !== id) : list.concat(id)) }));
  }

  function renderPanel() {
    if (!root) return;
    if (!ui.open) { if (panelEl) { panelEl.remove(); panelEl = null; } return; }
    const scroll = panelEl ? panelEl.querySelector('.body').scrollTop : 0;
    const body = h('div', { class: 'body' });
    ({ tokens: tabTokens, room: tabRoom, rec: tabRec, giveaway: tabGiveaway, media: tabMedia, settings: tabSettings })[ui.tab](body);
    const el = h('div', { class: 'panel ' + SCE.settings.dockSide, role: 'dialog', 'aria-label': 'SC Enhancer' },
      h('div', { class: 'head' },
        h('h1', { text: 'SC Enhancer' }),
        h('button', { class: 'btn' + (SCE.settings.blur ? ' on' : ''), text: 'Blur', title: 'Blur all pictures and video (Alt+B)',
          'aria-pressed': String(!!SCE.settings.blur), onclick: () => SCE.privacy.toggle() }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => togglePanel(false) })),
      h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) =>
        h('button', {
          class: ui.tab === id ? 'on' : '', role: 'tab', 'aria-selected': String(ui.tab === id), text: label,
          onclick: () => { ui.tab = id; renderPanel(); },
        }))),
      body);
    if (panelEl) panelEl.replaceWith(el); else root.append(el);
    panelEl = el;
    placePanel();
    body.scrollTop = scroll;
  }

  // ----- Tokens tab -----
  function tabTokens(body) {
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    body.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat hero' },
          h('div', { class: 'l', text: 'Balance' }),
          h('div', { class: 'v', text: typeof c.balance === 'number' ? fmt.amt(c.balance) : '–' }),
          h('div', { class: 's', text: typeof c.balance === 'number' ? fmt.alt(c.balance) + (c.balanceEstimated ? ' (estimate)' : '') : 'not seen yet' })),
        h('div', { class: 'stat' },
          h('div', { class: 'l', text: 'Spent' }),
          h('div', { class: 'v', text: fmt.amt(spent) }),
          h('div', { class: 's', text: fmt.alt(spent) })),
        h('div', { class: 'stat' },
          h('div', { class: 'l', text: 'Added' }),
          h('div', { class: 'v', text: fmt.amt(c.added) }),
          h('div', { class: 's', text: fmt.alt(c.added) }))),
      h('div', { class: 'between small muted' },
        h('span', { text: `Counting since ${new Date(c.since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` }),
        h('button', { class: 'btn quiet', text: 'Clear', onclick: () => { SCE.count.clear(); SCE.toast('Counter cleared'); } })));

    if (spent > 0) {
      body.append(h('div', { class: 'card list' },
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Tips I sent' }), h('span', { class: 'num', text: fmt.amt(c.spentTips) })),
        c.spentShows > 0 && h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Private / spy shows (per minute)' }), h('span', { class: 'num', text: fmt.amt(c.spentShows) })),
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Other spending (media, …)' }), h('span', { class: 'num', text: fmt.amt(c.spentOther) }))));
    }

    // current room first, then the rest by total
    const cur = SCE.currentModelId && c.models[SCE.currentModelId];
    if (cur) body.append(roomCard(SCE.currentModelId, cur, true));
    const others = Object.entries(c.models)
      .filter(([id, m]) => id !== String(SCE.currentModelId) && m.room > 0)
      .sort((a, b) => (b[1].mine - a[1].mine) || (b[1].room - a[1].room));
    if (others.length) {
      body.append(h('div', null, h('h2', { text: 'Other rooms' }),
        h('div', { class: 'card list' }, others.slice(0, 25).map(([id, m]) =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: m.name || `Model ${id}` }),
            m.mine > 0 && h('span', { class: 'sub', text: `me ${fmt.amt(m.mine)}` }),
            h('span', { class: 'num', text: fmt.amt(m.room) }))))));
    }

    if (c.log.length) {
      const label = { tip: 'Tip sent', other: 'Other spending', added: 'Added', show: 'Show minute', showStart: 'Show started', showEnd: 'Show ended', awayStart: 'She went private', awayEnd: 'Her private ended (est.)' };
      body.append(h('div', null, h('h2', { text: 'Recent' }),
        h('div', { class: 'card list' }, c.log.slice(0, 12).map(e =>
          h('div', { class: 'row' },
            h('span', { class: 'grow' }, label[e.kind] || e.kind,
              e.modelId ? ` · ${(c.models[e.modelId] && c.models[e.modelId].name) || SCE.modelNames[e.modelId] || e.modelId}` : ''),
            e.showType ? h('span', { class: 'sub', text: fmt.showName(e.showType) + (e.sec ? ` · ${fmt.clock(e.sec)}` : '') }) : null,
            h('span', { class: 'sub', text: timeAgo(e.t) }),
            h('span', { class: 'num', text: /Start$/.test(e.kind) ? '' : e.kind === 'awayEnd' ? '~' + fmt.amt(e.amount) : (e.kind === 'added' ? '+' : '−') + fmt.amt(e.amount) }))))));
    } else if (!cur && !others.length) {
      body.append(h('div', { class: 'muted', text: 'Nothing counted yet. Open a room and tips will add up here, and stay after a reload.' }));
    }
  }

  // "→ $1.10" after an amount when the performer's cut is known
  function cutSpan(n, modelId) {
    const c = SCE.settings.showShares && fmt.cut(n, modelId);
    return c ? h('span', { class: 'cut', title: `What she keeps (${SCE.share(modelId).pct}%)`, text: '→ ' + c }) : null;
  }

  function roomCard(id, m, current) {
    const top = Object.values(m.tippers).sort((a, b) => b.a - a.a).slice(0, 5);
    const max = top.length ? top[0].a : 1;
    const sh0 = SCE.share(id), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    return h('div', null,
      h('div', { class: 'between' },
        h('h2', { text: current ? `This room · ${m.name || id}` : (m.name || id) }),
        h('button', { class: 'btn quiet small', text: 'Performer page', onclick: () => SCE.ui.openPerformer(id, m.name) })),
      h('div', { class: 'card' },
        h('div', { class: 'stats' },
          h('div', null, h('div', { class: 'small muted', text: 'Room tips' }), h('div', { class: 'num', text: fmt.amt(m.room) })),
          h('div', null, h('div', { class: 'small muted', text: 'Tips' }), h('div', { class: 'num', text: String(m.count) })),
          h('div', null, h('div', { class: 'small muted', text: 'From me' }), h('div', { class: 'num', text: fmt.amt(m.mine) }))),
        (m.showSec || m.showTokens || (SCE.counter.show && String(SCE.counter.show.modelId) === String(id))) ? (() => {
          const live = SCE.counter.show && String(SCE.counter.show.modelId) === String(id) ? SCE.counter.show : null;
          const sec = (m.showSec || 0) + (live ? SCE.showElapsed() : 0);
          const tokens = (m.showTokens || 0) + (live && !live.tokens ? SCE.showCost().tokens : 0);
          return h('div', { class: 'stats', style: 'margin-top:8px' },
            h('div', null, h('div', { class: 'small muted', text: live ? `${fmt.showName(live.type)} · running` : 'Shows with me' }), h('div', { class: 'num', text: fmt.clock(sec) })),
            h('div', null, h('div', { class: 'small muted', text: 'Per minute' }), h('div', { class: 'num', text: live && live.rate ? fmt.amt(live.rate) : (m.shows || []).length && m.shows[m.shows.length - 1].rate ? fmt.amt(m.shows[m.shows.length - 1].rate) : '–' })),
            h('div', null, h('div', { class: 'small muted', text: 'Paid' }), h('div', { class: 'num', text: (live && !live.tokens && tokens ? '~' : '') + fmt.amt(tokens) })));
        })() : null,
        (m.awaySec || SCE.away(id)) ? (() => {
          const a = SCE.away(id);
          const sec = (m.awaySec || 0) + (a ? a.sec : 0), est = (m.awayEst || 0) + (m.awaySpyEst || 0) + (a ? a.est + a.spyEst : 0);
          return h('div', { class: 'stats', style: 'margin-top:8px' },
            h('div', null, h('div', { class: 'small muted', text: a ? `${fmt.showName(a.type)} with someone · running` : 'Privates with others' }), h('div', { class: 'num', text: fmt.clock(sec) })),
            h('div', null, h('div', { class: 'small muted', text: 'Shows' }), h('div', { class: 'num', text: String((m.privates || []).length + (a ? 1 : 0)) })),
            h('div', null, h('div', { class: 'small muted', text: 'She earned (est.)' }), h('div', { class: 'num', text: '~' + fmt.amt(est) })));
        })() : null,
        sh ? h('div', { class: 'stats', style: 'margin-top:8px' },
          h('div', null, h('div', { class: 'small muted', text: 'Site pays out' }), h('div', { class: 'num', text: fmt.dollars(m.room) })),
          h('div', null, h('div', { class: 'small muted', text: `${(sh.name || 'She').split(/\s/)[0]} keeps (${sh.pct}%)` }), h('div', { class: 'num cut', text: fmt.cut(m.room, id) })),
          h('div', null, h('div', { class: 'small muted', text: 'Of your tips' }), h('div', { class: 'num cut', text: fmt.cut(m.mine, id) }))) : null,
        top.length ? h('div', { class: 'list', style: 'margin-top:10px' }, top.map(t =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', style: 'flex:0 0 38%', text: t.n }),
            h('span', { class: 'bar' }, h('i', { style: `width:${Math.max(4, (t.a / max) * 100)}%` })),
            h('span', { class: 'num', text: fmt.amt(t.a) }),
            cutSpan(t.a, id)))) : null));
  }

  // ----- the inbox: bulk advertising -----
  function inboxCard(body) {
    const IN = SCE.inbox;
    if (!IN) return;
    const mass = IN.items.filter(i => i.mass);
    const unreadMass = mass.filter(i => i.unread > 0);
    const unreadReal = IN.items.filter(i => !i.mass && i.unread > 0);
    body.append(h('div', null, h('h2', { text: 'Bulk messages' }), h('div', { class: 'card' },
      h('div', { class: 'small muted', style: 'margin-bottom:8px',
        text: 'Models send the same line to everyone at once. The site marks those, so they can be kept out of your inbox and off the unread badge. Messages written to you personally are never touched.' }),
      IN.at ? h('div', { class: 'stats', style: 'margin-bottom:8px' },
        h('div', null, h('div', { class: 'small muted', text: 'Bulk' }), h('div', { class: 'num', text: String(mass.length) }),
          unreadMass.length ? h('div', { class: 'small muted', text: `${unreadMass.length} unread` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Real conversations' }), h('div', { class: 'num', text: String(IN.items.length - mass.length) }),
          unreadReal.length ? h('div', { class: 'small muted', text: `${unreadReal.length} unread` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Marked read' }), h('div', { class: 'num', text: String(IN.cleared) }))) : null,
      option('hideMassMessages', 'Hide them from the inbox', 'They disappear from the conversation list and stop counting towards the unread badge.'),
      SCE.settings.hideMassMessages && option('hideMassOnlyTalk', 'Keep anyone you have talked with',
        'Only conversations that hold nothing but adverts are hidden. Each one is read once to find out, and the answer is remembered.'),
      option('hideMassInThread', 'Hide them inside a conversation too', 'The adverts between your real lines go, pictures included. They stay in the gallery.'),
      option('markMassRead', 'Mark them read for me', 'Checked when a page loads and every five minutes. Only when no real message is unread does it use the site\'s "mark everything read"; otherwise each bulk conversation is read on its own.'),
      h('div', { style: 'display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:wrap' },
        h('button', { class: 'btn primary', text: IN.busy ? 'Working…' : 'Mark bulk messages read', disabled: !!IN.busy,
          onclick: () => SCE.inbox.clearMass(true) }),
        h('button', { class: 'btn quiet', text: 'Check inbox', disabled: !!IN.busy, onclick: () => SCE.inbox.rescan() }),
        h('button', { class: 'btn quiet', text: 'Sort the bulk ones', title: 'Read each bulk conversation once to see whether it holds any real talk',
          disabled: !!IN.busy, onclick: () => SCE.inbox.classify(200) }),
        h('button', { class: 'btn quiet', text: 'Remove conversations…', onclick: () => setView('purge') })),
      IN.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: IN.note }) : null)));
  }

  // ----- the VR feed, watched on a flat screen -----
  // A room that broadcasts in VR sends a second stream, the same name with
  // "_vr". It is one very wide fish-eye picture: shown flat you see all of it
  // at once, and in "look around" a piece of it is unwrapped and follows the
  // pointer, the way a headset would.
  let vrVideo, vrCanvas, vrGl, vrState, vrRaf = 0, vrHls;
  function buildVr() {
    const name = (SCE.room && SCE.room.streamName) || String(SCE.currentModelId || '');
    const who = SCE.modelNames[SCE.currentModelId] || '';
    vrState = { mode: 'look', yaw: 0, pitch: 0, fov: 1.6, drag: null, note: 'Opening the VR stream…' };
    vrVideo = h('video', { playsInline: true, muted: false, autoplay: true, controls: false, class: 'vrvid' });
    vrVideo.muted = false;
    vrCanvas = h('canvas', { class: 'vrcanvas' });
    const note = h('div', { class: 'status' });
    const modeBtn = (m, label) => h('button', { class: 'btn' + (vrState.mode === m ? ' on' : ''), text: label,
      onclick: () => { vrState.mode = m; renderVr(); } });
    viewEl = h('div', { class: 'full vrfull', role: 'dialog', 'aria-label': 'VR stream' },
      h('div', { class: 'tools' }, h('h1', { text: who ? `${who} · VR` : 'VR stream' }),
        modeBtn('look', 'Look around'), modeBtn('flat', 'Flat'),
        h('button', { class: 'btn quiet', text: 'Recentre', onclick: () => { vrState.yaw = 0; vrState.pitch = 0; } }),
        h('span', { class: 'sp' }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      note,
      h('div', { class: 'vrstage' }, vrVideo, vrCanvas));
    root.append(viewEl);
    vrNote = note;
    if (!name) { note.textContent = 'This room has no stream name, so the VR feed cannot be found.'; return; }
    const urls = (SCE.mouflon && SCE.mouflon.vrMasterUrl) ? [SCE.mouflon.vrMasterUrl(name)] : [];
    if (!urls.length) { note.textContent = 'The VR feed cannot be addressed for this room.'; return; }
    bindVrDrag();
    renderVr();
    openVrStream(urls, note);
  }
  // Rooms name their VR feed after what is in it, and a room that never said
  // keeps the old plain name. We ask for each in turn and keep the one answering.
  async function openVrStream(urls, note) {
    for (let i = 0; i < urls.length; i++) {
      if (ui.view !== 'vr') return;
      let ok = false;
      try { ok = (await fetch(urls[i], { method: 'GET', credentials: 'include' })).ok; } catch (e) { ok = false; }
      if (!ok) continue;
      vrHls = SCE.mouflon.player(vrVideo, urls[i]);
      if (!vrHls) { note.textContent = 'This browser cannot play the stream here.'; return; }
      try {
        const Hls = globalThis.Hls;
        vrHls.on(Hls.Events.ERROR, (_e, d) => {
          if (!d || !d.fatal) return;
          note.textContent = 'The VR stream stopped answering.';
        });
      } catch (e) {}
      vrVideo.addEventListener('loadeddata', () => {
        const g = vrGeom();
        note.textContent = 'Drag to look around · scroll to zoom' +
          (g && g.known ? ` · ${Math.round(g.hAngle)}° ${g.format.toLowerCase()}` : '');
      }, { once: true });
      vrVideo.play().catch(() => {});
      return;
    }
    note.textContent = 'No VR feed answered for this room — she is not sending one right now.';
  }
  let vrNote;
  function bindVrDrag() {
    const stage = vrCanvas;
    stage.addEventListener('pointerdown', e => { vrState.drag = { x: e.clientX, y: e.clientY, yaw: vrState.yaw, pitch: vrState.pitch }; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener('pointermove', e => {
      if (!vrState.drag) return;
      const k = vrState.fov / stage.clientHeight;
      vrState.yaw = vrState.drag.yaw - (e.clientX - vrState.drag.x) * k;
      vrState.pitch = Math.max(-1.4, Math.min(1.4, vrState.drag.pitch - (e.clientY - vrState.drag.y) * k));
    });
    const stop = () => { vrState.drag = null; };
    stage.addEventListener('pointerup', stop);
    stage.addEventListener('pointercancel', stop);
    stage.addEventListener('wheel', e => { e.preventDefault(); vrState.fov = Math.max(0.5, Math.min(2.6, vrState.fov + (e.deltaY > 0 ? 0.1 : -0.1))); }, { passive: false });
  }
  const VR_VS = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}';
  // The picture is a fish-eye covering `half` radians from the middle outwards,
  // and the two eyes are packed into the one frame. We take a single eye — `eye`
  // is where it sits in the picture (x, y, width, height) — and turn each ray of
  // the view into a point on that circle.
  const VR_FS = `precision highp float;varying vec2 v;uniform sampler2D tex;uniform vec2 res;
    uniform float yaw,pitch,fov,hfov,tilt,cy0;uniform vec4 eye;
    void main(){
      vec2 q=vec2(v.x*res.x/res.y,v.y)*fov;
      vec3 d=normalize(vec3(q,1.0));
      float p=pitch+tilt;
      float ccy=cos(yaw),ssy=sin(yaw),cp=cos(p),sp=sin(p);
      d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);
      d=vec3(d.x*ccy+d.z*ssy,d.y,-d.x*ssy+d.z*ccy);
      float theta=acos(clamp(d.z,-1.0,1.0));
      float r=theta/hfov;
      if(r>1.0){gl_FragColor=vec4(0.03,0.03,0.04,1.0);return;}
      vec2 dir=length(d.xy)>0.0001?normalize(d.xy):vec2(0.0);
      vec2 uv=vec2(0.5)+0.5*dir*r;
      uv.y=1.0-uv.y+cy0;
      uv=clamp(uv,0.0,1.0);
      gl_FragColor=texture2D(tex,eye.xy+uv*eye.zw);
    }`;
  // Where one eye sits in the frame, and how wide the fish-eye circle reaches.
  function vrGeom() { return (SCE.room && SCE.room.vr) || null; }
  function vrEyeRect() {
    const g = vrGeom();
    const p = (g && g.packing) || 'LR';
    if (p === 'LR' || p === 'RL') return [0, 0, 0.5, 1];   // left eye: the left half
    if (p === 'TB' || p === 'BT') return [0, 0, 1, 0.5];   // top half
    return [0, 0, 1, 1];                                    // one picture, both eyes in it
  }
  function vrSetup() {
    const gl = vrCanvas.getContext('webgl', { alpha: false });
    if (!gl) return null;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VR_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, VR_FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return { gl, prog, tex, u: { res: gl.getUniformLocation(prog, 'res'), yaw: gl.getUniformLocation(prog, 'yaw'),
      pitch: gl.getUniformLocation(prog, 'pitch'), fov: gl.getUniformLocation(prog, 'fov'),
      hfov: gl.getUniformLocation(prog, 'hfov'), tilt: gl.getUniformLocation(prog, 'tilt'),
      cy0: gl.getUniformLocation(prog, 'cy0'), eye: gl.getUniformLocation(prog, 'eye') } };
  }
  function renderVr() {
    if (ui.view !== 'vr' || !vrCanvas) return;
    const look = vrState.mode === 'look';
    vrCanvas.hidden = !look;
    vrVideo.hidden = look;
    vrVideo.controls = !look;
    for (const b of viewEl.querySelectorAll('.tools .btn')) {
      const want = b.textContent === 'Look around' ? 'look' : b.textContent === 'Flat' ? 'flat' : null;
      if (want) b.classList.toggle('on', vrState.mode === want);
    }
    cancelAnimationFrame(vrRaf);
    if (!look) return;
    if (!vrGl) vrGl = vrSetup();
    if (!vrGl) { if (vrNote) vrNote.textContent = 'This browser will not draw the look-around view; showing it flat instead.'; vrState.mode = 'flat'; renderVr(); return; }
    const draw = () => {
      vrRaf = requestAnimationFrame(draw);
      if (ui.view !== 'vr' || vrState.mode !== 'look') return;
      const { gl, tex, u } = vrGl;
      const w = vrCanvas.clientWidth, hgt = vrCanvas.clientHeight;
      if (vrCanvas.width !== w || vrCanvas.height !== hgt) { vrCanvas.width = w; vrCanvas.height = hgt; }
      if (vrVideo.readyState < 2) return;
      gl.viewport(0, 0, w, hgt);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, vrVideo); } catch (e) { return; }
      const g = vrGeom(), rect = vrEyeRect();
      const deg = Math.PI / 180;
      gl.uniform2f(u.res, w, hgt);
      gl.uniform1f(u.yaw, vrState.yaw);
      gl.uniform1f(u.pitch, vrState.pitch);
      gl.uniform1f(u.fov, vrState.fov);
      gl.uniform1f(u.hfov, Math.max(0.3, ((g && g.hAngle) || 180) * 0.5 * deg));
      gl.uniform1f(u.tilt, ((g && g.tilt) || 0) * deg);
      gl.uniform1f(u.cy0, (g && g.centerY) || 0);
      gl.uniform4f(u.eye, rect[0], rect[1], rect[2], rect[3]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    draw();
  }
  function closeVr() {
    cancelAnimationFrame(vrRaf); vrRaf = 0;
    try { if (vrHls && vrHls.destroy) vrHls.destroy(); } catch (e) {}
    try { if (vrVideo) { vrVideo.pause(); vrVideo.removeAttribute('src'); vrVideo.load(); } } catch (e) {}
    vrHls = null; vrGl = null; vrVideo = null; vrCanvas = null;
  }

  // ----- removing conversations -----
  // Nothing is removed until the list has been looked at and the button pressed
  // twice: the first press shows exactly what would go.
  let purgeKeep = null, purgeArmed = false, purgeEl;
  function buildPurge() {
    purgeArmed = false;
    if (!purgeKeep) purgeKeep = new Set();
    purgeEl = h('div', { class: 'body' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Remove conversations' },
      h('div', { class: 'tools' }, h('h1', { text: 'Remove conversations' }), h('span', { class: 'sp' }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      purgeEl);
    root.append(viewEl);
    const IN = SCE.inbox;
    (async () => {
      if (!IN.at) await IN.rescan();
      for (const i of IN.items) if (SCE.inbox.verdict(i.peerId) !== 'ads') purgeKeep.add(i.peerId);
      renderPurge();
      await IN.loadStatus();   // one call: who is still broadcasting
      await IN.loadNames();    // then names, a few at a time
    })();
    renderPurge();
  }
  function renderPurge() {
    if (ui.view !== 'purge' || !purgeEl) return;
    const IN = SCE.inbox;
    const items = IN.items.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const going = items.filter(i => !purgeKeep.has(i.peerId));
    const setAll = (fn) => { purgeKeep = new Set(items.filter(fn).map(i => i.peerId)); purgeArmed = false; renderPurge(); };
    purgeEl.textContent = '';
    purgeEl.append(
      h('div', { class: 'card' },
        h('div', { class: 'small', text: 'Tick what to keep. Everything left unticked is removed from your inbox on the site, and that cannot be undone.' }),
        h('div', { class: 'small muted', style: 'margin-top:6px', text: `${items.length} conversation${items.length === 1 ? '' : 's'} loaded${IN.items.length >= 200 ? ' (the newest 200)' : ''}. Bulk conversations that were sorted show what they hold; the rest show their last message.` }),
        h('div', { style: 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap' },
          h('button', { class: 'btn quiet small', text: 'Keep everything', onclick: () => setAll(() => true) }),
          h('button', { class: 'btn quiet small', text: 'Keep only real talk', onclick: () => setAll(i => SCE.inbox.verdict(i.peerId) !== 'ads' && !i.mass) }),
          h('button', { class: 'btn quiet small', text: 'Keep nothing', onclick: () => setAll(() => false) }),
          h('button', { class: 'btn quiet small', text: 'Keep only the ones still around',
            title: 'Unticks everyone whose account is gone or who has not been on in a year',
            onclick: () => setAll(i => { const s = SCE.inbox.statusOf(i.peerId); const n = SCE.inbox.nameOf(i.peerId);
              if (n === '(account gone)') return false;
              if (s && s.at && (Date.now() / 1000 - s.at) > 365 * 86400) return false;
              return true; }) }),
          h('button', { class: 'btn quiet small', text: 'Load more names', disabled: !!IN.busy, onclick: () => SCE.inbox.loadNames() }))),
      h('div', { class: 'card list', style: 'max-height:none' }, items.map(i => {
        const keep = purgeKeep.has(i.peerId);
        const v = SCE.inbox.verdict(i.peerId);
        const name = SCE.inbox.nameOf(i.peerId);
        const st = SCE.inbox.statusOf(i.peerId);
        const gone = name === '(account gone)';
        // how long since she last changed state, in plain words
        const since = st && st.at ? (() => {
          const d = Math.floor((Date.now() / 1000 - st.at) / 86400);
          return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 31 ? `${d} days ago` : d < 365 ? `${Math.round(d / 30)} months ago` : 'over a year ago';
        })() : '';
        const life = gone ? { text: 'account gone', cls: ' bad' }
          : st && st.live ? { text: 'live now', cls: ' good' }
          : st && /off/i.test(st.status) ? { text: since ? `last on ${since}` : 'offline', cls: since && /year|months/.test(since) ? ' bad' : '' }
          : st ? { text: st.status, cls: '' } : null;
        return h('div', { class: 'row' },
          h('button', { class: 'sw', role: 'switch', 'aria-checked': String(keep), 'aria-label': `Keep ${name || 'this conversation'}`,
            onclick: () => { if (keep) purgeKeep.delete(i.peerId); else purgeKeep.add(i.peerId); purgeArmed = false; renderPurge(); } }),
          h('span', { class: 'grow' },
            name && !gone
              ? h('a', { href: (SCE.site || '') + '/' + encodeURIComponent(name), target: '_blank', rel: 'noopener', style: 'color:inherit', text: name })
              : h('span', { class: gone ? 'muted' : '', text: gone ? 'account gone' : '…' }),
            h('span', { class: 'sub', text: '  ' + (i.body || '').slice(0, 40) })),
          i.unread ? h('span', { class: 'pill warn', text: 'unread' }) : null,
          life ? h('span', { class: 'pill' + life.cls, text: life.text }) : null,
          h('span', { class: 'pill' + (v === 'ads' ? '' : v === 'talk' ? ' good' : ''), text: v === 'ads' ? 'adverts only' : v === 'talk' ? 'has talk' : i.mass ? 'bulk' : 'talk' }));
      })),
      h('div', { class: 'card' },
        going.length
          ? h('div', null,
              h('div', { class: purgeArmed ? 'small' : 'small muted', text: purgeArmed
                ? `This removes ${going.length} conversation${going.length === 1 ? '' : 's'} from your inbox on the site. It cannot be undone.`
                : `${going.length} conversation${going.length === 1 ? '' : 's'} would be removed.` }),
              h('div', { style: 'display:flex;gap:8px;margin-top:10px' },
                h('button', { class: 'btn ' + (purgeArmed ? 'primary' : ''), disabled: !!IN.busy,
                  text: IN.busy ? 'Working…' : purgeArmed ? `Yes, remove ${going.length}` : `Remove ${going.length}…`,
                  onclick: async () => {
                    if (!purgeArmed) { purgeArmed = true; renderPurge(); return; }
                    purgeArmed = false;
                    await SCE.inbox.purge(going.map(i => i.peerId));
                    renderPurge();
                  } }),
                purgeArmed ? h('button', { class: 'btn quiet', text: 'Cancel', onclick: () => { purgeArmed = false; renderPurge(); } }) : null))
          : h('div', { class: 'small muted', text: 'Everything is ticked, so nothing would be removed.' }),
        IN.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: IN.note }) : null));
  }

  // ----- Giveaway tab -----
  function tabGiveaway(body) {
    const L = SCE.lottery;
    const v = L ? L.view() : null;
    if (!v || !v.cur) {
      body.append(h('div', { class: 'muted', text: 'No giveaway seen yet. It is checked every minute while a Stripchat tab is open.' }));
    } else {
      const { cur, rec, entered } = v;
      const now = Date.now();
      const open = now < Date.parse(cur.applyEndedAt);
      let pill;
      if (rec.claimed) pill = h('span', { class: 'pill good', text: 'Prize claimed' });
      else if (v.won) pill = h('span', { class: 'pill warn', text: 'You won' });
      else if (entered) pill = h('span', { class: 'pill good', text: 'Entered' });
      else if (entered === false && open) pill = h('span', { class: 'pill bad', text: 'Not entered' });
      else pill = h('span', { class: 'pill', text: open ? 'Open' : 'Closed' });
      body.append(h('div', { class: 'card' },
        h('div', { class: 'between' }, h('b', { text: `Giveaway #${cur.id}` }), pill),
        h('div', { class: 'list', style: 'margin-top:8px' },
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Entries close' }), h('span', { text: clock(cur.applyEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Claim before' }), h('span', { text: clock(cur.claimEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Winners drawn' }), h('span', { text: String((cur.winnerIds || []).length) }))),
        h('div', { style: 'display:flex;gap:8px;margin-top:10px' },
          h('button', { class: 'btn primary', text: 'Enter now', disabled: !open || entered === true, onclick: () => L.enter(true) }),
          h('button', { class: 'btn', text: 'Claim prize', disabled: !v.won || rec.claimed, onclick: () => L.claim(true) }),
          h('button', { class: 'btn quiet', text: 'Check', onclick: () => L.poll() }))));
    }
    body.append(h('div', { class: 'card' },
      option('lotteryAutoClaim', 'Claim the prize automatically', 'If you win, the prize is claimed right away, before the claim window closes.'),
      option('lotteryAutoEnter', 'Enter every giveaway automatically', 'Joins each new giveaway as soon as it is seen.'),
      option('lotteryBackground', 'Keep going with no Stripchat tab open', 'The extension itself checks every minute while the browser runs, enters and claims for you. In Edge settings → System, turn on "Continue running background extensions and apps when Microsoft Edge is closed" to keep it going after closing the windows.'),
      (() => {
        const b = SCE.bgLottery;
        const line = h('div', { class: 'small muted', style: 'margin-top:8px', text: b ? `Background service: ${b.note || '…'} · last check ${timeAgo(b.at)}` : 'Background service: not run yet (it starts a few seconds after the browser does).' });
        return h('div', null, line, h('button', { class: 'btn quiet small', style: 'margin-top:6px', text: 'Run now', onclick: () => {
          try { SCE.ext.runtime.sendMessage({ type: 'lotteryTick' }, r => { SCE.bgLottery = r || SCE.bgLottery; schedule('panel'); }); } catch (e) {}
        } }));
      })()));
    if (v && v.history.length) {
      body.append(h('div', null, h('h2', { text: 'History' }),
        h('div', { class: 'card list' }, v.history.map(r =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: `#${r.id}` }),
            h('span', { class: 'sub', text: r.t ? timeAgo(r.t) : '' }),
            h('span', { class: 'pill ' + (r.claimed ? 'good' : r.won ? 'warn' : ''), text: r.claimed ? 'Claimed' : r.won ? 'Won, not claimed' : r.entered ? 'Entered' : 'Seen' }))))));
    }
  }

  // ----- Media tab -----
  function tabMedia(body) {
    inboxCard(body);
    const s = SCE.media.state;
    if (!s.peerId) {
      body.append(h('div', { class: 'muted', text: 'Open a private conversation and its photos and videos are collected here.' }));
      return;
    }
    const all = [...s.items.values()];
    const vids = all.filter(i => i.type === 'video');
    const trailers = vids.filter(i => !i.stream && i.trailer).length;
    body.append(h('div', { class: 'card' },
      h('div', { class: 'stats' },
        h('div', null, h('div', { class: 'small muted', text: 'Videos' }), h('div', { class: 'num', text: String(vids.length) }),
          trailers ? h('div', { class: 'small muted', text: `${trailers} as trailer` }) : null),
        h('div', null, h('div', { class: 'small muted', text: 'Photos' }), h('div', { class: 'num', text: String(all.length - vids.length) })),
        h('div', null, h('div', { class: 'small muted', text: 'History' }), h('div', { class: 'num', text: s.done ? 'Complete' : s.crawling ? 'Loading' : 'Partial' }))),
      h('div', { style: 'display:flex;gap:8px;margin-top:12px' },
        h('button', { class: 'btn primary', text: 'Open gallery', onclick: () => setView('gallery') }))));
  }

  // ----- Settings tab -----
  function option(key, title, desc) {
    const on = !!SCE.settings[key];
    return h('div', { class: 'opt' },
      h('div', { class: 't' }, h('div', { text: title }), desc && h('span', { text: desc })),
      h('button', {
        class: 'sw', role: 'switch', 'aria-checked': String(on), 'aria-label': title,
        onclick: () => SCE.setSetting(key, !on),
      }));
  }

  // The local performer list (independent / studio + percent), same table as
  // in the Income tab.
  function sharesCard() {
    return h('div', null, h('h2', { text: 'Performers' }), h('div', { class: 'card' },
      option('showShares', 'Show what she keeps next to prices', 'For studio models: tip menu prices, private rates and room tips show payout → her cut.'),
      h('div', { class: 'perf', style: 'padding:0;gap:0' }, SCE.performer.performersTable(SCE.currentModelId, true))));
  }


  function tabSettings(body) {
    const s = SCE.settings;
    body.append(
      h('div', null, h('h2', { text: 'Money' }), h('div', { class: 'card' },
        option('showUsd', 'Show dollars instead of tokens', 'Balances, tips and totals in this panel.'),
        option('convertSite', 'Convert amounts on the site too', 'Tip menus, chat tips and prices show their dollar value.'),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Which side of the token' }), h('span', { text: 'Payout: what the model receives. Cost: what you pay when buying packages (about double).' })),
          h('div', { class: 'seg' }, [['payout', 'Payout'], ['cost', 'My cost']].map(([v, t]) =>
            h('button', { class: s.tokenView === v ? 'on' : '', text: t, onclick: () => SCE.setSetting('tokenView', v) })))),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Payout per token' }), h('span', { text: 'US dollars the model is paid for one token.' })),
          h('input', {
            class: 'field', style: 'width:84px', type: 'number', min: '0.001', step: '0.005', value: String(s.tokenUsd),
            'aria-label': 'Payout per token in US dollars',
            onchange: e => { const v = Number(e.target.value); if (v > 0) SCE.setSetting('tokenUsd', v); },
          })),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Your cost per token' }), h('span', { text: 'From the package you usually buy: price ÷ tokens.' })),
          h('input', {
            class: 'field', style: 'width:84px', type: 'number', min: '0.001', step: '0.005', value: String(s.tokenCostUsd),
            'aria-label': 'Your cost per token',
            onchange: e => { const v = Number(e.target.value); if (v > 0) SCE.setSetting('tokenCostUsd', v); },
          })))),
      sharesCard(),
      h('div', null, h('h2', { text: 'Player' }), h('div', { class: 'card' },
        option('videoHud', 'Stream health and controls', 'A small readout on the player: live, buffering, stalled or no data, with speed, pop-out, screenshot and picture adjustments.'),
        option('videoAutoRecover', 'Reconnect automatically', 'When the stream stops: nudge the player, reopen the stream through the site\'s own controls, then ask the site to reconnect. No reload needed.'),
        option('videoReloadLastResort', 'Reload the page as a last resort', 'Only after about 75 seconds without data and every softer step has failed.'))),
      h('div', null, h('h2', { text: 'Privacy' }), h('div', { class: 'card' },
        option('blur', 'Blur pictures and video', 'Alt+B switches it. Alt+X blurs, pauses and mutes everything at once. The tab title is masked too.'),
        option('blurPeek', 'Reveal under the pointer', 'Whatever you point at is shown clearly.'),
        option('blurOnLeave', 'Blur when the window loses focus', 'Alt-tab away and everything blurs; it clears when you come back.'),
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Blur strength' })),
          h('input', { type: 'range', min: '6', max: '60', step: '2', value: String(s.blurAmount), 'aria-label': 'Blur strength',
            onchange: e => SCE.setSetting('blurAmount', Number(e.target.value)) })))),
      h('div', null, h('h2', { text: 'Favorites' }), h('div', { class: 'card' },
        option('favAlerts', 'Tell me when a favorite goes live', 'Checked every two minutes while a Stripchat tab is open; click the message to open the room.'))),
      h('div', null, h('h2', { text: 'Language' }), h('div', { class: 'card' },
        option('forceEnglish', 'Always use the English site', 'Leaves language versions such as ita.stripchat.com for stripchat.com.'))),
      h('div', null, h('h2', { text: 'Counter' }), h('div', { class: 'card' },
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Spending alert' }), h('span', { text: 'Warns when spending since the counter started passes this many dollars. 0 turns it off.' })),
          h('input', { class: 'field', style: 'width:84px', type: 'number', min: '0', step: '5', value: String(s.budgetUsd),
            'aria-label': 'Spending alert in US dollars',
            onchange: e => { const v = Number(e.target.value); if (v >= 0) SCE.setSetting('budgetUsd', v); } })),
        option('counter', 'Count tokens', 'Keeps balance, spending and room tips across reloads.'),
        option('autoClearOnLoad', 'Start fresh on every page load', 'Clears the counter each time a Stripchat page loads.'))),
      (() => {
        // every app ever seen in a room, plus the ones already on the hide list
        const apps = Object.assign({}, SCE.catalog.apps);
        for (const n of s.blockedApps) if (!apps[n]) apps[n] = { title: n, category: '' };
        const names = Object.keys(apps).sort((x, y) => apps[x].title.localeCompare(apps[y].title));
        return h('div', null, h('h2', { text: 'Room apps' }), h('div', { class: 'card' },
          option('blockApps', 'App disabler', 'Removes the chosen bots, games and widgets from every room, immediately.'),
          s.blockApps && option('blockAllApps', 'Hide every app', 'Including ones not seen yet.'),
          s.blockApps && names.map(n => listOption('blockedApps', n, apps[n].title, apps[n].category || n, s.blockAllApps)),
          s.blockApps && !names.length && h('div', { class: 'small muted', text: 'Apps appear here after you open a room.' })));
      })(),
      h('div', null, h('h2', { text: 'Inbox' }), h('div', { class: 'card' },
        option('hideMassMessages', 'Hide bulk messages', 'The identical line a model sends to everyone stays out of your conversation list and off the unread badge.'),
        option('hideMassInThread', 'Hide them inside conversations', 'Adverts between the real lines of a chat, photo ones included.'),
        option('markMassRead', 'Mark bulk messages read', 'Clears their unread mark by itself. Real messages are never touched.'))),
      (() => {
        const gs = (SCE.genders || []).slice().sort();
        const pretty = g => ({ females: 'Women', males: 'Men', couples: 'Couples', trans: 'Trans',
          female: 'Women', male: 'Men', tranny: 'Trans', femaleTranny: 'Trans women', maleTranny: 'Trans men',
          maleFemale: 'Woman + man', femaleMale: 'Woman + man', femaleFemale: 'Two women',
          maleMale: 'Two men', other: 'Other' })[g] || g;
        const num = (key, label, hint) => h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: label }), h('span', { text: hint })),
          h('input', { class: 'field', style: 'width:84px', type: 'number', min: '0', max: '99', value: String(s[key] || ''),
            placeholder: 'any', 'aria-label': label,
            onchange: e => { const v = Number(e.target.value); SCE.setSetting(key, v >= 0 ? v : 0); } }));
        return h('div', null, h('h2', { text: 'What to show' }), h('div', { class: 'card' },
          option('friendsFirst', 'People you know first', 'Friends, then favourites, at the top of every list the site shows, including Related and Featured.'),
          option('hideRelated', 'Hide the Related and Featured strips', 'The rows of other models under the player.'),
          option('maxQuality', 'Always the largest picture', 'The smaller sizes are taken out of the stream, so the player cannot settle for one of them.'),
          option('hoverPreview', 'Cards move when you rest on them', 'Resting the pointer on a model shows her live stream in the card. It is the same stream clicking her would open, so nothing extra is fetched.'),
          option('ownPlayer', 'VR views in the player', 'A room that broadcasts in VR sends a second, much larger feed — up to 4320×2160 at 50 fps — that the site’s flat player cannot show. Three buttons for it are added to the player’s own row: both eyes as sent, one eye filling the screen, or the picture unwrapped to look around. The site’s own play, sound and full screen keep working as they are.'),
          SCE.settings.ownPlayer && option('vrLookDefault', 'Open VR rooms unwrapped', 'A room sending a VR picture starts in the look-around view instead of the flat one.'),
          option('vrTakeover', 'Open VR feeds here', 'The VR button in a room shows her feed on this screen, flat or to look around, instead of the notice asking you to put on a headset.'),
          num('minAge', 'Youngest to show', 'Below this age is left out. 0 for no limit.'),
          num('maxAge', 'Oldest to show', 'Above this age is left out. 0 for no limit.'),
          h('div', { class: 'small muted', style: 'margin:-2px 0 6px' },
            h('span', { text: 'The site never tells us a model’s age in its lists, only which age band she is in — teen 18–21, young 22–29, milf 30–39, mature 40–49, 50 and over. Only bands that fall wholly inside your range are asked for, so 17–30 brings teen and young and leaves the milf band out rather than letting it drag in everyone up to 39. A room that gives a real age is checked exactly.' })),
          option('logFilters', 'Say in the console what was hidden', 'The same lines go to the browser console (F12), printed as warnings so Edge shows them without changing any level. Edge greys out its "Custom levels" picker while the message sidebar is open — close that sidebar if you want to change what it shows.'),
          (() => {
            const rows = (SCE.filterLog || []).slice(0, 8);
            const when = t => {
              const s = Math.max(0, Math.round((Date.now() - t) / 1000));
              return s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago';
            };
            return h('div', { class: 'card', style: 'margin-top:8px' },
              h('div', { class: 'small muted', style: 'margin-bottom:6px',
                text: 'What the filters have actually done, newest first. This is the same thing the console says, kept here so nothing can hide it.' }),
              rows.length
                ? h('div', { class: 'list' }, rows.map(r => h('div', { class: 'small', style: 'display:flex;gap:8px;justify-content:space-between' },
                  h('span', { style: 'opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap',
                    text: String(r.path || '').replace('/api/front/', '') }),
                  h('span', { style: 'flex:none',
                    text: r.ask ? 'asked for ' + r.ask.join(', ')
                      : r.before === r.after ? `${r.before} shown, none hidden`
                        : `${r.before} → ${r.after} (${Object.entries(r.gone || {}).map(([k, n]) => n + ' ' + k).join(', ')})` }),
                  h('span', { style: 'flex:none;opacity:.5', text: when(r.at) }))))
                : h('div', { class: 'small muted', text: 'Nothing yet — open a listing page and come back.' }));
          })(),
          gs.length
            ? h('div', { class: 'list', style: 'margin-top:4px' }, gs.map(g => listOption('blockGenders', g, `Hide ${pretty(g)}`, g)))
            : h('div', { class: 'small muted', text: 'The kinds the site shows you appear here as you browse, each with its own switch.' })));
      })(),
      (() => {
        const T = (SCE.inline && SCE.inline.translate) || { state: 'off', note: '' };
        const langs = [['en', 'English'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['fr', 'French'],
          ['de', 'German'], ['ru', 'Russian'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ro', 'Romanian']];
        return h('div', null, h('h2', { text: 'Messages' }), h('div', { class: 'card' },
          option('dmAlerts', 'Tell me when someone writes',
            'A message written to you, a friendship invite, a knighting. Bulk advertising never raises one. Click the message to open her page.'),
          option('translate', 'Translate what people write',
            'Uses the translator built into the browser, so the words never leave this computer. The original stays and the translation goes under it.'),
          s.translate ? h('div', { class: 'opt' },
            h('div', { class: 't' }, h('div', { text: 'Translate into' }), h('span', { text: T.note || (T.state === 'on' ? 'Working.' : 'Starts when the first foreign line arrives.') })),
            h('select', { class: 'field', 'aria-label': 'Language to translate into',
              onchange: e => SCE.setSetting('translateTo', e.target.value) },
              langs.map(([v, t]) => h('option', { value: v, text: t, selected: s.translateTo === v })))) : null));
      })(),
      (() => {
        const types = (SCE.notifTypes || []).slice().sort();
        const pretty = t => t.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
        return h('div', null, h('h2', { text: 'Notifications' }), h('div', { class: 'card' },
          option('onlyPeopleNotifications', 'Only what people did',
            'Friendship, knight, fan club and the like stay; the site talking to itself (news, offers, reminders) goes.'),
          option('syncNotifsAcrossTabs', 'Clear the bell in every tab',
            'Reading your notifications in one tab clears the badge in the others, which the site itself only does after a reload.'),
          types.length
            ? h('div', { class: 'list', style: 'margin-top:4px' }, types.map(t => listOption('blockedNotifTypes', t, pretty(t), t)))
            : h('div', { class: 'small muted', text: 'The kinds you receive appear here as they arrive, each with its own switch.' })));
      })(),
      h('div', null, h('h2', { text: 'Chat nags' }), h('div', { class: 'card' },
        option('hidePromos', 'Hide the site\'s membership adverts', 'The "Go Ultimate" sidebar banner, the upsell strips and the purchase offers.'),
        option('hideWatermark', 'Hide the watermark on the stream', 'The Stripchat logo laid over the picture. Only hidden in your own view.'),
        option('hideChatAppCards', 'Hide app cards in chat', '"Choose your way to play", "Control interactive sex toy" and similar promo cards.'),
        option('hideChatToyLines', 'Hide toy vibration lines', '"Medium vibration 6s by …" entries after each tip.'),
        option('hideChatGoalCards', 'Hide goal progress cards', 'The "$X left to reach the goal" cards.'),
        option('hideChatStreaks', 'Hide streaks and achievements', 'Tip streaks, level-ups, badges and the little games the site plays in the chat.'),
        option('hideChatMenuAnnounce', 'Hide tip menu announcements', 'The rows that repeat her menu into the chat.'),
        option('hideLotteryBanner', 'Hide the giveaway banner', 'The hourly draw strip under the chat (auto-enter keeps working).'))),
      (() => {
        const exts = SCE.catalog.exts;
        const slugs = Object.keys(exts).sort();
        return h('div', null, h('h2', { text: 'Room extensions' }), h('div', { class: 'card' },
          option('blockAllExtensions', 'Hide every extension', 'Toy controls and games that rooms load on top of the player.'),
          slugs.map(sl => listOption('blockedExtensions', sl, exts[sl].title, exts[sl].category, s.blockAllExtensions)),
          !slugs.length && h('div', { class: 'small muted', text: 'Extensions appear here after you open a room that uses one.' })));
      })(),
      h('div', null, h('h2', { text: 'Privacy and fixes' }), h('div', { class: 'card' },
        option('blockTracking', 'Block analytics and tracking',
          `Telemetry and third-party analytics calls are answered locally and never sent.${SCE.trackedCount ? ` ${SCE.trackedCount} blocked on this page.` : ''}`),
        option('knightSkipConfirm', 'Knight: skip the mute confirmation', 'Presses Mute on the site\'s "are you sure" popup for you.'),
        option('autoReload', 'Reload when the site crashes', 'Presses the site\'s "Reload Page" button on its error screen.'))),
      h('div', null, h('h2', { text: 'Interface' }), h('div', { class: 'card' },
        h('div', { class: 'opt' },
          h('div', { class: 't' }, h('div', { text: 'Panel side' }), h('span', { text: 'Alt+S opens this panel, Alt+F the model finder (also "Find" in the site header).' })),
          h('div', { class: 'seg' }, ['left', 'right'].map(side =>
            h('button', { class: s.dockSide === side ? 'on' : '', text: side === 'left' ? 'Left' : 'Right', onclick: () => SCE.setSetting('dockSide', side) })))))));
  }

  // ---------- full-screen views ----------
  function setView(name) {
    if (ui.view === 'vr' && name !== 'vr') closeVr();
    ui.view = name;
    if (viewEl) { viewEl.remove(); viewEl = null; }
    if (name === 'finder') buildFinder();
    else if (name === 'gallery') buildGallery();
    else if (name === 'performer') buildPerformer();
    else if (name === 'purge') buildPurge();
    else if (name === 'vr') buildVr();
    if (name) togglePanel(false);
    renderDock();
  }

  // ----- performer income view (inside the site, over the room) -----
  let perfBody, perfInfo = null, perfTitle;
  function buildPerformer() {
    const p = ui.performer || {};
    perfTitle = h('h1', { text: p.name || 'Performer' });
    perfBody = h('div', { class: 'perf' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Performer income' },
      h('div', { class: 'tools' }, perfTitle, h('span', { class: 'sp' }),
        h('button', { class: 'btn', text: 'Own tab', title: 'Open this view in its own tab', onclick: () => SCE.openPerformerTab(p.modelId, p.name) }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      perfBody);
    root.append(viewEl);
    if (!perfInfo || perfInfo.modelId !== String(p.modelId)) {
      perfInfo = { modelId: String(p.modelId), name: p.name || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
      renderPerformer();
      const my = perfInfo;
      SCE.performer.load(p.modelId, p.name).then(info => { if (perfInfo === my) { perfInfo = info; renderPerformer(); } });
    } else renderPerformer();
  }
  function renderPerformer() {
    if (ui.view !== 'performer' || !perfBody || !perfInfo) return;
    SCE.performer.render(perfBody, perfInfo);
    perfTitle.textContent = perfInfo.name || 'Performer';
  }

  // ----- model finder -----
  let finderGrid, finderStatus, finderCountry, finderTags, finderTagsKey = '';

  function buildFinder() {
    const f = ui.finder, B = SCE.browse;
    const rerender = () => { f.limit = 240; renderFinder(); };
    const toggle = (key, label) => {
      const b = h('button', { class: 'btn' + (f[key] ? ' on' : ''), text: label, 'aria-pressed': String(!!f[key]),
        onclick: () => { f[key] = !f[key]; b.classList.toggle('on', f[key]); b.setAttribute('aria-pressed', String(f[key])); rerender(); if (key === 'offline') scheduleSearch(); } });
      return b;
    };
    const select = (key, label, opts) => h('select', { class: 'field', 'aria-label': label,
      onchange: e => { f[key] = e.target.value; rerender(); } },
      opts.map(([v, t]) => h('option', { value: v, text: t, selected: String(f[key]) === v })));

    finderCountry = h('select', { class: 'field', 'aria-label': 'Country', onchange: e => { f.country = e.target.value; rerender(); } });
    finderStatus = h('div', { class: 'status' });
    finderGrid = h('div', { class: 'grid', onscroll: onFinderScroll });
    finderTags = h('span', { style: 'display:contents' });
    finderTagsKey = '';

    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Find models' },
      h('div', { class: 'tools' },
        h('h1', { text: 'Find models' }),
        h('input', { class: 'field', style: 'width:200px', type: 'search', placeholder: 'Search by name', value: f.q,
          'aria-label': 'Search by name', oninput: e => { f.q = e.target.value; rerender(); scheduleSearch(); } }),
        toggle('offline', 'Include offline'),
        h('input', { class: 'field', style: 'width:190px', type: 'search', placeholder: 'Tip menu contains…', value: f.menuQ,
          title: 'Finds models whose tip menu has this (menus are fetched one by one, so results fill in)',
          'aria-label': 'Tip menu contains', oninput: e => { f.menuQ = e.target.value; rerender(); } }),
        h('select', { class: 'field', 'aria-label': 'Category',
          onchange: e => { B.state.tags = {}; B.load(e.target.value); B.loadTags(); } },
          [['girls', 'Girls'], ['couples', 'Couples'], ['men', 'Guys'], ['trans', 'Trans']].map(([v, t]) =>
            h('option', { value: v, text: t, selected: B.state.category === v }))),
        (() => {
          const b = h('button', { class: 'btn' + (B.state.newOnly ? ' on' : ''), text: 'New only', 'aria-pressed': String(B.state.newOnly),
            onclick: () => {
              const on = !B.state.newOnly;
              b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
              f.limit = 240; B.load(undefined, on);
            } });
          return b;
        })(),
        finderTags,
        toggle('favOnly', 'Favorites'),
        toggle('hd', 'HD'),
        toggle('lovense', 'Interactive toy'),
        select('status', 'Show type', [['any', 'Any show'], ['public', 'Public'], ['private', 'In private'], ['groupShow', 'Group show']]),
        select('mobile', 'Device', [['any', 'Any device'], ['no', 'No mobile'], ['only', 'Mobile only']]),
        finderCountry,
        select('maxRate', 'Private price', [['0', 'Any price'], ['8', '≤ 8 tk/min'], ['16', '≤ 16 tk/min'], ['32', '≤ 32 tk/min'], ['60', '≤ 60 tk/min']]),
        select('sort', 'Sort', [['viewers', 'Most viewers'], ['quiet', 'Fewest viewers'], ['recent', 'Just started'], ['cheap', 'Cheapest private'], ['name', 'Name']]),
        h('span', { class: 'sp' }),
        h('button', { class: 'btn', text: 'Refresh', onclick: () => B.load() }),
        !SCE.site && h('button', { class: 'btn', text: 'Open in own tab ↗', title: 'The finder as its own page, away from the site',
          onclick: () => SCE.openFinderTab() }),
        !SCE.site && h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) })),
      finderStatus, finderGrid);
    root.append(viewEl);
    if (!B.state.models.size || Date.now() - B.state.loadedAt > 120000) B.load();
    B.loadTags();
    SCE.mouflon.warm();
    renderFinder();
  }

  // live preview on hover in the finder: a muted player over the thumbnail
  let live = null, liveTimer = 0;
  function startLive(tile, m) {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
      stopLive();
      const v = h('video', { muted: true, playsInline: true, autoplay: true, preload: 'none' });
      v.muted = true;
      // the room's own master playlist, decoded by the mouflon loader (the
      // listing's hlsPlaylist can be the ad placeholder)
      const src = m.stream ? SCE.mouflon.masterUrl(m.stream) : m.hls;
      const inst = SCE.mouflon.player(v, src, { maxBufferLength: 6, startLevel: 0, capLevelToPlayerSize: true });
      if (!inst) return;
      tile.querySelector('.shot').append(v);
      live = { tile, v, inst };
      v.addEventListener('playing', () => tile.classList.add('live'), { once: true });
      v.play().catch(() => {});
    }, 350); // a short pause so sweeping the pointer across tiles doesn't start streams
  }
  function stopLive() {
    clearTimeout(liveTimer);
    if (!live) return;
    const { tile, v, inst } = live;
    live = null;
    tile.classList.remove('live');
    if (inst) { try { inst.destroy(); } catch (e) {} }
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    v.remove();
  }

  // site search (offline models too), debounced while typing
  let searchTimer = 0;
  function scheduleSearch() {
    clearTimeout(searchTimer);
    const f = ui.finder;
    if (!f.offline) return;
    searchTimer = setTimeout(() => SCE.browse.search(f.q.trim().length >= 2 ? f.q : ''), 400);
  }

  // infinite scroll: show more tiles as the bottom approaches
  function onFinderScroll() {
    const g = finderGrid, f = ui.finder;
    if (!g || ui.view !== 'finder') return;
    if (g.scrollTop + g.clientHeight > g.scrollHeight - 900 && finderHasMore) { f.limit += 240; renderFinderNow(); }
  }
  let finderHasMore = false;

  // while results stream in, rebuild the grid at most every 1.5 s (no flashing)
  let finderBuiltAt = 0, finderTimer = 0;
  function renderFinder() {
    if (ui.view !== 'finder' || !finderGrid) return;
    const s = SCE.browse.state;
    const since = Date.now() - finderBuiltAt;
    if (s.loading && since < 1500 && finderGrid.childElementCount) {
      if (!finderTimer) finderTimer = setTimeout(() => { finderTimer = 0; renderFinder(); }, 1500 - since);
      return;
    }
    finderBuiltAt = Date.now();
    renderFinderNow();
  }
  function renderFinderNow() {
    if (live && !live.tile.matches(':hover')) stopLive(); // keep a running preview the pointer is still on
    if (ui.view !== 'finder' || !finderGrid) return;
    const f = ui.finder, B = SCE.browse, s = B.state;
    const filters = Object.assign({}, f, { maxRate: Number(f.maxRate) || 0 });
    const searching = f.offline && f.q.trim().length >= 2;
    let items;
    if (searching) {
      // site search results (online and offline), still narrowed by the simple toggles
      const q = f.q.trim().toLowerCase();
      items = (s.search.query === f.q ? s.search.results : []).filter(m =>
        (!f.favOnly || m.isFav) && (!f.hd || m.isHd) && (!f.country || m.country === f.country));
      items.sort((a, b) => (b.online - a.online) || (b.viewers - a.viewers) || a.username.localeCompare(b.username));
      if (!items.some(m => m.username.toLowerCase() === q)) items.sort((a, b) => b.username.toLowerCase().startsWith(q) - a.username.toLowerCase().startsWith(q));
    } else items = B.list(filters);

    // tip menu search: fetch menus for the candidates (capped), keep known matches
    const menuQ = f.menuQ.trim();
    let menuPending = 0;
    if (menuQ.length >= 2) {
      const cands = items.slice(0, 400);
      B.wantMenus(cands.map(m => m.id));
      const kept = [];
      for (const m of cands) {
        const hit = B.menuMatch(m.id, menuQ);
        if (hit === undefined) menuPending++;
        else if (hit) kept.push(Object.assign({}, m, { menuHit: hit }));
      }
      items = kept;
    }

    // tag pickers come from the site's own tag list; rebuild only when that list changes
    const key = s.category + ':' + s.pickers.map(p => p.id + p.options.length).join(',') + ':' + JSON.stringify(s.tags.age || '');
    if (key !== finderTagsKey) {
      finderTagsKey = key;
      clear(finderTags);
      for (const p of s.pickers) {
        if (p.id === 'age') {
          // age is a range: pick any set of buckets (Teen + 20s = 18 to 29)
          const chosen = Array.isArray(s.tags.age) ? s.tags.age : (s.tags.age ? [s.tags.age] : []);
          finderTags.append(h('span', { class: 'agebar', role: 'group', 'aria-label': 'Age range' },
            h('span', { class: 'muted small', text: 'Age' }),
            p.options.map(o => h('button', { class: 'chip' + (chosen.includes(o.tag) ? ' on' : ''), 'aria-pressed': String(chosen.includes(o.tag)),
              title: `${o.live} online`, text: SCE.browseAgeLabel(o.tag),
              onclick: () => { f.limit = 240; B.toggleTag('age', o.tag); } }))));
          continue;
        }
        finderTags.append(h('select', { class: 'field', 'aria-label': p.label, onchange: e => { f.limit = 240; B.setTag(p.id, e.target.value); } },
          h('option', { value: '', text: p.label }),
          p.options.map(o => h('option', { value: o.tag, text: `${o.label} (${o.live})`, selected: s.tags[p.id] === o.tag }))));
      }
    }

    // country list follows what is loaded
    const want = [['', 'Any country']].concat(B.countries().map(([c, n]) => [c, `${c.toUpperCase()} (${n})`]));
    if (finderCountry.options.length !== want.length) {
      clear(finderCountry);
      for (const [v, t] of want) finderCountry.append(h('option', { value: v, text: t, selected: f.country === v }));
    }

    const first = items[0];
    const diag = first ? ` · first: ${first.username ? 'name ok' : 'NO NAME'}, ${first.thumb ? 'thumb ok' : 'NO THUMB'}${
      (!first.username || !first.thumb) && s.sampleKeys ? ' · fields: ' + s.sampleKeys.join(',') : ''}` : '';
    const menuNote = menuQ.length >= 2 ? ` · tip menus: ${items.length} match${items.length === 1 ? '' : 'es'}${menuPending ? `, ${menuPending} still loading` : ''}` : '';
    finderStatus.textContent = (searching
      ? `${items.length} result${items.length === 1 ? '' : 's'} from the site's search, offline included` +
        (s.search.loading ? ' · searching…' : '') + (s.search.note ? ` · ${s.search.note}` : '')
      : `${items.length} match${items.length === 1 ? '' : 'es'} of ${s.models.size} loaded` + diag) + menuNote +
      (s.newOnly || Object.values(s.tags).some(Boolean) ? ' · filtered by the site' : s.total ? ` · ${s.total} online, top ${Math.min(1000, s.total)} searchable` : '') +
      (s.loading ? ' · loading…' : '') + (s.note ? ` · ${s.note}` : '');

    if (!items.length) {
      clear(finderGrid);
      finderGrid.append(h('div', { class: 'empty', text: menuPending ? `Reading tip menus… ${menuPending} to go` : menuQ.length >= 2 ? 'No tip menu with that.'
        : searching ? (s.search.loading ? 'Searching…' : 'Nobody by that name.')
        : s.loading ? 'Loading models…' : 'No models match these filters. Loosen one of them.' }));
      return;
    }
    // tiles are kept per model and reordered, so thumbnails never reload
    const next = [];
    for (const m of items.slice(0, f.limit)) {
      let tile = finderTiles.get(m.id);
      if (tile && tile.dataset.v === tileVersion(m)) { next.push(tile); continue; }
      tile = finderTile(m);
      finderTiles.set(m.id, tile);
      next.push(tile);
    }
    finderHasMore = items.length > f.limit;
    if (finderHasMore) next.push(h('div', { class: 'empty', style: 'padding:24px', text: `${items.length - f.limit} more below` }));
    finderGrid.replaceChildren(...next);
    if (finderTiles.size > 3000) finderTiles.clear();
  }
  const finderTiles = new Map();
  // recorder state for a username: 'rec' (recording now), 'added' (on the recorder, idle) or ''
  const recState = username => {
    const S = SCE.streamon; if (!S || !S.models || !username) return '';
    const e = S.entries(username);
    const any = e.SC || e.SCVR; if (!any) return '';
    return (e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording) ? 'rec' : 'added';
  };
  const tileVersion = m => `${m.viewers}|${m.status}|${m.thumb}|${m.privateRate}|${m.online}|${m.menuHit ? m.menuHit.activity + m.menuHit.price : ''}|${SCE.settings.showUsd}|${recState(m.username)}`;
  function finderTile(m) {
    const f = ui.finder;
    {
      const name = m.username || `#${m.id}`;
      const rs = recState(m.username);
      const img = picture([m.thumb, m.avatar], name);
      const tile = h('a', { class: 'tile', href: (SCE.site || '') + '/' + encodeURIComponent(m.username || ''), target: SCE.site ? '_blank' : null,
        rel: SCE.site ? 'noopener' : null, title: m.topic || name, 'data-v': tileVersion(m) },
        h('span', { class: 'shot' }, img),
        h('span', { class: 'tags' },
          rs && h('span', { class: 'tag ' + (rs === 'rec' ? 'recing' : 'recadded'), title: rs === 'rec' ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream', text: rs === 'rec' ? '● REC' : 'REC' }),
          m.online === false && h('span', { class: 'tag', style: 'background:#555', text: 'OFFLINE' }),
          m.isNew && h('span', { class: 'tag new', text: 'NEW' }),
          m.isFav && h('span', { class: 'tag fav', text: '♥' }),
          m.online !== false && m.status && m.status !== 'public' && !/^(off|idle)$/.test(m.status) &&
            h('span', { class: 'tag', text: m.status === 'groupShow' ? 'Group' : m.status === 'p2p' ? 'Cam2cam' : m.status === 'virtualPrivate' ? 'Private' : m.status }),
          m.isHd && h('span', { class: 'tag', text: 'HD' })),
        h('div', { class: 'cap' },
          h('div', { class: 'name', text: name }),
          h('div', { class: 'meta' },
            h('span', { text: m.online === false ? `offline${m.country ? ' · ' + m.country.toUpperCase() : ''}` : `${m.viewers} watching${m.country ? ' · ' + m.country.toUpperCase() : ''}` }),
            m.privateRate ? h('span', { text: `${fmt.amt(m.privateRate)}/min` }) : null),
          m.menuHit ? h('div', { class: 'meta', style: 'color:var(--accent)' },
            h('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: m.menuHit.activity }),
            h('span', { text: fmt.amt(m.menuHit.price) })) : null));
      if (m.hls && m.online !== false) { // hover: play the live stream silently in the tile
        tile.addEventListener('pointerenter', () => startLive(tile, m));
        tile.addEventListener('pointerleave', stopLive);
      }
      return tile;
    }
  }

  // ----- media gallery -----
  let galGrid, galStatus, galTools, galItems = [];
  const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

  function buildGallery() {
    galTools = h('div', { class: 'tools' });
    galStatus = h('div', { class: 'status' });
    galGrid = h('div', { class: 'gal' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Conversation media' }, galTools, galStatus, galGrid);
    root.append(viewEl);
    renderGallery();
    const s = SCE.media.state;
    if (SCE.settings.mediaAutoLoad && !s.crawling && !s.done) SCE.media.loadAll();
  }

  const dayKey = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toISOString().slice(0, 10); };
  const dayLabel = key => {
    if (!key) return 'Unknown date';
    const d = new Date(key + 'T12:00:00');
    const today = new Date(), y = new Date(); y.setDate(today.getDate() - 1);
    if (key === today.toISOString().slice(0, 10)) return 'Today';
    if (key === y.toISOString().slice(0, 10)) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };

  // hover (or focus) on a video tile plays it silently in place
  let previewing = null;
  function startPreview(tile, it) {
    const src = it.stream || it.trailer;
    if (!src || /\.m3u8(\?|$)/i.test(src)) return; // streams need hls.js; keep hover light
    stopPreview();
    const v = h('video', { muted: true, loop: true, playsInline: true, preload: 'metadata', src });
    v.muted = true;
    tile.append(v);
    previewing = { tile, v };
    v.play().then(() => tile.classList.add('playing')).catch(() => {});
  }
  function stopPreview() {
    if (!previewing) return;
    const { tile, v } = previewing;
    tile.classList.remove('playing');
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
    v.remove();
    previewing = null;
  }

  function renderGallery() {
    if (ui.view !== 'gallery' || !galGrid) return;
    const M = SCE.media, s = M.state, g = ui.gallery;
    const all = [...s.items.values()];
    const counts = {
      all: all.length,
      video: all.filter(i => i.type === 'video').length,
      photo: all.filter(i => i.type === 'photo').length,
      trailer: all.filter(i => i.type === 'video' && !i.stream && i.trailer).length,
    };
    let { items, hidden } = M.list(g);
    const q = (g.q || '').trim().toLowerCase();
    if (q) items = items.filter(it => (it.title || '').toLowerCase().includes(q));
    galItems = items;
    stopPreview();

    clear(galTools);
    galTools.append(
      h('h1', { text: 'Media' }),
      // whose conversation this is, so a count is never read as somebody else's
      (() => { const who = s.peerId && SCE.inbox ? SCE.inbox.nameOf(s.peerId) : ''; const name = who || SCE.modelNames[s.peerId] || (s.peerId ? `Model ${s.peerId}` : '');
        return name ? h('span', { class: 'pill', title: 'The conversation these came from', text: name }) : null; })(),
      ...[['video', 'Videos'], ['photo', 'Photos'], ['trailer', 'Trailers'], ['all', 'Everything']].map(([v, t]) =>
        h('button', { class: 'chip' + (g.filter === v ? ' on' : ''), 'aria-pressed': String(g.filter === v),
          onclick: () => { g.filter = v; renderGallery(); } }, t, ' ', h('b', { text: String(counts[v]) }))),
      h('input', { class: 'field', style: 'width:170px', type: 'search', placeholder: 'Search titles', value: g.q || '',
        'aria-label': 'Search titles', oninput: e => { g.q = e.target.value; renderGallery(); } }),
      h('button', { class: 'chip' + (g.dedupe ? ' on' : ''), text: 'Hide resent copies', 'aria-pressed': String(g.dedupe),
        onclick: () => { g.dedupe = !g.dedupe; renderGallery(); } }),
      h('button', { class: 'chip' + (g.byDay ? ' on' : ''), text: 'By day', title: 'Group into day sections instead of one grid', 'aria-pressed': String(!!g.byDay),
        onclick: () => { g.byDay = !g.byDay; saveGalleryPrefs(); renderGallery(); } }),
      h('label', { class: 'size' }, 'Size',
        h('input', { type: 'range', min: '160', max: '420', step: '20', value: String(g.tile || 240), 'aria-label': 'Tile size',
          oninput: e => { g.tile = Number(e.target.value); galGrid.style.setProperty('--tile', g.tile + 'px'); saveGalleryPrefs(); } })),
      h('span', { class: 'sp' }),
      s.crawling
        ? h('button', { class: 'btn', text: `Stop · ${s.pages} pages`, onclick: () => M.stop() })
        : h('button', { class: 'btn' + (s.done ? '' : ' primary'), text: s.done ? 'Check for new' : 'Load whole history', onclick: () => M.resume() }),
      h('button', { class: 'btn quiet', text: 'Forget', title: 'Delete the saved list for this conversation', onclick: () => { M.forget(); SCE.toast('Saved media list deleted'); } }),
      h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: () => setView(null) }));
    galGrid.style.setProperty('--tile', (g.tile || 240) + 'px');

    galStatus.textContent = !s.peerId ? 'Open a private conversation first.' :
      `${items.length} item${items.length === 1 ? '' : 's'}` + (hidden ? ` · ${hidden} resent cop${hidden > 1 ? 'ies' : 'y'} hidden` : '') +
      ` · ${s.crawling ? 'loading older messages…' : s.done ? 'whole conversation loaded' : 'only part of the history loaded'}` +
      (s.note ? ` · ${s.note}` : '');

    clear(galGrid);
    if (!items.length) {
      galGrid.append(h('div', { class: 'gal-empty', text: s.crawling || s.loading ? 'Loading…' :
        q ? 'No titles match.' : s.done ? 'Nothing of this kind in the conversation.' : 'Nothing yet. Load the whole history to go through every message.' }));
      return;
    }

    if (!g.byDay) {
      // one grid, newest first; each tile carries its day
      galGrid.append(h('div', { class: 'gal-grid' }, items.map((it, i) => tileFor(it, i, true))));
      return;
    }
    // group by day, newest first
    const groups = new Map();
    items.forEach((it, i) => {
      const k = dayKey(it.createdAt);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    });
    for (const [k, idxs] of groups) {
      const section = h('section', null,
        h('div', { class: 'gal-day' }, h('b', { text: dayLabel(k) }), h('span', { text: `${idxs.length}` })),
        h('div', { class: 'gal-grid' }, idxs.map(i => tileFor(items[i], i))));
      galGrid.append(section);
    }
  }
  function saveGalleryPrefs() {
    const g = ui.gallery;
    try { localStorage.setItem('sce:gallery', JSON.stringify({ tile: g.tile, byDay: g.byDay, filter: g.filter, dedupe: g.dedupe })); } catch (e) {}
  }

  // A picture that falls back through what the site gave us, and ends on a
  // readable placeholder instead of an empty black square.
  function picture(cands, label) {
    const list = cands.filter(Boolean);
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '' });
    let at = 0;
    const fail = () => {
      at++;
      if (at < list.length) { img.src = list[at]; return; }
      img.remove();
      const ph = h('span', { class: 'ph' }, h('span', { text: label || '' }));
      if (img.parentElement) img.parentElement.append(ph);
    };
    img.addEventListener('error', fail);
    if (!list.length) { setTimeout(fail, 0); } else img.src = list[0];
    return img;
  }

  function tileFor(it, i, withDay) {
    const vid = it.type === 'video';
    const paid = it.access === 'paid' || it.cost > 0;
    const locked = vid && !it.stream;
    const price = paid ? (it.bought ? 'Bought' : it.cost ? fmt.amt(it.cost) : 'Paid') : 'Free';
    const tile = h('button', { class: 'gt' + (vid && it.duration > 240 ? ' wide' : ''), title: it.title || (vid ? 'Video' : 'Photo'),
      'aria-label': `${vid ? 'Video' : 'Photo'}${it.title ? ', ' + it.title : ''}, ${price}`, onclick: () => openLightbox(i) },
      picture([it.thumb, !vid && it.full, it.trailer && !vid ? it.trailer : null],
        vid ? (dur(it.duration) ? 'Video · ' + dur(it.duration) : 'Video') : 'Photo'),
      h('span', { class: 'top' },
        h('span', { class: 'tag', text: vid ? (dur(it.duration) || 'Video') : 'Photo' }),
        h('span', { class: 'tag' + (paid && !it.bought ? '' : ' new'), text: price })),
      vid && !locked && (() => { const p = h('span', { class: 'play' }); p.innerHTML = PLAY_SVG; return p; })(),
      locked && h('span', { class: 'lock' }, h('span', { text: it.trailer ? 'Trailer' : 'Locked' })),
      h('span', { class: 'bot' },
        h('span', { class: 'ttl', text: it.title || '' }),
        h('span', { class: 'tm', text: (withDay ? dayLabel(dayKey(it.createdAt)) + ' · ' : '') + clock(it.createdAt) })));
    if (vid && (it.stream || it.trailer)) {
      tile.addEventListener('pointerenter', () => startPreview(tile, it));
      tile.addEventListener('pointerleave', stopPreview);
      tile.addEventListener('focus', () => startPreview(tile, it));
      tile.addEventListener('blur', stopPreview);
    }
    return tile;
  }

  // ----- lightbox -----
  let lbIndex = 0, hls = null;

  function closeLightbox() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    if (lbEl) {
      const v = lbEl.querySelector('video');
      if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
      lbEl.remove(); lbEl = null;
    }
  }
  function stepLightbox(d) {
    const n = lbIndex + d;
    if (n >= 0 && n < galItems.length) openLightbox(n);
  }

  async function download(it, btn) {
    const M = SCE.media, url = M.downloadUrl(it);
    if (!url) return;
    if (/\.m3u8(\?|$)/i.test(url)) {
      try { await navigator.clipboard.writeText(url); SCE.toast('Stream link copied. Save it with VLC or yt-dlp.'); }
      catch (e) { window.open(url, '_blank', 'noopener'); }
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      const blob = await (await fetch(url, { credentials: 'include' })).blob();
      const a = h('a', { href: URL.createObjectURL(blob), download: M.fileName(it) });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 15000);
    } catch (e) {
      window.open(url, '_blank', 'noopener');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Download'; }
    }
  }

  function openLightbox(i) {
    closeLightbox();
    lbIndex = i;
    const it = galItems[i];
    if (!it) return;
    const M = SCE.media;
    const src = it.stream || it.trailer || '';
    const stage = h('div', { class: 'stage' });
    const what = it.type === 'photo' ? 'Photo'
      : (it.title || 'Video') + (it.duration ? ` · ${dur(it.duration)}` : '') + (!it.stream && it.trailer ? ' · trailer only' : '');

    if (it.type === 'photo') {
      stage.append(h('img', { src: it.full || it.thumb, alt: '' }));
    } else if (!src) {
      stage.append(h('div', { class: 'msg', text: 'This video is locked. The site only hands out the file after you buy it in the chat.' }));
    } else {
      const v = h('video', { controls: true, autoplay: true, playsInline: true, poster: it.thumb || '' });
      stage.append(v);
      const isHls = /\.m3u8(\?|$)/i.test(src);
      if (!isHls || v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = src;
      } else if (globalThis.Hls && globalThis.Hls.isSupported()) {
        hls = new globalThis.Hls({ enableWorker: false });
        hls.loadSource(src);
        hls.attachMedia(v);
      } else {
        v.remove();
        stage.append(h('div', { class: 'msg', text: 'This browser cannot play this stream here. Use Copy link and open it in VLC.' }));
      }
    }
    stage.append(
      h('button', { class: 'nav prev', text: '‹', 'aria-label': 'Previous', disabled: i === 0, onclick: () => stepLightbox(-1) }),
      h('button', { class: 'nav next', text: '›', 'aria-label': 'Next', disabled: i >= galItems.length - 1, onclick: () => stepLightbox(1) }));

    const dl = M.downloadUrl(it) && h('button', { class: 'btn', text: 'Download', onclick: e => download(it, e.currentTarget) });
    const paid = it.access === 'paid' || it.cost > 0;
    const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { text: k }), h('span', { text: v })) : null;
    const side = h('div', { class: 'side' },
      kv('Type', it.type === 'photo' ? 'Photo' : it.stream ? (it.bought ? 'Video, bought' : 'Video') : it.trailer ? 'Video, trailer only' : 'Video, locked'),
      kv('Title', it.title),
      kv('Length', dur(it.duration)),
      kv('Price', paid ? (it.cost ? `${fmt.amt(it.cost)} (${fmt.alt(it.cost)})` : 'Paid') : 'Free'),
      kv('Sent', new Date(it.createdAt).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })),
      kv('From', it.fromMe ? 'You' : 'Them'),
      kv('Message', it.msgId ? String(it.msgId) : ''));
    // filmstrip of neighbours for quick jumping
    const strip = h('div', { class: 'strip' });
    const lo = Math.max(0, i - 12), hi = Math.min(galItems.length, i + 13);
    for (let k = lo; k < hi; k++) {
      const n = galItems[k];
      strip.append(h('button', { class: k === i ? 'cur' : '', 'aria-label': `Item ${k + 1}`, onclick: () => openLightbox(k) },
        h('img', { src: n.thumb || '', alt: '', loading: 'lazy' })));
    }
    stage.append(strip);
    lbEl = h('div', { class: 'lb' + (ui.gallery.info ? ' info' : ''), role: 'dialog', 'aria-label': 'Viewer' },
      h('div', { class: 'tools' },
        h('h1', { text: what }),
        h('span', { class: 'muted small', text: `${i + 1} of ${galItems.length} · ${new Date(it.createdAt).toLocaleDateString()}` }),
        h('span', { class: 'sp' }),
        h('button', { class: 'btn' + (ui.gallery.info ? ' on' : ''), text: 'Details', 'aria-pressed': String(!!ui.gallery.info),
          onclick: () => { ui.gallery.info = !ui.gallery.info; lbEl.classList.toggle('info', ui.gallery.info); } }),
        dl,
        src && h('button', { class: 'btn', text: 'Copy link', onclick: async e => {
          const b = e.currentTarget;
          try { await navigator.clipboard.writeText(src); b.textContent = 'Copied'; } catch (err) { b.textContent = 'Copy failed'; }
        } }),
        src && h('button', { class: 'btn', text: 'Open in tab', onclick: () => window.open(src, '_blank', 'noopener') }),
        h('button', { class: 'x', text: '✕', 'aria-label': 'Close', onclick: closeLightbox })),
      stage, side);
    root.append(lbEl);
    const curStrip = strip.querySelector('.cur');
    if (curStrip && curStrip.scrollIntoView) curStrip.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  // ---------- wiring ----------
  let raf = 0;
  const dirty = new Set();
  function schedule(what) {
    dirty.add(what);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (dirty.has('dock')) renderDock();
      // don't rebuild the panel under an input the user is typing in
      const typing = panelEl && panelEl.contains(host.shadowRoot.activeElement) &&
        /INPUT|SELECT/.test(host.shadowRoot.activeElement.tagName);
      if (dirty.has('panel') && !typing) renderPanel();
      if (dirty.has('finder')) renderFinder();
      if (dirty.has('gallery')) renderGallery();
      if (dirty.has('performer')) renderPerformer();
      if (dirty.has('purge')) renderPurge();
      dirty.clear();
    });
  }

  SCE.openFinderTab = () => {
    try { SCE.ext.runtime.sendMessage({ type: 'openFinderTab' }); }
    catch (e) { SCE.toast('Could not open the finder tab.', 'bad'); }
  };
  SCE.openPerformerTab = (modelId, name) => {
    try { SCE.ext.runtime.sendMessage({ type: 'openPerformerTab', modelId: String(modelId), name: name || SCE.modelNames[modelId] || '' }); }
    catch (e) { SCE.toast('Could not open the performer page.', 'bad'); }
  };
  SCE.ui = {
    mount, schedule,
    // the recorder panel rendered into a light-DOM container (the site's chat area)
    renderRecInto: container => { container.textContent = ''; tabRec(container); },
    openGallery: () => setView('gallery'),
    openPurge: () => setView('purge'),
    openVr: () => setView(ui.view === 'vr' ? null : 'vr'),
    openFinder: () => setView(ui.view === 'finder' ? null : 'finder'),
    openPerformer(modelId, name) {
      if (!modelId) return;
      if (ui.view === 'performer' && ui.performer && ui.performer.modelId === String(modelId)) { setView(null); return; }
      ui.performer = { modelId: String(modelId), name: name || SCE.modelNames[modelId] || '' };
      setView('performer');
    },
    toggle(tab) { if (tab) { ui.tab = tab; togglePanel(true); } else togglePanel(); },
  };
  SCE.on('spam', () => { if (ui.tab === 'room') schedule('panel'); });
  SCE.on('counter', () => { schedule('dock'); schedule('panel'); });
  SCE.on('show', () => { if (ui.open && ui.tab === 'tokens') schedule('panel'); });
  SCE.on('settings', () => { schedule('dock'); schedule('panel'); schedule('finder'); schedule('gallery'); schedule('performer'); });
  // the filter log is live while the panel is open on it
  SCE.on('filterLog', () => { if (ui.open) schedule('panel'); });
  SCE.on('counter', () => schedule('performer'));
  SCE.on('lottery', () => { schedule('dock'); if (ui.tab === 'giveaway') schedule('panel'); });
  SCE.on('media', () => { schedule('gallery'); if (ui.tab === 'media') schedule('panel'); });
  SCE.on('inbox', () => { if (ui.tab === 'media') schedule('panel'); if (ui.view === 'purge') schedule('purge'); });
  SCE.on('translate', () => { if (ui.tab === 'settings') schedule('panel'); });
  SCE.on('browse', () => schedule('finder'));
  SCE.on('streamon', () => schedule('finder'));
  SCE.on('room', () => { if (ui.tab === 'room') schedule('panel'); });
  SCE.on('streamon', () => { if (ui.tab === 'rec') schedule('panel'); });
  SCE.on('model', () => { if (ui.tab === 'rec') schedule('panel'); });
  SCE.on('catalog', () => { if (ui.tab === 'settings') schedule('panel'); });
  SCE.on('model', () => { if (ui.tab === 'tokens') schedule('panel'); });
})();
