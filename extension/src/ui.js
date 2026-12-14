// SC Enhancer — the interface. One shadow-root host holds everything we draw:
// the panel (Tokens / Room / Record / Giveaway / Inbox / Settings) and the
// full views (model finder, DM media gallery, performer income, conversation
// cleaner, VR). Site CSS can't leak in. Nothing is drawn while all of it is
// closed: the way in is the button inline.js puts in the site's own header.
//
// The look is the site's own: Inter, its dark greys (#2b2b2b drawer, #212121
// nav bar), pill buttons and inputs, the green switch, the red underline on
// the selected tab. From 768px down the panel and every view are full-screen
// sheets with 40px controls.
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
    for (const kid of kids.flat(4)) {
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

  // ---------- icons (built node by node: no markup strings) ----------
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    close: [['path', { d: 'M4 4l8 8M12 4l-8 8' }]],
    back: [['path', { d: 'M10 3.5 5.5 8l4.5 4.5' }]],
    chev: [['path', { d: 'M6 3.5 10.5 8 6 12.5' }]],
    tokens: [['ellipse', { cx: 8, cy: 4.8, rx: 5, ry: 2.2 }], ['path', { d: 'M3 4.8v3.1c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V4.8M3 7.9V11c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V7.9' }]],
    room: [['path', { d: 'M1.5 8s2.4-4.2 6.5-4.2S14.5 8 14.5 8s-2.4 4.2-6.5 4.2S1.5 8 1.5 8Z' }], ['circle', { cx: 8, cy: 8, r: 2 }]],
    rec: [['circle', { cx: 8, cy: 8, r: 6 }], ['circle', { cx: 8, cy: 8, r: 2.4, fill: 'currentColor', stroke: 'none' }]],
    giveaway: [['rect', { x: 2.5, y: 6, width: 11, height: 3, rx: .5 }], ['path', { d: 'M3.5 9v4.5h9V9M8 6v7.5M8 6S6.8 2.6 5 3.2 5.8 6 8 6Zm0 0s1.2-3.4 3-2.8S10.2 6 8 6Z' }]],
    media: [['rect', { x: 2, y: 3.5, width: 12, height: 9, rx: 1.5 }], ['path', { d: 'M2.5 4.5 8 8.8l5.5-4.3' }]],
    settings: [['path', { d: 'M2 4.5h6.5M12.5 4.5H14M2 11.5h1.5M7.5 11.5H14' }], ['circle', { cx: 10.5, cy: 4.5, r: 1.8 }], ['circle', { cx: 5.5, cy: 11.5, r: 1.8 }]],
    filter: [['path', { d: 'M2 4h12M4.5 8h7M6.5 12h3' }]],
    play: [['path', { d: 'M5 3v10l8-5z', fill: 'currentColor', stroke: 'none' }]],
    lock: [['rect', { x: 3.5, y: 7, width: 9, height: 6.5, rx: 1.5 }], ['path', { d: 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2' }]],
    dl: [['path', { d: 'M8 2.5v8M4.8 7.5 8 10.7l3.2-3.2M3 13.5h10' }]],
    ext: [['path', { d: 'M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3' }]],
    info: [['circle', { cx: 8, cy: 8, r: 6 }], ['path', { d: 'M8 7.4v3.8M8 4.8v.3' }]],
    chat: [['path', { d: 'M2.5 4A1.5 1.5 0 0 1 4 2.5h8A1.5 1.5 0 0 1 13.5 4v5a1.5 1.5 0 0 1-1.5 1.5H7L4 13v-2.5A1.5 1.5 0 0 1 2.5 9Z' }]],
  };
  function icon(name) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'ic');
    for (const [tag, attrs] of ICONS[name] || []) {
      const n = document.createElementNS(SVG_NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      s.append(n);
    }
    return s;
  }
  const closeBtn = (onclick, label) => h('button', { class: 'x', type: 'button', 'aria-label': label || 'Close', title: label || 'Close', onclick }, icon('close'));

  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box}
    [hidden]{display:none!important}
    .root{--bg:#2b2b2b;--page:#303133;--bar:#212121;--plate:rgba(248,248,248,.05);--raise:#3e3f42;--ctl:#5b5b5b;--ctl-h:#6c6c6c;
      --well:#000;--line:rgba(255,255,255,.08);--text:#f8f8f8;--dim:rgba(248,248,248,.6);--faint:rgba(248,248,248,.33);
      --accent:#a2252d;--accent-line:#c22934;--accent-h:#af262f;--good:#79943d;--good-h:#61922f;--good-ink:#97c02e;
      --gold:#feb601;--warn:#e9a63b;--bad:#de5b64;--surface:var(--plate);--r:12px;--tap:32px;--top:0px;
      font:13px/18px Inter,"Helvetica Neue",Roboto,Arial,Helvetica,sans-serif;color:var(--text);
      font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;text-size-adjust:100%}
    button,input,select{font:inherit;color:inherit;margin:0}
    button{cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
    a{color:inherit}
    :focus-visible{outline:2px solid rgba(255,255,255,.7);outline-offset:1px}
    .ic{width:16px;height:16px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;display:block}
    ::-webkit-scrollbar{width:8px;height:8px}
    ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.14);border-radius:4px}
    ::-webkit-scrollbar-track{background:transparent}

    /* ----- the panel: docked under the site header; a full-screen sheet on phones ----- */
    .sheet{position:fixed;top:var(--top);bottom:0;width:420px;max-width:100vw;z-index:2147483601;display:flex;flex-direction:column;
      background:var(--bg);box-shadow:0 0 30px rgba(0,0,0,.5);overflow:hidden}
    .sheet.right{right:0;border-left:1px solid var(--line)}
    .sheet.left{left:0;border-right:1px solid var(--line)}
    .hd{flex:none;display:flex;align-items:center;gap:8px;min-height:48px;padding:6px 8px 6px 16px;background:var(--bar)}
    .hd h1,.tools h1{margin:0;font-size:16px;line-height:24px;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .hd h1{flex:1}
    .tabs{flex:none;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--bar);box-shadow:inset 0 -2px rgba(255,255,255,.04)}
    .tabs button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;height:52px;min-width:0;padding:0 2px;
      border:0;background:transparent;color:rgba(255,255,255,.5);font-size:11px;line-height:14px;transition:color .12s}
    .tabs button span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tabs button:hover{color:#fff}
    .tabs button.on{color:#fff;box-shadow:inset 0 -2px var(--accent-line)}
    .tabs button .ic{width:18px;height:18px}
    .tabs button.flag .ic{color:var(--good-ink)}
    .body{flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:14px 12px 28px;display:flex;flex-direction:column;gap:18px}
    .body>*{flex:none;min-width:0}

    /* ----- pieces ----- */
    h2{margin:0 4px 8px;font-size:12px;line-height:16px;font-weight:600;color:var(--dim)}
    .card{background:var(--plate);border-radius:var(--r);padding:12px;min-width:0}
    .card.list{padding:4px 12px}
    .card.flush{padding:0;overflow:hidden}
    .card+.card{margin-top:8px}
    .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .stats.four{grid-template-columns:repeat(4,minmax(0,1fr))}
    .stats.in{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
    .stat{background:var(--plate);border-radius:var(--r);padding:10px 12px;min-width:0}
    .stat .l{font-size:11px;line-height:14px;color:var(--dim)}
    .stat .v{font-size:18px;line-height:24px;font-weight:700;margin-top:2px;overflow-wrap:anywhere}
    .stat .s{font-size:11px;line-height:14px;color:var(--dim)}
    .stat.hero .v{color:var(--gold)}
    .row{display:flex;align-items:center;gap:10px;min-height:36px;min-width:0}
    .row.rwrap{flex-wrap:wrap;padding:6px 0}
    .row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .row .num{font-weight:600;white-space:nowrap}
    .row .sub{color:var(--dim);font-size:12px}
    .row>.sub{white-space:nowrap;flex:none}
    .row a{display:inline-flex;align-items:center;min-height:var(--tap);text-decoration:none}
    .row a:hover{text-decoration:underline}
    .stack{display:flex;flex-direction:column;min-width:0}
    .stack>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .row.rwrap>.acts{flex:1 1 100%}
    .row.rwrap>.acts.fit{flex:0 1 auto}
    .row>.lbl{flex:1 0 auto}
    .row>.pill{flex:0 1 auto;min-width:0}
    .tick{display:inline-flex;align-items:center;justify-content:center;width:var(--tap);height:var(--tap);flex:none;cursor:pointer}
    input[type=radio],input[type=checkbox]{width:18px;height:18px;margin:0;accent-color:var(--good);cursor:pointer;flex:none}
    input[type=range]{accent-color:var(--good);height:var(--tap);cursor:pointer;min-width:0}
    .cut{color:var(--good-ink);font-weight:600;font-size:12px;white-space:nowrap}
    .list>.row+.row{border-top:1px solid var(--line)}
    .muted{color:var(--dim)}
    .small{font-size:12px;line-height:16px}
    .note{color:var(--dim);font-size:12px;line-height:16px;margin:8px 4px 0}
    .note.in{margin:0;padding:10px 12px;border-top:1px solid var(--line)}
    .note.bad{color:var(--bad)}
    .between{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
    .between>h2{margin-bottom:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .between+.card{margin-top:8px}
    .btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:var(--tap);padding:0 14px;border-radius:2rem;border:1px solid transparent;
      background:var(--ctl);color:#f1f1f1;font-weight:500;white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis;transition:background .09s,border-color .09s;flex:none}
    .btn:hover{background:var(--ctl-h)}
    .btn.primary{background:var(--good);color:#f8f8f8}
    .btn.primary:hover{background:var(--good-h)}
    .btn.danger{background:var(--accent);color:#fff}
    .btn.danger:hover{background:var(--accent-h)}
    .btn.quiet{background:transparent;border-color:rgba(248,248,248,.22)}
    .btn.quiet:hover{background:rgba(255,255,255,.08)}
    .btn:disabled{opacity:.33;cursor:default;pointer-events:none}
    .btn.on{background:rgba(121,148,61,.24);border-color:var(--good);color:#fff}
    .btn.small{height:28px;padding:0 10px;font-size:12px}
    .btn.grow{flex:1;min-width:0}
    .btn.link{background:transparent;border-color:transparent;height:auto;min-height:var(--tap);padding:4px 8px;justify-content:flex-start;text-align:left}
    .btn.link:hover{background:rgba(255,255,255,.06)}
    .btn b{font-weight:700;color:var(--good-ink)}
    .x{display:inline-flex;align-items:center;justify-content:center;width:var(--tap);height:var(--tap);flex:none;border-radius:50%;border:0;padding:0;
      background:transparent;color:rgba(255,255,255,.5);font-size:14px}
    .x:hover{background:rgba(255,255,255,.08);color:#fff}
    .x:disabled{opacity:.33;pointer-events:none}
    .hd .x,.tools .x{width:40px;height:40px}
    .field{height:var(--tap);padding:0 14px;border-radius:20px;border:1px solid var(--well);background:var(--well);color:var(--text);min-width:0;transition:border-color .12s,box-shadow .12s;outline:0}
    .field::placeholder{color:var(--faint)}
    .field:focus{border-color:rgba(255,255,255,.3);box-shadow:0 0 5px rgba(255,255,255,.25)}
    .field:disabled{opacity:.33}
    .field.grow{flex:1;min-width:0}
    .field.num{width:84px;flex:none;text-align:right;padding:0 12px}
    select.field{appearance:none;-webkit-appearance:none;padding-right:30px;cursor:pointer;text-overflow:ellipsis;
      background-image:linear-gradient(45deg,transparent 50%,rgba(248,248,248,.6) 50%),linear-gradient(135deg,rgba(248,248,248,.6) 50%,transparent 50%);
      background-position:calc(100% - 17px) 50%,calc(100% - 12px) 50%;background-size:5px 5px;background-repeat:no-repeat}
    select.field option{background:#2b2b2b;color:#f8f8f8}
    .seg{display:inline-flex;flex:none;max-width:100%;padding:2px;border-radius:2rem;background:var(--well)}
    .seg button{height:calc(var(--tap) - 4px);padding:0 12px;border:0;border-radius:2rem;background:transparent;color:var(--dim);font-weight:500;white-space:nowrap}
    .seg button:hover{color:#fff}
    .seg button.on{background:var(--ctl);color:#fff}
    .chip{display:inline-flex;align-items:center;gap:6px;height:var(--tap);padding:0 12px;border-radius:2rem;border:1px solid rgba(248,248,248,.22);
      background:transparent;color:var(--dim);font-weight:500;white-space:nowrap;flex:none}
    .chip:hover{color:#fff}
    .chip.on{background:var(--ctl);border-color:var(--ctl);color:#fff}
    .chip b{font-weight:600;color:var(--text)}
    .bar{height:6px;border-radius:3px;background:rgba(255,255,255,.1);overflow:hidden;flex:1;min-width:24px}
    .bar i{display:block;height:100%;background:var(--good);border-radius:3px}
    .pill{display:inline-block;flex:none;padding:1px 6px;border-radius:4px;font-size:11px;line-height:16px;font-weight:500;background:rgba(255,255,255,.1);color:var(--dim);white-space:nowrap;
      max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
    .pill.good{background:rgba(121,148,61,.25);color:var(--good-ink)}
    .pill.warn{background:rgba(254,182,1,.16);color:var(--gold)}
    .pill.bad{background:rgba(222,91,100,.18);color:var(--bad)}
    .empty{grid-column:1/-1;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;color:var(--dim);padding:40px 20px}
    .empty b{color:var(--text);font-size:14px;font-weight:600}
    .empty .btn{margin-top:8px}
    .spin{width:18px;height:18px;border-radius:50%;border:2px solid rgba(255,255,255,.18);border-top-color:#f8f8f8;animation:sce-spin .8s linear infinite;flex:none}
    @keyframes sce-spin{to{transform:rotate(360deg)}}
    .busy{display:flex;align-items:center;gap:10px;color:var(--dim)}

    /* ----- settings rows: the site's menu rows, a whole row is the target ----- */
    .opt{display:flex;gap:12px;align-items:center;min-height:44px;padding:8px 12px;min-width:0;width:100%;border:0;background:transparent;text-align:left}
    .opt+.opt,.opt+.note.in,.note.in+.opt{border-top:1px solid var(--line)}
    .opt.tap{cursor:pointer}
    .opt.tap:hover{background:rgba(255,255,255,.04)}
    .opt.wraps{flex-wrap:wrap}
    .opt .t{flex:1 1 150px;min-width:0}
    .opt .t div{font-weight:500;overflow-wrap:anywhere}
    .opt .t span{display:block;color:var(--dim);font-size:11px;line-height:14px;margin-top:1px;overflow-wrap:anywhere}
    .opt>.ic{color:var(--dim)}
    .opt.off{opacity:.45}
    .sw{position:relative;width:44px;height:24px;flex:none;border-radius:12px;border:0;background:var(--ctl);padding:0;transition:background .36s ease-in-out}
    .sw::after{content:"";position:absolute;top:4px;left:4px;width:16px;height:16px;border-radius:50%;background:#f8f8f8;transition:transform .36s ease-in-out}
    .sw::before{content:"";position:absolute;inset:-10px -4px}
    .sw[aria-checked="true"]{background:var(--good)}
    .sw[aria-checked="true"]::after{transform:translateX(20px)}
    .sw:disabled{opacity:.4;cursor:default}
    .crumb{display:flex;align-items:center;gap:4px;margin:-4px 0 -6px -4px}
    .crumb h1{margin:0;font-size:15px;line-height:20px;font-weight:700}
    .keys{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;padding:12px;align-items:center}
    .keys kbd{font:inherit;font-size:11px;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,.1);white-space:nowrap}
    .logrow{display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap;padding:6px 12px;font-size:12px;line-height:16px;border-top:1px solid var(--line)}
    .logrow span:first-child{color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 120px}
    .logrow span:last-child{color:var(--faint)}
    .perf.inpanel{padding:0;gap:0;overflow:visible;flex:none}

    /* ----- full views: under the site header on a desktop, the whole screen on a phone ----- */
    .full{position:fixed;top:var(--top);left:0;right:0;bottom:0;z-index:2147483602;background:var(--page);display:flex;flex-direction:column;overflow:hidden}
    .full>.body{padding:16px 12px 40px}
    .full>.body>*{width:100%;max-width:760px;margin-left:auto;margin-right:auto}
    .tools{flex:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-height:52px;padding:6px 8px 6px 16px;background:var(--bar)}
    .tools .sp{flex:1}
    .tools .search{flex:1 1 180px;max-width:320px}
    .filters{flex:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;align-items:center;padding:10px 12px;background:var(--bar);
      border-top:1px solid var(--line);max-height:50vh;overflow-y:auto;overscroll-behavior:contain}
    .filters>.field,.filters>.btn,.filters>.chip{width:100%}
    .filters.line{display:flex;flex-wrap:wrap}
    .filters.line>.field{width:auto;flex:1 1 150px;max-width:260px}
    .filters.line>.chip,.filters.line>.btn{width:auto}
    .agebar{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .status{flex:none;padding:6px 16px;color:var(--dim);font-size:12px;line-height:16px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
    .grid{flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;display:grid;gap:8px;padding:12px;align-content:start;
      grid-auto-rows:max-content;grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}
    .tile{position:relative;display:block;border-radius:8px;overflow:hidden;background:var(--raise);color:inherit;text-decoration:none;padding:0;text-align:left;min-width:0}
    .tile:hover{box-shadow:0 0 0 2px var(--accent-line)}
    .root.blur .tile img,.root.blur .gt img,.root.blur .gt video,.root.blur .stage img,.root.blur .stage video{filter:blur(22px)}
    .root.blur.peek .tile:hover img,.root.blur.peek .gt:hover img,.root.blur.peek .gt:hover video,.root.blur.peek .stage img:hover,.root.blur.peek .stage video:hover{filter:none}
    .tile .shot{position:relative;display:block;width:100%;aspect-ratio:4/3;background:#111;overflow:hidden}
    .tile .shot img,.tile .shot video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#111}
    .tile .shot video{opacity:0;transition:opacity .25s}
    .tile.live .shot video{opacity:1}
    .tile.live::before{content:"LIVE";position:absolute;right:6px;top:6px;z-index:2;padding:1px 5px;border-radius:4px;
      font-size:10px;line-height:14px;font-weight:700;background:var(--accent-line);color:#fff;letter-spacing:.04em}
    .tile .cap{padding:6px 8px 8px}
    .tile .name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tile .meta{color:var(--dim);font-size:11px;line-height:14px;display:flex;justify-content:space-between;gap:6px;min-width:0}
    .tile .meta span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .tile .meta.hit{color:var(--gold)}
    .tile .tags{position:absolute;top:6px;left:6px;right:44px;display:flex;gap:4px;flex-wrap:wrap}
    .tag{padding:1px 5px;border-radius:4px;font-size:10px;line-height:14px;font-weight:700;background:rgba(0,0,0,.7);color:#fff;letter-spacing:.02em}
    .tag.new{background:var(--gold);color:#583b0b}
    .tag.fav{background:var(--accent-line)}
    .tag.off{background:#5b5b5b}
    .tag.recing{background:var(--accent-line);color:#fff;animation:sce-rec-glow 1.4s ease-in-out infinite}
    .tag.recadded{background:#3e3f42;color:#d9dce3;box-shadow:inset 0 0 0 1px #6c6c6c}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(194,41,52,.6)}50%{box-shadow:0 0 0 4px rgba(194,41,52,0)}}

    /* ----- gallery ----- */
    /* the filter bar: kinds with their counts, then who / order / grouping */
    .galf{flex:none;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 12px;background:var(--bar);border-top:1px solid var(--line)}
    .galf .kinds{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
    .galf .more{display:contents}
    .galf .morebtn{display:none}
    .galf select.field{flex:0 1 168px}
    .galf input.field{flex:1 1 150px;max-width:240px}
    /* the grid: rows that fill the width, every tile in its own proportions.
       Only the rows near the screen exist; the canvas keeps the full height. */
    .gal{flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;position:relative}
    .gal-canvas{position:relative;width:100%;overflow:hidden}
    .gal-row{position:absolute;display:flex}
    .gal-day{position:absolute;left:0;right:0;display:flex;gap:10px;align-items:baseline;padding:16px 16px 0;
      font-size:12px;font-weight:600;color:var(--dim);white-space:nowrap;overflow:hidden}
    .gal-day b{color:var(--text);font-size:14px;overflow:hidden;text-overflow:ellipsis;min-width:0}
    .gal-foot{position:absolute;left:0;right:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;
      padding:0 16px;color:var(--dim);font-size:12px;line-height:16px;text-align:center}
    .gal>.empty{position:absolute;left:0;right:0;top:0}
    .gt{position:relative;display:block;border:0;padding:0;border-radius:6px;overflow:hidden;background:var(--raise);
      color:inherit;text-align:left;cursor:pointer;height:100%;min-width:0}
    .gt img,.gt video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
    .gt img{opacity:0;transition:opacity .18s}
    .gt img.in{opacity:1}
    .gt.locked img{filter:blur(12px) brightness(.55);transform:scale(1.2)}
    .gt::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none}
    .gt:hover::after,.gt:focus-visible::after{box-shadow:inset 0 0 0 2px var(--accent-line)}
    .gt:focus-visible{outline:0}
    /* nothing to show: say so, never leave a black hole in the grid */
    .ph{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:10px;text-align:center;
      background:repeating-linear-gradient(135deg,#333,#333 10px,#3e3f42 10px,#3e3f42 20px);
      color:var(--dim);font-size:12px;font-weight:600;overflow:hidden}
    .ph span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
    .gt video{opacity:0;transition:opacity .2s}
    .gt.playing video{opacity:1}
    .gt .top{position:absolute;top:5px;left:5px;right:5px;display:flex;justify-content:space-between;gap:4px;pointer-events:none;overflow:hidden}
    .gt .top .tag{display:inline-flex;align-items:center;gap:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .gt .top .tag .ic{width:10px;height:10px}
    .gt .top .tag.paid{color:var(--gold)}
    .gt .bot{position:absolute;left:0;right:0;bottom:0;padding:22px 7px 6px;display:flex;justify-content:space-between;align-items:end;gap:8px;
      font-size:11px;line-height:14px;background:linear-gradient(transparent,rgba(0,0,0,.8));pointer-events:none}
    .gt .ttl{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .gt .tm{color:#d1d1d1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:none;max-width:100%}
    .gt .lock{position:absolute;inset:0;display:flex;flex-direction:column;gap:4px;align-items:center;justify-content:center;pointer-events:none;
      font-size:11px;line-height:14px;font-weight:600;color:#fff;text-align:center;padding:4px;overflow:hidden}
    .gt .lock i{display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:rgba(0,0,0,.55);flex:none}
    .gt .lock b{color:var(--gold);font-weight:700;white-space:nowrap}
    .size{display:flex;align-items:center;gap:8px;color:var(--dim);font-size:12px;flex:none}
    .size input{width:110px}

    /* ----- viewer ----- */
    /* the whole screen: bar, picture, filmstrip. --fade follows a pull-down-to-close */
    .lb{position:fixed;inset:0;z-index:2147483603;background:rgba(0,0,0,var(--fade,1));display:flex;flex-direction:column;overflow:hidden;
      overscroll-behavior:contain;outline:0;user-select:none;-webkit-user-select:none}
    .lb .tools{flex-wrap:nowrap;gap:4px;z-index:3}
    .lb .tools .who{flex:1;min-width:0;display:flex;flex-direction:column;margin-right:4px}
    .lb .tools h1{font-size:15px;line-height:20px}
    .lb .tools .small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lb-acts{display:flex;flex:none;align-items:center}
    .ib{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;flex:none;border-radius:50%;border:0;padding:0;
      background:transparent;color:rgba(255,255,255,.75)}
    .ib:hover{background:rgba(255,255,255,.1);color:#fff}
    .ib.on{background:rgba(121,148,61,.3);color:#fff}
    .ib:disabled{opacity:.33;pointer-events:none}
    .ib .ic{width:18px;height:18px}
    .ib .spin{width:16px;height:16px}
    .lb-mid{flex:1;min-height:0;display:flex;position:relative}
    .stage{flex:1;min-width:0;min-height:0;position:relative;overflow:hidden;touch-action:none}
    .slide{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;will-change:transform}
    .slide.snap{transition:transform .2s ease-out}
    .stage .pic{width:100%;height:100%;object-fit:contain;display:block;cursor:zoom-in;-webkit-user-drag:none;transform-origin:50% 50%}
    .stage .pic.zoomed{cursor:grab}
    .stage .pic.ease{transition:transform .2s ease-out}
    .stage video{max-width:100%;max-height:100%;width:100%;height:100%;object-fit:contain;display:block;background:#000;outline:0}
    .stage .back{position:absolute;inset:-40px;width:calc(100% + 80px);height:calc(100% + 80px);object-fit:cover;filter:blur(28px) brightness(.38);pointer-events:none}
    .lockcard{position:relative;display:flex;flex-direction:column;align-items:center;gap:8px;max-width:340px;margin:16px;padding:24px 20px;border-radius:16px;
      background:rgba(33,33,33,.92);text-align:center;color:var(--dim);box-shadow:0 4px 24px rgba(0,0,0,.5)}
    .lockcard>i{display:flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:50%;background:rgba(254,182,1,.16);color:var(--gold)}
    .lockcard>i .ic{width:24px;height:24px}
    .lockcard b{color:var(--text);font-size:16px;line-height:22px}
    .lockcard .gold{color:var(--gold);font-weight:700;font-size:15px}
    .lockcard .acts{justify-content:center;margin-top:6px}
    .lb-flag{position:absolute;top:10px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;max-width:calc(100% - 24px);
      padding:4px 12px;border-radius:2rem;background:rgba(0,0,0,.7);color:var(--gold);font-size:12px;line-height:16px;font-weight:600;pointer-events:none}
    .lb-flag span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lb-flag .ic{width:12px;height:12px}
    .lb-spin{position:absolute;right:14px;top:14px;display:flex;padding:7px;border-radius:50%;background:rgba(0,0,0,.6);pointer-events:none}
    .lb-note{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px;
      width:max-content;max-width:calc(100% - 24px);padding:8px 8px 8px 16px;border-radius:12px;background:rgba(26,26,26,.95);
      border-left:3px solid var(--bad);box-shadow:0 2px 8px rgba(0,0,0,.5);z-index:2}
    .nav{position:absolute;top:50%;transform:translateY(-50%);width:44px;height:64px;border-radius:8px;border:0;
      background:rgba(62,63,66,.8);color:#fff;display:flex;align-items:center;justify-content:center;padding:0;z-index:1}
    .nav:hover{background:var(--ctl)}
    .nav.prev{left:8px}.nav.next{right:8px}
    .nav:disabled{opacity:.25;pointer-events:none}
    .lb .side{flex:none;width:300px;padding:8px 16px 20px;background:#212121;border-left:1px solid var(--line);overflow-x:hidden;overflow-y:auto;
      overscroll-behavior:contain;display:none;user-select:text;-webkit-user-select:text}
    .lb.info .side{display:block}
    .kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)}
    .kv span:first-child{color:var(--dim);flex:none}
    .kv span:last-child{text-align:right;overflow-wrap:anywhere;min-width:0}
    .strip{flex:none;position:relative;display:flex;gap:4px;padding:8px 12px;overflow-x:auto;overflow-y:hidden;background:#212121;
      scrollbar-width:none;overscroll-behavior:contain;z-index:3}
    .strip::-webkit-scrollbar{display:none}
    .strip button{position:relative;flex:none;width:46px;height:60px;border-radius:6px;border:2px solid transparent;padding:0;overflow:hidden;
      background:var(--raise);opacity:.5;color:#fff}
    .strip button img{width:100%;height:100%;object-fit:cover;display:block}
    .strip button.locked img{filter:blur(4px) brightness(.6)}
    .strip button .ic{position:absolute;left:50%;top:50%;width:14px;height:14px;margin:-7px 0 0 -7px;filter:drop-shadow(0 0 2px #000)}
    .strip button.cur{border-color:#f8f8f8;opacity:1}
    .strip button:hover{opacity:1}
    /* a tap on a phone clears the screen down to the picture */
    .lb.bare .tools,.lb.bare .strip,.lb.bare .nav,.lb.bare .side{display:none}

    /* ----- VR ----- */
    .vrfull{background:#000}
    .vrfull .vrstage{flex:1;min-height:0;position:relative;background:#000}
    .vrstage .vrvid,.vrstage .vrcanvas{position:absolute;inset:0;width:100%;height:100%;display:block}
    .vrstage .vrvid{object-fit:contain;background:#000}
    .vrstage .vrcanvas{cursor:grab;touch-action:none}
    .vrstage .vrcanvas:active{cursor:grabbing}

    /* ----- messages: never in the way of a control, a tap sends one away ----- */
    .toasts{position:fixed;left:50%;top:calc(var(--top) + 8px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:2147483604;
      display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none;width:max-content;max-width:calc(100vw - 24px)}
    .toast{pointer-events:auto;cursor:pointer;background:#1a1a1a;color:#f8f8f8;border-radius:8px;padding:10px 14px;border-left:3px solid var(--ctl);
      box-shadow:0 2px 8px rgba(0,0,0,.5);max-width:100%;overflow-wrap:anywhere}
    .toast.good{border-left-color:var(--good)}.toast.bad{border-left-color:var(--bad)}
    /* phones: at the bottom, clear of the site's header, logo and bell, and
       above its bottom bar / chat input. On any touch or narrow screen a
       message takes no taps at all — what is under it stays pressable — and
       goes away by itself. */
    @media (max-width:479px){.toasts{top:auto;bottom:calc(72px + env(safe-area-inset-bottom,0px));
      max-width:calc(100vw - 24px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px))}}
    @media (max-width:1023px),(pointer:coarse){.toast{pointer-events:none;cursor:default}}

    @media (max-width:768px){
      .root{--tap:40px;font-size:14px;line-height:20px}
      .sheet,.sheet.left,.sheet.right{top:0;left:0;right:0;width:100%;border:0;box-shadow:none;
        padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
      .full{top:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
      .lb{padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)}
      .field{font-size:16px}
      .btn.small{height:var(--tap);padding:0 14px;font-size:13px}
      .tabs button{height:56px}
      .row{min-height:44px}
      .opt{min-height:52px}
      .opt .t span{font-size:12px;line-height:16px}
      h2{font-size:13px}
      .seg button{height:var(--tap)}
      .tools{padding:6px 6px 6px 12px}
      .tools .search{order:9;flex:1 1 100%;max-width:none}
      .full>.tools h1{flex:1 1 calc(100% - 60px)}
      .full>.tools .x{order:1}
      .full>.tools .search{order:2}
      .full>.tools .sp{display:none}
      .full>.tools>*{order:3}
      .full>.tools>h1{order:0}
      .filters{grid-template-columns:repeat(2,minmax(0,1fr))}
      .filters.line>.field{flex:1 1 100%;max-width:none}
      .grid{grid-template-columns:repeat(auto-fill,minmax(140px,1fr))}
      .nav{background:rgba(0,0,0,.45);width:40px;height:56px}
      .nav.prev{left:4px}.nav.next{right:4px}
      .lb .side{position:absolute;left:0;right:0;bottom:0;width:auto;max-height:60%;padding:8px 16px 16px;border:0;border-radius:16px 16px 0 0;z-index:2;
        box-shadow:0 -4px 24px rgba(0,0,0,.6)}
      .lb .tools{padding:4px 2px 4px 12px;gap:0}
      .strip{padding:6px 8px}
      .galf{padding:8px}
      .galf .kinds{flex:1 1 0}
      .galf .morebtn{display:inline-flex}
      .galf .more{display:none;flex:1 1 100%;flex-wrap:wrap;gap:8px;align-items:center;min-width:0}
      .galf.open .more{display:flex}
      .galf select.field{flex:1 1 calc(50% - 4px)}
      .galf input.field{flex:1 1 100%;max-width:none}
      .gal-day{padding:14px 10px 0}
      .row.rwrap>.acts.fit{flex:1 1 100%}
      .size input{width:96px}
    }
    /* fingers swipe: no arrows on a phone, where they would sit under a pinch */
    @media (max-width:768px) and (pointer:coarse){.nav{display:none}}
    @media (max-width:400px){
      .stats.four{grid-template-columns:repeat(3,minmax(0,1fr))}
      .stat{padding:8px 10px}
      .stat .v{font-size:16px}
    }
    @media (prefers-reduced-motion:reduce){.sw,.sw::after,.gt video,.gt img,.slide.snap,.stage .pic.ease,.tile .shot video{transition:none}.spin{animation-duration:2s}}
  `;

  // ---------- state ----------
  const ui = {
    open: false,
    tab: 'tokens',
    page: null, // the Settings page that is open, null for the list of them
    view: null, // null | 'finder' | 'gallery' | 'performer' | 'purge' | 'vr'
    // filter: all | photo | video | locked · sort: new | old · group: none | day | month | person
    // from: any | them | me · peer: null (the open conversation) | '*' | a saved person's id
    gallery: (() => {
      const g = { filter: 'all', dedupe: true, q: '', tile: 200, info: false, sort: 'new', group: 'none', from: 'any', peer: null, more: false };
      try {
        const p = JSON.parse(localStorage.getItem('sce:gallery') || '{}') || {};
        if (/^(all|photo|video|trailer|locked)$/.test(p.filter)) g.filter = p.filter;
        if (typeof p.dedupe === 'boolean') g.dedupe = p.dedupe;
        if (p.tile >= 110 && p.tile <= 360) g.tile = Number(p.tile);
        if (p.sort === 'old') g.sort = 'old';
        if (/^(day|month|person)$/.test(p.group)) g.group = p.group; else if (p.byDay && !p.group) g.group = 'day';
        if (p.from === 'them' || p.from === 'me') g.from = p.from;
      } catch (e) {}
      return g;
    })(),
    finder: { q: '', newOnly: false, favOnly: false, hd: false, lovense: false, mobile: 'any',
      status: 'any', country: '', maxRate: 0, sort: 'viewers', limit: 240, offline: false, menuQ: '', showFilters: null },
  };

  let host, root, panelEl, viewEl, lbEl, toastsEl;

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
        // With the focus on one of our own buttons nothing below would ever hear
        // these, so the gallery's keys and the viewer's wheel are served here.
        if (type === 'keydown' && !e.altKey && (lbEl || ui.view === 'gallery')) onKey(e);
        else if (type === 'wheel' && lbEl) lbWheel(e);
        if (type !== 'keydown' || !(e.altKey && !e.ctrlKey && /^[sbxf]$/i.test(e.key))) e.stopImmediatePropagation();
      }, { capture: true, passive: type === 'wheel' || type === 'touchmove' });
    }
    toastsEl = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    root.append(toastsEl);
    shadow.append(root);
    document.documentElement.append(host);
    document.addEventListener('keydown', onKey, true);
    // the panel hangs under the site's header: follow it while something is open
    let placing = 0;
    const follow = () => { if (placing || !(ui.open || ui.view)) return; placing = requestAnimationFrame(() => { placing = 0; place(); }); };
    window.addEventListener('resize', follow, { passive: true });
    window.addEventListener('scroll', follow, { passive: true });
    place();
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
    } else if (lbEl && !e.ctrlKey && !e.metaKey && !e.altKey && lbKey(e)) {
      e.preventDefault(); e.stopPropagation();
    }
  }

  SCE.toast = (text, kind) => {
    if (!toastsEl) return null;
    place(); // under the site's header, wherever that is right now
    const t = h('div', { class: 'toast ' + (kind || ''), text, onclick: () => t.remove() });
    toastsEl.append(t);
    while (toastsEl.childElementCount > 3) toastsEl.firstElementChild.remove();
    setTimeout(() => t.remove(), kind === 'good' ? 9000 : 5000);
    return t;
  };

  // Where the site's header ends: the panel and the views start there, so the
  // header's own buttons (ours among them) stay in reach. Phones take the whole
  // screen instead (see the CSS).
  function place() {
    if (!root) return;
    let top = 0;
    try {
      const head = document.querySelector('.header-top, .header-top-without-adult, header');
      const r = head && head.getBoundingClientRect();
      if (r && r.height > 0 && r.bottom > 0 && r.bottom < window.innerHeight * 0.35) top = Math.round(r.bottom);
    } catch (e) {}
    root.style.setProperty('--top', top + 'px');
    root.classList.toggle('blur', !!SCE.settings.blur);
    root.classList.toggle('peek', !!SCE.settings.blurPeek);
  }

  // ---------- panel ----------
  function togglePanel(force) {
    const was = ui.open;
    ui.open = force == null ? !ui.open : force;
    renderPanel();
    if (was !== ui.open) SCE.emit('ui', { open: ui.open, view: ui.view });
  }

  const TABS = [['tokens', 'Tokens'], ['room', 'Room'], ['rec', 'Record'], ['giveaway', 'Giveaway'], ['media', 'Inbox'], ['settings', 'Settings']];

  // append that skips empty slots (DOM append would print "null")
  const put = (el, ...kids) => { for (const k of kids.flat(4)) if (k != null && k !== false) el.append(k); };
  const emptyState = (title, text, action) => h('div', { class: 'empty' }, title && h('b', { text: title }), text && h('span', { text }), action);
  const section = (title, ...kids) => h('div', { class: 'sec' }, title && h('h2', { text: title }), kids);

  // ----- Record tab (StreaMonitor) -----
  // Also drawn into the site's own chat column by inline.js (renderRecInto),
  // where performer.js' LIGHT_CSS styles the same class names.
  let recForm = { url: '', user: '', pass: '' };
  let recTarget = null;
  const recOpen = { adv: false, manual: '' };
  // streamon.js sets i.auth ('ok' | 'trying' | 'failed' | 'offline'); older
  // stored instances only have alive + token
  const recAuth = i => i.auth || (!i.alive ? 'offline' : i.token ? 'ok' : 'failed');
  const rerenderRec = () => {
    renderPanel();
    if (recTarget && recTarget.isConnected) { recTarget.textContent = ''; tabRec(recTarget); }
  };
  function tabRec(body) {
    const S = SCE.streamon;
    const cur = S.instances.find(i => i.base === S.active);
    const model = SCE.modelNames[SCE.currentModelId] || '';

    // current room actions
    if (model) {
      const e = S.entries(model);
      const sc = e.SC, vr = e.SCVR;
      const stateOf = m => !m ? 'not added' : S.describe(m);
      put(body,h('div', null, h('h2', { text: `This room · ${model}` }),
        h('div', { class: 'card list' },
          cur && recAuth(cur) === 'ok' ? [
            h('div', { class: 'row' }, h('span', { class: 'grow lbl', text: 'Normal stream' }),
              h('span', { class: 'pill ' + (sc && sc.recording ? 'good' : sc ? 'warn' : ''), text: stateOf(sc) }),
              sc ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SC') })
                 : h('button', { class: 'btn primary', text: 'Record', disabled: S.busy, onclick: () => S.register(model, 'SC') })),
            h('div', { class: 'row' }, h('span', { class: 'grow lbl', text: 'VR stream' }),
              h('span', { class: 'pill ' + (vr && vr.recording ? 'good' : vr ? 'warn' : ''), text: stateOf(vr) }),
              vr ? h('button', { class: 'btn', text: 'Remove', disabled: S.busy, onclick: () => S.remove(model, 'SCVR') })
                 : h('button', { class: 'btn primary', text: 'Record VR', disabled: S.busy, onclick: () => S.register(model, 'SCVR') })),
            h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Both at once' }),
              (sc && vr) ? h('button', { class: 'btn', text: 'Remove both', disabled: S.busy, onclick: () => S.remove(model, 'SC*') })
                         : h('button', { class: 'btn', text: 'Record both', disabled: S.busy, onclick: () => S.register(model, 'SC*') }))]
          : h('div', { class: 'row muted small', text: !cur ? 'No recorder selected yet. They are found and signed in to automatically.'
            : recAuth(cur) === 'trying' ? `Signing in to ${cur.name}…`
            : recAuth(cur) === 'pending' ? (cur.authError || `Approve this browser on ${cur.name}.`)
            : recAuth(cur) === 'offline' ? `${cur.name} is offline.`
            : `Could not sign in to ${cur.name}. See below.` }))));
    } else {
      put(body,h('div', { class: 'card muted small', text: 'Open a room to add or remove it on StreaMonitor.' }));
    }

    // instances: found and signed in to automatically (streamon.js autoConnect);
    // nothing to type here unless a sign-in failed
    const VIA = { token: 'saved session', extension: 'extension key', default: 'default login' };
    const pillOf = i => {
      const a = recAuth(i);
      if (a === 'ok') return h('span', { class: 'pill good', title: [i.authVia && `Signed in with the ${VIA[i.authVia] || i.authVia}`, i.update && `build ${i.update.build}`].filter(Boolean).join(' · '), text: 'connected' });
      if (a === 'trying') return h('span', { class: 'pill warn', text: 'signing in…' });
      if (a === 'pending') return h('span', { class: 'pill warn', title: i.authError || '', text: 'waiting for approval' });
      if (a === 'failed') return h('span', { class: 'pill bad', title: i.authError || '', text: 'sign-in failed' });
      return h('span', { class: 'pill', text: 'offline' });
    };
    const disclose = (open, label, onclick) => h('button', { class: 'btn link', type: 'button', 'aria-expanded': String(!!open), text: `${open ? '▾' : '▸'} ${label}`, onclick });
    const manual = i => {
      const open = recOpen.manual === i.base;
      return [
        h('div', { class: 'row small' }, h('span', { class: 'grow muted', style: 'white-space:normal', text: i.authError ? `Automatic sign-in failed: ${i.authError}` : 'Automatic sign-in failed.' })),
        h('div', { class: 'row' }, disclose(open, 'Sign in manually', () => { recOpen.manual = open ? '' : i.base; recForm.pass = ''; rerenderRec(); })),
        open ? h('form', { class: 'row rwrap', onsubmit: e => { e.preventDefault(); Promise.resolve(S.login(i.base, recForm.user || i.user || 'admin', recForm.pass)).then(ok => { if (ok) { recForm.pass = ''; recOpen.manual = ''; } }); } },
          h('input', { class: 'field grow', style: 'flex:1 1 120px', placeholder: 'username', value: recForm.user || i.user || 'admin', autocomplete: 'username', autocapitalize: 'off', 'aria-label': `Username for ${i.name}`, oninput: e => { recForm.user = e.target.value; } }),
          h('input', { class: 'field grow', style: 'flex:1 1 120px', type: 'password', placeholder: 'password', value: recForm.pass, autocomplete: 'current-password', 'aria-label': `Password for ${i.name}`, oninput: e => { recForm.pass = e.target.value; } }),
          h('button', { class: 'btn primary', type: 'submit', text: 'Sign in', disabled: S.busy })) : null];
    };
    put(body,h('div', null, h('div', { class: 'between' }, h('h2', { text: 'Recorders' }),
        h('button', { class: 'btn quiet small', text: S.scanning ? 'Scanning…' : 'Rescan', title: 'Look for recorders on the network again', disabled: S.scanning, onclick: () => S.scan() })),
      h('div', { class: 'card list' },
        S.instances.length ? S.instances.map(i => [h('div', { class: 'row rwrap' },
          h('label', { class: 'tick' }, h('input', { type: 'radio', name: 'sce-inst', checked: i.base === S.active, 'aria-label': `Use ${i.name}`, onchange: () => S.select(i.base) })),
          h('span', { class: 'grow stack' }, h('span', { text: i.name }),
            h('span', { class: 'sub', text: `${i.base}${i.info ? ` · ${i.info.totalModels} models, ${i.info.recordingModels} recording` : ''}` })),
          pillOf(i),
          h('span', { class: 'acts' },
            i.update && i.update.pending ? h('button', { class: 'btn primary small', text: 'Restart & update', title: `New build from ${i.update.modified}; running build ${i.update.build}`,
              onclick: () => S.applyUpdate(i.base) }) : null,
            h('button', { class: 'btn quiet small', text: 'Dashboard ↗', title: 'Open the StreaMonitor dashboard', onclick: () => S.openDashboard(i.base) }),
            h('button', { class: 'btn quiet small', text: 'Forget', 'aria-label': `Forget ${i.name}`, onclick: () => S.removeInstance(i.base) }))),
          recAuth(i) === 'failed' ? manual(i) : null,
          recAuth(i) === 'pending' ? h('div', { class: 'row small' }, h('span', { class: 'grow muted', style: 'white-space:normal', text: i.authError || 'Approve this browser on the StreaMonitor machine.' })) : null])
        : h('div', { class: 'row muted small', text: S.scanning ? 'Looking for recorders on your network…' : 'No recorder found yet. They are searched for and signed in to automatically.' }),
        h('div', { class: 'row' }, disclose(recOpen.adv, 'Advanced', () => { recOpen.adv = !recOpen.adv; rerenderRec(); })),
        recOpen.adv ? [
          h('div', { class: 'row' },
            h('input', { class: 'field grow', placeholder: 'http://192.168.1.20:5000', value: recForm.url, 'aria-label': 'Recorder address', inputMode: 'url', autocapitalize: 'off',
              oninput: e => { recForm.url = e.target.value; } }),
            h('button', { class: 'btn', text: 'Add', onclick: () => { if (S.addInstance(recForm.url)) recForm.url = ''; } })),
          h('div', { class: 'row' },
            h('input', { class: 'field grow', placeholder: 'Extra ranges to scan, e.g. 10.0.0', title: 'Common home ranges and localhost are scanned automatically', value: S.scanBases, 'aria-label': 'Extra ranges to scan',
              onchange: e => { S.scanBases = e.target.value; SCE.storage.set('streamon', { instances: S.instances, active: S.active, scanBases: S.scanBases }); } }))] : null)));

    // models on the instance: this site's (SC / SCVR) are managed here; other
    // sites' entries are only counted, the recorder's own dashboard handles them
    if (cur && recAuth(cur) === 'ok' && S.models) {
      const isSC = m => /^SC(VR)?$/i.test(String(m.siteSlug || m.site || ''));
      const list = S.models.filter(isSC).sort((a, b) => (b.recording - a.recording) || a.username.localeCompare(b.username));
      const others = S.models.filter(m => !isSC(m));
      const otherRec = others.filter(m => m.recording).length;
      put(body,h('div', null, h('h2', { text: `On ${cur.name} · ${list.length} Stripchat` }),
        h('div', { class: 'card list' }, list.slice(0, 60).map(m => h('div', { class: 'row' },
          h('span', { class: 'grow' }, h('a', { href: (SCE.site || '') + '/' + encodeURIComponent(m.username), target: SCE.site ? '_blank' : null, style: 'color:inherit', text: m.username }),
            h('span', { class: 'sub', text: `  ${m.siteSlug === 'SCVR' ? 'VR' : 'normal'}` })),
          h('span', { class: 'pill ' + (m.recording ? 'good' : m.running ? 'warn' : ''), text: S.describe(m) }),
          h('button', { class: 'x', type: 'button', text: '✕', title: 'Remove from the recorder', 'aria-label': `Remove ${m.username} (${m.siteSlug})`, disabled: S.busy,
            onclick: e => { e.preventDefault(); e.stopPropagation(); S.remove(m.username, m.siteSlug); } }))),
          !list.length ? h('div', { class: 'row small muted', text: 'No Stripchat models on this recorder yet.' }) : null),
        others.length ? h('div', { class: 'small muted', style: 'margin:8px 4px 0' },
          `${others.length} on other sites (${[...new Set(others.map(m => m.site || m.siteSlug))].join(', ')})${otherRec ? `, ${otherRec} recording` : ''}: manage them on the recorder's dashboard.`) : null));
    }
    if (S.note) put(body,h('div', { class: 'small muted', text: S.note }));

    // recordings on disk
    if (cur && recAuth(cur) === 'ok') recFiles(body, S, model);
  }

  const fmtBytes = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(0) + ' MB' : n >= 1e3 ? (n / 1e3).toFixed(0) + ' kB' : n + ' B';
  let recSel = new Set();
  function recFiles(body, S, model) {
    const F = S.files;
    if (F.supported === false) {
      put(body,h('div', null, h('h2', { text: 'Recordings' }),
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
      put(body,h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `${F.folder.name}` }), h('button', { class: 'btn quiet small', text: '← Folders', onclick: () => { recSel = new Set(); S.closeFolder(); } })),
        h('div', { class: 'card' },
          L && L.bot && L.bot.recording ? h('div', { class: 'small muted', style: 'margin-bottom:8px', text: 'Recording now: the newest file is protected.' }) : null,
          h('div', { class: 'acts', style: 'margin-bottom:8px' },
            h('button', { class: 'btn small', text: selected.length ? `Merge ${selected.length} selected` : `Merge all ${vids.length} videos`, disabled: (selected.length ? selected.length : vids.length) < 2,
              title: 'Joins the clips into one file with ffmpeg (stream copy, no re-encode)', onclick: () => S.merge(selected.length ? selected : null, false) }),
            h('button', { class: 'btn small', text: 'Merge + delete sources', disabled: (selected.length ? selected.length : vids.length) < 2,
              onclick: () => S.merge(selected.length ? selected : null, true) }),
            h('button', { class: 'btn small', text: selected.length ? `Delete ${selected.length}` : 'Delete…', disabled: !selected.length,
              onclick: () => { if (confirmDelete(selected)) S.deleteFiles(selected); } }),
            h('button', { class: 'btn small', text: 'Move to unprocessed', title: 'Move this folder to unprocessed', onclick: () => S.moveFolder(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn small', text: 'StripHelper', title: 'Remux, repair timestamps, merge into one file and make the thumbnail sheet (runs on the recorder PC)',
              onclick: () => S.process(F.folder.root, F.folder.name) }),
            h('button', { class: 'btn quiet small', text: selected.length === files.length ? 'Select none' : 'Select all', onclick: () => { recSel = selected.length === files.length ? new Set() : new Set(files.map(f => f.name)); rerenderRec(); } })),
          !L ? h('div', { class: 'muted small', text: 'Loading…' }) : L.error ? h('div', { class: 'muted small', text: `Could not list: ${L.error}` }) :
          !files.length ? h('div', { class: 'muted small', text: 'Empty folder.' }) :
          h('div', { class: 'list' }, files.map(f => h('label', { class: 'row', style: 'cursor:pointer' },
            h('input', { type: 'checkbox', checked: recSel.has(f.name), 'aria-label': `Select ${f.name}`, onchange: e => { if (e.target.checked) recSel.add(f.name); else recSel.delete(f.name); rerenderRec(); } }),
            h('span', { class: 'grow stack', title: f.name }, h('span', { text: f.name }),
              h('span', { class: 'sub', text: new Date(f.mtime).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) })),
            h('span', { class: 'num', text: fmtBytes(f.bytes) })))))));
      if (F.jobs.length) put(body,jobsCard(F));
      return;
    }

    // folder overview: this room first, then everything, grouped by root
    const mine = F.folders.filter(f => f.bot && model && f.bot.username.toLowerCase() === model.toLowerCase());
    const groups = new Map();
    for (const f of F.folders) { const k = `${f.kind} · ${f.root}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); }
    const folderRow = f => h('div', { class: 'row' },
      h('button', { class: 'btn link grow', title: 'Open this folder', onclick: () => { recSel = new Set(); S.openFolder(f.root, f.name); } },
        h('span', { class: 'stack' }, h('span', { text: f.name }), h('span', { class: 'sub', text: `${f.files} files · ${fmtBytes(f.bytes)}` }))),
      f.bot && f.bot.recording ? h('span', { class: 'pill good', text: 'recording' }) : null,
      f.kind === 'downloads' ? h('button', { class: 'btn quiet small', text: 'Move', title: 'Move this folder to unprocessed', onclick: () => S.moveFolder(f.root, f.name) })
        : h('button', { class: 'btn quiet small', text: 'StripHelper', title: 'Merge + repair + thumbnails for this folder', onclick: () => S.process(f.root, f.name) }));
    put(body,h('div', null,
      h('h2', { text: 'Recordings' }),
      h('div', { class: 'acts', style: 'margin-bottom:8px' },
        h('button', { class: 'btn quiet small', text: 'Refresh', onclick: () => S.loadFolders() }),
        h('button', { class: 'btn quiet small', text: 'Move all to unprocessed', title: 'Every finished folder in downloads/', onclick: () => S.moveAll() }),
        h('button', { class: 'btn quiet small', text: 'StripHelper all', title: 'Run StripHelper over every unprocessed folder: merge, repair, thumbnails', onclick: () => S.process() })),
      mine.length ? h('div', { class: 'card list' }, h('div', { class: 'small muted', style: 'padding-top:8px', text: 'This room' }), mine.map(folderRow)) : null,
      ...[...groups].map(([k, list]) => h('div', { class: 'card list' },
        h('div', { class: 'small muted', style: 'padding-top:8px;overflow-wrap:anywhere', text: `${k} · ${list.length} folders` }),
        list.slice(0, 40).map(folderRow),
        list.length > 40 ? h('div', { class: 'small muted', style: 'padding:8px 0', text: `${list.length - 40} more not shown` }) : null)),
      !F.folders.length ? h('div', { class: 'card small muted', text: 'No recording folders yet.' }) : null,
      F.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: F.note }) : null));
    if (F.jobs.length) put(body,jobsCard(F));
  }
  function jobsCard(F) {
    return h('div', null, h('h2', { text: 'Jobs on the recorder' }), h('div', { class: 'card list' }, F.jobs.slice(0, 8).map(j =>
      h('div', { class: 'row' },
        h('span', { class: 'grow stack' }, h('span', { text: j.kind === 'process' ? `StripHelper · ${j.folder}` : j.output }),
          h('span', { class: 'sub', text: j.kind === 'process' ? `${j.message || ''}` : `${j.folder} · ${j.inputs.length} files` })),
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
      put(body,emptyState('No room open', 'Open a room to see its goal, audience, tip menu and stream details here.'));
      return;
    }
    const name = SCE.modelNames[r.modelId] || `Model ${r.modelId}`;
    const sh = SCE.share(r.modelId);
    const facts = [];
    if (r.stream && r.stream.height) facts.push(`${r.stream.width}×${r.stream.height}${r.stream.fps ? ` at ${r.stream.fps} fps` : ''}${r.stream.mobile ? ', mobile' : ''}`);
    if (r.kingThreshold) facts.push(`King from ${fmt.amt(r.kingThreshold)}`);
    if (r.rates && r.rates.privateRate) facts.push(`Private ${fmt.amt(r.rates.privateRate)}/min${r.privates && r.privates.privateMinDuration ? ` (min ${r.privates.privateMinDuration} min)` : ''}`);
    if (r.rates && r.rates.spyRate) facts.push(`${r.privates && !r.privates.doSpy ? 'No spying' : `Spy ${fmt.amt(r.rates.spyRate)}/min`}`);
    if (r.privates && r.privates.ratingPrivate) facts.push(`privates rated ${r.privates.ratingPrivate.toFixed(1)}/5 by ${r.privates.ratingPrivateUsers}`);
    put(body,h('div', null,
      h('div', { class: 'between' }, h('h2', { text: name }),
        h('button', { class: 'btn quiet small', text: 'Performer page', title: 'Income, tip menu and rates for this model',
          onclick: () => SCE.ui.openPerformer(r.modelId, name) })),
      h('div', { class: 'card' },
        r.topic ? h('div', { style: 'margin-bottom:8px;overflow-wrap:anywhere', text: r.topic }) : null,
        facts.length ? h('div', { class: 'small muted', text: facts.join(' · ') }) : null,
        r.king && r.king.name ? h('div', { class: 'small muted', text: `King: ${r.king.name} with ${fmt.amt(r.king.amount)}` }) : null,
        !r.topic && !facts.length ? h('div', { class: 'busy small' }, h('span', { class: 'spin' }), 'Waiting for room details…') : null,
        h('div', { class: 'small muted', style: 'margin-top:8px', text: sh.studio ? `${sh.name || name} keeps ${sh.pct}% of the payout (studio).` : sh.tracked ? `${sh.name || name} is independent: keeps the whole payout.` : 'Not in your performer list (counted as independent).' }))));

    const g = r.goal;
    if (g && g.isEnabled !== false && g.goal > 0) {
      const done = Math.max(0, g.goal - (g.left || 0));
      put(body,h('div', null, h('h2', { text: 'Goal' }),
        h('div', { class: 'card' },
          g.description ? h('div', { style: 'margin-bottom:8px;overflow-wrap:anywhere', text: g.description }) : null,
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
      put(body,h('div', null, h('h2', { text: `Audience · ${total} watching` }),
        h('div', { class: 'card' },
          h('div', { class: 'stats four' }, cells.map(([l, v]) =>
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
              h('span', { class: 'grow stack' }, h('span', { text: v.username + (me ? ' (you)' : '') }),
                extra && h('span', { class: 'sub', text: extra })),
              tip && h('span', { class: 'sub', title: 'Tipped while you were counting', text: fmt.amt(tip.a) }),
              h('span', { class: 'pill ' + (v.status === 'Ultimate' ? 'warn' : v.status === 'Green' ? 'good' : ''), text: v.status }));
          })) : null,
          a.invisibles || a.guests ? h('div', { class: 'small muted', style: 'margin-top:8px',
            text: `${a.invisibles || 0} invisible and ${a.guests || 0} guest viewers are counted, but the site never sends who they are.` }) : null)));
    }

    if (r.tipMenu && r.tipMenu.length) {
      const items = r.tipMenu.slice().sort(menuSort === 'price' ? (x, y) => x.price - y.price : (x, y) => x.activity.localeCompare(y.activity));
      put(body,h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `Tip menu · ${items.length}` }),
          h('div', { class: 'seg' }, [['price', 'By price'], ['name', 'A to Z']].map(([v, t]) =>
            h('button', { class: menuSort === v ? 'on' : '', text: t, 'aria-pressed': String(menuSort === v), onclick: () => { menuSort = v; renderPanel(); } })))),
        h('div', { class: 'card list' }, items.map(it =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', title: it.activity, text: it.activity }),
            it.full > it.price ? h('span', { class: 'sub', style: 'text-decoration:line-through', text: fmt.amt(it.full) }) : null,
            h('span', { class: 'sub', text: fmt.alt(it.price) }),
            h('span', { class: 'num', text: fmt.amt(it.price) }),
            cutSpan(it.price, r.modelId))))));
    }

    put(body,h('div', null, h('h2', { text: 'Chat' }), h('div', { class: 'card flush' },
      navRow('Repeated messages', SCE.settings.spamFilter ? `Hidden${SCE.spamHidden ? ` · ${SCE.spamHidden} on this page` : ''}` : 'Shown', () => { ui.tab = 'settings'; ui.page = 'chat'; renderPanel(); }))));

    if (SCE.isKnight()) {
      const people = Object.values(r.chatters).sort((x, y) => y.at - x.at).slice(0, 30);
      put(body,h('div', null, h('h2', { text: 'Knight · recent chatters' }),
        people.length ? h('div', { class: 'card list' }, people.map(p => {
          const muted = !!r.muted[p.id];
          return h('div', { class: 'row' },
            h('span', { class: 'grow', text: p.username }),
            muted && h('span', { class: 'pill bad', text: 'Muted' }),
            h('button', { class: 'btn small', text: muted ? 'Unmute' : 'Mute', 'aria-label': `${muted ? 'Unmute' : 'Mute'} ${p.username}`,
              onclick: e => { e.currentTarget.disabled = true; (muted ? SCE.unmute : SCE.mute)(p.id); } }));
        })) : h('div', { class: 'card muted small', text: 'Nobody has written in the chat yet.' }),
        h('div', { class: 'note', text: 'Mute acts at once, with no confirmation.' })));
    }
  }

  // ---------- settings rows ----------
  // Every control carries data-k (the storage key it writes) so the row that was
  // just used keeps the keyboard focus across the re-render it causes.
  function optRow(title, desc, control, onRow, cls) {
    return h('div', { class: 'opt' + (onRow ? ' tap' : '') + (cls ? ' ' + cls : ''), onclick: onRow || null },
      h('div', { class: 't' }, h('div', { text: title }), desc && h('span', { text: desc })),
      control);
  }
  function option(key, title, desc) {
    const on = !!SCE.settings[key];
    return optRow(title, desc,
      h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': title, 'data-k': key }),
      () => SCE.setSetting(key, !on));
  }
  // one switch per item of a list setting (apps / extensions / kinds to hide)
  function listOption(key, id, title, sub, forcedOn) {
    const list = SCE.settings[key] || [];
    const on = forcedOn || list.includes(id);
    return optRow(title, sub,
      h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': /^Hide /.test(title) ? title : `Hide ${title}`, disabled: forcedOn, 'data-k': `${key}:${id}` }),
      forcedOn ? null : () => SCE.setSetting(key, on ? list.filter(x => x !== id) : list.concat(id)));
  }
  function numOption(key, title, desc, o) {
    return optRow(title, desc, h('input', { class: 'field num', type: 'number', inputMode: 'decimal', min: o.min, max: o.max, step: o.step, 'data-k': key,
      value: o.blankZero && !SCE.settings[key] ? '' : String(SCE.settings[key]), placeholder: o.placeholder, 'aria-label': o.label || title,
      onchange: e => { const v = Number(e.target.value); if (o.ok ? o.ok(v) : v >= 0) SCE.setSetting(key, v); else if (o.fallback != null) SCE.setSetting(key, o.fallback); } }));
  }
  function segOption(key, title, desc, choices) {
    return optRow(title, desc, h('div', { class: 'seg', role: 'group', 'aria-label': title }, choices.map(([v, t]) =>
      h('button', { type: 'button', class: SCE.settings[key] === v ? 'on' : '', text: t, 'aria-pressed': String(SCE.settings[key] === v), 'data-k': `${key}=${v}`,
        onclick: () => SCE.setSetting(key, v) }))), null, 'wraps');
  }
  function navRow(title, desc, onclick, k) {
    return h('button', { class: 'opt tap', type: 'button', 'data-k': k || null, onclick },
      h('div', { class: 't' }, h('div', { text: title }), desc && h('span', { text: desc })), icon('chev'));
  }
  const group = (title, ...rows) => h('div', { class: 'sec' }, title && h('h2', { text: title }), h('div', { class: 'card flush' }, rows));
  const note = text => h('div', { class: 'note in', text });

  function renderPanel() {
    if (!root) return;
    if (!ui.open) { if (panelEl) { panelEl.remove(); panelEl = null; } return; }
    const key = ui.tab + '/' + (ui.page || '');
    const oldBody = panelEl && panelEl.querySelector('.body');
    const scroll = oldBody && panelEl.dataset.key === key ? oldBody.scrollTop : 0;
    const active = host.shadowRoot.activeElement;
    const focusKey = panelEl && active && panelEl.contains(active) && active.getAttribute('data-k');
    const body = h('div', { class: 'body', role: 'tabpanel' });
    ({ tokens: tabTokens, room: tabRoom, rec: tabRec, giveaway: tabGiveaway, media: tabMedia, settings: tabSettings })[ui.tab](body);
    const won = SCE.lottery && SCE.lottery.won();
    const el = h('div', { class: 'sheet ' + (SCE.settings.dockSide === 'left' ? 'left' : 'right'), role: 'dialog', 'aria-label': 'SC Enhancer', 'data-key': key },
      h('div', { class: 'hd' },
        h('h1', { text: 'SC Enhancer' }),
        h('button', { class: 'btn small' + (SCE.settings.blur ? ' on' : ' quiet'), text: 'Blur', title: 'Blur all pictures and video (Alt+B)',
          'aria-pressed': String(!!SCE.settings.blur), onclick: () => SCE.privacy.toggle() }),
        closeBtn(() => togglePanel(false), 'Close SC Enhancer')),
      h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) =>
        h('button', {
          class: (ui.tab === id ? 'on' : '') + (id === 'giveaway' && won ? ' flag' : ''), role: 'tab', 'aria-selected': String(ui.tab === id), 'data-tab': id,
          title: id === 'giveaway' && won ? 'You won the giveaway' : label,
          onclick: () => { ui.tab = id; if (id === 'settings') ui.page = null; renderPanel(); },
        }, icon(id), h('span', { text: label })))),
      body);
    if (panelEl) panelEl.replaceWith(el); else root.append(el);
    panelEl = el;
    place();
    body.scrollTop = scroll;
    if (focusKey) {
      const f = [...el.querySelectorAll('[data-k]')].find(n => n.getAttribute('data-k') === focusKey);
      if (f) { try { f.focus({ preventScroll: true }); } catch (e) {} }
    }
  }

  // ----- Tokens tab -----
  function tabTokens(body) {
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    put(body,h('div', null,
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
      h('div', { class: 'between small muted', style: 'margin:8px 4px 0' },
        h('span', { text: SCE.settings.counter ? `Counting since ${new Date(c.since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Counting is switched off (Settings › Money).' }),
        h('button', { class: 'btn quiet small', text: 'Clear', title: 'Start the counter again from zero', onclick: () => { SCE.count.clear(); SCE.toast('Counter cleared'); } }))));

    if (spent > 0) {
      put(body,h('div', { class: 'card list' },
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Tips I sent' }), h('span', { class: 'num', text: fmt.amt(c.spentTips) })),
        c.spentShows > 0 && h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Private / spy shows (per minute)' }), h('span', { class: 'num', text: fmt.amt(c.spentShows) })),
        h('div', { class: 'row' }, h('span', { class: 'grow', text: 'Other spending (media, …)' }), h('span', { class: 'num', text: fmt.amt(c.spentOther) }))));
    }

    // current room first, then the rest by total
    const cur = SCE.currentModelId && c.models[SCE.currentModelId];
    if (cur) put(body,roomCard(SCE.currentModelId, cur, true));
    const others = Object.entries(c.models)
      .filter(([id, m]) => id !== String(SCE.currentModelId) && m.room > 0)
      .sort((a, b) => (b[1].mine - a[1].mine) || (b[1].room - a[1].room));
    if (others.length) {
      put(body,h('div', null, h('h2', { text: 'Other rooms' }),
        h('div', { class: 'card list' }, others.slice(0, 25).map(([id, m]) =>
          h('div', { class: 'row' },
            h('button', { class: 'btn link grow', title: 'Performer page', onclick: () => SCE.ui.openPerformer(id, m.name) }, h('span', { class: 'grow', style: 'overflow:hidden;text-overflow:ellipsis', text: m.name || `Model ${id}` })),
            m.mine > 0 && h('span', { class: 'sub', text: `me ${fmt.amt(m.mine)}` }),
            h('span', { class: 'num', text: fmt.amt(m.room) }))))));
    }

    if (c.log.length) {
      const label = { tip: 'Tip sent', other: 'Other spending', added: 'Added', show: 'Show minute', showStart: 'Show started', showEnd: 'Show ended', awayStart: 'She went private', awayEnd: 'Her private ended (est.)' };
      put(body,h('div', null, h('h2', { text: 'Recent' }),
        h('div', { class: 'card list' }, c.log.slice(0, 12).map(e =>
          h('div', { class: 'row' },
            h('span', { class: 'grow stack' },
              h('span', null, label[e.kind] || e.kind,
                e.modelId ? ` · ${(c.models[e.modelId] && c.models[e.modelId].name) || SCE.modelNames[e.modelId] || e.modelId}` : ''),
              h('span', { class: 'sub', text: (e.showType ? fmt.showName(e.showType) + (e.sec ? ` · ${fmt.clock(e.sec)}` : '') + ' · ' : '') + timeAgo(e.t) })),
            h('span', { class: 'num', text: /Start$/.test(e.kind) ? '' : e.kind === 'awayEnd' ? '~' + fmt.amt(e.amount) : (e.kind === 'added' ? '+' : '−') + fmt.amt(e.amount) }))))));
    } else if (!cur && !others.length) {
      put(body,emptyState('Nothing counted yet', 'Open a room and tips add up here. The numbers stay after a reload.'));
    }
  }

  // "→ $1.10" after an amount when the performer's cut is known
  function cutSpan(n, modelId) {
    const c = SCE.settings.showShares && fmt.cut(n, modelId);
    return c ? h('span', { class: 'cut', title: `What she keeps (${SCE.share(modelId).pct}%)`, text: '→ ' + c }) : null;
  }

  // Two-step reset of one model's earnings (tips, tippers, shows, estimates).
  function resetModelBtn(id, name) {
    let armed = 0;
    const b = h('button', { class: 'btn quiet small', text: 'Reset', title: `Start ${name || 'her'} numbers again from zero`, onclick: () => {
      if (!armed) {
        b.textContent = 'Sure? Reset';
        armed = setTimeout(() => { armed = 0; b.textContent = 'Reset'; }, 3000);
        return;
      }
      clearTimeout(armed); armed = 0;
      SCE.count.resetModel(id);
      SCE.toast(`${name || 'Her'} numbers reset`);
    } });
    return b;
  }

  function roomCard(id, m, current) {
    const top = Object.values(m.tippers).sort((a, b) => b.a - a.a).slice(0, 5);
    const max = top.length ? top[0].a : 1;
    const sh0 = SCE.share(id), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    const cell = (l, v, cls) => h('div', null, h('div', { class: 'small muted', text: l }), h('div', { class: 'num' + (cls ? ' ' + cls : ''), text: v }));
    return h('div', null,
      h('div', { class: 'between' },
        h('h2', { text: current ? `This room · ${m.name || id}` : (m.name || id) }),
        h('span', { style: 'display:flex;gap:6px;flex:0 0 auto;align-items:center' },
          resetModelBtn(id, m.name),
          h('button', { class: 'btn quiet small', text: 'Performer page', onclick: () => SCE.ui.openPerformer(id, m.name) }))),
      h('div', { class: 'card' },
        h('div', { class: 'stats' },
          cell('Room tips', fmt.amt(m.room)), cell('Tips', String(m.count)), cell('From me', fmt.amt(m.mine))),
        (m.showSec || m.showTokens || (SCE.counter.show && String(SCE.counter.show.modelId) === String(id))) ? (() => {
          const live = SCE.counter.show && String(SCE.counter.show.modelId) === String(id) ? SCE.counter.show : null;
          const sec = (m.showSec || 0) + (live ? SCE.showElapsed() : 0);
          const tokens = (m.showTokens || 0) + (live && !live.tokens ? SCE.showCost().tokens : 0);
          return h('div', { class: 'stats in' },
            cell(live ? `${fmt.showName(live.type)} · running` : 'Shows with me', fmt.clock(sec)),
            cell('Per minute', live && live.rate ? fmt.amt(live.rate) : (m.shows || []).length && m.shows[m.shows.length - 1].rate ? fmt.amt(m.shows[m.shows.length - 1].rate) : '–'),
            cell('Paid', (live && !live.tokens && tokens ? '~' : '') + fmt.amt(tokens)));
        })() : null,
        (m.awaySec || SCE.away(id)) ? (() => {
          const a = SCE.away(id);
          const sec = (m.awaySec || 0) + (a ? a.sec : 0), est = (m.awayEst || 0) + (m.awaySpyEst || 0) + (a ? a.est + a.spyEst : 0);
          return h('div', { class: 'stats in' },
            cell(a ? `${fmt.showName(a.type)} with someone · running` : 'Privates with others', fmt.clock(sec)),
            cell('Shows', String((m.privates || []).length + (a ? 1 : 0))),
            cell('She earned (est.)', '~' + fmt.amt(est)));
        })() : null,
        sh ? h('div', { class: 'stats in' },
          cell('Site pays out', fmt.dollars(m.room)),
          cell(`${(sh.name || 'She').split(/\s/)[0]} keeps (${sh.pct}%)`, fmt.cut(m.room, id), 'cut'),
          cell('Of your tips', fmt.cut(m.mine, id), 'cut')) : null,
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
    const cell = (l, v, s) => h('div', { class: 'stat' }, h('div', { class: 'l', text: l }), h('div', { class: 'v', text: v }), h('div', { class: 's', text: s || ' ' }));
    put(body,h('div', null, h('h2', { text: 'Bulk messages' }),
      IN.at ? h('div', { class: 'stats', style: 'margin-bottom:8px' },
        cell('Bulk', String(mass.length), unreadMass.length ? `${unreadMass.length} unread` : ''),
        cell('Real talk', String(IN.items.length - mass.length), unreadReal.length ? `${unreadReal.length} unread` : ''),
        cell('Marked read', String(IN.cleared))) : null,
      h('div', { class: 'card flush' },
        option('hideMassMessages', 'Hide them from the inbox', 'Off the conversation list and the unread badge.'),
        SCE.settings.hideMassMessages && option('hideMassOnlyTalk', 'Keep anyone you have talked with', 'Only conversations that hold nothing but adverts are hidden.'),
        option('hideMassInThread', 'Hide them inside conversations', 'Adverts between your real lines go. They stay in the gallery.'),
        option('markMassRead', 'Mark them read for me', 'On page load and every five minutes. Real messages are never touched.'),
        note('Models send the same line to everyone at once. The site marks those, so they can be kept apart from messages written to you.')),
      h('div', { class: 'acts', style: 'margin-top:8px' },
        h('button', { class: 'btn primary', text: IN.busy ? 'Working…' : 'Mark bulk read', disabled: !!IN.busy,
          onclick: () => SCE.inbox.clearMass(true) }),
        h('button', { class: 'btn quiet', text: 'Check inbox', disabled: !!IN.busy, onclick: () => SCE.inbox.rescan() }),
        h('button', { class: 'btn quiet', text: 'Sort the bulk ones', title: 'Read each bulk conversation once to see whether it holds any real talk',
          disabled: !!IN.busy, onclick: () => SCE.inbox.classify(200) }),
        h('button', { class: 'btn quiet', text: 'Remove conversations…', onclick: () => setView('purge') })),
      IN.note ? h('div', { class: 'note', text: IN.note }) : null));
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
    const note = h('div', { class: 'status', text: vrState.note });
    const modeBtn = (m, label) => h('button', { class: 'btn' + (vrState.mode === m ? ' on' : ''), text: label, 'data-mode': m,
      onclick: () => { vrState.mode = m; renderVr(); } });
    viewEl = h('div', { class: 'full vrfull', role: 'dialog', 'aria-label': 'VR stream' },
      h('div', { class: 'tools' }, h('h1', { text: who ? `${who} · VR` : 'VR stream' }),
        h('span', { class: 'sp' }),
        modeBtn('look', 'Look around'), modeBtn('flat', 'Flat'),
        h('button', { class: 'btn quiet', text: 'Recentre', onclick: () => { vrState.yaw = 0; vrState.pitch = 0; } }),
        closeBtn(() => setView(null), 'Close the VR view')),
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
      if (ui.view !== 'vr' || !vrVideo) return;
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
    for (const b of viewEl.querySelectorAll('.tools .btn[data-mode]')) {
      const on = vrState.mode === b.getAttribute('data-mode');
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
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
        closeBtn(() => setView(null))),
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
    const scroll = purgeEl.scrollTop;
    purgeEl.textContent = '';
    put(purgeEl,
      h('div', { class: 'card' },
        h('div', { text: 'Switch on what to keep. Everything left off is removed from your inbox on the site, and that cannot be undone.' }),
        h('div', { class: 'small muted', style: 'margin-top:6px', text: `${items.length} conversation${items.length === 1 ? '' : 's'} loaded${IN.items.length >= 200 ? ' (the newest 200)' : ''}. Bulk conversations that were sorted show what they hold; the rest show their last message.` }),
        h('div', { class: 'acts', style: 'margin-top:10px' },
          h('button', { class: 'btn quiet small', text: 'Keep everything', onclick: () => setAll(() => true) }),
          h('button', { class: 'btn quiet small', text: 'Keep only real talk', onclick: () => setAll(i => SCE.inbox.verdict(i.peerId) !== 'ads' && !i.mass) }),
          h('button', { class: 'btn quiet small', text: 'Keep nothing', onclick: () => setAll(() => false) }),
          h('button', { class: 'btn quiet small', text: 'Keep only the ones still around',
            title: 'Switches off everyone whose account is gone or who has not been on in a year',
            onclick: () => setAll(i => { const s = SCE.inbox.statusOf(i.peerId); const n = SCE.inbox.nameOf(i.peerId);
              if (n === '(account gone)') return false;
              if (s && s.at && (Date.now() / 1000 - s.at) > 365 * 86400) return false;
              return true; }) }),
          h('button', { class: 'btn quiet small', text: 'Load more names', disabled: !!IN.busy, onclick: () => SCE.inbox.loadNames() }))),
      !items.length ? h('div', { class: 'card' }, IN.busy
        ? h('div', { class: 'busy' }, h('span', { class: 'spin' }), 'Reading your inbox…')
        : emptyState('No conversations', 'Your inbox is empty, or the site did not answer. Close this and try Check inbox.')) : null,
      items.length ? h('div', { class: 'card list' }, items.map(i => {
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
        const flip = () => { if (keep) purgeKeep.delete(i.peerId); else purgeKeep.add(i.peerId); purgeArmed = false; renderPurge(); };
        return h('div', { class: 'row rwrap', style: 'cursor:pointer', onclick: e => { if (!e.target.closest('a')) flip(); } },
          h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(keep), 'aria-label': `Keep ${name || 'this conversation'}` }),
          h('span', { class: 'grow stack', style: 'flex:1 1 140px' },
            name && !gone
              ? h('span', { text: name })
              : h('span', { class: gone ? 'muted' : '', text: gone ? 'account gone' : '…' }),
            h('span', { class: 'sub', text: (i.body || '').slice(0, 60) })),
          h('span', { class: 'acts fit' },
            name && !gone ? h('a', { class: 'btn quiet small', href: (SCE.site || '') + '/' + encodeURIComponent(name), target: '_blank', rel: 'noopener', title: `Open ${name}'s room`, 'aria-label': `Open ${name}'s room`, text: 'Room ↗' }) : null,
            i.unread ? h('span', { class: 'pill warn', text: 'unread' }) : null,
            life ? h('span', { class: 'pill' + life.cls, text: life.text }) : null,
            h('span', { class: 'pill' + (v === 'ads' ? '' : v === 'talk' ? ' good' : ''), text: v === 'ads' ? 'adverts only' : v === 'talk' ? 'has talk' : i.mass ? 'bulk' : 'talk' })));
      })) : null,
      h('div', { class: 'card' },
        going.length
          ? h('div', null,
              h('div', { class: purgeArmed ? '' : 'muted', text: purgeArmed
                ? `This removes ${going.length} conversation${going.length === 1 ? '' : 's'} from your inbox on the site. It cannot be undone.`
                : `${going.length} conversation${going.length === 1 ? '' : 's'} would be removed.` }),
              h('div', { class: 'acts', style: 'margin-top:10px' },
                h('button', { class: 'btn ' + (purgeArmed ? 'danger' : ''), disabled: !!IN.busy,
                  text: IN.busy ? 'Working…' : purgeArmed ? `Yes, remove ${going.length}` : `Remove ${going.length}…`,
                  onclick: async () => {
                    if (!purgeArmed) { purgeArmed = true; renderPurge(); return; }
                    purgeArmed = false;
                    await SCE.inbox.purge(going.map(i => i.peerId));
                    renderPurge();
                  } }),
                purgeArmed ? h('button', { class: 'btn quiet', text: 'Cancel', onclick: () => { purgeArmed = false; renderPurge(); } }) : null))
          : h('div', { class: 'muted', text: 'Everything is switched on, so nothing would be removed.' }),
        IN.note ? h('div', { class: 'small muted', style: 'margin-top:8px', text: IN.note }) : null));
    purgeEl.scrollTop = scroll;
  }

  // ----- Giveaway tab -----
  function tabGiveaway(body) {
    const L = SCE.lottery;
    const v = L ? L.view() : null;
    if (!v || !v.cur) {
      put(body,emptyState('No giveaway seen yet', 'It is checked every minute, here and by the extension in the background.',
        L && h('button', { class: 'btn quiet', text: 'Check now', onclick: () => L.poll() })));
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
      put(body,h('div', null,
        h('div', { class: 'between' }, h('h2', { text: `Giveaway #${cur.id}` }), pill),
        h('div', { class: 'card list' },
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Entries close' }), h('span', { text: clock(cur.applyEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Claim before' }), h('span', { text: clock(cur.claimEndedAt) })),
          h('div', { class: 'row' }, h('span', { class: 'grow muted', text: 'Winners drawn' }), h('span', { text: String((cur.winnerIds || []).length) }))),
        h('div', { class: 'acts', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', text: 'Enter now', disabled: !open || entered === true, onclick: () => L.enter(true) }),
          h('button', { class: 'btn', text: 'Claim prize', disabled: !v.won || rec.claimed, onclick: () => L.claim(true) }),
          h('button', { class: 'btn quiet', text: 'Check', onclick: () => L.poll() }))));
    }
    const b = SCE.bgLottery;
    put(body,group('Automatic',
      option('lotteryAutoEnter', 'Enter every giveaway', 'Joins each new giveaway as soon as it is seen.'),
      option('lotteryAutoClaim', 'Claim the prize', 'If you win, it is claimed before the claim window closes.'),
      option('lotteryBackground', 'Keep going with no Stripchat tab open', 'The extension checks every minute while the browser runs.'),
      optRow('Background service', b ? `${b.note || '…'} · last check ${timeAgo(b.at)}` : 'Not run yet. It starts a few seconds after the browser does.',
        h('button', { class: 'btn quiet small', text: 'Run now', onclick: () => {
          try { SCE.ext.runtime.sendMessage({ type: 'lotteryTick' }, r => { SCE.bgLottery = r || SCE.bgLottery; schedule('panel'); }); } catch (e) {}
        } })),
      note('To keep it running after the last window closes, turn on "Continue running background extensions and apps when Microsoft Edge is closed" in Edge settings › System.')));
    // what was done and what failed, from the background and from open tabs (newest first)
    const log = b && Array.isArray(b.log) ? b.log.slice(-8).reverse() : [];
    if (log.length) {
      put(body,h('div', null, h('h2', { text: 'Activity' }),
        h('div', { class: 'card list' }, log.map(l =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: l.n > 1 ? `${l.text} (×${l.n})` : l.text }),
            h('span', { class: 'sub', text: timeAgo(l.at) }),
            l.bad ? h('span', { class: 'pill bad', text: 'Failed' }) : null)))));
    }
    if (v && v.history.length) {
      put(body,h('div', null, h('h2', { text: 'History' }),
        h('div', { class: 'card list' }, v.history.map(r =>
          h('div', { class: 'row' },
            h('span', { class: 'grow', text: `#${r.id}` }),
            h('span', { class: 'sub', text: r.t ? timeAgo(r.t) : '' }),
            h('span', { class: 'pill ' + (r.claimed ? 'good' : r.won ? 'warn' : ''), text: r.claimed ? 'Claimed' : r.won ? 'Won, not claimed' : r.entered ? 'Entered' : 'Seen' }))))));
    }
  }

  // ----- Inbox tab: this conversation's media, and bulk messages -----
  function tabMedia(body) {
    const s = SCE.media.state;
    if (!s.peerId) {
      put(body,h('div', null, h('h2', { text: 'Conversation media' }),
        h('div', { class: 'card muted small', text: 'Open a private conversation and its photos and videos are collected here.' })));
    } else {
      const all = [...s.items.values()];
      const vids = all.filter(i => i.type === 'video');
      const trailers = vids.filter(i => !i.stream && i.trailer).length;
      const who = (SCE.inbox && SCE.inbox.nameOf && SCE.inbox.nameOf(s.peerId)) || SCE.modelNames[s.peerId] || '';
      const cell = (l, v, sub) => h('div', { class: 'stat' }, h('div', { class: 'l', text: l }), h('div', { class: 'v', text: v }), h('div', { class: 's', text: sub || ' ' }));
      put(body,h('div', null,
        h('div', { class: 'between' }, h('h2', { text: who ? `Conversation media · ${who}` : 'Conversation media' }),
          h('button', { class: 'btn primary small', text: 'Open gallery', onclick: () => setView('gallery') })),
        h('div', { class: 'stats', style: 'margin-top:8px' },
          cell('Videos', String(vids.length), trailers ? `${trailers} as trailer` : ''),
          cell('Photos', String(all.length - vids.length)),
          cell('History', s.done ? 'Complete' : s.crawling ? 'Loading' : 'Partial'))));
    }
    inboxCard(body);
  }

  // ----- Settings tab: a list of pages, one page at a time -----
  const PAGES = [
    ['money', 'Money and counter', 'Dollars or tokens, rates, spending alert', pageMoney],
    ['performers', 'Performers', 'Who is independent and who is with a studio', pagePerformers],
    ['player', 'Player and VR', 'Quality, reconnecting, VR views, watermark', pagePlayer],
    ['lists', 'Lists and filters', 'Age range, kinds to hide, ordering, previews', pageLists],
    ['chat', 'Chat', 'Repeated messages, translation, cards and banners', pageChat],
    ['alerts', 'Messages and notifications', 'Alerts and what reaches the bell', pageAlerts],
    ['apps', 'Room apps and extensions', 'Bots, games and toy controls to hide', pageApps],
    ['privacy', 'Privacy', 'Blur, tracking', pagePrivacy],
    ['general', 'General', 'Language, crash reload, panel side, shortcuts', pageGeneral],
  ];
  function tabSettings(body) {
    const page = PAGES.find(p => p[0] === ui.page);
    if (!page) {
      put(body,h('div', { class: 'card flush' }, PAGES.map(([id, title, desc]) =>
        navRow(title, desc, () => { ui.page = id; renderPanel(); }, 'page:' + id))));
      return;
    }
    put(body,h('div', { class: 'crumb' },
      h('button', { class: 'x', type: 'button', 'aria-label': 'Back to Settings', title: 'Back to Settings', 'data-k': 'page:back', onclick: () => { ui.page = null; renderPanel(); } }, icon('back')),
      h('h1', { text: page[1] })));
    page[3](body);
  }

  function pageMoney(body) {
    put(body,
      group('Amounts',
        option('showUsd', 'Show dollars', 'Amounts in this panel in dollars instead of tokens.'),
        option('convertSite', 'Convert on the site too', 'Tip menus, chat tips and prices show their dollar value.'),
        segOption('tokenView', 'Which side of the token', 'Payout is what she receives, cost is what you pay.', [['payout', 'Payout'], ['cost', 'My cost']]),
        numOption('tokenUsd', 'Payout per token', 'US dollars the model is paid for one token.', { min: '0.001', step: '0.005', ok: v => v > 0, label: 'Payout per token in US dollars' }),
        numOption('tokenCostUsd', 'Your cost per token', 'The package you usually buy: price ÷ tokens.', { min: '0.001', step: '0.005', ok: v => v > 0 })),
      group('Counter',
        option('counter', 'Count tokens', 'Keeps balance, spending and room tips across reloads.'),
        option('autoClearOnLoad', 'Start fresh on every page load', 'Clears the counter each time a Stripchat page loads.'),
        numOption('budgetUsd', 'Spending alert', 'Warns past this many dollars spent. 0 turns it off.', { min: '0', step: '5', label: 'Spending alert in US dollars' }),
        option('privateTimer', 'Timer during private shows', 'Time and cost so far, on the player.')));
  }

  // The local performer list (independent / studio + percent), same table as
  // in the Income tab.
  function pagePerformers(body) {
    put(body,
      group(null, option('showShares', 'Show what she keeps', 'For studio models, prices and room tips show payout → her cut.')),
      h('div', { class: 'perf inpanel' }, SCE.performer.performersTable(SCE.currentModelId, true)));
  }

  function pagePlayer(body) {
    put(body,
      group('Stream',
        option('maxQuality', 'Always the largest picture', 'Smaller sizes are taken out of the stream.'),
        option('videoHud', 'Stream health and controls', 'Readout on the player with speed, pop-out, screenshot and picture adjustments.'),
        option('videoAutoRecover', 'Reconnect automatically', 'A stalled stream is nudged, then reopened. No reload.'),
        option('videoReloadLastResort', 'Reload as a last resort', 'After about 75 seconds without data.'),
        option('hideWatermark', 'Hide the watermark', 'The site logo over the picture, in your view only.')),
      group('VR rooms',
        option('ownPlayer', 'VR views in the player', 'Adds both eyes, one eye and look-around buttons to the player.'),
        SCE.settings.ownPlayer && option('vrLookDefault', 'Start unwrapped', 'VR rooms open in the look-around view.'),
        option('vrTakeover', 'Open VR feeds here', 'The VR button shows the feed on this screen instead of the headset notice.'),
        note('A VR room sends a second feed, up to 4320×2160 at 50 fps, that the site\'s flat player cannot show.')));
  }

  function pageLists(body) {
    const s = SCE.settings;
    const gs = (SCE.genders || []).slice().sort();
    const pretty = g => ({ females: 'Women', males: 'Men', couples: 'Couples', trans: 'Trans',
      female: 'Women', male: 'Men', tranny: 'Trans', femaleTranny: 'Trans women', maleTranny: 'Trans men',
      maleFemale: 'Woman + man', femaleMale: 'Woman + man', femaleFemale: 'Two women',
      maleMale: 'Two men', other: 'Other' })[g] || g;
    const rows = (SCE.filterLog || []).slice(0, 8);
    const when = t => {
      const sec = Math.max(0, Math.round((Date.now() - t) / 1000));
      return sec < 60 ? sec + 's ago' : Math.round(sec / 60) + 'm ago';
    };
    put(body,
      group('Model lists',
        option('friendsFirst', 'People you know first', 'Friends, then favourites, at the top of every list.'),
        option('hideRelated', 'Hide Related and Featured', 'The rows of other models under the player.'),
        option('hoverPreview', 'Live preview on cards', 'Resting on a model card plays her stream in it.')),
      group('Age range',
        numOption('minAge', 'Youngest to show', '0 for no limit.', { min: '0', max: '99', blankZero: true, placeholder: 'any', fallback: 0 }),
        numOption('maxAge', 'Oldest to show', '0 for no limit.', { min: '0', max: '99', blankZero: true, placeholder: 'any', fallback: 0 }),
        note('Lists only carry an age band: 18–21, 22–29, 30–39, 40–49, 50+. Only bands wholly inside your range are asked for. A room that gives a real age is checked exactly.')),
      group('Kinds to hide',
        gs.length ? gs.map(g => listOption('blockGenders', g, pretty(g), g))
          : note('The kinds the site shows you appear here as you browse, each with its own switch.')),
      group('Filter log',
        option('logFilters', 'Log what was hidden', 'Also printed in the browser console (F12) as warnings.'),
        rows.length
          ? rows.map(r => h('div', { class: 'logrow' },
              h('span', { title: String(r.path || ''), text: String(r.path || '').replace('/api/front/', '') }),
              h('span', { text: r.ask ? 'asked for ' + r.ask.join(', ')
                : r.before === r.after ? `${r.before} shown, none hidden`
                  : `${r.before} → ${r.after} (${Object.entries(r.gone || {}).map(([k, n]) => n + ' ' + k).join(', ')})` }),
              h('span', { text: when(r.at) })))
          : note('Nothing filtered yet. Open a listing page and come back.')));
  }

  function pageChat(body) {
    const s = SCE.settings;
    const T = (SCE.inline && SCE.inline.translate) || { state: 'off', note: '' };
    const langs = [['en', 'English'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['fr', 'French'],
      ['de', 'German'], ['ru', 'Russian'], ['pl', 'Polish'], ['tr', 'Turkish'], ['ro', 'Romanian']];
    put(body,
      group('Repeated messages',
        option('spamFilter', 'Hide repeated messages', `The same line from the same sender is dropped.${SCE.spamHidden ? ` ${SCE.spamHidden} hidden on this page.` : ''}`),
        s.spamFilter && segOption('spamScope', 'Applies to', 'Models run auto-posters; users paste too.', [['all', 'Everyone'], ['model', 'Model only']]),
        s.spamFilter && numOption('spamWindowMin', 'Show a line again after', 'Minutes before a repeat is let through.', { min: '1', max: '240', ok: v => v >= 1, label: 'Minutes before a repeat is shown again' })),
      group('Translation',
        option('translate', 'Translate what people write', 'Uses the browser\'s own translator, so nothing leaves this computer.'),
        s.translate ? optRow('Translate into', T.note || (T.state === 'on' ? 'Working.' : 'Starts when the first foreign line arrives.'),
          h('select', { class: 'field', style: 'flex:0 1 150px', 'aria-label': 'Language to translate into', 'data-k': 'translateTo',
            onchange: e => SCE.setSetting('translateTo', e.target.value) },
            langs.map(([v, t]) => h('option', { value: v, text: t, selected: s.translateTo === v })))) : null),
      group('Hide in the chat',
        option('hidePromos', 'Membership adverts', 'The "Go Ultimate" banner, upsell strips and purchase offers.'),
        option('hideChatAppCards', 'App cards', '"Choose your way to play" and similar promo cards.'),
        option('hideChatToyLines', 'Toy vibration lines', '"Medium vibration 6s by …" after each tip.'),
        option('hideChatGoalCards', 'Goal progress cards', 'The "$X left to reach the goal" cards.'),
        option('hideChatStreaks', 'Streaks and achievements', 'Tip streaks, level-ups, badges and chat games.'),
        option('hideChatMenuAnnounce', 'Tip menu announcements', 'The rows that repeat her menu into the chat.'),
        option('hideLotteryBanner', 'Giveaway banner', 'The hourly draw strip. Auto-enter keeps working.')),
      group('Knights',
        option('knightSkipConfirm', 'Skip the mute confirmation', 'Presses Mute on the site\'s "are you sure" popup for you.')));
  }

  const ALWAYS_SHOWN = ['friendshipInvited', 'modelToStudioConnectionRequest'];
  function pageAlerts(body) {
    const types = (SCE.notifTypes || []).slice().sort();
    const pretty = t => t.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());
    put(body,
      group('Alerts',
        option('dmAlerts', 'When someone writes to you', 'Messages, friendship invites, knightings. Never bulk advertising.'),
        option('favAlerts', 'When a favorite goes live', 'Checked every two minutes while a Stripchat tab is open.')),
      group('Notification bell',
        option('onlyPeopleNotifications', 'Only what people did', 'Friendship, knight and fan club stay; news, offers and reminders go.'),
        option('syncNotifsAcrossTabs', 'Clear the bell in every tab', 'Reading notifications in one tab clears the badge in the others.')),
      group('Hide these kinds of notification',
        note('Switch on = hidden. Each kind you receive is listed here as it arrives.'),
        // invitations that need an answer are never filtered (page.js exempts them)
        ALWAYS_SHOWN.map(t => optRow(pretty(t), 'Always shown: it needs your answer, so it cannot be hidden.',
          h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': 'false', disabled: true, 'aria-label': `${pretty(t)} is always shown`, 'data-k': `locked:${t}` }))),
        types.filter(t => !ALWAYS_SHOWN.includes(t)).map(t => listOption('blockedNotifTypes', t, `Hide ${pretty(t)}`, t))),
      group('Private messages',
        option('mediaAutoLoad', 'Load the whole media history', 'Opening the gallery reads every older message of the conversation.'),
        navRow('Bulk messages', 'Hide, mark read and remove them in the Inbox tab.', () => { ui.tab = 'media'; renderPanel(); })));
  }

  function pageApps(body) {
    const s = SCE.settings;
    // every app ever seen in a room, plus the ones already on the hide list
    const apps = Object.assign({}, SCE.catalog.apps);
    for (const n of s.blockedApps) if (!apps[n]) apps[n] = { title: n, category: '' };
    const names = Object.keys(apps).sort((x, y) => apps[x].title.localeCompare(apps[y].title));
    const exts = SCE.catalog.exts;
    const slugs = Object.keys(exts).sort();
    put(body,
      group('Room apps',
        option('blockApps', 'App disabler', 'Removes the chosen bots, games and widgets from every room.'),
        s.blockApps && option('blockAllApps', 'Hide every app', 'Including ones not seen yet.'),
        s.blockApps && names.map(n => listOption('blockedApps', n, apps[n].title, apps[n].category || n, s.blockAllApps)),
        s.blockApps && !names.length && note('Apps appear here after you open a room.')),
      group('Room extensions',
        option('blockAllExtensions', 'Hide every extension', 'Toy controls and games that rooms load on top of the player.'),
        slugs.map(sl => listOption('blockedExtensions', sl, exts[sl].title, exts[sl].category, s.blockAllExtensions)),
        !slugs.length && note('Extensions appear here after you open a room that uses one.')));
  }

  function pagePrivacy(body) {
    const s = SCE.settings;
    put(body,
      group('Blur',
        option('blur', 'Blur pictures and video', 'Alt+B switches it. The tab title is masked too.'),
        option('blurPeek', 'Reveal under the pointer', 'Whatever you point at is shown clearly.'),
        option('blurOnLeave', 'Blur when the window loses focus', 'It clears when you come back.'),
        optRow('Blur strength', null, h('input', { type: 'range', min: '6', max: '60', step: '2', value: String(s.blurAmount), 'aria-label': 'Blur strength', 'data-k': 'blurAmount',
          style: 'flex:0 1 150px', onchange: e => SCE.setSetting('blurAmount', Number(e.target.value)) })),
        note('Alt+X is the panic key: it blurs, pauses and mutes everything at once.')),
      group('Tracking',
        option('blockTracking', 'Block analytics and tracking', `Telemetry calls are answered locally and never sent.${SCE.trackedCount ? ` ${SCE.trackedCount} blocked on this page.` : ''}`)));
  }

  function pageGeneral(body) {
    const row = (k, t) => [h('kbd', { text: k }), h('span', { text: t })];
    put(body,
      group('Site',
        option('forceEnglish', 'Always use the English site', 'Leaves language versions such as ita.stripchat.com for stripchat.com.'),
        option('autoReload', 'Reload when the site crashes', 'Presses "Reload Page" on the site\'s error screen.')),
      group('This panel',
        segOption('dockSide', 'Panel side', 'Which edge it docks to on a wide screen.', [['left', 'Left'], ['right', 'Right']])),
      section('Shortcuts', h('div', { class: 'card flush' }, h('div', { class: 'keys' },
        row('Alt+S', 'Open or close this panel'), row('Alt+F', 'Model finder'),
        row('Alt+B', 'Blur on or off'), row('Alt+X', 'Panic: blur, pause and mute'), row('Esc', 'Close what is open')))));
  }

  // ---------- full-screen views ----------
  function setView(name) {
    if (ui.view === 'vr' && name !== 'vr') closeVr();
    if (lbEl && name !== 'gallery') closeLightbox();
    const was = ui.view;
    ui.view = name;
    if (viewEl) { viewEl.remove(); viewEl = null; }
    if (name === 'finder') buildFinder();
    else if (name === 'gallery') buildGallery();
    else if (name === 'performer') buildPerformer();
    else if (name === 'purge') buildPurge();
    else if (name === 'vr') buildVr();
    if (name) { place(); togglePanel(false); }
    if (was !== name) SCE.emit('ui', { open: ui.open, view: ui.view });
  }

  // ----- performer income view (inside the site, over the room) -----
  let perfBody, perfInfo = null, perfTitle;
  function buildPerformer() {
    const p = ui.performer || {};
    perfTitle = h('h1', { text: p.name || 'Performer' });
    perfBody = h('div', { class: 'perf' });
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Performer income' },
      h('div', { class: 'tools' }, perfTitle, h('span', { class: 'sp' }),
        h('button', { class: 'btn quiet', text: 'Own tab ↗', title: 'Open this view in its own tab', onclick: () => SCE.openPerformerTab(p.modelId, p.name) }),
        closeBtn(() => setView(null))),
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
    const scroll = perfBody.scrollTop;
    SCE.performer.render(perfBody, perfInfo);
    perfBody.scrollTop = scroll;
    perfTitle.textContent = perfInfo.name || 'Performer';
  }

  // ----- model finder -----
  let finderGrid, finderStatus, finderCountry, finderTags, finderTagsKey = '', finderFilterBtn;
  const FINDER_DEFAULTS = { newOnly: false, favOnly: false, hd: false, lovense: false, mobile: 'any', status: 'any', country: '', maxRate: 0, offline: false, menuQ: '' };
  const tagCount = () => Object.values(SCE.browse.state.tags).filter(v => Array.isArray(v) ? v.length : v).length;
  function finderActive() {
    const f = ui.finder, B = SCE.browse;
    return [f.offline, f.menuQ.trim(), B.state.newOnly, f.favOnly, f.hd, f.lovense, f.status !== 'any', f.mobile !== 'any', f.country, Number(f.maxRate) > 0]
      .filter(Boolean).length + tagCount();
  }
  function paintFilterBtn() {
    if (!finderFilterBtn) return;
    const n = finderActive(), f = ui.finder;
    clear(finderFilterBtn);
    finderFilterBtn.append(icon('filter'), 'Filters', n ? h('b', { text: String(n) }) : '');
    finderFilterBtn.classList.toggle('on', !!f.showFilters);
    finderFilterBtn.classList.toggle('quiet', !f.showFilters);
    finderFilterBtn.setAttribute('aria-expanded', String(!!f.showFilters));
  }

  function buildFinder() {
    const f = ui.finder, B = SCE.browse;
    if (f.showFilters == null) f.showFilters = window.innerWidth > 768; // open on a desktop, behind the button on a phone
    const rerender = () => { f.limit = 240; renderFinder(); };
    const toggle = (key, label) => {
      const b = h('button', { class: 'chip' + (f[key] ? ' on' : ''), text: label, 'aria-pressed': String(!!f[key]), 'data-f': key,
        onclick: () => { f[key] = !f[key]; b.classList.toggle('on', f[key]); b.setAttribute('aria-pressed', String(f[key])); rerender(); if (key === 'offline') scheduleSearch(); } });
      return b;
    };
    const select = (key, label, opts) => h('select', { class: 'field', 'aria-label': label, 'data-f': key,
      onchange: e => { f[key] = e.target.value; rerender(); } },
      opts.map(([v, t]) => h('option', { value: v, text: t, selected: String(f[key]) === v })));

    finderCountry = h('select', { class: 'field', 'aria-label': 'Country', 'data-f': 'country', onchange: e => { f.country = e.target.value; rerender(); } });
    finderStatus = h('div', { class: 'status' });
    finderGrid = h('div', { class: 'grid', onscroll: onFinderScroll });
    finderTags = h('span', { style: 'display:contents' });
    finderTagsKey = '';
    const filters = h('div', { class: 'filters', hidden: !f.showFilters },
      h('select', { class: 'field', 'aria-label': 'Category', 'data-f': 'category',
        onchange: e => { B.state.tags = {}; B.load(e.target.value); B.loadTags(); } },
        [['girls', 'Girls'], ['couples', 'Couples'], ['men', 'Guys'], ['trans', 'Trans']].map(([v, t]) =>
          h('option', { value: v, text: t, selected: B.state.category === v }))),
      select('sort', 'Sort', [['viewers', 'Most viewers'], ['quiet', 'Fewest viewers'], ['recent', 'Just started'], ['cheap', 'Cheapest private'], ['name', 'Name']]),
      select('status', 'Show type', [['any', 'Any show'], ['public', 'Public'], ['private', 'In private'], ['groupShow', 'Group show']]),
      select('mobile', 'Device', [['any', 'Any device'], ['no', 'No mobile'], ['only', 'Mobile only']]),
      finderCountry,
      select('maxRate', 'Private price', [['0', 'Any price'], ['8', '≤ 8 tk/min'], ['16', '≤ 16 tk/min'], ['32', '≤ 32 tk/min'], ['60', '≤ 60 tk/min']]),
      finderTags,
      h('input', { class: 'field', type: 'search', placeholder: 'Tip menu contains…', value: f.menuQ, 'data-f': 'menuQ',
        title: 'Finds models whose tip menu has this (menus are fetched one by one, so results fill in)',
        'aria-label': 'Tip menu contains', oninput: e => { f.menuQ = e.target.value; rerender(); } }),
      (() => {
        const b = h('button', { class: 'chip' + (B.state.newOnly ? ' on' : ''), text: 'New only', 'aria-pressed': String(B.state.newOnly), 'data-f': 'newOnly',
          onclick: () => {
            const on = !B.state.newOnly;
            b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
            f.limit = 240; B.load(undefined, on);
          } });
        return b;
      })(),
      toggle('favOnly', 'Favorites'),
      toggle('hd', 'HD'),
      toggle('lovense', 'Interactive toy'),
      toggle('offline', 'Include offline'),
      h('button', { class: 'btn quiet', text: 'Reset filters', 'data-f': 'reset', onclick: () => {
        Object.assign(f, FINDER_DEFAULTS, { q: '', limit: 240 });
        const hadServer = B.state.newOnly || tagCount() > 0;
        B.state.tags = {};
        viewEl.remove(); viewEl = null; buildFinder();
        if (hadServer) B.load(undefined, false);
      } }));
    finderFilterBtn = h('button', { class: 'btn', type: 'button', 'data-f': 'toggleFilters',
      onclick: () => { f.showFilters = !f.showFilters; filters.hidden = !f.showFilters; paintFilterBtn(); } });

    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Find models' },
      h('div', { class: 'tools' },
        h('h1', { text: 'Find models' }),
        h('input', { class: 'field search', type: 'search', placeholder: 'Search by name', value: f.q, 'data-f': 'q',
          'aria-label': 'Search by name', oninput: e => { f.q = e.target.value; rerender(); scheduleSearch(); } }),
        h('span', { class: 'sp' }),
        finderFilterBtn,
        h('button', { class: 'btn quiet', text: 'Refresh', 'data-f': 'refresh', onclick: () => B.load() }),
        !SCE.site && h('button', { class: 'btn quiet', text: 'Own tab ↗', title: 'The finder as its own page, away from the site',
          onclick: () => SCE.openFinderTab() }),
        SCE.site && h('button', { class: 'btn quiet', text: 'Settings', title: 'SC Enhancer panel', onclick: () => SCE.ui.toggle() }),
        !SCE.site && closeBtn(() => setView(null), 'Close the finder')),
      filters, finderStatus, finderGrid);
    root.append(viewEl);
    paintFilterBtn();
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
              title: `${o.live} online`, text: SCE.browseAgeLabel(o.tag), 'data-f': 'age:' + o.tag,
              onclick: () => { f.limit = 240; B.toggleTag('age', o.tag); } }))));
          continue;
        }
        finderTags.append(h('select', { class: 'field', 'aria-label': p.label, 'data-f': 'tag:' + p.id, onchange: e => { f.limit = 240; B.setTag(p.id, e.target.value); } },
          h('option', { value: '', text: p.label }),
          p.options.map(o => h('option', { value: o.tag, text: `${o.label} (${o.live})`, selected: s.tags[p.id] === o.tag }))));
      }
    }
    paintFilterBtn();

    // country list follows what is loaded
    const want = [['', 'Any country']].concat(B.countries().map(([c, n]) => [c, `${c.toUpperCase()} (${n})`]));
    if (finderCountry.options.length !== want.length) {
      clear(finderCountry);
      for (const [v, t] of want) finderCountry.append(h('option', { value: v, text: t, selected: f.country === v }));
    }

    const first = items[0];
    const diag = first && (!first.username || !first.thumb) ? ` · first: ${first.username ? 'name ok' : 'NO NAME'}, ${first.thumb ? 'thumb ok' : 'NO THUMB'}${
      s.sampleKeys ? ' · fields: ' + s.sampleKeys.join(',') : ''}` : '';
    const menuNote = menuQ.length >= 2 ? ` · tip menus: ${items.length} match${items.length === 1 ? '' : 'es'}${menuPending ? `, ${menuPending} still loading` : ''}` : '';
    finderStatus.textContent = (searching
      ? `${items.length} result${items.length === 1 ? '' : 's'} from the site's search, offline included` +
        (s.search.loading ? ' · searching…' : '') + (s.search.note ? ` · ${s.search.note}` : '')
      : `${items.length} match${items.length === 1 ? '' : 'es'} of ${s.models.size} loaded` + diag) + menuNote +
      (s.newOnly || Object.values(s.tags).some(Boolean) ? ' · filtered by the site' : s.total ? ` · ${s.total} online, top ${Math.min(1000, s.total)} searchable` : '') +
      (s.loading ? ' · loading…' : '') + (s.note ? ` · ${s.note}` : '');

    if (!items.length) {
      clear(finderGrid);
      const busy = menuPending || (searching && s.search.loading) || (!searching && s.loading);
      finderGrid.append(busy
        ? h('div', { class: 'empty' }, h('span', { class: 'spin' }), h('span', { text: menuPending ? `Reading tip menus… ${menuPending} to go` : searching ? 'Searching…' : 'Loading models…' }))
        : s.note && !s.models.size && !searching
          ? emptyState('The list did not load', s.note, h('button', { class: 'btn', text: 'Try again', onclick: () => B.load() }))
          : emptyState(menuQ.length >= 2 ? 'No tip menu with that' : searching ? 'Nobody by that name' : 'No models match',
            menuQ.length >= 2 || searching ? 'Try another word.' : 'Loosen one of the filters.',
            !searching && finderActive() ? h('button', { class: 'btn quiet', text: 'Reset filters', onclick: () => viewEl.querySelector('[data-f="reset"]').click() }) : null));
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
    const name = m.username || `#${m.id}`;
    const rs = recState(m.username);
    const img = picture([m.thumb, m.avatar], name);
    const tile = h('a', { class: 'tile', href: (SCE.site || '') + '/' + encodeURIComponent(m.username || ''), target: SCE.site ? '_blank' : null,
      rel: SCE.site ? 'noopener' : null, title: m.topic || name, 'data-v': tileVersion(m) },
      h('span', { class: 'shot' }, img),
      h('span', { class: 'tags' },
        rs && h('span', { class: 'tag ' + (rs === 'rec' ? 'recing' : 'recadded'), title: rs === 'rec' ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream', text: rs === 'rec' ? '● REC' : 'REC' }),
        m.online === false && h('span', { class: 'tag off', text: 'OFFLINE' }),
        m.isNew && h('span', { class: 'tag new', text: 'NEW' }),
        m.isFav && h('span', { class: 'tag fav', text: '♥' }),
        m.online !== false && m.status && m.status !== 'public' && !/^(off|idle)$/.test(m.status) &&
          h('span', { class: 'tag', text: m.status === 'groupShow' ? 'Group' : m.status === 'p2p' ? 'Cam2cam' : m.status === 'virtualPrivate' ? 'Private' : m.status }),
        m.isHd && h('span', { class: 'tag', text: 'HD' })),
      h('div', { class: 'cap' },
        h('div', { class: 'name', text: name }),
        h('div', { class: 'meta' },
          h('span', { text: m.online === false ? `offline${m.country ? ' · ' + m.country.toUpperCase() : ''}` : `${m.viewers} watching${m.country ? ' · ' + m.country.toUpperCase() : ''}` }),
          m.privateRate ? h('span', { style: 'flex:none', text: `${fmt.amt(m.privateRate)}/min` }) : null),
        m.menuHit ? h('div', { class: 'meta hit' },
          h('span', { text: m.menuHit.activity }),
          h('span', { style: 'flex:none', text: fmt.amt(m.menuHit.price) })) : null));
    if (m.hls && m.online !== false) { // hover: play the live stream silently in the tile
      tile.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') startLive(tile, m); });
      tile.addEventListener('pointerleave', stopLive);
    }
    return tile;
  }

  // ----- media gallery -----
  // A justified grid (rows that fill the width, each tile in its own
  // proportions) of which only the rows near the screen are in the document,
  // so a conversation with thousands of items scrolls like one with twenty.
  let galEl = null;   // the open gallery's parts
  let galItems = [];  // what is shown, in order: the viewer walks this list
  const GAL_HEAD = 44, GAL_FOOT = 96;

  function buildGallery() {
    const g = ui.gallery;
    if (galEl && galEl.ro) galEl.ro.disconnect();
    const set = (k, v) => { g[k] = v; saveGalleryPrefs(); renderGallery(); };
    const chip = (v, t) => h('button', { class: 'chip', type: 'button', 'data-g': 'filter:' + v, onclick: () => set('filter', v) }, t, ' ', h('b'));
    const sel = (k, label, opts) => h('select', { class: 'field', 'aria-label': label, title: label, 'data-g': k,
      onchange: e => set(k, e.target.value || null) }, opts.map(([v, t]) => h('option', { value: v, text: t })));
    const r = galEl = {
      tools: h('div', { class: 'tools' }),
      bar: h('div', { class: 'galf' + (g.more ? ' open' : '') }),
      chips: { all: chip('all', 'All'), photo: chip('photo', 'Photos'), video: chip('video', 'Videos'), trailer: chip('trailer', 'Trailers'), locked: chip('locked', 'Locked') },
      who: sel('peer', 'Whose media', []),
      from: sel('from', 'Sent by', [['any', 'From both sides'], ['them', 'Sent to you'], ['me', 'Sent by you']]),
      sort: sel('sort', 'Order', [['new', 'Newest first'], ['old', 'Oldest first']]),
      group: sel('group', 'Grouping', [['none', 'One grid'], ['day', 'By day'], ['month', 'By month'], ['person', 'By person']]),
      q: h('input', { class: 'field', type: 'search', placeholder: 'Search titles', value: g.q || '', 'data-g': 'q', 'aria-label': 'Search titles',
        oninput: e => { g.q = e.target.value; renderGallery(); } }),
      dedupe: h('button', { class: 'chip', type: 'button', text: 'Hide resent copies', 'data-g': 'dedupe', onclick: () => set('dedupe', !g.dedupe) }),
      size: h('input', { type: 'range', min: '110', max: '360', step: '10', value: String(g.tile || 200), 'aria-label': 'Tile size', 'data-g': 'tile',
        oninput: e => { g.tile = Number(e.target.value); saveGalleryPrefs(); galLayout(); galWindow(); } }),
      moreBtn: h('button', { class: 'chip morebtn', type: 'button', 'data-g': 'more', 'aria-label': 'More filters',
        onclick: () => { g.more = !g.more; r.bar.classList.toggle('open', g.more); galSyncBar(); } }, icon('filter'), h('b')),
      status: h('div', { class: 'status' }),
      scroll: h('div', { class: 'gal' }),
      canvas: h('div', { class: 'gal-canvas' }),
      foot: h('div', { class: 'gal-foot' }),
      rows: new Map(), layout: [], width: 0, end: 0, live: false, counts: null, hidden: 0, people: [], raf: 0, moreAt: 0, moreTimer: 0, relay: 0,
    };
    put(r.bar, h('div', { class: 'kinds' }, r.chips.all, r.chips.photo, r.chips.video, r.chips.trailer, r.chips.locked), r.moreBtn,
      h('div', { class: 'more' }, r.who, r.from, r.sort, r.group, r.q, r.dedupe, h('label', { class: 'size' }, 'Size', r.size)));
    r.scroll.append(r.canvas);
    r.scroll.addEventListener('scroll', () => {
      if (r.raf) return;
      r.raf = requestAnimationFrame(() => { r.raf = 0; galWindow(); galMore(); });
    }, { passive: true });
    // a new width (rotation, the window, a scrollbar coming in) is a new layout
    if (globalThis.ResizeObserver) {
      r.ro = new ResizeObserver(() => {
        if (galEl !== r || !r.scroll.isConnected) { r.ro.disconnect(); return; }
        if (r.scroll.clientWidth !== r.width) { galLayout(); galWindow(); }
      });
      r.ro.observe(r.scroll);
    }
    viewEl = h('div', { class: 'full', role: 'dialog', 'aria-label': 'Conversation media' }, r.tools, r.bar, r.status, r.scroll);
    root.append(viewEl);
    renderGallery();
    const s = SCE.media.state;
    if (SCE.settings.mediaAutoLoad && s.peerId && !s.crawling && !s.done) SCE.media.loadAll();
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

  const monthLabel = key => {
    const d = new Date(key + '-15T12:00:00');
    return !key || isNaN(d) ? 'Unknown date' : d.toLocaleDateString([], { month: 'long', year: 'numeric' });
  };
  const personName = peer => SCE.media.nameOf(peer) || (peer ? `Model ${peer}` : 'Unknown');

  function renderGallery() {
    if (ui.view !== 'gallery' || !galEl) return;
    const r = galEl, M = SCE.media, s = M.state, g = ui.gallery;
    const people = r.people = M.people();
    if (g.peer && g.peer !== '*' && !people.some(p => p.peerId === g.peer)) g.peer = null;
    const cur = s.peerId ? String(s.peerId) : '';
    // nothing open on the site: show what was collected before
    const scope = r.scope = g.peer || (cur ? null : people.length ? '*' : null);
    r.live = !!cur && (!scope || scope === '*' || scope === cur);
    const res = M.list({ filter: g.filter, dedupe: g.dedupe, sort: g.sort, peer: scope, from: g.from, q: g.q });
    galItems = res.items; r.counts = res.counts; r.hidden = res.hidden;
    const n = galItems.length;
    const one = scope && scope !== '*' ? scope : scope ? '' : cur;

    clear(r.tools);
    put(r.tools,
      h('h1', { text: 'Media' }),
      // whose these are, so a count is never read as somebody else's
      scope === '*' ? h('span', { class: 'pill', text: `${people.length} ${people.length === 1 ? 'person' : 'people'}` })
        : one ? h('span', { class: 'pill', title: 'The conversation these came from', text: personName(one) }) : null,
      h('span', { class: 'sp' }),
      !r.live || s.done ? null : s.crawling
        ? h('button', { class: 'btn', text: `Stop · ${s.pages} page${s.pages === 1 ? '' : 's'}`, 'data-g': 'stop', onclick: () => M.stop() })
        : h('button', { class: 'btn primary', text: 'Load whole history', 'data-g': 'load',
          title: 'Read every older message now, instead of as you scroll', onclick: () => M.resume() }),
      one ? h('button', { class: 'btn quiet', text: 'Forget', title: 'Delete the saved list of this conversation', 'data-g': 'forget',
        onclick: () => { M.forget(one); SCE.toast('Saved media list deleted'); } }) : null,
      closeBtn(() => setView(null), 'Close the gallery'));
    galSyncBar();
    const part = !r.live ? 'from the saved list' : s.crawling || s.loading ? 'reading older messages…'
      : s.done ? 'whole conversation read' : 'older messages load as you scroll';
    r.status.textContent = !cur && !people.length ? 'Open a private conversation first.'
      : `${n} item${n === 1 ? '' : 's'}` + (res.hidden ? ` · ${res.hidden} resent cop${res.hidden > 1 ? 'ies' : 'y'} hidden` : '') +
        ` · ${part}` + (r.live && s.note ? ` · ${s.note}` : '');
    galLayout();
    galWindow();
    if (lbEl) lbSync(); // the list under the open viewer changed
    galMore();
  }

  // the filter bar is built once and kept in step: a redraw never takes the
  // focus (or an open list) away from the control in use
  function galSyncBar() {
    const r = galEl, g = ui.gallery, s = SCE.media.state, c = r.counts || {};
    const active = host.shadowRoot.activeElement;
    for (const k in r.chips) {
      const b = r.chips[k], on = g.filter === k;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      b.lastChild.textContent = String(c[k] || 0);
    }
    r.dedupe.classList.toggle('on', !!g.dedupe); r.dedupe.setAttribute('aria-pressed', String(!!g.dedupe));
    // who: the open conversation, everybody, then each person saved before
    const cur = s.peerId ? String(s.peerId) : '';
    const opts = [];
    if (cur) opts.push(['', `This conversation · ${s.items.size}`]);
    if (r.people.length > 1 || (!cur && r.people.length)) opts.push(['*', `Everyone · ${r.people.reduce((a, p) => a + p.count, 0)}`]);
    for (const p of r.people) if (!p.live) opts.push([p.peerId, `${personName(p.peerId)} · ${p.count}`]);
    const sig = opts.map(o => o.join('=')).join('|');
    if (r.whoSig !== sig && active !== r.who) {
      r.whoSig = sig; clear(r.who);
      for (const [v, t] of opts) r.who.append(h('option', { value: v, text: t }));
    }
    r.who.hidden = opts.length < 2;
    if (active !== r.who) r.who.value = r.scope || '';
    r.from.value = g.from; r.sort.value = g.sort; r.group.value = g.group;
    if (active !== r.q && r.q.value !== (g.q || '')) r.q.value = g.q || '';
    if (active !== r.size) r.size.value = String(g.tile || 200);
    // on a phone the second row is folded away: say how much of it is in use
    const used = (g.from !== 'any') + (g.sort !== 'new') + (g.group !== 'none') + (g.q ? 1 : 0) + (r.scope ? 1 : 0) + (g.dedupe ? 0 : 1);
    r.moreBtn.lastChild.textContent = used ? String(used) : '';
    r.moreBtn.classList.toggle('on', !!g.more); r.moreBtn.setAttribute('aria-expanded', String(!!g.more));
  }

  const galAr = it => Math.min(1.9, Math.max(0.56, it.ar || (it.type === 'video' ? 1.33 : 0.75)));
  const tileSig = it => `${it.key}~${SCE.media.isLocked(it) ? 1 : 0}${it.bought ? 1 : 0}~${(it.thumb || '').slice(-24)}`;

  function galGroups() {
    const mode = ui.gallery.group, items = galItems;
    if (!items.length) return [];
    if (!mode || mode === 'none') return [{ label: null, idxs: items.map((_, i) => i) }];
    const keyOf = mode === 'person' ? it => String(it.peerId || '') : mode === 'month' ? it => dayKey(it.createdAt).slice(0, 7) : it => dayKey(it.createdAt);
    const label = mode === 'person' ? personName : mode === 'month' ? monthLabel : dayLabel;
    const map = new Map();
    items.forEach((it, i) => {
      const k = keyOf(it);
      let grp = map.get(k);
      if (!grp) map.set(k, grp = { label: label(k), idxs: [] });
      grp.idxs.push(i);
    });
    // by person: the open conversation first, the others as the order has them
    const cur = String(SCE.media.state.peerId || '');
    if (mode === 'person' && cur && map.has(cur)) { const first = map.get(cur); map.delete(cur); return [first, ...map.values()]; }
    return [...map.values()];
  }

  // Where every row goes. Tiles are added to a row until it is as wide as the
  // grid at the wanted height, then the row's height gives a little so that it
  // fits exactly: nothing is cropped to a fixed shape.
  function galLayout() {
    const r = galEl;
    if (!r) return;
    const g = ui.gallery, W = r.scroll.clientWidth;
    r.width = W;
    const narrow = W < 600, pad = narrow ? 4 : 12, gap = narrow ? 3 : 6;
    const inner = Math.max(100, W - pad * 2);
    const target = Math.max(80, Math.min(g.tile || 200, narrow ? inner * 0.48 : 1e4));
    const rows = [];
    let y = pad;
    const flush = (cells, sum, last) => {
      let hgt = (inner - gap * (cells.length - 1)) / sum;
      const loose = last && hgt > target * 1.25; // a short last row keeps the size of the others
      if (loose) hgt = target;
      hgt = Math.round(hgt);
      rows.push({ top: y, h: hgt, loose, cells, sig: `${y}|${hgt}|${loose ? 1 : 0}|` + cells.map(c => tileSig(galItems[c.i])).join(',') });
      y += hgt + gap;
    };
    for (const grp of galGroups()) {
      if (grp.label != null) {
        rows.push({ top: y, h: GAL_HEAD, label: grp.label, count: grp.idxs.length, sig: `h|${y}|${grp.label}|${grp.idxs.length}` });
        y += GAL_HEAD;
      }
      let cells = [], sum = 0;
      for (const i of grp.idxs) {
        const a = galAr(galItems[i]);
        cells.push({ i, a }); sum += a;
        if (sum * target + gap * (cells.length - 1) >= inner) { flush(cells, sum, false); cells = []; sum = 0; }
      }
      if (cells.length) flush(cells, sum, true);
    }
    r.layout = rows; r.pad = pad; r.gap = gap; r.end = y;
    galFoot();
  }

  // the end of the list: what is still coming, what went wrong, or that this is all
  function galFoot() {
    const r = galEl, M = SCE.media, s = M.state, g = ui.gallery, n = galItems.length;
    const old = r.scroll.querySelector(':scope > .empty');
    if (old) old.remove();
    clear(r.foot);
    const busy = r.live && (s.loading || s.crawling);
    const pages = `${s.pages} page${s.pages === 1 ? '' : 's'}`;
    if (!n) {
      r.canvas.style.height = '0px';
      r.foot.remove();
      const narrowed = g.filter !== 'all' || g.from !== 'any' || !!g.q;
      const reset = () => { g.filter = 'all'; g.from = 'any'; g.q = ''; saveGalleryPrefs(); renderGallery(); };
      r.scroll.append(
        !s.peerId && !r.people.length ? emptyState('No conversation open', 'Open a private conversation on the site and its photos and videos are collected here.')
        : busy ? h('div', { class: 'empty' }, h('span', { class: 'spin' }), h('span', { text: `Reading the conversation… ${pages} so far` }))
        : r.live && s.failed ? emptyState('Could not read the conversation', s.note || 'The site did not answer.',
          h('button', { class: 'btn primary', text: 'Try again', 'data-g': 'retry', onclick: () => M.more() }))
        : narrowed ? emptyState(g.q ? 'Nothing matches' : 'Nothing of this kind', g.q ? 'No title or name holds these letters.' : 'Nothing here fits what is picked above.',
          h('button', { class: 'btn quiet', text: 'Show everything', 'data-g': 'reset', onclick: reset }))
        : r.live && !s.done ? emptyState('Nothing yet', 'No photo or video in the messages read so far.',
          h('button', { class: 'btn primary', text: 'Load whole history', onclick: () => M.resume() }))
        : emptyState('No photos or videos', 'Nothing of the kind was sent in this conversation.'));
      return;
    }
    r.canvas.style.height = (r.end + GAL_FOOT) + 'px';
    r.foot.style.top = r.end + 'px'; r.foot.style.height = GAL_FOOT + 'px';
    const count = `${n} item${n === 1 ? '' : 's'}`;
    if (!r.live) put(r.foot, h('span', { text: `${count} · from the saved list` }));
    else if (busy) put(r.foot, h('span', { class: 'spin' }), h('span', { text: `Reading older messages… ${pages} so far` }));
    else if (s.failed) put(r.foot, h('span', { class: 'note bad', style: 'margin:0', text: `${s.note || 'The site did not answer'}.` }),
      h('button', { class: 'btn', text: 'Try again', 'data-g': 'retry', onclick: () => M.more() }));
    else if (!s.done) put(r.foot, h('span', { text: 'Older messages load as you get here.' }),
      h('button', { class: 'btn quiet', text: 'Load more', 'data-g': 'more-page', onclick: () => M.more() }));
    else put(r.foot, h('span', { text: `That is all of it · ${count}` }));
    if (!r.foot.isConnected) r.canvas.append(r.foot);
  }

  // Put the rows around the screen into the document and take the others out.
  function galWindow() {
    const r = galEl;
    if (!r || !r.scroll.isConnected) return;
    const L = r.layout, top = r.scroll.scrollTop - 600, bot = r.scroll.scrollTop + r.scroll.clientHeight + 900;
    let lo = 0, hi = L.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (L[m].top + L[m].h < top) lo = m + 1; else hi = m; }
    const keep = new Set();
    for (let k = lo; k < L.length && L[k].top <= bot; k++) {
      keep.add(L[k].sig);
      if (!r.rows.has(L[k].sig)) { const el = galRow(L[k]); r.rows.set(L[k].sig, el); r.canvas.append(el); }
    }
    for (const [sig, el] of r.rows) {
      if (keep.has(sig)) continue;
      if (previewing && el.contains(previewing.tile)) stopPreview();
      el.remove(); r.rows.delete(sig);
    }
  }
  function galRow(row) {
    const r = galEl;
    if (row.label != null) {
      return h('div', { class: 'gal-day', style: `top:${row.top}px;height:${row.h}px` }, h('b', { text: row.label }), h('span', { text: String(row.count) }));
    }
    return h('div', { class: 'gal-row', style: `top:${row.top}px;height:${row.h}px;left:${r.pad}px;right:${r.pad}px;gap:${r.gap}px` },
      row.cells.map(c => galTile(galItems[c.i], row.loose ? `flex:none;width:${Math.round(c.a * row.h)}px` : `flex:${c.a} 1 0%`, c.a * row.h)));
  }
  // a thumbnail told us the real proportions of an item the site gave none for
  function galRelayoutSoon() {
    const r = galEl;
    if (!r || r.relay) return;
    r.relay = setTimeout(() => { r.relay = 0; if (galEl === r && ui.view === 'gallery') { galLayout(); galWindow(); } }, 300);
  }
  // Near the end of what is loaded, read one more page of the conversation.
  // Pages without media add nothing to the grid, so this runs again after every
  // page until the screen is full or the first message is reached.
  function galMore() {
    const r = galEl, M = SCE.media, s = M.state;
    if (!r || ui.view !== 'gallery' || !r.live || s.done || s.loading || s.crawling || s.failed) return;
    if (r.scroll.scrollHeight - r.scroll.scrollTop - r.scroll.clientHeight > 1000) return;
    const wait = 300 - (Date.now() - r.moreAt); // be gentle on the server
    if (wait > 0) { if (!r.moreTimer) r.moreTimer = setTimeout(() => { r.moreTimer = 0; galMore(); }, wait + 10); return; }
    r.moreAt = Date.now();
    M.more();
  }
  // after the viewer: the grid stands where the viewer left off
  function galReveal(it) {
    const r = galEl;
    if (!r || ui.view !== 'gallery' || !r.scroll.isConnected) return;
    const i = galItems.indexOf(it);
    const row = i < 0 ? null : r.layout.find(x => x.cells && x.cells.some(c => c.i === i));
    if (!row) return;
    const st = r.scroll.scrollTop, vh = r.scroll.clientHeight;
    if (row.top < st || row.top + row.h > st + vh) { r.scroll.scrollTop = Math.max(0, row.top - (vh - row.h) / 2); galWindow(); }
  }

  function saveGalleryPrefs() {
    const g = ui.gallery;
    try { localStorage.setItem('sce:gallery', JSON.stringify({ tile: g.tile, filter: g.filter, dedupe: g.dedupe, sort: g.sort, group: g.group, from: g.from })); } catch (e) {}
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
      const ph = h('span', { class: 'ph' }, h('span', { text: label || '' }));
      if (img.parentElement) img.replaceWith(ph); else img.remove();
    };
    img.addEventListener('error', fail);
    if (!list.length) { setTimeout(fail, 0); } else img.src = list[0];
    return img;
  }

  // A tile's picture: the preview, then the smaller thumbnail, then (photos)
  // the file itself. When every link is dead the message is read again for
  // fresh ones — two of those at a time at most, the redraw that follows
  // mends the rest — and only then does the placeholder show.
  let galRenewing = 0;
  function galThumb(it, label) {
    const M = SCE.media;
    const list = [it.thumb, it.micro, it.type === 'photo' && !M.isLocked(it) ? it.full : ''].filter((u, k, a) => u && a.indexOf(u) === k);
    const img = h('img', { loading: 'lazy', decoding: 'async', alt: '', draggable: false });
    let at = 0, renewed = false;
    const giveUp = () => {
      const ph = h('span', { class: 'ph' }, h('span', { text: label || '' }));
      if (img.parentElement) img.replaceWith(ph);
    };
    img.addEventListener('load', () => {
      img.classList.add('in');
      if (!it.ar && img.naturalWidth > 1 && img.naturalHeight > 1) { it.ar = Math.round(img.naturalWidth / img.naturalHeight * 1000) / 1000; galRelayoutSoon(); }
    });
    img.addEventListener('error', async () => {
      if (++at < list.length) { img.src = list[at]; return; }
      if (renewed || galRenewing >= 2 || !it.msgId) { giveUp(); return; }
      renewed = true; galRenewing++;
      let res = null;
      try { res = await M.refresh(it); } finally { galRenewing--; }
      if (res && res.changed && it.thumb && img.isConnected) img.src = it.thumb; else giveUp();
    });
    if (list.length) img.src = list[0]; else setTimeout(giveUp, 0);
    return img;
  }

  function galTile(it, style, w) {
    const M = SCE.media, vid = it.type === 'video', paid = M.isPaid(it);
    // a locked video that comes with its trailer is watchable: shown clear,
    // tagged "Trailer", and it plays the trailer — not hidden behind a lock
    const trailer = vid && !it.stream && !!it.trailer;
    const locked = M.isLocked(it) && !trailer;
    const what = vid ? 'Video' : 'Photo';
    const price = !paid ? '' : it.bought ? 'Bought' : it.cost ? fmt.amt(it.cost) : 'Paid';
    const who = galEl && galEl.scope === '*' ? personName(it.peerId) : '';
    const when = [dayLabel(dayKey(it.createdAt)), clock(it.createdAt)].filter(Boolean).join(', ');
    const tile = h('button', { class: 'gt' + (locked ? ' locked' : ''), type: 'button', 'data-key': it.key,
      style: style + (it.color ? `;background:${it.color}` : ''),
      title: [it.title || what, who, when].filter(Boolean).join(' · '),
      'aria-label': `${locked ? 'Locked ' + what.toLowerCase() : what}${it.title ? ', ' + it.title : ''}${who ? ', ' + who : ''}, ${when}${price ? ', ' + price : ''}`,
      onclick: () => openLightbox(galItems.indexOf(it)) },
      galThumb(it, vid ? (dur(it.duration) ? 'Video · ' + dur(it.duration) : 'Video') : 'Photo'),
      h('span', { class: 'top' },
        // a trailer gets one tag (narrow tiles have no room for two)
        trailer ? h('span', { class: 'tag paid', title: `Trailer only: the whole video is locked${price && !it.bought ? ' · ' + price : ''}` },
            icon('play'), w >= 150 && price && !it.bought ? `Trailer · ${price}` : 'Trailer')
          : vid ? h('span', { class: 'tag' }, icon('play'), dur(it.duration) || 'Video') : h('span'),
        !trailer && price && !locked ? h('span', { class: 'tag' + (it.bought ? ' new' : ' paid'), text: price }) : null),
      // locked: said on the tile, with what it costs — never a broken picture
      locked && h('span', { class: 'lock' }, h('i', null, icon('lock')),
        w >= 84 ? (it.cost ? h('b', { text: fmt.amt(it.cost) }) : h('span', { text: it.trailer ? 'Trailer' : 'Locked' })) : null),
      w >= 120 && (it.title || who) ? h('span', { class: 'bot' }, h('span', { class: 'ttl', text: it.title || who })) : null);
    if (vid && (it.stream || it.trailer)) {
      tile.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') startPreview(tile, it); });
      tile.addEventListener('pointerleave', stopPreview);
      tile.addEventListener('focus', () => startPreview(tile, it));
      tile.addEventListener('blur', stopPreview);
    }
    return tile;
  }

  // ----- viewer -----
  // One viewer for as long as it is open: stepping swaps the picture inside
  // it, so the bar and the filmstrip stay where they are. lb holds its parts
  // and what is on show; lb.token changes with every step so that a slow
  // load from the picture before never lands on the one after.
  let lb = null;
  const blobUrls = new Set(); // downloads handed to the browser, let go of soon after

  function lbDrop() { // stop what is on show and let go of it
    if (lb.hls) { try { lb.hls.destroy(); } catch (e) {} lb.hls = null; }
    if (lb.video) { const v = lb.video; try { v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {} lb.video = null; }
    lb.img = null; lb.token++;
    clearTimeout(lb.tapTimer);
    clear(lb.slide);
    lb.note.hidden = true; clear(lb.note);
    lb.busy.hidden = true;
  }
  function closeLightbox() {
    if (!lbEl) return;
    const it = lb.it;
    lbDrop();
    for (const im of lb.pre.values()) im.src = '';
    lb.pre.clear();
    lbEl.remove(); lbEl = null; lb = null;
    galReveal(it);
  }
  function stepLightbox(d) {
    if (!lb) return false;
    const n = lb.i + d;
    if (n < 0 || n >= galItems.length) return false;
    lbShow(n);
    return true;
  }
  const lbSnap = () => { lb.slide.classList.add('snap'); lb.slide.style.transform = ''; lbEl.style.removeProperty('--fade'); };
  const lbBusy = on => { if (lb) lb.busy.hidden = !on; };
  // a line over the picture when something did not work, with the way out
  function lbNote(text, action, fn) {
    clear(lb.note);
    lb.note.hidden = !text;
    if (text) put(lb.note, h('span', { text }), action && h('button', { class: 'btn', type: 'button', text: action, onclick: fn }));
  }
  function lbToChat(it) {
    const M = SCE.media, peer = String(it.peerId || M.state.peerId || '');
    // the open conversation is right under the gallery
    if (peer && peer === String(M.state.peerId || '')) { closeLightbox(); setView(null); return; }
    const name = M.nameOf(peer);
    if (SCE.openPeer) SCE.openPeer(peer, name);
    else if (name) window.open(`${location.origin}/${encodeURIComponent(name)}`, '_blank', 'noopener');
    else SCE.toast('Her name is not known yet. Open the conversation from the site’s messages.');
  }

  // Save the file under a name that says whose it is and when it was sent.
  // The file is fetched first, so the name sticks and the type the server
  // states picks the extension; a link that ran out is renewed once.
  function saveAs(href, name, tab) {
    const a = h('a', { href, download: name, rel: 'noopener' });
    if (tab) a.target = '_blank';
    a.style.display = 'none';
    document.body.append(a); a.click(); a.remove();
  }
  async function download(it, btn) {
    const M = SCE.media;
    let url = M.downloadUrl(it);
    if (!url) return;
    if (/\.m3u8(\?|$)/i.test(url)) { // a playlist of pieces, not one file
      try { await navigator.clipboard.writeText(url); SCE.toast('This one is a stream. Its link is copied: save it with VLC or yt-dlp.'); }
      catch (e) { window.open(url, '_blank', 'noopener'); }
      return;
    }
    const kids = btn ? [...btn.childNodes] : [];
    if (btn) { btn.disabled = true; clear(btn); btn.append(h('span', { class: 'spin' })); }
    // a blob, null when the server refused (the link ran out), undefined when
    // the file cannot be read from this page at all
    const grab = async u => {
      let refused = false;
      for (const credentials of ['omit', 'include']) {
        try {
          const res = await fetch(u, { credentials });
          if (res.ok) return await res.blob();
          if (res.status >= 400 && res.status < 500) refused = true;
        } catch (e) {}
      }
      return refused ? null : undefined;
    };
    try {
      let blob = await grab(url);
      if (blob === null) {
        const res = await M.refresh(it);
        if (res && res.changed && M.downloadUrl(it)) { url = M.downloadUrl(it); blob = await grab(url); }
      }
      if (blob) {
        const href = URL.createObjectURL(blob);
        blobUrls.add(href);
        saveAs(href, M.fileName(it, blob.type));
        setTimeout(() => { URL.revokeObjectURL(href); blobUrls.delete(href); }, 30000);
      } else if (blob === null) SCE.toast('The site no longer gives this file out.', 'bad');
      else saveAs(url, M.fileName(it), true); // the browser saves it itself, or shows it in a tab
    } finally {
      if (btn) { btn.disabled = false; clear(btn); btn.append(...kids); }
    }
  }

  function openLightbox(i) {
    if (!galItems[i]) return;
    stopPreview();
    if (!lbEl) buildLightbox();
    lbShow(i);
  }

  function buildLightbox() {
    const slide = h('div', { class: 'slide' });
    const stage = h('div', { class: 'stage' });
    const prev = h('button', { class: 'nav prev', type: 'button', 'aria-label': 'Previous', title: 'Previous (←)', onclick: () => stepLightbox(-1) }, icon('back'));
    const next = h('button', { class: 'nav next', type: 'button', 'aria-label': 'Next', title: 'Next (→)', onclick: () => stepLightbox(1) }, icon('chev'));
    const busy = h('div', { class: 'lb-spin', hidden: true }, h('span', { class: 'spin' }));
    const note = h('div', { class: 'lb-note', hidden: true, role: 'alert' });
    const title = h('h1'), sub = h('span', { class: 'muted small' }), acts = h('div', { class: 'lb-acts' });
    const side = h('div', { class: 'side' }), strip = h('div', { class: 'strip' });
    put(stage, slide, prev, next, busy, note);
    lbEl = h('div', { class: 'lb' + (ui.gallery.info ? ' info' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Viewer', tabIndex: -1 },
      h('div', { class: 'tools' }, h('div', { class: 'who' }, title, sub), acts, closeBtn(closeLightbox, 'Close the viewer (Esc)')),
      h('div', { class: 'lb-mid' }, stage, side),
      strip);
    lb = { i: 0, it: null, token: 0, slide, stage, prev, next, busy, note, title, sub, acts, side, strip,
      img: null, video: null, hls: null, scale: 1, tx: 0, ty: 0, pre: new Map(), tapTimer: 0, sLo: 0, sHi: -1, zoomTo: null };
    lbGestures(stage);
    root.append(lbEl);
    // the keys belong to the viewer from here on, not to the tile that opened it
    try { lbEl.focus({ preventScroll: true }); } catch (e) {}
  }

  function lbShow(i) {
    const M = SCE.media, it = galItems[i];
    if (!it || !lb) return;
    lbDrop();
    lb.i = i; lb.it = it; lb.scale = 1; lb.tx = lb.ty = 0;
    lb.slide.className = 'slide'; lb.slide.style.transform = '';
    lbEl.style.removeProperty('--fade');
    if (it.type !== 'video') lbPhoto(it);
    else if (it.stream || it.trailer) lbVideo(it);
    else lbLocked(it);
    lbChrome(false);
    lbPreload(i + 1); lbPreload(i - 1);
    // a control that just went away (a disabled arrow) must not take the keys with it
    const a = host.shadowRoot.activeElement;
    if (!a || a.disabled || !lbEl.contains(a)) { try { lbEl.focus({ preventScroll: true }); } catch (e) {} }
  }

  // what a locked item shows instead of a broken picture: that it is locked,
  // what it costs, and the way to the chat where it is bought
  function lockCard(it) {
    const vid = it.type === 'video';
    return h('div', { class: 'lockcard' },
      h('i', null, icon('lock')),
      h('b', { text: vid ? 'This video is locked' : 'This photo is locked' }),
      it.cost ? h('span', { class: 'gold', text: `${fmt.amt(it.cost)} · ${fmt.alt(it.cost)}` }) : null,
      h('span', { text: 'The site hands the file out once it is unlocked in the chat. After that it opens here.' }),
      h('div', { class: 'acts' },
        h('button', { class: 'btn primary', type: 'button', text: 'Go to the chat', onclick: () => lbToChat(it) }),
        h('button', { class: 'btn quiet', type: 'button', text: 'Check again', title: 'Read the message again: it may be unlocked by now',
          onclick: async e => {
            const b = e.currentTarget, token = lb.token;
            b.disabled = true;
            await SCE.media.refresh(it);
            if (!lb || lb.token !== token) return;
            if (SCE.media.isLocked(it)) { b.disabled = false; SCE.toast('Still locked.'); } else lbShow(lb.i);
          } })));
  }
  function lbLocked(it) {
    if (it.thumb) lb.slide.append(h('img', { class: 'back', src: it.thumb, alt: '', draggable: false }));
    lb.slide.append(lockCard(it));
  }

  // A photo: the preview at once (the grid already has it), the full picture
  // over it as soon as it is in. A dead link is renewed once before giving up.
  function lbPhoto(it) {
    const M = SCE.media, token = lb.token;
    if (M.isLocked(it)) return lbLocked(it);
    const full = M.downloadUrl(it);
    const low = it.thumb && it.thumb !== full ? it.thumb : '';
    const img = h('img', { class: 'pic', alt: it.title || 'Photo', draggable: false, decoding: 'async' });
    lb.img = img;
    lb.slide.append(img);
    const ready = lb.pre.get(it.key);
    if (ready && ready.complete && ready.naturalWidth && ready.src === full) { img.src = full; return; }
    if (low) img.src = low;
    lbBusy(true);
    const load = (url, mayRenew) => {
      const big = new Image();
      big.decoding = 'async';
      big.onload = () => {
        if (!lb || lb.token !== token) return;
        img.src = url; lbBusy(false);
        if (!it.ar && big.naturalHeight) it.ar = Math.round(big.naturalWidth / big.naturalHeight * 1000) / 1000;
      };
      big.onerror = async () => {
        if (!lb || lb.token !== token) return;
        if (mayRenew) {
          const res = await M.refresh(it);
          if (!lb || lb.token !== token) return;
          if (res && res.changed && M.downloadUrl(it)) return load(M.downloadUrl(it), false);
        }
        lbBusy(false);
        if (!low) img.remove();
        lbNote(low ? 'The full-size picture did not load. This is the preview.' : 'This picture did not load.', 'Try again',
          () => { lbNote(''); lbShow(lb.i); });
      };
      big.src = url;
    };
    load(full, true);
  }

  // A video with the browser's own controls. Streams go through hls.js where
  // the browser cannot play them itself; a link that ran out is renewed once.
  function lbVideo(it) {
    const M = SCE.media, token = lb.token;
    const v = h('video', { controls: true, playsInline: true, preload: 'metadata', poster: it.thumb || '' });
    lb.video = v;
    lb.slide.append(v);
    if (!it.stream) {
      lb.slide.append(h('div', { class: 'lb-flag' }, icon('lock'),
        h('span', { text: `Trailer · the whole video is locked${it.cost ? ' · ' + fmt.amt(it.cost) : ''}` })));
    }
    let renewed = false;
    const fail = async () => {
      if (!lb || lb.token !== token) return;
      if (!renewed) {
        renewed = true;
        const res = await M.refresh(it);
        if (!lb || lb.token !== token) return;
        if (res && res.changed && (it.stream || it.trailer)) return start();
      }
      const src = it.stream || it.trailer;
      lbNote('This video did not load. Its link may have run out.', 'Try again', () => { lbNote(''); lbShow(lb.i); });
      if (src) lb.note.append(h('button', { class: 'btn quiet', type: 'button', text: 'Open in a tab', onclick: () => window.open(src, '_blank', 'noopener') }));
    };
    const start = () => {
      const src = it.stream || it.trailer;
      if (lb.hls) { try { lb.hls.destroy(); } catch (e) {} lb.hls = null; }
      const isHls = /\.m3u8(\?|$)/i.test(src), H = globalThis.Hls;
      if (!isHls || v.canPlayType('application/vnd.apple.mpegurl')) v.src = src;
      else if (H && H.isSupported()) {
        const x = lb.hls = new H({ enableWorker: false });
        x.on(H.Events.ERROR, (ev, d) => { if (d && d.fatal) { try { x.destroy(); } catch (e) {} if (lb && lb.hls === x) lb.hls = null; fail(); } });
        x.loadSource(src);
        x.attachMedia(v);
      } else {
        lbNote('This browser cannot play this stream here.', 'Open in a tab', () => window.open(src, '_blank', 'noopener'));
        return;
      }
      const p = v.play();
      if (p && p.catch) p.catch(() => {}); // no autoplay here: the play button is right there
    };
    v.addEventListener('error', () => { if (!lb || lb.hls) return; fail(); });
    start();
  }

  // the neighbours are fetched ahead, so a step shows them at once; a handful
  // are kept, the oldest let go
  function lbPreload(i) {
    const M = SCE.media, it = galItems[i];
    if (!it || !lb || lb.pre.has(it.key)) return;
    const url = it.type === 'photo' && !M.isLocked(it) ? M.downloadUrl(it) : it.thumb;
    if (!url) return;
    const im = new Image();
    im.decoding = 'async';
    im.src = url;
    lb.pre.set(it.key, im);
    while (lb.pre.size > 6) {
      const k = lb.pre.keys().next().value;
      lb.pre.get(k).src = '';
      lb.pre.delete(k);
    }
  }

  // the list under the viewer changed (older messages came in, a filter):
  // stay on the same item, renumber, redraw the filmstrip
  function lbSync() {
    if (!lb || !lb.it) return;
    let i = galItems.indexOf(lb.it);
    if (i < 0) i = galItems.findIndex(x => x.key === lb.it.key && x.peerId === lb.it.peerId);
    if (i >= 0) { lb.i = i; lb.it = galItems[i]; } else lb.i = Math.max(0, Math.min(lb.i, galItems.length - 1));
    lbChrome(true);
  }

  // everything around the picture: who and when, the buttons, the details, the filmstrip
  function lbChrome(listChanged) {
    const M = SCE.media, it = lb.it, i = lb.i, n = galItems.length;
    const vid = it.type === 'video', locked = M.isLocked(it), paid = M.isPaid(it);
    const peer = String(it.peerId || M.state.peerId || ''), name = personName(peer);
    const here = !!peer && peer === String(M.state.peerId || '');
    const d = new Date(it.createdAt);
    const kind = vid ? (it.stream ? 'Video' : it.trailer ? 'Video trailer' : 'Locked video') : locked ? 'Locked photo' : 'Photo';
    lb.title.textContent = it.title || kind;
    lb.sub.textContent = [`${Math.min(i + 1, n)} of ${n}`, it.fromMe ? `You to ${name}` : name,
      isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })].filter(Boolean).join(' · ');
    lb.prev.disabled = i <= 0;
    lb.next.disabled = i >= n - 1;

    const url = M.downloadUrl(it), info = !!ui.gallery.info;
    const ib = (ic, label, k, fn) => h('button', { class: 'ib', type: 'button', 'aria-label': label, title: label, 'data-lb': k, onclick: fn }, icon(ic));
    const infoBtn = ib('info', 'Details (I)', 'info', () => {
      ui.gallery.info = !ui.gallery.info;
      lbEl.classList.toggle('info', ui.gallery.info);
      infoBtn.classList.toggle('on', ui.gallery.info);
      infoBtn.setAttribute('aria-pressed', String(ui.gallery.info));
    });
    infoBtn.classList.toggle('on', info);
    infoBtn.setAttribute('aria-pressed', String(info));
    clear(lb.acts);
    put(lb.acts, infoBtn,
      ib('chat', here ? 'Back to the conversation' : `Open ${name}'s page`, 'chat', () => lbToChat(it)),
      url && ib('ext', 'Open the original in a new tab', 'open', () => window.open(M.downloadUrl(it), '_blank', 'noopener')),
      url && ib('dl', it.type === 'video' && !it.stream ? 'Download the trailer (D)' : 'Download (D)', 'download', e => download(it, e.currentTarget)));

    const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { text: k }), h('span', { text: v })) : null;
    clear(lb.side);
    put(lb.side,
      kv('Type', kind + (it.bought ? ', bought' : '')),
      kv('Title', it.title),
      kv('Length', dur(it.duration)),
      kv('Price', paid ? (it.cost ? `${fmt.amt(it.cost)} (${fmt.alt(it.cost)})` : 'Paid') : 'Free'),
      kv('Sent', isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'full', timeStyle: 'short' })),
      kv('From', it.fromMe ? 'You' : name),
      kv('To', it.fromMe ? name : 'You'),
      kv('Sent as', it.mass ? 'A bulk message to everyone' : it.mass === false ? 'A private message' : ''),
      kv('File', url ? M.fileName(it) : ''),
      kv('Message', it.msgId ? String(it.msgId) : ''));
    lbStrip(listChanged);
  }

  // The filmstrip: the items around this one, this one in the middle. Only a
  // stretch of the list is in it; it is redrawn when the end of it comes near.
  function lbStrip(listChanged) {
    const M = SCE.media, s = lb.strip, i = lb.i, n = galItems.length, R = 30;
    const near = (i - lb.sLo < 8 && lb.sLo > 0) || (lb.sHi - i < 8 && lb.sHi < n - 1);
    const redraw = listChanged || near || i < lb.sLo || i > lb.sHi;
    if (redraw) {
      lb.sLo = Math.max(0, i - R); lb.sHi = Math.min(n - 1, i + R);
      clear(s);
      for (let k = lb.sLo; k <= lb.sHi; k++) {
        const x = galItems[k], locked = M.isLocked(x) && !(x.type === 'video' && x.trailer), src = x.micro || x.thumb;
        s.append(h('button', { class: locked ? 'locked' : '', type: 'button', 'data-i': String(k),
          'aria-label': `${k + 1} of ${n}, ${locked ? 'locked ' : ''}${x.type === 'video' ? 'video' : 'photo'}`,
          style: x.color ? `background:${x.color}` : '', onclick: () => lbShow(k) },
          src ? h('img', { src, alt: '', loading: 'lazy', draggable: false, onerror: e => e.currentTarget.remove() }) : null,
          locked ? icon('lock') : x.type === 'video' ? icon('play') : null));
      }
    }
    const was = s.querySelector('.cur');
    if (was) { was.classList.remove('cur'); was.removeAttribute('aria-current'); }
    const cur = s.children[i - lb.sLo];
    if (!cur) return;
    cur.classList.add('cur'); cur.setAttribute('aria-current', 'true');
    const left = cur.offsetLeft - (s.clientWidth - cur.offsetWidth) / 2;
    if (redraw || !s.scrollTo) s.scrollLeft = left; else s.scrollTo({ left, behavior: 'smooth' });
  }

  // ----- the viewer's hands -----
  // Pointer events cover mouse, pen and fingers alike:
  //   a photo      pinch, wheel or double tap/click to zoom; drag to move it when zoomed
  //   not zoomed   drag sideways for the next/previous one, pull down to close
  //   a tap        (touch) clears the screen down to the picture; a click beside it closes
  // A video keeps its own controls: a drag that starts on its control bar, or
  // any drag with the mouse, is left to the player.
  function lbGestures(stage) {
    const pts = new Map();
    let g = null, lastTap = null;
    const paint = () => {
      const im = lb.img;
      if (!im) return;
      im.style.transform = lb.scale === 1 ? '' : `translate(${lb.tx}px,${lb.ty}px) scale(${lb.scale})`;
      im.classList.toggle('zoomed', lb.scale > 1);
    };
    // the picture's own box inside the stage at scale 1
    const box = () => {
      const W = stage.clientWidth, H = stage.clientHeight, im = lb.img;
      const a = im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : (lb.it && lb.it.ar) || 1;
      let w = W, hh = W / a;
      if (hh > H) { hh = H; w = H * a; }
      return { W, H, w, h: hh };
    };
    const clamp = () => {
      const b = box(), mx = Math.max(0, (b.w * lb.scale - b.W) / 2), my = Math.max(0, (b.h * lb.scale - b.H) / 2);
      lb.tx = Math.min(mx, Math.max(-mx, lb.tx)); lb.ty = Math.min(my, Math.max(-my, lb.ty));
    };
    // zoom to s, keeping the point (cx, cy) — measured from the stage's middle — under the finger
    const zoomTo = (s, cx, cy, ease) => {
      const im = lb.img;
      if (!im) return;
      s = Math.min(6, Math.max(1, s));
      const k = s / lb.scale;
      lb.tx = cx - (cx - lb.tx) * k; lb.ty = cy - (cy - lb.ty) * k; lb.scale = s;
      if (s === 1) lb.tx = lb.ty = 0;
      clamp();
      if (ease) { im.classList.add('ease'); setTimeout(() => im.classList.remove('ease'), 220); }
      paint();
    };
    lb.zoomTo = zoomTo;
    const mid = (x, y) => { const r = stage.getBoundingClientRect(); return [x - r.left - r.width / 2, y - r.top - r.height / 2]; };
    const inPicture = (x, y) => {
      if (!lb.img) return false;
      const b = box(), [cx, cy] = mid(x, y);
      return Math.abs(cx) <= b.w / 2 && Math.abs(cy) <= b.h / 2;
    };

    stage.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const t = e.target;
      if (t.closest('button,a,.lockcard,.lb-note')) return;
      const onVideo = t.tagName === 'VIDEO';
      if (onVideo && (e.pointerType === 'mouse' || e.clientY > t.getBoundingClientRect().bottom - 76)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!onVideo) { try { stage.setPointerCapture(e.pointerId); } catch (err) {} }
      if (pts.size === 1) {
        g = { x: e.clientX, y: e.clientY, t: performance.now(), tx: lb.tx, ty: lb.ty, mode: '', dx: 0, dy: 0, touch: e.pointerType !== 'mouse', onVideo };
      } else if (pts.size === 2 && lb.img) {
        const [a, b] = [...pts.values()];
        lb.slide.style.transform = ''; lbEl.style.removeProperty('--fade');
        g = { mode: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: lb.scale };
      }
    });
    stage.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId);
      if (!p || !g) return;
      p.x = e.clientX; p.y = e.clientY;
      if (g.mode === 'pinch') {
        if (pts.size < 2) return;
        const [a, b] = [...pts.values()];
        const [cx, cy] = mid((a.x + b.x) / 2, (a.y + b.y) / 2);
        zoomTo(g.s * Math.hypot(a.x - b.x, a.y - b.y) / g.d, cx, cy);
        return;
      }
      g.dx = e.clientX - g.x; g.dy = e.clientY - g.y;
      if (!g.mode) {
        if (Math.hypot(g.dx, g.dy) < 8) return;
        g.mode = lb.scale > 1 ? 'pan' : Math.abs(g.dx) > Math.abs(g.dy) ? 'nav' : g.dy > 0 && g.touch ? 'close' : 'none';
        lb.slide.classList.remove('snap');
      }
      if (g.mode === 'pan') { lb.tx = g.tx + g.dx; lb.ty = g.ty + g.dy; clamp(); paint(); }
      else if (g.mode === 'nav') {
        const edge = (g.dx > 0 && lb.i <= 0) || (g.dx < 0 && lb.i >= galItems.length - 1); // nothing that way: it gives a little, no more
        lb.slide.style.transform = `translateX(${edge ? g.dx / 3 : g.dx}px)`;
      } else if (g.mode === 'close') {
        const dy = Math.max(0, g.dy);
        lb.slide.style.transform = `translateY(${dy}px) scale(${Math.max(.82, 1 - dy / 1600)})`;
        lbEl.style.setProperty('--fade', String(Math.max(.3, 1 - dy / 420)));
      }
    });
    const tap = (e, q) => {
      const now = performance.now();
      if (lb.img && lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
        clearTimeout(lb.tapTimer); lastTap = null;
        const [cx, cy] = mid(e.clientX, e.clientY);
        zoomTo(lb.scale > 1 ? 1 : 2.5, cx, cy, true);
        return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
      clearTimeout(lb.tapTimer);
      if (q.touch) lb.tapTimer = setTimeout(() => { if (lbEl) lbEl.classList.toggle('bare'); }, 330);
      else if (lb.scale === 1 && !e.target.closest('video,.lockcard') && !inPicture(e.clientX, e.clientY)) closeLightbox(); // a click beside the picture
    };
    const end = e => {
      if (!pts.delete(e.pointerId) || !g || !lb) return;
      if (g.mode === 'pinch') {
        if (lb.scale < 1.06) zoomTo(1, 0, 0, true);
        // one finger left: it goes on moving the picture
        if (pts.size === 1) { const [a] = [...pts.values()]; g = { x: a.x, y: a.y, t: 0, tx: lb.tx, ty: lb.ty, mode: lb.scale > 1 ? 'pan' : 'none', dx: 0, dy: 0, touch: true }; }
        else g = null;
        return;
      }
      if (pts.size) return;
      const q = g, dt = Math.max(1, performance.now() - q.t), cancelled = e.type === 'pointercancel';
      g = null;
      if (q.mode === 'nav') {
        const far = Math.abs(q.dx) > Math.min(90, stage.clientWidth * .22) || (Math.abs(q.dx) > 24 && Math.abs(q.dx) / dt > .5);
        if (!(far && !cancelled && stepLightbox(q.dx < 0 ? 1 : -1))) lbSnap();
      } else if (q.mode === 'close') {
        if (!cancelled && (q.dy > 110 || (q.dy > 40 && q.dy / dt > .6))) closeLightbox(); else lbSnap();
      } else if (!q.mode && !cancelled && dt < 350 && !q.onVideo) tap(e, q);
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('dragstart', e => e.preventDefault());
  }
  // the wheel zooms a photo around the pointer (the page's listener passes it on)
  function lbWheel(e) {
    if (!lb || !lb.img || !lb.zoomTo) return;
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.includes(lb.stage)) return;
    const r = lb.stage.getBoundingClientRect();
    const step = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    lb.zoomTo(lb.scale * Math.exp(-step / 320), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
  }
  // ← → step, Space plays/pauses a video or goes on from a photo, Home/End,
  // + − 0 zoom, I details, D download. True when the key was the viewer's.
  function lbKey(e) {
    const a = host.shadowRoot.activeElement, k = e.key;
    const onControl = !!a && a !== lbEl && /^(BUTTON|A|INPUT|SELECT|VIDEO)$/.test(a.tagName);
    if (k === 'ArrowLeft' || k === 'ArrowRight') { stepLightbox(k === 'ArrowLeft' ? -1 : 1); return true; }
    if (k === ' ' || k === 'Spacebar') {
      if (onControl) return false; // the button or the player in focus takes it
      if (lb.video) { if (lb.video.paused) { const p = lb.video.play(); if (p && p.catch) p.catch(() => {}); } else lb.video.pause(); }
      else stepLightbox(1);
      return true;
    }
    if (k === 'Home') { lbShow(0); return true; }
    if (k === 'End') { lbShow(galItems.length - 1); return true; }
    if (lb.img && lb.zoomTo && (k === '+' || k === '=' || k === '-' || k === '0')) {
      lb.zoomTo(k === '0' ? 1 : lb.scale * (k === '-' ? 1 / 1.5 : 1.5), 0, 0, true);
      return true;
    }
    if (k === 'i' || k === 'I') { const b = lb.acts.querySelector('[data-lb="info"]'); if (b) b.click(); return true; }
    if (k === 'd' || k === 'D') { const b = lb.acts.querySelector('[data-lb="download"]'); if (b && !b.disabled) b.click(); return true; }
    return false;
  }

  // ---------- wiring ----------
  let raf = 0;
  const dirty = new Set();
  function schedule(what) {
    dirty.add(what);
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      // don't rebuild the panel under an input the user is typing in
      const active = host && host.shadowRoot.activeElement;
      const typing = panelEl && active && panelEl.contains(active) && /INPUT|SELECT/.test(active.tagName) && active.type !== 'range';
      if (dirty.has('panel') && !typing) renderPanel();
      if (dirty.has('finder')) renderFinder();
      if (dirty.has('gallery')) renderGallery();
      if (dirty.has('performer')) renderPerformer();
      if (dirty.has('purge')) renderPurge();
      if (dirty.has('place')) place();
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
    renderRecInto: container => { recTarget = container; container.textContent = ''; tabRec(container); },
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
    // toggle()        open or close the panel where it was left
    // toggle('rec')   open it on that tab: tokens | room | rec | giveaway | media | settings
    // toggle('settings', 'chat')  …and on that Settings page
    toggle(tab, page) {
      if (tab && TABS.some(t => t[0] === tab)) { ui.tab = tab; ui.page = tab === 'settings' && PAGES.some(p => p[0] === page) ? page : null; togglePanel(true); }
      else togglePanel();
    },
    close() { if (lbEl) closeLightbox(); if (ui.view) setView(null); if (ui.open) togglePanel(false); },
    // what is on screen right now, for the header button's pressed state
    state: () => ({ open: ui.open, tab: ui.tab, page: ui.page, view: ui.view }),
  };
  SCE.on('spam', () => { if (ui.tab === 'room' || ui.tab === 'settings') schedule('panel'); });
  SCE.on('counter', () => schedule('panel'));
  SCE.on('show', () => { if (ui.open && ui.tab === 'tokens') schedule('panel'); });
  SCE.on('settings', () => { schedule('place'); schedule('panel'); schedule('finder'); schedule('gallery'); schedule('performer'); });
  // the filter log is live while the panel is open on it
  SCE.on('filterLog', () => { if (ui.open && ui.tab === 'settings') schedule('panel'); });
  SCE.on('counter', () => schedule('performer'));
  SCE.on('lottery', () => { if (ui.open) schedule('panel'); });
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
