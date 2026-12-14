// SC Enhancer — in-page integration. Nothing here floats over the page: every
// control lives inside one of the site's own containers, in the site's own
// look (its fonts, its greys, its pill and tab shapes), and takes no room away
// from the site's buttons:
//   header (.header-top .nav-right)        → one icon button that opens the panel
//   sub-header (.header-sub), phones only  → the same button, where the top bar is full
//   header (.nav-left), wide screens only  → "Find" beside the site's own links
//   room bar (.view-cam-controls-wrapper__left) → ONE button: stream health,
//       recording state, show clock; it opens the room menu (recorder, player
//       tools, VR views, stream details, chat filter, shortcuts)
//   room bar, second line (.view-cam-controls) → the money line, in the flow
//   chat tab bar (.model-chat-nav)         → Income and Recorder tabs, drawn
//       like the site's tabs (icon + label; icon only on the phone rail)
//   model cards                            → REC / DRM tags in the site's badge row
//   DM header, Messages heading, users tab → Media, Clean up, audience details
// Everything is plain light-DOM markup that inherits the site's font and
// colours, and is re-attached whenever the site re-renders the area.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  if (window.top !== window) return;

  // Colours, radii and sizes are the site's own (taken from its stylesheets):
  // bars #303133, raised pills #414141 (radius 90px), chat #262626, menus and
  // tooltips #2e2e2e, text #f8f8f8, quiet text rgba(255,255,255,.5), the tab
  // underline #c22934, green #82c043, gold #feb601, badges rgba(0,0,0,.7) with
  // a 4px radius. The light set is used when the page itself is light.
  const CSS = `
    :root{--sce-bg:#262626;--sce-bar:#303133;--sce-raise:#414141;--sce-raise-h:#4e4e4e;--sce-menu:#2e2e2e;
      --sce-line:rgba(255,255,255,.08);--sce-text:#f8f8f8;--sce-dim:rgba(255,255,255,.5);--sce-hover:rgba(255,255,255,.06);
      --sce-red:#d7313c;--sce-accent:#c22934;--sce-green:#82c043;--sce-gold:#feb601;--sce-blue:#69a8e0;--sce-pink:#fa5365;
      --sce-shadow:0 20px 30px rgba(0,0,0,.3)}
    html.sce-light{--sce-bg:#fff;--sce-bar:#f1f1f1;--sce-raise:#e4e4e4;--sce-raise-h:#d6d6d6;--sce-menu:#fff;
      --sce-line:rgba(0,0,0,.1);--sce-text:#101010;--sce-dim:rgba(0,0,0,.55);--sce-hover:rgba(0,0,0,.05);
      --sce-green:#61922f;--sce-gold:#a87400;--sce-shadow:0 12px 30px rgba(0,0,0,.18)}

    .sce-ico{width:16px;height:16px;flex:none;display:block;fill:currentColor}
    .sce-dot{width:8px;height:8px;border-radius:50%;flex:none;background:#9aa1af}
    .sce-good{background:var(--sce-green)}.sce-warn{background:var(--sce-gold)}.sce-bad{background:var(--sce-pink)}.sce-idle{background:#9aa1af}
    @keyframes sce-blink{50%{opacity:.35}}
    @keyframes sce-feedin{from{opacity:0}to{opacity:1}}

    /* a room moving on its card, while the pointer rests on it (never on touch) */
    .sce-hoverfeed{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;
      background:#000;border-radius:inherit;pointer-events:none;animation:sce-feedin .25s ease-out}

    /* header: drawn as one of the site's own icon buttons (44 x 54, 16px icon) */
    .sce-hbtn{display:flex;align-items:center;justify-content:center;gap:6px;flex:none;position:relative;box-sizing:border-box;
      height:54px;min-width:44px;padding:0 14px;margin:0;border:0;background:none;color:rgba(255,255,255,.8);
      font:inherit;font-size:12px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}
    .sce-hbtn:hover{color:#fff}
    .sce-hbtn:focus-visible,.sce-rbtn:focus-visible,.sce-find button:focus-visible{outline:2px solid currentColor;outline-offset:-3px}
    .sce-hbtn small{font-size:12px;font-weight:500;opacity:.85}
    .sce-hbtn small:empty{display:none}
    .sce-hbtn.sce-over::after{content:"";position:absolute;top:14px;left:50%;margin-left:5px;width:7px;height:7px;border-radius:50%;background:var(--sce-gold)}
    .sce-hbtn--sub{display:none;height:42px;width:44px;padding:0;color:inherit;opacity:.65}
    .sce-hbtn--sub:hover{color:inherit;opacity:1}
    .sce-hbtn--flow{display:flex;width:44px;height:44px;padding:0;margin-left:auto;color:inherit}
    .sce-hbtn--flow small{display:none}
    .sce-hbtn--sub small{display:none}
    @media (max-width:1279px){.sce-hbtn small{display:none}}
    @media (max-width:479px){.sce-hbtn--top{display:none}.sce-hbtn--sub{display:flex}}

    /* "Find", shaped like the site's "Top Models" link beside it */
    .sce-find{display:flex;flex:none}
    .sce-find button{display:flex;align-items:center;gap:8px;height:54px;padding:0 18px;margin:0;border:0;background:none;
      color:rgba(255,255,255,.8);font:inherit;font-size:14px;cursor:pointer;white-space:nowrap}
    .sce-find button:hover{color:#fff}
    @media (max-width:1439px){.sce-find span{display:none}}
    @media (max-width:1023px){.sce-find{display:none}}

    /* the room button: the site's grey pill (as its favourites pill), 38px */
    .sce-rbtn{display:inline-flex;align-items:center;gap:8px;flex:none;align-self:center;position:relative;box-sizing:border-box;
      height:38px;max-width:100%;padding:0 12px 0 11px;margin:0;border:0;border-radius:90px;background:var(--sce-raise);
      color:var(--sce-text);font:inherit;font-size:14px;font-weight:500;line-height:1;white-space:nowrap;cursor:pointer;
      -webkit-tap-highlight-color:transparent;transition:background-color .12s}
    .sce-rbtn:hover,.sce-rbtn[aria-expanded="true"]{background:var(--sce-raise-h)}
    .sce-rbtn .sce-ico{width:18px;height:18px;opacity:.9}
    .sce-rbtn-label{opacity:.8;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
    .sce-rbtn-label:empty{display:none}
    .sce-rbtn .sce-dot{position:absolute;left:24px;top:8px;box-shadow:0 0 0 2px var(--sce-raise)}
    .sce-rbtn .sce-dot.sce-idle{display:none}
    .sce-rbtn-rec{display:none;font-size:11px;font-weight:700;letter-spacing:.04em;color:var(--sce-dim)}
    .sce-rbtn-recdot{display:none;flex:none;width:8px;height:8px;margin-right:-3px;border-radius:50%;background:var(--sce-dim)}
    .sce-rbtn.sce-added .sce-rbtn-rec,.sce-rbtn.sce-recording .sce-rbtn-rec{display:inline}
    .sce-rbtn.sce-added .sce-rbtn-recdot,.sce-rbtn.sce-recording .sce-rbtn-recdot{display:block}
    .sce-rbtn.sce-recording .sce-rbtn-rec{color:var(--sce-pink)}
    .sce-rbtn.sce-recording .sce-rbtn-recdot{background:var(--sce-pink);animation:sce-blink 1.2s infinite}
    .sce-rbtn.sce-inshow .sce-rbtn-label{opacity:1;color:var(--sce-pink);font-weight:700}
    .sce-rbtn.sce-low .sce-rbtn-label{color:var(--sce-gold);animation:sce-blink 1.6s infinite}
    /* no room for the words (measured, see fitRoom): the icon and its two
       dots say it — health top right, recording bottom right */
    .sce-rbtn[data-compact]{width:40px;min-width:40px;padding:0;justify-content:center}
    .sce-rbtn[data-compact] .sce-rbtn-label,.sce-rbtn[data-compact] .sce-rbtn-rec{display:none}
    .sce-rbtn[data-compact] .sce-dot{left:auto;right:6px;top:6px}
    .sce-rbtn[data-compact] .sce-rbtn-recdot{position:absolute;right:6px;bottom:6px;margin:0;box-shadow:0 0 0 2px var(--sce-raise)}
    .sce-rbtn[data-compact].sce-inshow{box-shadow:inset 0 0 0 2px var(--sce-pink)}
    .sce-rbtn[data-compact].sce-low{box-shadow:inset 0 0 0 2px var(--sce-gold)}
    @media (max-width:1023px),(pointer:coarse){.sce-rbtn{height:40px}}
    @media (max-width:479px){.sce-rbtn{height:40px;background:rgba(0,0,0,.5)}
      .sce-rbtn .sce-dot,.sce-rbtn[data-compact] .sce-rbtn-recdot{box-shadow:none}}
    @media (prefers-reduced-motion:reduce){.sce-rbtn *,.sce-strip *{animation:none!important}}

    /* the money line: a second line of the room bar, in the flow, in the site's
       small grey type. On small screens it only shows while a show is running. */
    .sce-strip{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 16px;align-self:stretch;box-sizing:border-box;
      min-height:0;padding:0 14px 10px;margin:-2px 0 0;border:0;background:none;color:var(--sce-dim);
      font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer;-webkit-tap-highlight-color:transparent}
    .sce-strip:hover{color:var(--sce-text)}
    .sce-strip:empty{display:none}
    .sce-stat{white-space:nowrap}
    .sce-stat b{color:var(--sce-text);font-weight:600;font-variant-numeric:tabular-nums;margin-left:5px}
    .sce-stat-room b{color:var(--sce-gold)}
    .sce-stat-cut b{color:var(--sce-green)}
    .sce-stat-show,.sce-stat-show b{color:var(--sce-pink)}
    .sce-stat-away b,.sce-stat-warn b{color:var(--sce-gold)}
    .sce-strip.sce-low .sce-stat-warn{animation:sce-blink 1.6s infinite}
    @media (max-width:1023px){.sce-strip:not(.sce-strip--live):not(.sce-strip--menu){display:none}.sce-strip{min-height:40px;align-items:center;padding:0 12px 6px}}
    .sce-strip.sce-strip--menu::before{content:"SC Enhancer ▾";color:var(--sce-text);font-weight:600}
    .sce-rbtn[data-out]{display:none!important}

    /* the room menu: one sheet for everything secondary. Opened by the room
       button, closed by a tap anywhere else; on phones it is a bottom sheet. */
    .sce-menu-back{position:fixed;inset:0;z-index:2147483000;background:transparent}
    .sce-menu{position:fixed;z-index:2147483001;box-sizing:border-box;width:304px;max-width:calc(100vw - 16px);overflow:auto;
      overscroll-behavior:contain;padding:6px;border-radius:12px;background:var(--sce-menu);color:var(--sce-text);
      box-shadow:var(--sce-shadow),0 0 0 1px var(--sce-line);font:inherit;font-size:13px;line-height:1.35;text-align:left;
      scrollbar-width:thin;outline:0}
    .sce-menu *{box-sizing:border-box}
    .sce-menu button{font:inherit;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
    .sce-menu button:focus-visible{outline:2px solid var(--sce-blue);outline-offset:-2px}
    .sce-menu-head{display:flex;align-items:center;gap:8px;padding:4px 4px 4px 10px;min-height:40px}
    .sce-menu-head b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:600}
    .sce-menu-x{width:40px;height:40px;flex:none;border:0;border-radius:50%;background:none;font-size:20px;line-height:1;opacity:.6}
    .sce-menu-x:hover{background:var(--sce-hover);opacity:1}
    .sce-mh{padding:12px 10px 4px;font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--sce-dim)}
    .sce-mi{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:6px 10px;border:0;border-radius:8px;
      background:none;text-align:left}
    .sce-mi:hover{background:var(--sce-hover)}
    .sce-mi-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
    .sce-mi-t>span{overflow:hidden;text-overflow:ellipsis}
    .sce-mi small{color:var(--sce-dim);font-size:11.5px;line-height:1.3}
    .sce-mi-v{flex:none;color:var(--sce-dim);font-variant-numeric:tabular-nums}
    .sce-mi.sce-danger .sce-mi-t>span{color:var(--sce-pink)}
    .sce-sw{flex:none;width:38px;height:22px;padding:3px;border-radius:20px;background:#1c1d1e;transition:background-color .2s}
    .sce-sw::after{content:"";display:block;width:16px;height:16px;border-radius:50%;background:#717171;transition:transform .2s,background-color .2s}
    html.sce-light .sce-sw{background:#c9c9c9}html.sce-light .sce-sw::after{background:#fff}
    .sce-mi[aria-checked="true"] .sce-sw{background:#97c02e}
    .sce-mi[aria-checked="true"] .sce-sw::after{transform:translateX(16px);background:#2f2f2f}
    .sce-seg{display:flex;flex-wrap:wrap;gap:6px;padding:4px 10px 8px}
    .sce-seg button{flex:1 1 auto;min-height:36px;padding:0 12px;border:0;border-radius:8px;background:var(--sce-raise);
      font-size:13px;font-weight:500;white-space:nowrap}
    .sce-seg button:hover{background:var(--sce-raise-h)}
    .sce-seg button[aria-pressed="true"]{background:var(--sce-text);color:var(--sce-menu)}
    .sce-kv{margin:2px 10px 8px;padding:8px 10px;border-radius:8px;background:var(--sce-hover);font-size:12px;font-variant-numeric:tabular-nums}
    .sce-kv div{display:flex;justify-content:space-between;gap:16px;padding:1px 0}
    .sce-kv span:first-child{color:var(--sce-dim)}
    .sce-adjust{margin:0 10px 8px;padding:8px 10px;border-radius:8px;background:var(--sce-hover)}
    .sce-adjust label{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:32px;font-size:12px}
    .sce-adjust input{flex:1;max-width:160px;min-width:0;accent-color:var(--sce-green)}
    .sce-adjust button{min-height:32px;padding:0 12px;margin-top:4px;border:0;border-radius:8px;background:var(--sce-raise)}
    .sce-showbox{margin:2px 4px 6px;padding:10px 12px;border-radius:8px;background:var(--sce-hover);border-left:3px solid var(--sce-pink);
      font-variant-numeric:tabular-nums}
    .sce-showbox.sce-low{border-left-color:var(--sce-gold)}
    .sce-priv-head{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--sce-pink);font-weight:700}
    .sce-priv-time{font-size:26px;font-weight:700;line-height:1.1;margin:2px 0 6px}
    .sce-priv-row{display:flex;justify-content:space-between;gap:14px;padding:1px 0;font-size:12.5px}
    .sce-priv-row span{color:var(--sce-dim)}
    .sce-priv-row b{font-weight:600}
    .sce-priv-cost b{color:var(--sce-pink)}.sce-priv-her b{color:var(--sce-green)}.sce-priv-warn b{color:var(--sce-gold)}
    .sce-menu-note{margin:2px 10px 6px;padding:8px 10px;border-radius:8px;background:rgba(215,49,60,.18);font-size:12px}
    @media (max-width:479px){
      .sce-menu{left:8px!important;right:8px!important;top:auto!important;bottom:calc(8px + env(safe-area-inset-bottom,0px))!important;
        width:auto;max-width:none;max-height:min(76vh,calc(100vh - 70px))!important;border-radius:16px;padding:8px}
      .sce-menu-back{background:rgba(0,0,0,.5)}
      .sce-mi{min-height:44px}.sce-seg button{min-height:40px}.sce-adjust label{min-height:40px}.sce-adjust button{min-height:40px}}
    @media (pointer:coarse){.sce-mi{min-height:44px}.sce-seg button{min-height:40px}}

    /* our two tabs in the chat's tab bar: the site's own tab classes do the
       layout (48px row on wide screens, a 52px icon rail on phones) */
    .sce-tab{flex:0 0 auto;min-width:0;-webkit-tap-highlight-color:transparent}
    .sce-tab .sce-ico{width:18px;height:18px;margin-right:8px}
    .sce-tab .model-chat-nav-item-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .sce-tab .sce-tab-count{margin-left:6px;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
    .sce-tab .sce-tab-count:empty{display:none}
    .sce-tab.sce-on{color:var(--sce-text)!important;box-shadow:inset 0 -2px var(--sce-accent)}
    .sce-tab.sce-rec-live{color:var(--sce-pink)!important}
    .sce-tab.sce-rec-live .sce-ico{animation:sce-blink 1.4s ease-in-out infinite}
    [data-sce-tabs] .sce-tab{padding:0 12px!important;margin-left:4px!important}
    [data-sce-tabs] .sce-tab .model-chat-nav-item-label{display:none}
    [data-sce-tabs] .sce-tab .sce-ico{margin-right:0}
    [data-sce-tabs="tighter"] .sce-tab .sce-tab-count,[data-sce-tabs="one"] .sce-tab .sce-tab-count{display:none}
    [data-sce-tabs="one"] .sce-rec-tab,[data-sce-tabs="none"] .sce-tab:not(.sce-menu-tab){display:none!important}
    [data-sce-rail="one"] .sce-rec-tab,[data-sce-rail="none"] .sce-tab:not(.sce-menu-tab),[data-sce-rail="gone"] .sce-tab{display:none!important}
    @media (max-width:1023px){
      .sce-tab .sce-ico{width:20px;height:20px;margin:0}
      .sce-tab .sce-tab-count{margin:5px 0 0;font-size:10px;line-height:10px;max-width:48px;overflow:hidden}
      .sce-tab.sce-on{box-shadow:inset 2px 0 var(--sce-accent)}}
    @media (prefers-reduced-motion:reduce){.sce-tab.sce-rec-live .sce-ico{animation:none}}

    /* small quiet buttons inside the site's own headings (Media, Clean up) */
    .sce-btn{display:inline-flex;align-items:center;gap:6px;flex:none;align-self:center;box-sizing:border-box;height:32px;padding:0 12px;
      margin:0 4px;border:0;border-radius:90px;background:var(--sce-raise);color:inherit;font:inherit;font-size:13px;font-weight:500;
      line-height:1;white-space:nowrap;cursor:pointer;-webkit-tap-highlight-color:transparent}
    .sce-btn:hover{background:var(--sce-raise-h)}
    .sce-btn:focus-visible{outline:2px solid currentColor;outline-offset:1px}
    .sce-btn small{font-size:12px;font-weight:500;opacity:.7}
    @media (max-width:1023px),(pointer:coarse){.sce-btn{height:40px;padding:0 14px}}

    .sce-tr{display:block;margin-top:2px;opacity:.82;font-style:italic;font-size:.95em}
    .sce-tr::before{content:"↳ ";opacity:.6;font-style:normal}

    .sce-aud{margin:14px 16px 20px;padding-top:12px;border-top:1px solid var(--sce-line);font-size:13px;line-height:1.4}
    .sce-aud-title{font-weight:600;font-size:14px;margin-bottom:8px}
    .sce-aud-counts{display:flex;flex-wrap:wrap;gap:6px 14px;margin-bottom:10px;color:var(--sce-dim)}
    .sce-aud-count b{font-weight:600;color:var(--sce-text)}
    .sce-aud-row{display:flex;align-items:center;gap:8px;padding:5px 0;min-height:28px}
    .sce-aud-lvl{flex:none;min-width:26px;height:20px;padding:0 5px;border-radius:4px;background:#5b5b5b;color:#fff;
      font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
    .sce-league-diamond{background:#8a4cff}.sce-league-platinum{background:#3aa0d8}.sce-league-gold{background:#d49a1a}
    .sce-league-silver{background:#8e95a3}.sce-league-bronze{background:#a9663a}
    .sce-aud-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-aud-tags{display:flex;flex-wrap:wrap;gap:4px;margin-left:auto;justify-content:flex-end}
    .sce-aud-tag{padding:2px 7px;border-radius:4px;font-size:11px;font-weight:600;background:var(--sce-hover)}
    .sce-aud-tag.u{background:rgba(254,182,1,.22)}.sce-aud-tag.g{background:rgba(130,192,67,.22)}
    .sce-aud-tag.f{background:rgba(250,83,101,.26)}.sce-aud-tag.k{background:rgba(105,168,224,.26)}.sce-aud-tag.t{background:rgba(254,182,1,.3)}
    .sce-aud-note{margin-top:10px;color:var(--sce-dim);font-size:12px}
    @media (max-width:479px){.sce-aud{margin:12px 10px 16px}.sce-aud-row{flex-wrap:wrap}}

    [data-sce-usd]~.tokens-abbreviation,[data-sce-usd]~.player-tokens-button__tokens-abbreviation{display:none!important}

    html.sce-blur img,html.sce-blur video,html.sce-blur canvas,html.sce-blur [style*="background-image"]{
      filter:blur(var(--sce-blur,24px))!important}
    html.sce-blur.sce-peek img:hover,html.sce-blur.sce-peek video:hover,html.sce-blur.sce-peek canvas:hover,
    html.sce-blur.sce-peek [style*="background-image"]:hover{filter:none!important}
  `;

  // Laid over the income / recorder views that performer.js styles (appended
  // after its rules): the site's surfaces and radii, and room for the tab bar
  // whichever way it runs — a row on top on wide screens, a rail at the left
  // on phones.
  const CSS_AFTER = `
    .sce-income{--surface:var(--sce-hover);--raise:var(--sce-raise);--line:var(--sce-line);--dim:var(--sce-dim);
      --accent:var(--sce-accent);--good:var(--sce-green);--warn:var(--sce-gold);--bad:var(--sce-pink);--text:var(--sce-text);
      top:var(--sce-nav-t,48px);left:var(--sce-nav-l,0px);z-index:2;font-family:inherit;border-radius:0 0 12px 12px}
    .sce-income .card,.sce-income .stat{border-radius:8px}
    .sce-income .share,.sce-income .field,.sce-income .btn{border-radius:8px}
    .sce-income .btn{border-radius:90px;border-color:transparent}
    .sce-income .btn.primary{background:var(--sce-green);border-color:var(--sce-green);color:#fff}
    .sce-income .pill{border-radius:4px}
    .sce-tab.sce-on .model-chat-nav-item-label{font-weight:400}

    /* tags on the site's model cards: one more badge in its own badge row
       (20px, 4px corners, on the site's rgba(0,0,0,.7)) */
    .sce-badge,.sce-badge.sce-rec-badge,.sce-badge.sce-drm-badge{position:static;display:inline-flex;align-items:center;justify-content:center;
      gap:3px;flex-shrink:0;box-sizing:border-box;height:20px;padding:0 5px;margin:0 0 0 4px;border:0;border-radius:4px;
      background:rgba(0,0,0,.7);color:#f8f8f8;font:inherit;font-size:10px;font-weight:700;letter-spacing:.3px;line-height:1;
      white-space:nowrap;pointer-events:none;animation:none;box-shadow:none;z-index:auto}
    .sce-badge:first-child{margin-left:0}
    .sce-badge svg{width:10px;height:10px;fill:currentColor}
    .sce-badge.sce-drm-badge{width:20px;padding:0}
    .sce-rec-badge::before{content:"";width:6px;height:6px;border-radius:50%;background:#9aa1af}
    .sce-badge.sce-rec-badge.on{background:var(--sce-red)}
    .sce-rec-badge.on::before{background:#fff;animation:sce-blink 1.4s ease-in-out infinite}
    .sce-badge.sce-badge--float{position:absolute;left:4px;top:4px;z-index:1;margin:0}
    .sce-badge.sce-badge--float.sce-drm-badge{left:auto;right:4px}
    :where([data-sce-host]){position:relative}
    @media (prefers-reduced-motion:reduce){.sce-rec-badge.on::before{animation:none}}
    @media (max-width:1023px),(pointer:coarse){
      .sce-income .btn,.sce-income .field{min-height:40px}
      .sce-income .x{width:40px;height:40px}}
    @media (max-width:479px){
      .sce-income .perf{padding:10px}
      .sce-income .stats{grid-template-columns:1fr 1fr}
      .sce-income th,.sce-income td{padding:5px 4px}}
  `;

  const svg = (d, box) => `<svg class="sce-ico" viewBox="0 0 ${box || 16} ${box || 16}" aria-hidden="true"><path d="${d}"/></svg>`;
  // three sliders: the extension's own mark
  const ICON = svg('M2 4h6.2a2 2 0 0 0 3.6 0H14V3h-2.2a2 2 0 0 0-3.6 0H2v1Zm0 4.5h2.2a2 2 0 0 0 3.6 0H14v-1H7.8a2 2 0 0 0-3.6 0H2v1ZM2 13h6.2a2 2 0 0 0 3.6 0H14v-1h-2.2a2 2 0 0 0-3.6 0H2v1Z');
  const ICON_FIND = svg('M6.5 1a5.5 5.5 0 0 1 4.38 8.82l3.65 3.65-1.06 1.06-3.65-3.65A5.5 5.5 0 1 1 6.5 1Zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z');
  // a coin with a dollar sign
  const ICON_INCOME = svg('M10 1.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Zm0 1.6a6.9 6.9 0 1 0 0 13.8 6.9 6.9 0 0 0 0-13.8Zm.7 1.9v1.1c1.2.2 2.1.9 2.4 2l-1.5.5c-.2-.7-.8-1.1-1.6-1.1-.9 0-1.5.4-1.5 1 0 .6.5.9 1.8 1.2 1.9.4 3 1.1 3 2.700 0 1.3-1 2.300-2.600 2.500V15H9.300v-1.100c-1.400-.200-2.400-1-2.700-2.300l1.500-.5c.2.900.9 1.400 1.900 1.400 1 0 1.600-.4 1.600-1.100 0-.6-.5-.9-1.900-1.200-1.800-.4-2.800-1.100-2.800-2.600 0-1.300 1-2.200 2.400-2.400V5h1.400Z', 20);
  // a record dot in a ring
  const ICON_REC = svg('M10 1.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Zm0 1.6a6.9 6.9 0 1 0 0 13.8 6.9 6.9 0 0 0 0-13.8Zm0 3.200a3.700 3.700 0 1 1 0 7.400 3.700 3.700 0 0 1 0-7.400Z', 20);
  const ICON_MEDIA = svg('M2.500 2h11A1.500 1.500 0 0 1 15 3.500v9a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 1 12.500v-9A1.500 1.500 0 0 1 2.500 2Zm0 1.300a.2.2 0 0 0-.2.2v7.100l2.900-2.900a1 1 0 0 1 1.400 0l2.200 2.200 1.100-1.100a1 1 0 0 1 1.400 0l2.400 2.400V3.500a.2.2 0 0 0-.2-.2h-11Zm8 1.700a1.300 1.300 0 1 1 0 2.600 1.300 1.300 0 0 1 0-2.600Z');
  const ICON_LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1a3.500 3.500 0 0 1 3.500 3.500V6h.5a1.500 1.500 0 0 1 1.500 1.500v6A1.500 1.500 0 0 1 12 15H4a1.500 1.500 0 0 1-1.500-1.500v-6A1.500 1.500 0 0 1 4 6h.5V4.500A3.500 3.500 0 0 1 8 1Zm0 1.500a2 2 0 0 0-2 2V6h4V4.500a2 2 0 0 0-2-2Z"/></svg>';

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
  const setText = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
  const visible = n => !!(n && n.isConnected && n.getClientRects().length);
  // a pointer that can rest on things: hover previews are for those only
  const canHover = () => { try { return matchMedia('(hover:hover) and (pointer:fine)').matches; } catch (e) { return true; } };

  const I = (SCE.inline = { anchored: false });

  // ---------- the page's own theme ----------
  // The token set above is the site's dark one. When the page behind is light,
  // the light set is switched in, so our surfaces follow whichever it is.
  function probeTheme() {
    let light = false;
    try {
      const probe = document.querySelector('.model-chat, .header-sub, #body, main') || document.body;
      let c = '';
      for (let n = probe; n && !c; n = n.parentElement) {
        const bg = getComputedStyle(n).backgroundColor;
        if (bg && bg !== 'transparent' && !/rgba\(\d+, \d+, \d+, 0\)/.test(bg)) c = bg;
      }
      const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
      if (m) light = (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) > 150;
    } catch (e) {}
    document.documentElement.classList.toggle('sce-light', light);
  }

  // ---------- header button ----------
  // One icon button, shaped like the site's own header icons. The top bar has
  // no room left on a phone, so there the same button sits in the bar under it
  // (which scrolls sideways and gives up the width without losing anything).
  let headerBtn, headerSpent, subBtn;
  function makeHeaderBtn(cls) {
    const b = button('sce-hbtn ' + cls, '', () => SCE.ui.toggle(), 'SC Enhancer (Alt+S)');
    b.innerHTML = ICON; // static markup defined above
    b.setAttribute('aria-label', 'Open SC Enhancer');
    return b;
  }
  function ensureHeader() {
    if (!headerBtn || !headerBtn.isConnected) {
      const nav = document.querySelector('.header-top .nav-right, .header-top-without-adult__nav-right');
      if (nav) {
        headerBtn = makeHeaderBtn('sce-hbtn--top');
        headerSpent = el('small');
        headerBtn.append(headerSpent);
        nav.prepend(headerBtn);
      }
    }
    if (!subBtn || !subBtn.isConnected) {
      // inside the bar's own row, just before its right-hand group
      const bar = document.querySelector('.header-sub .container') || document.querySelector('.header-sub');
      const right = bar && bar.querySelector(':scope > .nav-right');
      if (bar) {
        subBtn = makeHeaderBtn('sce-hbtn--sub');
        if (right) right.before(subBtn); else bar.append(subBtn);
      }
    }
    // The panel has no button of its own any more: this is the only way in by
    // touch. Should neither of the site's bars take ours (a layout we have not
    // seen), one goes at the end of whatever header the page has — in its flow,
    // never floating — and leaves again once a proper place turns up.
    const placed = visible(headerBtn) || visible(subBtn);
    if (placed) { if (flowBtn) { flowBtn.remove(); flowBtn = null; } }
    else if (document.body && (!flowBtn || !flowBtn.isConnected)) {
      const host = [...document.querySelectorAll('header, .header, .header-top, [class*="Header"]')]
        .find(h => !isOurs(h) && h.getClientRects().length && h.getBoundingClientRect().width > 200);
      flowBtn = makeHeaderBtn('sce-hbtn--flow');
      if (host) host.append(flowBtn); else document.body.prepend(flowBtn);
    }
    paintHeader();
    return placed || visible(flowBtn);
  }
  let flowBtn;
  function paintHeader() {
    const c = SCE.counter;
    const spent = c.spentTips + c.spentOther;
    const over = !!SCE.overBudget && SCE.overBudget();
    if (headerSpent) setText(headerSpent, spent > 0 ? `−${SCE.fmt.amt(spent)}` : '');
    for (const b of [headerBtn, subBtn, flowBtn]) {
      if (!b) continue;
      b.classList.toggle('sce-over', over);
      const title = 'SC Enhancer (Alt+S)' + (spent > 0 ? ` · spent ${SCE.fmt.amt(spent)}` : '') + (over ? ' · over your budget' : '');
      if (b.title !== title) b.title = title;
    }
  }

  // ---------- header nav: Find models ----------
  // Sits with the site's own left-hand links (live counter, Top Models), and
  // leaves with them when the bar gets narrow; the room menu has it as well.
  let findBtn;
  const openFind = e => (e && (e.shiftKey || e.ctrlKey || e.metaKey)) ? SCE.openFinderTab() : SCE.ui.openFinder();
  function ensureFind() {
    if (findBtn && findBtn.isConnected && findBtn.parentElement && findBtn.parentElement.isConnected) return;
    const nav = document.querySelector('.header-top .nav-left, .header-top-without-adult__nav-left');
    if (!nav) return;
    findBtn = el('div', 'sce-find');
    const b = button('', '', openFind, 'Find models: new only, country + age together, live previews. Ctrl+click opens it in its own tab.');
    b.innerHTML = ICON_FIND;
    b.append(el('span', '', 'Find'));
    b.setAttribute('aria-label', 'Find models');
    findBtn.append(b);
    nav.append(findBtn);
  }

  // ---------- a peek at a room from its card ----------
  // Every card the site draws carries the address of the live stream behind it,
  // so resting on one can show it moving. One player, moved from card to card.
  // Only for a pointer that can hover: a finger never starts one.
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
    const box = a;
    box.dataset.sceHost = 'peek'; // positioned by a zero-weight rule: the site's own positioning always wins
    peekVideo = el('video');
    peekVideo.className = 'sce-hoverfeed';
    peekVideo.muted = true; peekVideo.autoplay = true; peekVideo.playsInline = true;
    peekVideo.setAttribute('playsinline', '');
    // inside the card's link, so the site's badges and name (its siblings,
    // drawn after it) stay on top of the moving picture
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
    // a touch (or a pen) is not a hover: on phones and tablets the card opens
    // the room, and a preview would only sit over what was being tapped
    if ((ev.pointerType && ev.pointerType !== 'mouse') || !canHover()) { if (peekCard) peekStop(); return; }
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

  // ---------- the room button ----------
  // The site leaves .view-cam-controls-wrapper__left empty, and on a phone it
  // is just wide enough for one round button. So there is exactly one: it
  // shows whether the stream is alive, whether the recorder has her, and the
  // clock of a show you are in — and it opens the room menu, which holds
  // everything that used to be spread over the player and the chat.
  let roomBtn, roomDot, roomLabel, roomRec;
  const myShow = () => {
    const s = SCE.counter.show;
    return s && (!SCE.currentModelId || String(s.modelId) === String(SCE.currentModelId)) ? s : null;
  };
  const recState = () => {
    const S = SCE.streamon;
    const model = SCE.modelNames[SCE.currentModelId] || '';
    const e = S && model ? S.entries(model) : {};
    return { model, e, any: !!(e.SC || e.SCVR), rec: !!((e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording)) };
  };
  const drmNow = () => (SCE.room && SCE.room.drm && SCE.room.drm.on ? SCE.room.drm : null);
  const streamStats = () => (SCE.settings.videoHud && SCE.video && SCE.video.el && SCE.video.stats) || null;
  function streamText(st, long) {
    if (!st) return '';
    const res = st.height ? `${st.height}p` : '';
    return [st.state, res, long && st.fps ? `${st.fps} fps` : '', drmNow() ? 'DRM' : ''].filter(Boolean).join(' · ');
  }
  function ensureRoom() {
    const slot = document.querySelector('.view-cam-controls-wrapper__left');
    if (!slot) {
      if (roomBtn) { roomBtn.remove(); roomBtn = null; }
      if (stripEl) { stripEl.remove(); stripEl = null; }
      closeMenu();
      return;
    }
    if (!roomBtn || !roomBtn.isConnected || roomBtn.parentElement !== slot) {
      if (roomBtn) roomBtn.remove();
      roomBtn = button('sce-rbtn', '', () => toggleMenu(), 'SC Enhancer: stream, recorder, player tools');
      roomBtn.innerHTML = ICON; // static markup defined above
      roomDot = el('span', 'sce-dot sce-idle');
      roomLabel = el('span', 'sce-rbtn-label');
      roomRec = el('span', 'sce-rbtn-rec', 'REC');
      roomBtn.append(roomDot, roomLabel, el('span', 'sce-rbtn-recdot'), roomRec);
      roomFit = '';
      roomBtn.setAttribute('aria-haspopup', 'menu');
      roomBtn.setAttribute('aria-expanded', String(!!menu));
      slot.append(roomBtn);
    }
    ensureStrip(slot);
    paintRoom();
  }
  function paintRoom() {
    if (!roomBtn) return;
    const st = streamStats(), show = myShow(), r = recState(), fmt = SCE.fmt;
    const tone = 'sce-dot sce-' + (st ? st.tone : 'idle');
    if (roomDot.className !== tone) roomDot.className = tone;
    let low = false;
    if (show) {
      const rate = show.rate || 0, bal = typeof SCE.counter.balance === 'number' ? SCE.counter.balance : null;
      low = rate > 0 && bal != null && Math.floor(bal / rate) <= 3;
    }
    setText(roomLabel, show ? fmt.clock(SCE.showElapsed()) : streamText(st, false));
    roomBtn.classList.toggle('sce-inshow', !!show);
    roomBtn.classList.toggle('sce-low', low);
    roomBtn.classList.toggle('sce-recording', r.rec);
    roomBtn.classList.toggle('sce-added', r.any && !r.rec);
    setText(roomRec, r.rec ? 'REC' : 'Added');
    const drm = drmNow();
    const title = [
      show ? `${fmt.showName(show.type)} running for ${fmt.clock(SCE.showElapsed())}` : '',
      st ? `Stream: ${streamText(st, true)}` : '',
      drm ? `DRM-protected${drm.keySystem ? ' (' + drm.keySystem + ')' : ''}: the site plays it, but it cannot be recorded or opened in our own VR player` : '',
      r.rec ? 'StreaMonitor is recording this room' : r.any ? 'Added on StreaMonitor, not recording right now' : '',
      'Click for the recorder, player tools and stream details',
    ].filter(Boolean).join('. ');
    if (roomBtn.title !== title) { roomBtn.title = title; roomBtn.setAttribute('aria-label', title); }
    fitRoom();
  }
  // The bar belongs to the site's buttons. Ours spells its state out only
  // while every one of them keeps its place and its size; the moment the row
  // would run over, it folds to a 40px round button. Measured, not guessed,
  // and measured again only when the words or the bar's width change.
  // … and when the bar has no room even for that (a phone, a long favourite
  // count), ours leaves the bar altogether and the menu opens from one more
  // icon on the chat's tab rail instead.
  let roomFit = '', roomOut = false;
  function fitRoom() {
    const wrap = roomBtn.closest('.view-cam-controls-wrapper') || roomBtn.parentElement;
    const key = [roomLabel.textContent.length, roomBtn.className, wrap.clientWidth, window.innerWidth].join('|');
    if (key === roomFit) return;
    roomFit = key;
    // the site's controls as they are without ours …
    roomBtn.dataset.out = '1';
    const theirs = [...wrap.querySelectorAll('button, a[href], [role="button"]')].filter(k => k !== roomBtn && k.getClientRects().length);
    const before = theirs.map(k => k.getBoundingClientRect().width);
    // … nothing of theirs may get narrower or leave the bar
    const fits = () => {
      const wr = wrap.getBoundingClientRect();
      if (wrap.scrollWidth > wrap.clientWidth + 1) return false;
      return theirs.every((k, i) => {
        const r = k.getBoundingClientRect();
        return r.width >= before[i] - 0.5 && r.right <= wr.right + 1 && r.left >= wr.left - 1;
      });
    };
    const alreadyOver = !fits(); // the site's own bar runs over: not ours to judge by
    delete roomBtn.dataset.out;
    roomBtn.dataset.compact = '1';
    let out = false;
    if (!alreadyOver) {
      if (!fits()) out = true;
      else if (window.innerWidth >= 480) { // a phone keeps the round button
        delete roomBtn.dataset.compact;
        if (!fits()) roomBtn.dataset.compact = '1';
      }
    }
    if (out) roomBtn.dataset.out = '1';
    if (out !== roomOut) { roomOut = out; ensureMenuTab(); }
  }
  // what the menu opens from: the room button, or what stands in for it
  function menuAnchor() {
    if (roomBtn && roomBtn.getClientRects().length) return roomBtn;
    if (menuTab && menuTab.getClientRects().length) return menuTab;
    if (stripEl && stripEl.getClientRects().length) return stripEl;
    return null;
  }

  // ---------- the money line ----------
  // A second line of the room bar, in the flow of the page: what the room has
  // been tipped since you arrived, her share, what came from you, your balance
  // — and, while a show of yours is running, how long, what it has cost, what
  // reaches her and how much longer the balance lasts. Nothing is laid over
  // the picture any more.
  let stripEl;
  function ensureStrip(slot) {
    const host = slot.closest('.view-cam-controls') || (slot.parentElement && slot.parentElement.parentElement);
    if (!host) return;
    if (!stripEl || !stripEl.isConnected || stripEl.parentElement !== host) {
      if (stripEl) stripEl.remove();
      stripEl = button('sce-strip', '', e => stripEl.classList.contains('sce-strip--menu') ? toggleMenu()
        : (e.shiftKey || e.ctrlKey || e.metaKey) || !SCE.currentModelId
          ? SCE.ui.toggle('tokens') : SCE.ui.openPerformer(SCE.currentModelId));
      stripKey = '';
      host.append(stripEl);
    }
    paintStats();
  }
  let stripKey = '';
  function paintStats() {
    paintRoom();
    if (!stripEl) return;
    const c = SCE.counter, fmt = SCE.fmt;
    const m = c.models[SCE.currentModelId];
    const sh0 = SCE.share(SCE.currentModelId), sh = SCE.settings.showShares && sh0.studio ? sh0 : null;
    const show = c.show && String(c.show.modelId) === String(SCE.currentModelId) ? c.show : null;
    const cost = show ? SCE.showCost() : null;
    const away = !show ? SCE.away(SCE.currentModelId) : null;
    const cells = [];
    let low = false;
    if (show) {
      const rate = show.rate || 0;
      cells.push([`${fmt.showName(show.type)}${rate ? ' · ' + fmt.amt(rate) + '/min' : ''}`, `${fmt.clock(SCE.showElapsed())} · ${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-stat-show']);
      if (SCE.settings.privateTimer !== false) {
        const name = (SCE.modelNames[show.modelId] || '').split(/[\s_-]/)[0];
        const kept = fmt.kept(cost.tokens, show.modelId);
        if (kept && SCE.settings.showShares) cells.push([`${name || 'she'} gets`, kept, 'sce-stat-cut']);
        const bal = typeof c.balance === 'number' ? c.balance : null;
        const left = rate > 0 && bal != null ? Math.floor(bal / rate) : null;
        if (left != null) {
          low = left <= 3;
          cells.push(['balance lasts', left >= 120 ? 'over 2 hours' : `${left} more min`, low ? 'sce-stat-warn' : '']);
        }
      }
    }
    if (away) cells.push([`${fmt.showName(away.type)} with someone${away.rate ? ` · ${fmt.amt(away.rate)}/min` : ''}`, `${fmt.clock(away.sec)} · ~${fmt.amt(away.est + away.spyEst)}`, 'sce-stat-away']);
    cells.push(['room tips', fmt.amt(m ? m.room : 0), 'sce-stat-room']);
    if (sh) cells.push([`${(sh.name || 'she').split(/\s/)[0]} keeps`, fmt.cut(m ? m.room : 0, SCE.currentModelId), 'sce-stat-cut']);
    cells.push(['from you', fmt.amt(m ? m.mine : 0), '']);
    cells.push(['balance', typeof c.balance === 'number' ? (c.balanceEstimated ? '~' : '') + fmt.amt(c.balance) : '–', '']);
    const key = JSON.stringify(cells);
    if (key !== stripKey) {
      stripKey = key;
      stripEl.textContent = '';
      for (const [label, value, cls] of cells) {
        const s = el('span', 'sce-stat ' + (cls || ''), label);
        s.append(el('b', '', value));
        stripEl.append(s);
      }
    }
    stripEl.classList.toggle('sce-strip--live', !!show || !!away);
    stripEl.classList.toggle('sce-low', low);
    const title = (show ? `${fmt.showName(show.type)} running for ${fmt.clock(SCE.showElapsed())}: ${cost.estimated ? 'about ' : ''}${fmt.tk(cost.tokens)} so far${m && m.showSec ? ` (earlier shows here: ${fmt.clock(m.showSec)}, ${fmt.tk(m.showTokens || 0)})` : ''}. ` : '')
      + (away ? `She is in a ${fmt.showName(away.type).toLowerCase()} with someone else for ${fmt.clock(away.sec)}: about ${fmt.tk(away.est)} at ${fmt.tk(away.rate)}/min${away.spyEst ? ` + ${fmt.tk(away.spyEst)} from spies` : ''} (estimate). ` : '')
      + `Tips this room received since you arrived (${m ? m.count : 0} tips)${sh ? `, the ${sh.pct}% she keeps of that` : ''}, what you sent, and your balance. Click for her income (Shift+click for the token panel).`;
    if (stripEl.title !== title) stripEl.title = title;
    if (menu) tickMenu();
  }

  // ---------- the room menu ----------
  // Recorder, player tools, VR views, stream details, the chat filter and the
  // ways into the panel: one menu, opened from the room button. It is built
  // when opened, rebuilt only when what it lists changes, and the numbers that
  // tick (stream health, the show clock) are written in place.
  let menu = null, menuBack = null, menuKey = '', menuAdjust = false;
  let mStreamDot, mStreamText, mStatsBox, mShowBox, mSpeedBtn;
  function closeMenu() {
    if (!menu) return;
    menu.remove(); menu = null;
    if (menuBack) { menuBack.remove(); menuBack = null; }
    mStreamDot = mStreamText = mStatsBox = mShowBox = mSpeedBtn = null;
    window.removeEventListener('resize', placeMenu);
    window.removeEventListener('scroll', placeMenu, true);
    document.removeEventListener('keydown', menuKeys, true);
    if (roomBtn) roomBtn.setAttribute('aria-expanded', 'false');
    if (menuTab) menuTab.setAttribute('aria-expanded', 'false');
  }
  function menuKeys(e) {
    if (e.key !== 'Escape' || !menu) return;
    e.preventDefault(); e.stopPropagation();
    closeMenu();
    const a = menuAnchor();
    if (a) try { a.focus(); } catch (err) {}
  }
  function toggleMenu() {
    if (menu) return closeMenu();
    if (!menuAnchor()) return;
    menuBack = el('div', 'sce-menu-back');
    menuBack.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); closeMenu(); });
    menuBack.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
    menu = el('div', 'sce-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'SC Enhancer room menu');
    menu.tabIndex = -1;
    // nothing pressed in the menu may reach the page under it
    for (const type of ['mousedown', 'mouseup', 'dblclick', 'pointerdown', 'click']) menu.addEventListener(type, e => e.stopPropagation());
    menuKey = '';
    document.body.append(menuBack, menu);
    if (roomBtn) roomBtn.setAttribute('aria-expanded', 'true');
    if (menuTab) menuTab.setAttribute('aria-expanded', 'true');
    renderMenu();
    window.addEventListener('resize', placeMenu);
    window.addEventListener('scroll', placeMenu, true);
    document.addEventListener('keydown', menuKeys, true);
    try { menu.focus({ preventScroll: true }); } catch (e) {}
  }
  // Beside the button, on whichever side has the room; the stylesheet turns it
  // into a bottom sheet on phones and ignores these.
  function placeMenu() {
    if (!menu) return;
    const anchor = menuAnchor();
    if (!anchor) return closeMenu();
    const r = anchor.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(304, vw - 16);
    const above = r.top - 14, below = vh - r.bottom - 14;
    const up = above >= 360 || above >= below;
    const s = menu.style;
    s.left = Math.round(Math.max(8, Math.min(r.left, vw - w - 8))) + 'px';
    s.maxHeight = Math.max(160, Math.round(up ? above : below)) + 'px';
    if (up) { s.top = 'auto'; s.bottom = Math.round(vh - r.top + 6) + 'px'; }
    else { s.bottom = 'auto'; s.top = Math.round(r.bottom + 6) + 'px'; }
  }
  const menuItem = (label, sub, onClick, opts) => {
    const o = opts || {};
    const b = button('sce-mi ' + (o.cls || ''), '', () => { if (!o.keep) closeMenu(); onClick(); });
    b.setAttribute('role', o.sw != null ? 'menuitemcheckbox' : 'menuitem');
    const t = el('span', 'sce-mi-t');
    t.append(el('span', '', label));
    if (sub) t.append(el('small', '', sub));
    b.append(t);
    if (o.value != null) b.append(el('span', 'sce-mi-v', o.value));
    if (o.sw != null) { b.setAttribute('aria-checked', String(!!o.sw)); b.append(el('span', 'sce-sw')); }
    return b;
  };
  function menuState() {
    const V = SCE.video, P = SCE.player, S = SCE.streamon, r = recState();
    const inst = S && S.instances.find(i => i.base === S.active);
    const vr = !!(P && P.on && P.isVr && P.isVr());
    const st = SCE.media.state;
    return {
      model: r.model, stream: !!streamStats(), open: !!(V && V.expanded), adjust: menuAdjust, video: !!(V && V.el),
      show: !!myShow(), drm: !!drmNow(),
      rec: inst && inst.token && r.model ? [inst.name, r.e.SC ? S.describe(r.e.SC) : null, r.e.SCVR ? S.describe(r.e.SCVR) : null, !!r.e.SC && !!r.e.SC.recording, !!r.e.SCVR && !!r.e.SCVR.recording] : null,
      hasRec: !!S, vr, mode: vr ? P.mode : '', eye: vr ? P.eye : '', note: (P && P.note) || '',
      spam: !!SCE.settings.spamFilter, hidden: SCE.spamHidden || 0,
      media: st.peerId && String(st.peerId) === String(SCE.currentModelId) ? st.items.size : -1,
      income: !!incomeTab, id: SCE.currentModelId || '',
    };
  }
  function renderMenu() {
    if (!menu) return;
    const s = menuState();
    const key = JSON.stringify(s);
    if (key === menuKey) { tickMenu(); return; }
    // someone is dragging a slider: leave the menu be until they let go
    if (menu.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && menuKey) { tickMenu(); return; }
    menuKey = key;
    const V = SCE.video, P = SCE.player, S = SCE.streamon;
    const keepScroll = menu.scrollTop;
    menu.textContent = '';
    mStreamDot = mStreamText = mStatsBox = mShowBox = mSpeedBtn = null;

    const head = el('div', 'sce-menu-head');
    head.append(el('b', '', s.model || 'SC Enhancer'));
    const x = button('sce-menu-x', '×', () => closeMenu(), 'Close');
    x.setAttribute('aria-label', 'Close');
    head.append(x);
    menu.append(head);

    if (s.show) { mShowBox = el('div', 'sce-showbox'); mShowBox.setAttribute('role', 'status'); menu.append(mShowBox); }
    if (s.note) menu.append(el('div', 'sce-menu-note', s.note));

    if (s.stream) {
      const b = menuItem('', s.open ? 'Hide the stream details' : 'Stream details', () => { V.expanded = !V.expanded; renderMenu(); }, { keep: true, cls: 'sce-stream' });
      mStreamDot = el('span', 'sce-dot sce-idle');
      mStreamText = b.querySelector('.sce-mi-t > span');
      b.prepend(mStreamDot);
      b.setAttribute('aria-expanded', String(s.open));
      menu.append(b);
      if (s.open) { mStatsBox = el('div', 'sce-kv'); menu.append(mStatsBox); }
    }

    if (s.hasRec) {
      menu.append(el('div', 'sce-mh', s.rec ? `Recorder · ${s.rec[0]}` : 'Recorder'));
      if (!s.rec) {
        menu.append(menuItem('Set up the recorder…', 'StreaMonitor: pick an instance and sign in', () => SCE.ui.toggle('rec')));
      } else {
        const model = s.model, e = S.entries(model);
        // the recorder's own status for the entry: Public / Private / Offline / Error / RateLimit / … (statusToString)
        const state = m => !m ? null : m.recording ? 'recording' : !m.running ? 'stopped' : S.describe(m);
        menu.append(e.SC ? menuItem('Remove normal stream', state(e.SC), () => S.remove(model, 'SC'), { cls: 'sce-danger' })
          : menuItem('Record normal stream', 'adds it, starts when live', () => S.register(model, 'SC')));
        menu.append(e.SCVR ? menuItem('Remove VR stream', state(e.SCVR), () => S.remove(model, 'SCVR'), { cls: 'sce-danger' })
          : menuItem('Record VR stream', 'the VR feed, if the room has one', () => S.register(model, 'SCVR')));
        if (!e.SC || !e.SCVR) menu.append(menuItem('Record both', 'normal + VR', () => S.register(model, 'SC*')));
        if (e.SC && e.SCVR) menu.append(menuItem('Remove both', '', () => S.remove(model, 'SC*'), { cls: 'sce-danger' }));
        menu.append(menuItem('Open the recorder…', 'files, other instances', () => { if (recTab && recBox) setRecOpen(!recOpen); else SCE.ui.toggle('rec'); }));
      }
    }

    if (s.vr) {
      menu.append(el('div', 'sce-mh', 'VR view'));
      menu.append(menuItem('Watch her VR feed', s.mode !== 'flat' ? 'on — the flat room is paused' : 'instead of the flat room (or press V)',
        () => { P.toggleVr(); renderMenu(); }, { keep: true, sw: s.mode !== 'flat' }));
      if (s.mode !== 'flat') {
        const seg = el('div', 'sce-seg');
        const pick = (label, act, on, title) => { const b = button('', label, () => { P.act(act); renderMenu(); }, title); if (on != null) b.setAttribute('aria-pressed', String(on)); seg.append(b); };
        pick('Flat VR', 'look', s.mode === 'look', 'The fish-eye opened out flat — drag to look about, wheel or pinch to zoom');
        pick('Both eyes', 'pair', s.mode === 'pair', 'Exactly as it is sent: the two cameras side by side');
        pick(s.mode === 'eye' ? (s.eye === 'r' ? 'Right eye' : 'Left eye') : 'One eye', 'eye', s.mode === 'eye', 'One of the two cameras; press again for the other');
        if (s.mode === 'look') pick('Recentre', 'centre', null, 'Back to the middle, at the usual width');
        menu.append(seg);
      }
    }

    if (s.video && SCE.settings.videoHud) {
      menu.append(el('div', 'sce-mh', 'Player'));
      const seg = el('div', 'sce-seg');
      seg.append(button('', 'Go live', () => { V.toLive(); closeMenu(); }, 'Jump to the newest moment of the stream'));
      mSpeedBtn = button('', '1×', () => V.cycleSpeed(), 'Playback speed');
      seg.append(mSpeedBtn,
        button('', 'Pop out', () => { closeMenu(); V.pip(); }, 'Picture-in-picture'),
        button('', 'Screenshot', () => { V.shot(); closeMenu(); }, 'Save the current frame'));
      const adj = button('', 'Adjust', () => { menuAdjust = !menuAdjust; renderMenu(); }, 'Brightness, contrast, colour');
      adj.setAttribute('aria-pressed', String(menuAdjust));
      seg.append(adj);
      menu.append(seg);
      if (menuAdjust) menu.append(buildAdjust());
    }

    menu.append(el('div', 'sce-mh', 'Chat'));
    menu.append(menuItem('Hide repeated messages', s.spam ? (s.hidden ? `${s.hidden} hidden so far` : 'on') : 'pasted over and over',
      () => SCE.setSetting('spamFilter', !SCE.settings.spamFilter), { keep: true, sw: s.spam }));
    if (s.media >= 0) menu.append(menuItem('Photos and videos', 'of your conversation with her', () => SCE.ui.openGallery(), { value: s.media ? String(s.media) : '' }));

    menu.append(el('div', 'sce-mh', 'More'));
    if (s.id) menu.append(menuItem('Her income', 'payout, her cut, tip menu and rates',
      () => { if (incomeTab && incomeBox) setIncomeOpen(!incomeOpen); else SCE.ui.openPerformer(SCE.currentModelId); }));
    menu.append(menuItem('Token counter', 'what you spent, room by room', () => SCE.ui.toggle('tokens')));
    menu.append(menuItem('Find models', 'new only, country + age, live previews', () => openFind()));
    menu.append(menuItem('All settings', 'the SC Enhancer panel (Alt+S)', () => SCE.ui.toggle()));

    placeMenu();
    menu.scrollTop = keepScroll;
    tickMenu();
  }
  function buildAdjust() {
    const V = SCE.video;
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
    return adjust;
  }
  // the parts that tick
  function tickMenu() {
    if (!menu) return;
    const st = streamStats(), fmt = SCE.fmt;
    if (mStreamDot && st) {
      const tone = 'sce-dot sce-' + st.tone;
      if (mStreamDot.className !== tone) mStreamDot.className = tone;
      setText(mStreamText, streamText(st, true) || 'Stream');
    }
    if (mSpeedBtn && st) setText(mSpeedBtn, `${st.rate}×`);
    if (mStatsBox && st) {
      const drm = drmNow();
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
      if (drm) rows.push(['Protection', 'DRM' + (drm.keySystem ? ` · ${drm.keySystem}` : '') + (drm.via ? ` (${drm.via})` : '')]);
      // Age, when the room gave us one. An exact year if the server has it, the
      // band's range (e.g. 22–29) when it only tags a band, both when it has
      // both. Shown only when there is something real to show.
      const a = SCE.room && SCE.room.age;
      if (a && (a.exact || a.lo)) {
        const range = a.lo ? `${a.lo}–${a.hi}` : '';
        const txt = a.exact ? (range ? `${a.exact} (${range})` : `${a.exact}`) : range;
        rows.push(['Age', txt + (a.exact ? '' : ' · band')]);
      }
      if (mStatsBox.children.length !== rows.length) {
        mStatsBox.textContent = '';
        for (const [k] of rows) { const row = el('div'); row.append(el('span', '', k), el('span')); mStatsBox.append(row); }
      }
      rows.forEach(([, val], i) => setText(mStatsBox.children[i].lastChild, val));
    }
    const show = myShow();
    if (mShowBox && show) {
      // the private show counter: how long, what it has cost, what reaches
      // her, and how much longer the balance lasts
      const id = show.modelId, sec = SCE.showElapsed(), cost = SCE.showCost(), rate = show.rate || 0;
      const bal = typeof SCE.counter.balance === 'number' ? SCE.counter.balance : null;
      const left = rate > 0 && bal != null ? Math.floor(bal / rate) : null;
      const name = (SCE.modelNames[id] || '').split(/[\s_-]/)[0];
      const kept = fmt.kept(cost.tokens, id);
      const rows = [['Cost so far', `${cost.estimated ? '~' : ''}${fmt.amt(cost.tokens)}`, 'sce-priv-cost'], ['Per minute', rate ? fmt.amt(rate) : '–', '']];
      if (kept && SCE.settings.showShares) rows.push([`${name || 'She'} gets`, kept, 'sce-priv-her']);
      if (left != null) rows.push(['Balance lasts', left >= 120 ? 'over 2 hours' : `${left} more minute${left === 1 ? '' : 's'}`, left <= 3 ? 'sce-priv-warn' : '']);
      if (mShowBox.children.length !== rows.length + 2) {
        mShowBox.textContent = '';
        mShowBox.append(el('div', 'sce-priv-head'), el('div', 'sce-priv-time'));
        for (const r of rows) { const d = el('div', 'sce-priv-row'); d.append(el('span'), el('b')); mShowBox.append(d); }
      }
      setText(mShowBox.children[0], `${fmt.showName(show.type)}${name ? ' · ' + name : ''}`);
      setText(mShowBox.children[1], fmt.clock(sec));
      rows.forEach(([l, v, cls], i) => {
        const d = mShowBox.children[i + 2];
        const c = 'sce-priv-row ' + cls;
        if (d.className !== c) d.className = c;
        setText(d.firstChild, l); setText(d.lastChild, v);
      });
      mShowBox.classList.toggle('sce-low', left != null && left <= 3);
    }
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
    cleanBtn = button('sce-btn sce-clean', 'Clean up', () => SCE.ui.openPurge(),
      'Pick the conversations to keep and remove the rest');
    head.append(cleanBtn);
  }

  // ---------- our tabs in the chat's tab bar ----------
  // "Income" and "Recorder" are tabs like the site's own: its tab class does
  // the layout, so they are a labelled tab on a wide screen and one more icon
  // on the phone's rail. Their content takes the chat area while open, and
  // any of the site's tabs closes it again.
  let incomeBox, incomeBody, incomeTab, incomeInfo = null, incomeKey = '', incomeOpen = false;
  let recBox, recBody, recTab, recOpen = false, recKey = '';
  function makeTab(cls, icon, label, title, toggle) {
    const t = el('div', 'model-chat-nav-item sce-tab ' + cls);
    t.setAttribute('role', 'tab'); t.tabIndex = 0;
    t.innerHTML = icon; // static markup defined above
    t.append(el('span', 'model-chat-nav-item-label', label), el('span', 'model-chat-nav-item-count sce-tab-count'));
    t.title = title;
    t.setAttribute('aria-label', label);
    t.setAttribute('aria-selected', 'false');
    t.addEventListener('click', e => { e.stopPropagation(); toggle(); });
    t.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    return t;
  }
  // Our tabs go after the site's tabs and before its trailing "…" settings
  // button, in the order Income, Recorder. Nothing is moved unless the order
  // is actually wrong: a tab that is re-inserted mid-click never gets the click.
  // The room menu's stand-in on the tab bar, there only while the room button
  // has had to leave the room bar. With no tab bar to go to, the money line
  // under the room bar opens the menu instead.
  let menuTab;
  function ensureMenuTab() {
    const nav = document.querySelector('.model-chat-nav');
    const want = roomOut && !!nav && nav.getClientRects().length > 0;
    if (!want) { if (menuTab) { const p = menuTab.parentElement; menuTab.remove(); menuTab = null; fitKey = ''; if (p) placeTabs(p); } }
    else if (!menuTab || !menuTab.isConnected || menuTab.parentElement !== nav) {
      if (menuTab) menuTab.remove();
      menuTab = makeTab('sce-menu-tab', ICON, 'Tools', 'SC Enhancer: recorder, player tools and stream details', () => toggleMenu());
      menuTab.setAttribute('role', 'button');
      menuTab.removeAttribute('aria-selected');
      menuTab.setAttribute('aria-haspopup', 'menu');
      menuTab.setAttribute('aria-expanded', String(!!menu));
      watchNav(nav);
      placeTabs(nav);
    }
    syncStripMenu();
  }
  function syncStripMenu() {
    if (stripEl) stripEl.classList.toggle('sce-strip--menu', roomOut && !(menuTab && menuTab.getClientRects().length));
  }
  // "Media": the photos and videos of your private conversation with her, one
  // click from the chat bar. If the site has not loaded that conversation yet,
  // it is pointed at her and crawled before the gallery opens, so the gallery
  // never shows somebody else's media.
  let mediaTab;
  function openRoomMedia() {
    const me = SCE.me && SCE.me.id, her = SCE.currentModelId;
    const st = SCE.media && SCE.media.state;
    if (st && me && her && String(st.peerId) !== String(her)) {
      SCE.media.onConversation({ url: location.href, userId: me, peerId: her, data: null });
      SCE.media.loadAll();
    }
    SCE.ui.openGallery();
  }
  function ensureMediaTab() {
    const nav = document.querySelector('.model-chat-nav');
    const want = !!nav && !!SCE.currentModelId && !!(SCE.me && SCE.me.id) && !!SCE.media && !!(SCE.ui && SCE.ui.openGallery);
    if (!want) { if (mediaTab) { const p = mediaTab.parentElement; mediaTab.remove(); mediaTab = null; fitKey = ''; if (p) placeTabs(p); } return; }
    if (!mediaTab || !mediaTab.isConnected || mediaTab.parentElement !== nav) {
      if (mediaTab) mediaTab.remove();
      mediaTab = makeTab('sce-media-tab', ICON_MEDIA, 'Media', 'Photos and videos of your private chat with her', openRoomMedia);
      mediaTab.setAttribute('role', 'button');
      mediaTab.removeAttribute('aria-selected');
      watchNav(nav);
      placeTabs(nav);
    }
    const st = SCE.media.state;
    const n = st.peerId && String(st.peerId) === String(SCE.currentModelId) ? st.items.size : 0;
    setText(mediaTab.querySelector('.sce-tab-count'), n ? String(n) : '');
  }
  function placeTabs(nav) {
    const ours = [menuTab, mediaTab, incomeTab, recTab].filter(t => t && (t.parentElement === nav || !t.parentElement));
    if (!ours.length) return;
    const settings = nav.querySelector(':scope > .chat-settings, :scope > [class*="ChatSettings"]');
    // expected: [...site tabs, ...ours, settings?]
    const kids = [...nav.children];
    const siteKids = kids.filter(k => !ours.includes(k) && k !== settings);
    const want = siteKids.concat(ours, settings ? [settings] : []);
    if (!(want.length === kids.length && want.every((k, i) => kids[i] === k))) {
      for (const t of ours) { if (settings) settings.before(t); else nav.append(t); }
    }
    fitTabs(nav, ours, settings);
  }
  // On a wide screen the "…" button is pinned to the right end of the bar; our
  // tabs must end before it. When the labels do not fit, they go and the icons
  // stay — the site's own tabs are never squeezed.
  let fitKey = '';
  function fitTabs(nav, ours, settings) {
    const nr = nav.getBoundingClientRect();
    const rail = nr.height > nr.width * 1.5; // the phone rail: icons only anyway
    const key = [Math.round(nr.width), Math.round(nr.height), ours.length, ours.map(t => t.textContent).join('|'), nav.children.length].join(',');
    if (key === fitKey) return;
    fitKey = key;
    // (a data attribute, not a class: the bar stays the site's own element)
    delete nav.dataset.sceTabs;
    delete nav.dataset.sceRail;
    if (rail) {
      // the rail is only so tall: where our icons would squeeze the site's,
      // ours go — the recorder first, then income (both are in the room menu)
      const theirs = [...nav.children].filter(k => !ours.includes(k) && k.getClientRects().length);
      nav.dataset.sceRail = 'gone';
      const before = theirs.map(k => k.getBoundingClientRect().height);
      const squeezed = () => nav.scrollHeight > nav.clientHeight + 1 ||
        theirs.some((k, i) => k.getBoundingClientRect().height < before[i] - 0.5);
      const alreadyOver = nav.scrollHeight > nav.clientHeight + 1;
      delete nav.dataset.sceRail;
      if (!alreadyOver) for (const level of ['one', 'none', 'gone']) {
        if (!squeezed()) break;
        nav.dataset.sceRail = level;
      }
      syncStripMenu();
      return;
    }
    const sr = settings && settings.getClientRects().length ? settings.getBoundingClientRect() : null;
    const limit = (sr && sr.left > nr.left + nr.width / 2 ? sr.left : nr.right) - 4;
    const over = () => ours[ours.length - 1].getBoundingClientRect().right > limit;
    // first the labels go, then the small figures beside the icons
    if (over()) nav.dataset.sceTabs = 'tight';
    if (over()) nav.dataset.sceTabs = 'tighter';
    // still not enough: ours give way (the room menu opens both views)
    const shown = () => ours.filter(t => t.getClientRects().length);
    const overAny = () => { const s = shown(); return !!s.length && s[s.length - 1].getBoundingClientRect().right > limit; };
    if (overAny()) nav.dataset.sceTabs = 'one';
    if (overAny()) nav.dataset.sceTabs = 'none';
  }
  // where the open view starts: under the tab row, or beside the tab rail
  function navOffsets(nav, wrapper) {
    const nr = nav.getBoundingClientRect(), wr = wrapper.getBoundingClientRect();
    const rail = nr.height > nr.width * 1.5;
    return { t: rail ? 0 : Math.max(0, Math.round(nr.bottom - wr.top)) || 48, l: rail ? Math.max(0, Math.round(nr.right - wr.left)) : 0 };
  }
  function applyOffsets(box, nav, wrapper) {
    const o = navOffsets(nav, wrapper);
    if (box.style.getPropertyValue('--sce-nav-t') !== o.t + 'px') box.style.setProperty('--sce-nav-t', o.t + 'px');
    if (box.style.getPropertyValue('--sce-nav-l') !== o.l + 'px') box.style.setProperty('--sce-nav-l', o.l + 'px');
  }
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
  function setRecOpen(open) {
    recOpen = !!open;
    if (recOpen && incomeOpen) setIncomeOpen(false);
    if (recBox) { recBox.classList.toggle('open', recOpen); if (recBox.parentElement) recBox.parentElement.classList.toggle('sce-income-open', incomeOpen || recOpen); }
    if (recTab) { recTab.classList.toggle('sce-on', recOpen); recTab.setAttribute('aria-selected', String(recOpen)); }
    if (recOpen) { recKey = ''; paintRecTab(); }
  }
  // any of the site's own tabs closes ours
  function watchNav(nav) {
    if (nav.dataset.sceNav) return;
    nav.dataset.sceNav = '1';
    nav.addEventListener('click', e => { if (!e.target.closest('.sce-tab')) { setIncomeOpen(false); setRecOpen(false); } });
  }
  function ensureRecTab() {
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    if (!nav || !wrapper || !SCE.streamon || !SCE.ui || !SCE.ui.renderRecInto) { if (recBox) { recBox.remove(); recBox = null; } if (recTab) { recTab.remove(); recTab = null; } return; }
    if (!recTab || !recTab.isConnected || recTab.parentElement !== nav) {
      if (recTab) recTab.remove();
      recTab = makeTab('sce-rec-tab', ICON_REC, 'Recorder', 'StreaMonitor: record this room, instances, recordings', () => setRecOpen(!recOpen));
      watchNav(nav);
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
    applyOffsets(recBox, nav, wrapper);
    if (incomeBox) recBox.style.setProperty('--sce-bg', incomeBox.style.getPropertyValue('--sce-bg'));
    setRecOpen(recOpen);
    paintRecTab();
  }
  function paintRecTab() {
    if (!recBox || !recTab) return;
    const S = SCE.streamon, r = recState(), model = r.model;
    setText(recTab.querySelector('.sce-tab-count'), r.rec ? 'REC' : r.any ? 'added' : '');
    recTab.classList.toggle('sce-rec-live', r.rec);
    const title = r.rec ? 'StreaMonitor is recording this room' : r.any ? 'On the recorder, not recording right now' : 'StreaMonitor: record this room, instances, recordings';
    if (recTab.title !== title) recTab.title = title;
    if (recTab.parentElement) placeTabs(recTab.parentElement); // the words changed: measure again
    if (!recOpen) return;
    // the panel re-renders only when something in it changed
    const key = JSON.stringify([model, S.active, S.busy, S.note, S.scanning, (S.models || []).map(m => [m.username, m.siteSlug, m.status, m.running, m.recording]),
      S.instances.map(i => [i.base, !!i.token, i.alive, i.auth, i.authError]), S.files && [S.files.folder, (S.files.folders || []).length, (S.files.jobs || []).map(j => j.state)]]);
    if (key === recKey) return;
    recKey = key;
    const typing = recBody.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (typing) return;
    SCE.ui.renderRecInto(recBody);
  }

  // ---------- REC / DRM tags on the site's own model cards ----------
  // Listing cards ([data-testid="model-list-item"] with the link to /username)
  // get a small REC tag when the model is on the recorder (red while it is
  // recording), and a lock when her stream was seen under DRM. The tag is one
  // more badge in the row where the site keeps its own (phone, toy, VR), so it
  // never lands on one of them; only a card without that row gets it in a corner.
  const CARD = '[data-testid="model-list-item"], .model-list-item, [class*="ModelListPrimitives__itemRoot"]';
  function cardLink(card) {
    const a = card.querySelector('a[href^="/"]');
    const m = a && /^\/([A-Za-z0-9_-]{3,})\/?$/.exec(a.getAttribute('href') || '');
    return m ? { a, name: m[1] } : null;
  }
  function badgeRow(host) {
    let row = host.querySelector('[class*="ModelListItemBadge"]:not(.sce-badge)');
    while (row && row.parentElement && row.parentElement !== host) row = row.parentElement;
    return row && row.parentElement === host ? row : null;
  }
  function placeBadge(host, badge, right) {
    const row = badgeRow(host);
    if (row) {
      badge.classList.remove('sce-badge--float');
      // the site's right-hand group ("new", …) stays last
      const tail = [...row.children].reverse().find(k => k.tagName === 'DIV' && !k.classList.contains('sce-badge'));
      if (tail) { if (badge.nextElementSibling !== tail || badge.parentElement !== row) tail.before(badge); }
      else if (badge.parentElement !== row) row.append(badge);
    } else {
      badge.classList.add('sce-badge--float');
      host.dataset.sceHost = '1';
      if (badge.parentElement !== host) host.append(badge);
    }
    void right;
  }
  function paintRecBadges() {
    const S = SCE.streamon;
    const none = !S || !S.models || !S.models.length; // nothing on the recorder: no cards to mark
    if (none && !document.querySelector('.sce-rec-badge')) return;
    for (const card of document.querySelectorAll(CARD)) {
      const link = cardLink(card);
      let badge = card.querySelector('.sce-rec-badge');
      const e = link && !none ? S.entries(link.name) : {};
      if (!(e.SC || e.SCVR)) { if (badge) badge.remove(); continue; }
      const live = !!((e.SC && e.SC.recording) || (e.SCVR && e.SCVR.recording));
      const host = link.a.parentElement || card;
      if (!badge) badge = el('span', 'sce-badge sce-rec-badge', 'REC');
      placeBadge(host, badge);
      badge.classList.toggle('on', live);
      const title = live ? 'Recording on StreaMonitor now' : 'On the recorder, waiting for her stream';
      if (badge.title !== title) badge.title = title;
    }
  }
  // The listings carry no DRM flag, so this marks only what was actually seen
  // while watching, never a guess.
  function paintDrmBadges() {
    const seen = SCE.drmSeen;
    if ((!seen || !seen.size) && !document.querySelector('.sce-drm-badge')) return;
    for (const card of document.querySelectorAll(CARD)) {
      const link = cardLink(card);
      let badge = card.querySelector('.sce-drm-badge');
      if (!(link && seen && seen.has(link.name.toLowerCase()))) { if (badge) badge.remove(); continue; }
      const host = link.a.parentElement || card;
      if (!badge) {
        badge = el('span', 'sce-badge sce-drm-badge');
        badge.innerHTML = ICON_LOCK; // static markup defined above: a 20px square, like the site's own icon badges
        badge.setAttribute('aria-label', 'DRM');
        badge.title = 'Seen streaming under DRM: the site plays it, but it cannot be recorded, captured or opened in our own players';
      }
      placeBadge(host, badge, true);
    }
  }

  // ---------- income tab ----------
  // The performer's money picture as a tab of the chat: tips → payout → her
  // cut, where your money goes, tip menu and rates.
  function ensureIncome() {
    const nav = document.querySelector('.model-chat-nav');
    const wrapper = nav && nav.closest('.model-chat-wrapper');
    const id = SCE.currentModelId;
    if (!nav || !wrapper || !id || !SCE.performer) { if (incomeBox) { incomeBox.remove(); incomeBox = null; } if (incomeTab) { incomeTab.remove(); incomeTab = null; } return; }
    if (!incomeTab || !incomeTab.isConnected || incomeTab.parentElement !== nav) {
      if (incomeTab) incomeTab.remove();
      incomeTab = makeTab('sce-income-tab', ICON_INCOME, 'Income', 'Her income while you watched: payout and what she keeps', () => setIncomeOpen(!incomeOpen));
      watchNav(nav);
      incomeKey = '';
    }
    placeTabs(nav); // the site re-renders its tabs: stay in front of "…", never over it
    if (!incomeBox || !incomeBox.isConnected) {
      incomeBox = el('section', 'sce-income sce-incometab');
      incomeBox.setAttribute('role', 'tabpanel'); incomeBox.setAttribute('aria-label', 'Performer income');
      incomeBody = el('div', 'perf');
      incomeBox.append(incomeBody);
      incomeKey = '';
    }
    if (incomeBox.parentElement !== wrapper) wrapper.append(incomeBox);
    applyOffsets(incomeBox, nav, wrapper);
    // opaque, in the chat's own colour: the panel must hide the chat under it
    let bg = '';
    for (let n = wrapper; n && n !== document.documentElement && !bg; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\(\d+, \d+, \d+, 0\)/.test(c)) bg = c;
    }
    bg = bg || '#262626';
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
    const key = JSON.stringify([incomeInfo.loaded, incomeInfo.name, m && [m.room, m.mine, m.count, Object.keys(m.tippers).length, m.since, m.awaySec, m.showSec], sh, SCE.settings.showShares,
      SCE.settings.tokenUsd, SCE.settings.tokenCostUsd, SCE.room.tipMenu && SCE.room.tipMenu.length, SCE.room.rates, SCE.room.privates, SCE.room.modelId]);
    if (key === incomeKey) return;
    incomeKey = key;
    if (SCE.room.modelId === incomeInfo.modelId && SCE.room.tipMenu && SCE.room.tipMenu.length && !incomeInfo.menu.length) incomeInfo.menu = SCE.room.tipMenu.slice();
    if (incomeTab) {
      // what she kept of the room's tips rides on the tab, as the site's own
      // viewer count does on its users tab
      setText(incomeTab.querySelector('.sce-tab-count'), m && m.room ? SCE.fmt.kept(m.room, incomeInfo.modelId) : '');
      if (incomeTab.parentElement) placeTabs(incomeTab.parentElement); // the figure changed: measure again
    }
    SCE.performer.render(incomeBody, incomeInfo, { side: true });
  }

  // ---------- DM header: media gallery ----------
  // The standalone messenger has its own header, and "Media" is a button in
  // it. In a room the same gallery is an entry of the room menu, so nothing is
  // squeezed into the "Private" tab.
  let mediaBtns = [];
  function ensureMessenger(full) {
    // nothing moved and the button is where it belongs: no need to look again
    if (!full && mediaBtns.length && mediaBtns.every(b => b.isConnected) === !!SCE.media.state.peerId) return;
    for (const stray of document.querySelectorAll('.model-chat-nav .sce-media')) stray.remove();
    const known = !!SCE.media.state.peerId;
    for (const host of document.querySelectorAll('.messenger-chat-header')) {
      let b = host.querySelector(':scope > .sce-media');
      if (!known) { if (b) b.remove(); continue; }
      if (b) continue;
      b = button('sce-btn sce-media', '', () => SCE.ui.openGallery(), 'Photos and videos of this conversation');
      b.innerHTML = ICON_MEDIA; // static markup defined above
      b.append(el('span', '', 'Media'));
      b.setAttribute('aria-label', 'Photos and videos of this conversation');
      host.append(b);
    }
    mediaBtns = [...document.querySelectorAll('.sce-media')];
    paintMessenger();
  }
  // Which conversation is this button sitting in? In a messenger window it is
  // whoever that window is for. The count only belongs on the button when the
  // loaded conversation is that one — otherwise it is somebody else's number.
  function hostPeer(b) {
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
    if (menu) renderMenu();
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
  // The switch is an entry of the room menu (and of the panel); the composer
  // keeps all of its width for the site's own controls. A switch left there by
  // an earlier build is taken out.
  function ensureChat() {
    for (const old of document.querySelectorAll('.model-chat-controls .sce-spam, .model-chat-controls__chat-settings .sce-spam')) old.remove();
  }
  function paintChat() { if (menu) renderMenu(); }

  // ---------- player: stream health and tools ----------
  // Nothing of ours is laid over the picture: the health dot and the short
  // status are on the room button, the details and the tools in its menu.
  function paintHud() {
    paintRoom();
    if (menu) renderMenu();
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
      // The private button sits in the room bar, which has no width to spare
      // on a phone: where the longer "price → her cut" would push the site's
      // buttons out of the bar, the price alone is shown.
      const inBar = !m[3] && out !== SCE.fmt.usd(a) && node.closest('.view-cam-controls-wrapper');
      if (inBar && node.dataset.sceShort === String(inBar.clientWidth)) out = SCE.fmt.usd(a);
      if (node.dataset.sceBare != null && t.nodeValue === out) continue;
      node.dataset.sceBare = orig;
      node.title = title;
      t.nodeValue = out;
      if (inBar && out !== SCE.fmt.usd(a)) {
        const wr = inBar.getBoundingClientRect();
        const spills = inBar.scrollWidth > inBar.clientWidth + 1 ||
          [...inBar.querySelectorAll('button')].some(k => k.getClientRects().length && k.getBoundingClientRect().right > wr.right + 1);
        if (spills) { node.dataset.sceShort = String(inBar.clientWidth); t.nodeValue = SCE.fmt.usd(a); }
        else delete node.dataset.sceShort;
      }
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
    // (her tip-menu rows come in the same "action" wrapper as the app cards:
    // they have a setting of their own, so they are left out of this one)
    const menuRow = ':not([class*="menu-announce"]):not(:has([class*="PublicMenuAnnouncementMessage"]))';
    if (s.hideChatAppCards) sel.push(`.messages .message:has([class*="ActionMessage"])${menuRow}`,
      `.messages [class*="ActionMessage"]${menuRow}`, `.messages .message.m-bg-action${menuRow}`);
    if (s.hideChatMenuAnnounce) sel.push('.messages .message[class*="menu-announce"]');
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
      if (full) probeTheme();
      I.anchored = ensureHeader();
      ensureFind();
      ensureRoom();
      ensureMenuTab();
      ensureIncome();
      ensureRecTab();
      ensureMediaTab();
      ensureMessenger(full);
      ensureCleaner();
      // these two walk the message lists, so they run on the slow pass or when
      // something new actually arrived
      if (full || (batch && batch.length) || rowsDirty) { hideMassNodes(); hideEmptyDays(); hideMassRows(); translateSoon(); }
      if (full) ensureChat();
      ensureAudience();
      if (SCE.player) SCE.player.tick();
      if (menu) renderMenu();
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

  // the room menu, for the panel and the keyboard
  I.menu = { toggle: () => toggleMenu(), close: () => closeMenu(), isOpen: () => !!menu };

  I.start = () => {
    const style = el('style');
    style.id = 'sce-inline-css';
    style.textContent = CSS + (SCE.performer ? SCE.performer.CSS + SCE.performer.LIGHT_CSS : '') + CSS_AFTER;
    document.documentElement.append(style);
    probeTheme();
    applyBlur();
    applyAppCss();
    if (SCE.player) SCE.player.start();
    sweep(true);
    // before the site's own handler, so its notice never opens
    document.addEventListener('click', onVrClick, true);
    document.addEventListener('pointerover', onPeekOver, { passive: true });
    document.addEventListener('pointerout', onPeekOut, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) peekStop(); });
    // a turned phone or a resized window changes which way the tab bar runs
    window.addEventListener('resize', () => { fitKey = ''; I.sweepSoon(); });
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
    SCE.on('show', () => { if (menu) renderMenu(); });
    SCE.on('counter', paintIncome);
    SCE.on('show', () => { if (incomeOpen) { incomeKey = ''; paintIncome(); } });
    SCE.on('room', paintIncome);
    SCE.on('model', ensureIncome);
    SCE.on('settings', paintIncome);
    SCE.on('spam', paintChat);
    SCE.on('media', () => { ensureMessenger(true); paintMessenger(); ensureMediaTab(); });
    SCE.on('room', () => { audienceKey = ''; ensureAudience(); paintRoom(); if (menu) renderMenu(); });
    SCE.on('streamon', () => { paintRoom(); if (menu) renderMenu(); });
    SCE.on('model', () => { paintRoom(); if (menu) renderMenu(); });
    SCE.on('streamon', () => { paintRecTab(); paintRecBadges(); });
    SCE.on('drmSeen', () => paintDrmBadges());
    SCE.on('model', () => { recKey = ''; paintRecTab(); });
    SCE.on('counter', () => { audienceKey = ''; paintAudience(); });
    SCE.on('video', paintHud);
    SCE.on('player', () => { if (menu) renderMenu(); });
    SCE.on('settings', () => { applyBlur(); applyAppCss(); paintHeader(); paintStats(); paintChat(); convertBalances(null); convertBare(null); paintHud();
      applyMassCss(); if (SCE.settings.hideMassInThread) { hideMassNodes(); hideEmptyDays(); } else restoreMassNodes();
      if (SCE.settings.translate) translateSoon(); else clearTranslations();
      if (SCE.settings.hideMassMessages) { if (SCE.inbox && SCE.inbox.refreshHidden) SCE.inbox.refreshHidden(); } else { hideRows = new Set(); restoreRows(); } });
  };
})();
