// SC Enhancer — performer income view, shared by the in-site full-screen view
// (ui.js) and the standalone performer.html page.
// One model's money picture: what her room was tipped while you watched, what
// the site pays out for it, what she herself keeps (her share, set by you),
// and what each tip-menu item and private minute is really worth to her.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  const P = (SCE.performer = {});

  // styles are scoped under .perf so they can live inside the panel's shadow root
  P.CSS = `
    .perf{--good:#97c02e;--warn:#feb601;--hot:#fa5365;flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;
      padding:20px 16px 60px;display:flex;flex-direction:column;gap:18px;font-variant-numeric:tabular-nums}
    .perf .wrap{max-width:1080px;width:100%;margin:0 auto;display:flex;flex-direction:column;gap:18px;min-width:0}
    .perf .wrap>*{min-width:0}
    .perf .top{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
    .perf .avatar{width:84px;height:84px;border-radius:50%;object-fit:cover;background:var(--surface);border:2px solid var(--line);flex:none}
    .perf .avatar.live{border-color:#c22934;box-shadow:0 0 0 3px rgba(194,41,52,.3)}
    .perf .who{flex:1;min-width:0}
    .perf .who h1{margin:0;font-size:24px;line-height:1.2;font-weight:700;display:flex;gap:10px;align-items:center;flex-wrap:wrap;overflow-wrap:anywhere}
    .perf .who .meta{color:var(--dim);margin-top:4px;display:flex;gap:4px 12px;flex-wrap:wrap;font-size:13px}
    .perf .pill.live{background:rgba(194,41,52,.22);color:var(--hot)}
    .perf .share{display:flex;flex-direction:column;align-items:stretch;gap:8px;flex:1 1 100%;width:100%;min-width:0;height:auto;min-height:0;overflow:visible;
      background:var(--surface);border-radius:12px;padding:10px 14px}
    .perf .top{align-items:flex-start}
    .perf .top .who{flex:1 1 220px}
    .perf .top .share{flex-basis:100%}
    .perf .share label{color:var(--dim);font-size:12px}
    .perf .stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
    .perf .stat{padding:14px 16px}
    .perf .stat .l{font-size:12px}
    .perf .stat .v{font-size:24px;line-height:1.2;font-weight:700;margin-top:3px;overflow-wrap:anywhere}
    .perf .stat .s{font-size:12px;margin-top:2px}
    .perf .stat.room .v{color:var(--warn)}.perf .stat.cut .v{color:var(--good)}.perf .stat.me .v{color:var(--hot)}
    .perf h2{margin:0 4px 8px;font-size:12px;line-height:16px;font-weight:600}
    .perf .card{padding:14px 16px;overflow-x:auto}
    .perf .moneybar{display:flex;height:14px;border-radius:7px;overflow:hidden;background:var(--raise);margin:10px 0 8px}
    .perf .moneybar i{display:block;height:100%}
    .perf .legend{display:flex;gap:6px 18px;flex-wrap:wrap;font-size:12px}
    .perf .legend b{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
    .perf table{width:100%;border-collapse:collapse}
    .perf th,.perf td{padding:8px 10px;text-align:right;border-top:1px solid var(--line);white-space:nowrap}
    .perf th{color:var(--dim);font-weight:600;font-size:12px;border-top:0}
    .perf th:first-child,.perf td:first-child{text-align:left;white-space:normal;width:100%;overflow-wrap:anywhere}
    .perf td.cut{color:var(--good);font-weight:600}
    .perf td.cost{color:var(--dim)}
    .perf .tbar{display:inline-block;width:120px;height:6px;border-radius:3px;background:var(--raise);vertical-align:middle;margin-right:8px;overflow:hidden}
    .perf .tbar i{display:block;height:100%;background:#79943d}
    .perf .two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:18px}
    .perf .two>*{min-width:0}
    .perf .btn.primary{text-decoration:none;display:inline-flex;align-items:center}
    .perf .details{display:flex;flex-direction:column;gap:6px}
    .perf .drow{display:flex;gap:10px;align-items:baseline;justify-content:space-between;font-size:12.5px}
    .perf .drow>span:first-child{flex:0 0 auto}
    .perf .drow>span:last-child{text-align:right;min-width:0;overflow-wrap:anywhere}
    .perf .drow.col{flex-direction:column;align-items:stretch;gap:4px}
    .perf .drow.col>span:last-child{text-align:left}
    .perf .tags{display:flex;flex-wrap:wrap;gap:4px}
    .perf .tags .pill{font-size:11px;font-weight:500}
    .perf .field.pct{width:68px;flex:none;text-align:right;padding:0 10px}
    .perf .field.pct:disabled{opacity:.4}
    .perf .kindwrap{display:flex;flex-direction:column;gap:6px;align-items:stretch;width:100%;min-width:0}
    .perf .kindrow{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .perf .splitlist{display:flex;flex-direction:column;gap:6px}
    .perf .splitrow{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
    .perf .splitrow.off .field{opacity:.45}
    .perf .splitrow .field[type=text]{flex:1;min-width:80px}
    .perf .sw{position:relative;width:44px;height:24px;flex:none;border-radius:12px;border:0;background:#5b5b5b;padding:0;cursor:pointer}
    .perf .sw::after{content:"";position:absolute;top:4px;left:4px;width:16px;height:16px;border-radius:50%;background:#f8f8f8;transition:transform .36s ease-in-out}
    .perf .sw[aria-checked="true"]{background:#79943d}
    .perf .sw[aria-checked="true"]::after{transform:translateX(20px)}
    .perf td .kindwrap{min-width:230px}
    .perf .stat.studio .v{color:var(--warn)}
    .perf .bad{color:var(--bad)}
    .perf .seg.kind{display:inline-flex;flex:none;padding:2px;border:0;border-radius:2rem;background:#000;overflow:hidden}
    .perf .seg.kind button{height:28px;padding:0 10px;border:0;border-radius:2rem;background:transparent;color:var(--dim);font-weight:500;font-size:12px;white-space:nowrap}
    .perf .seg.kind button.on{background:#5b5b5b;color:#fff}
    .perf .x{width:28px;height:28px;border-radius:50%;border:0;background:transparent;color:var(--dim);font-size:14px;flex:none}
    .perf .x:hover{background:var(--raise);color:inherit}
    .perf .addrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 10px 0}
    .perf .addrow .small{flex:1 1 100%}
    .perf tr.cur td{background:rgba(121,148,61,.1)}
    /* the performers list as stacked rows: in the narrow panel always, elsewhere on a phone */
    .perf table.ptable.side,.perf table.ptable.side tbody{display:block}
    .perf table.ptable.side thead{display:none}
    .perf table.ptable.side tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px;border-top:1px solid var(--line)}
    .perf table.ptable.side tr:first-child{border-top:0}
    .perf table.ptable.side td{display:block;border:0;padding:0;width:auto;text-align:left;white-space:normal;min-width:0}
    .perf table.ptable.side td:empty{display:none}
    .perf table.ptable.side td:first-child{flex:1 1 60%;font-weight:600}
    .perf table.ptable.side td.kind{flex:1 1 100%;order:5}
    .perf table.ptable.side td.rm{flex:none;order:1}
    .perf table.ptable.side td[data-l]{order:6;font-size:12px}
    .perf table.ptable.side td[data-l]::before{content:attr(data-l) " ";color:var(--dim);font-weight:400}
    .perf table.ptable.side td .kindwrap{min-width:0}
    @media (max-width:768px){
      .perf{padding:14px 12px 48px}
      .perf .who h1{font-size:20px}.perf .stat .v{font-size:20px}
      .perf .avatar{width:64px;height:64px}
      .perf .card{padding:10px 12px}
      .perf th,.perf td{padding:7px 6px;font-size:12px}
      .perf .tbar{width:36px;margin-right:6px}
      .perf .stats{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
      .perf .seg.kind button,.perf .x{height:40px}
      .perf .x{width:40px}
      .perf .seg.kind button{padding:0 14px;font-size:13px}
      .perf .sw::before{content:"";position:absolute;inset:-8px -2px}
      .perf table.ptable,.perf table.ptable tbody{display:block}
      .perf table.ptable thead{display:none}
      .perf table.ptable tr{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px 4px;border-top:1px solid var(--line)}
      .perf table.ptable tr:first-child{border-top:0}
      .perf table.ptable td{display:block;border:0;padding:0;width:auto;text-align:left;white-space:normal;min-width:0;font-size:13px}
      .perf table.ptable td:empty{display:none}
      .perf table.ptable td:first-child{flex:1 1 60%;font-weight:600}
      .perf table.ptable td.kind{flex:1 1 100%;order:5}
      .perf table.ptable td.rm{flex:none;order:1}
      .perf table.ptable td[data-l]{order:6;font-size:12px}
      .perf table.ptable td[data-l]::before{content:attr(data-l) " ";color:var(--dim);font-weight:400}
      .perf table.ptable td .kindwrap{min-width:0}
    }
  `;

  // Base look for the view when it sits in the site's own page (light DOM):
  // the panel's shadow root has these classes already, the site does not.
  P.LIGHT_CSS = `
    .sce-income{--surface:rgba(128,128,128,.08);--raise:rgba(128,128,128,.16);--line:rgba(128,128,128,.22);--dim:rgba(160,160,165,1);
      --accent:#e0263c;--good:#5fd08a;--warn:#f2b63c;--bad:#ff7070;--text:#f2f2f2;
      display:none;position:absolute;left:0;right:0;top:var(--sce-nav,44px);bottom:0;z-index:20;flex-direction:column;
      background:var(--sce-bg,#1b1b1f);color:inherit;font-size:13px;line-height:1.4;overflow:hidden}
    .sce-income.open{display:flex}
    .sce-income .perf .wrap>*{background:var(--sce-bg,#1b1b1f)}
    .model-chat-wrapper{position:relative}
    .model-chat-wrapper.sce-income-open>:not(.sce-income):not(.model-chat-nav){visibility:hidden}
    .sce-income-tab,.sce-rec-tab{flex:0 1 auto;min-width:0}
    .sce-income-tab .model-chat-nav-item-label,.sce-rec-tab .model-chat-nav-item-label{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .sce-income-tab.sce-on,.sce-rec-tab.sce-on{opacity:1}
    .sce-income-tab.sce-on .model-chat-nav-item-label,.sce-rec-tab.sce-on .model-chat-nav-item-label{font-weight:700}
    .sce-rec-live{color:#ff6b7a;animation:sce-rec-glow-text 1.4s ease-in-out infinite}
    @keyframes sce-rec-glow-text{0%,100%{opacity:1}50%{opacity:.55}}
    .sce-income .perf{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px;gap:12px;scrollbar-width:thin}
    .sce-income .perf .wrap{max-width:none;gap:12px}
    .sce-income .top{gap:10px}
    .sce-income .who{min-width:0}
    .sce-income .who h1{font-size:16px;gap:8px}
    .sce-income .who .meta{font-size:12px;margin-top:2px;gap:8px}
    .sce-income .who .meta span:last-child{display:none}
    .sce-income .share{padding:8px 10px;border-radius:10px}
    .sce-income .stats{grid-template-columns:1fr 1fr;gap:8px}
    .sce-income .stat{padding:8px 10px;border-radius:10px}
    .sce-income .stat .v{font-size:17px}
    .sce-income .stat .l,.sce-income .stat .s{font-size:11px}
    .sce-income .card{padding:10px;border-radius:10px}
    .sce-income h2{font-size:11px;margin-bottom:5px}
    .sce-income .legend{gap:8px 12px;font-size:11.5px}
    .sce-income .two{grid-template-columns:1fr;gap:12px}
    .sce-income table{table-layout:fixed}
    .sce-income th,.sce-income td{padding:5px 6px;font-size:12px}
    .sce-income th:first-child,.sce-income td:first-child{width:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-income .tbar{width:48px}
    .sce-income .addrow{padding:8px 0 0}
    .sce-income .addrow .field{flex:1 1 120px}
    .sce-income .addrow .field.pct{flex:0 0 60px}
    .sce-income *{box-sizing:border-box}
    .sce-income button,.sce-income input{font:inherit;color:inherit}
    .sce-income button{cursor:pointer}
    .sce-income .card,.sce-income .stat{background:var(--surface);border:1px solid var(--line);border-radius:14px;min-width:0}
    .sce-income .stat .l,.sce-income .stat .s,.sce-income h2,.sce-income .muted{color:var(--dim)}
    .sce-income .small{font-size:12.5px}
    .sce-income .pill{display:inline-block;padding:2px 9px;border-radius:10px;font-size:11.5px;font-weight:650;background:var(--raise);color:var(--dim)}
    .sce-income .pill.warn{background:rgba(242,182,60,.14);color:var(--warn)}
    .sce-income .field{height:32px;padding:0 10px;border:1px solid var(--line);background:var(--raise);border-radius:10px;min-width:0}
    .sce-income .btn{height:34px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--raise);font-weight:550}
    .sce-income .who h1{color:inherit}
    .sce-income .top .avatar{display:none}
    /* the panel classes the recorder tab uses (same look as the Enhancer panel) */
    .sce-income .row{display:flex;align-items:center;gap:10px;min-height:30px}
    .sce-income .row .grow{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-income .row .num{font-weight:600}
    .sce-income .row .sub{color:var(--dim);font-size:12px}
    .sce-income .list>.row+.row{border-top:1px solid var(--line)}
    .sce-income .between{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .sce-income .stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .sce-income .pill.good{background:rgba(95,208,138,.14);color:var(--good)}
    .sce-income .pill.bad{background:rgba(255,112,112,.14);color:var(--bad)}
    .sce-income .btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
    .sce-income .btn.quiet{background:transparent}
    .sce-income .btn:disabled{opacity:.45;cursor:default}
    .sce-income .btn.on{border-color:var(--accent);color:var(--accent)}
    .sce-income .field.grow{flex:1;min-width:0}
    .sce-income .opt{display:flex;gap:12px;align-items:flex-start;padding:10px 0}
    .sce-income .opt+.opt{border-top:1px solid var(--line)}
    .sce-income .opt .t{flex:1}
    .sce-income .opt .t div{font-weight:550}
    .sce-income .opt .t span{display:block;color:var(--dim);font-size:12px;margin-top:1px}
    .sce-income .x{width:30px;height:30px;border-radius:8px;border:0;background:transparent;color:var(--dim);font-size:16px}
    .sce-income .x:hover{background:var(--raise);color:inherit}
    .sce-income .bar{height:6px;border-radius:3px;background:var(--raise);overflow:hidden;flex:1}
    .sce-income .bar i{display:block;height:100%;background:var(--accent);border-radius:3px}
    .sce-income.sce-rectab .perf{gap:14px}
    /* the recorder tab's layout helpers (ui.js tabRec) */
    .sce-income .row.rwrap{flex-wrap:wrap;padding:6px 0}
    .sce-income .row.rwrap>.acts{flex:1 1 100%}
    .sce-income .row>.grow{flex:1 1 auto}
    .sce-income .row.rwrap>.grow{flex:1 1 0}
    .sce-income .row>.pill{flex:0 1 auto;min-width:0}
    .sce-income .row>.lbl{flex:1 0 auto}
    .sce-income .row.rwrap>.acts.fit{flex:0 1 auto}
    .sce-income .row>.btn:not(.grow),.sce-income .row>.x{flex:none}
    .sce-income .stack{display:flex;flex-direction:column;min-width:0}
    .sce-income .stack>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sce-income .acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .sce-income .tick{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;flex:none;cursor:pointer}
    .sce-income .btn.small{height:28px;padding:0 10px;font-size:12px}
    .sce-income .btn.link{background:transparent;border-color:transparent;height:auto;min-height:32px;padding:4px 8px;text-align:left}
    .sce-income .card.list{padding:4px 10px}
    /* REC badge on the site's own model cards */
    .sce-rec-badge{position:absolute;left:8px;top:8px;z-index:3;padding:2px 7px;border-radius:6px;font:700 11px/1.3 system-ui,sans-serif;letter-spacing:.04em;pointer-events:none;
      background:#3a3f4a;color:#d9dce3;border:1px solid #5b6270}
    .sce-rec-badge.on{background:#e5484d;color:#fff;border-color:#e5484d;animation:sce-rec-glow 1.4s ease-in-out infinite}
    .sce-rec-host{position:relative}
    /* DRM lock on cards of models seen streaming under DRM (top-right: the REC tag has top-left) */
    .sce-drm-badge{position:absolute;right:8px;top:8px;z-index:3;padding:2px 7px;border-radius:6px;font:700 11px/1.3 system-ui,sans-serif;letter-spacing:.04em;pointer-events:none;
      background:#1d2b4a;color:#a9c7ff;border:1px solid #4a6db3}
    @keyframes sce-rec-glow{0%,100%{box-shadow:0 0 0 0 rgba(229,72,77,.6)}50%{box-shadow:0 0 0 4px rgba(229,72,77,0)}}
  `;

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const api = async path => {
    try {
      const r = await fetch((SCE.site || '') + path, { credentials: 'include' });
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  };

  // ---------- data ----------
  // info: { modelId, name, user, cam, menu, listing, error, loaded }
  P.load = async function (modelId, name) {
    const info = { modelId: String(modelId), name: name || SCE.modelNames[modelId] || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
    // what the room already told us (no extra requests when we are in her room)
    const r = SCE.room && SCE.room.modelId === info.modelId ? SCE.room : null;
    if (r && r.tipMenu) info.menu = r.tipMenu.slice();
    const [cam, menu] = await Promise.all([
      api(`/api/front/v2/models/${info.modelId}/cam`),
      info.menu.length ? null : api(`/api/front/v2/models/${info.modelId}/tip-menu/settings`),
    ]);
    if (cam && cam.user && cam.user.user) {
      info.user = cam.user.user;
      info.cam = cam.cam || null;
      if (info.user.username) info.name = info.user.username;
    } else if (!info.name) {
      info.error = 'The site did not answer for this model. Open stripchat.com once and sign in, then try again.';
    }
    if (menu && Array.isArray(menu.settings)) {
      info.menu = menu.settings.filter(x => x && x.activity && Number(x.price) > 0)
        .map(x => ({ activity: String(x.activity), price: Number(x.price), full: Number(x.fullPrice) || Number(x.price) }));
    }
    // private / spy rates and viewer count come from the listing entry
    if (info.name) {
      const s = await api(`/api/front/v5/models/search/group/all?query=${encodeURIComponent(info.name)}&limit=10`);
      const list = s && (s.models || []);
      const hit = Array.isArray(list) ? list.find(m => String(m.id) === info.modelId || (m.username || '').toLowerCase() === info.name.toLowerCase()) : null;
      if (hit) info.listing = hit;
    }
    if (info.name) SCE.modelNames[info.modelId] = info.name;
    info.loaded = true;
    return info;
  };

  // A model by username: the ones we already know, the exact-name lookup, then
  // the site's search (which also finds names typed with the wrong case or
  // separators). Returns { id, username } or null.
  P.findModel = async function (name) {
    const want = String(name || '').trim().toLowerCase();
    if (!want) return null;
    const norm = s => String(s || '').toLowerCase().replace(/[-_\s]/g, '');
    for (const [id, n] of Object.entries(SCE.modelNames)) if (n && n.toLowerCase() === want) return { id, username: n };
    for (const [id, m] of Object.entries(SCE.counter.models)) if (m.name && m.name.toLowerCase() === want) return { id, username: m.name };
    const d = await api(`/api/front/users/user-ids/${encodeURIComponent(name.trim())}`);
    const id = d && (d.userId || d.id || (d.user && d.user.id));
    if (id) return { id: String(id), username: name.trim() };
    const s = await api(`/api/front/v5/models/search/group/all?query=${encodeURIComponent(name.trim())}&limit=20`);
    const list = [];
    const walk = v => { if (!v || typeof v !== 'object') return; if (Array.isArray(v)) return v.forEach(walk); if (v.username && v.id != null) list.push(v); else Object.values(v).forEach(walk); };
    walk(s);
    const hit = list.find(m => m.username.toLowerCase() === want) || list.find(m => norm(m.username) === norm(name)) || list.find(m => norm(m.username).includes(norm(name)));
    return hit ? { id: String(hit.id), username: hit.username } : null;
  };

  // How a room's payout is divided: Independent (all to her), Studio (she keeps
  // a percent), Split (several performers on one account, each with a percent;
  // the rest is the studio's). Saves on every change.
  function kindControl(id, name, sh, compact) {
    const mode = sh.tracked ? sh.mode : 'independent';
    const seg = h('div', { class: 'seg kind', role: 'group', 'aria-label': `${name || id}: independent or studio` });
    const btn = (m, label) => h('button', { type: 'button', class: (sh.tracked && mode === m) ? 'on' : '', text: label, 'aria-pressed': String(sh.tracked && mode === m),
      onclick: () => {
        if (m === 'studio') P.focusPct = String(id);
        SCE.setShareEntry(id, { name, mode: m, pct: m === 'studio' ? (sh.studio ? sh.pct : 50) : 100 });
      } });
    seg.append(btn('independent', compact ? 'Indep.' : 'Independent'), btn('studio', 'Studio'));
    const root = h('div', { class: 'kindrow' }, seg);
    if (mode === 'studio') {
      root.append(h('input', { class: 'field pct', type: 'number', min: '1', max: '99', step: '1', placeholder: '%', value: String(sh.pct),
        'data-model': String(id), title: 'Percent of the payout the performers keep; the studio gets the rest', 'aria-label': `Percent of the payout ${name || id} keeps`,
        onchange: e => { const v = Number(e.target.value); if (v > 0 && v < 100) SCE.setShareEntry(id, { name, mode: 'studio', pct: v }); } }),
        h('span', { class: 'small muted', text: `studio ${sh.studioPct}%` }));
    }
    // split management: the other people in the room, each with her percent
    // and a switch for whether she is there today
    const people = sh.people.map(p => Object.assign({}, p));
    const save = () => SCE.setShareEntry(id, { name, people });
    const list = h('div', { class: 'splitlist' });
    people.forEach((p, i) => list.append(h('div', { class: 'splitrow' + (p.on ? '' : ' off') },
      h('button', { type: 'button', class: 'sw', role: 'switch', 'aria-checked': String(p.on), title: p.on ? 'In the room: takes her share' : 'Not there: her share goes back to ' + (name || 'the account'),
        'aria-label': `${p.name || 'person'} present`, onclick: () => { p.on = !p.on; save(); } }),
      h('input', { class: 'field', type: 'text', placeholder: 'Who', value: p.name, 'aria-label': `Person ${i + 1} name`, 'data-model': i === people.length - 1 ? String(id) + ':new' : null,
        onchange: e => { p.name = e.target.value.trim(); save(); } }),
      h('input', { class: 'field pct', type: 'number', min: '1', max: '100', placeholder: '%', value: p.pct ? String(p.pct) : '', 'aria-label': `${p.name || 'person'} percent`,
        onchange: e => { p.pct = Number(e.target.value) || 0; save(); } }),
      h('button', { type: 'button', class: 'x', text: '✕', title: 'Remove', 'aria-label': `Remove ${p.name || 'this person'}`, onclick: () => { people.splice(i, 1); save(); } }))));
    const taken = people.filter(p => p.on).reduce((a, p) => a + (p.pct || 0), 0);
    list.append(h('div', { class: 'splitrow' },
      h('button', { type: 'button', class: 'btn small', text: '+ Split with…', title: 'Another performer in this room', onclick: () => { people.push({ name: '', pct: 50, on: true }); P.focusPct = String(id) + ':new'; save(); } }),
      h('span', { class: 'small ' + (taken > sh.pct ? 'bad' : 'muted'), text: people.length
        ? (taken > sh.pct ? `${taken}% — more than the ${sh.pct}% the performers get` : `${(name || 'account').split(/[\s_-]/)[0]} keeps ${sh.rootPct}%${sh.studioPct ? ` · studio ${sh.studioPct}%` : ''}`)
        : '' })));
    return h('div', { class: 'kindwrap' + (people.length ? ' split' : '') }, root, list);
  }

  // The local list of performers: who is independent (keeps the payout) and
  // who works for a studio (keeps a percent), plus this room's model.
  P.performersTable = function (currentId, side) {
    const fmt = SCE.fmt;
    const shares = SCE.settings.shares || {};
    const rows = {};
    for (const [id, s] of Object.entries(shares)) rows[id] = { id, name: s.name || SCE.modelNames[id] || '' };
    if (currentId && !rows[currentId]) rows[currentId] = { id: currentId, name: SCE.modelNames[currentId] || (SCE.counter.models[currentId] || {}).name || '' };
    const list = Object.values(rows).map(r => Object.assign(r, { sh: SCE.share(r.id) }, SCE.counter.models[r.id] || { room: 0, mine: 0 }))
      .sort((a, b) => (b.id === currentId) - (a.id === currentId) || b.room - a.room || (a.name || '').localeCompare(b.name || ''));
    let name = '';
    const nameField = h('input', { class: 'field', style: 'flex:1;min-width:140px', type: 'text', placeholder: 'Add a model by username', 'aria-label': 'Model username',
      oninput: e => { name = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') add(); } });
    let addStudio = false;
    const addSeg = h('div', { class: 'seg kind' });
    const addPct = h('input', { class: 'field pct', type: 'number', min: '1', max: '99', placeholder: '%', 'aria-label': 'Percent she keeps', disabled: true,
      onkeydown: e => { if (e.key === 'Enter') add(); } });
    const paintSeg = () => { addSeg.textContent = ''; addSeg.append(
      h('button', { type: 'button', class: addStudio ? '' : 'on', text: side ? 'Indep.' : 'Independent', onclick: () => { addStudio = false; addPct.disabled = true; paintSeg(); } }),
      h('button', { type: 'button', class: addStudio ? 'on' : '', text: 'Studio', onclick: () => { addStudio = true; addPct.disabled = false; paintSeg(); addPct.focus(); } })); };
    paintSeg();
    const msg = h('span', { class: 'small muted' });
    const addBtn = h('button', { type: 'button', class: 'btn', text: 'Add', onclick: () => add() });
    const add = async () => {
      const pct = Number(addPct.value);
      if (!name.trim()) { msg.textContent = 'Type her username first.'; return; }
      if (addStudio && !(pct > 0 && pct < 100)) { msg.textContent = 'And the percent she keeps after the studio.'; return; }
      addBtn.disabled = true; msg.textContent = 'Looking her up…';
      const found = await P.findModel(name);
      addBtn.disabled = false;
      if (!found) { msg.textContent = `No "${name.trim()}" on the site: check the username as in her room link.`; return; }
      SCE.modelNames[found.id] = found.username;
      msg.textContent = '';
      await SCE.setShare(found.id, found.username, addStudio ? pct : 100, addStudio);
    };
    return h('div', null, h('h2', { text: `Performers you track · ${list.length}` }), h('div', { class: 'card', style: 'padding:6px 4px 10px' },
      h('div', { class: 'small muted', style: 'padding:4px 10px 8px', text: 'The site has already taken its part of every token. An independent model keeps the whole payout; a studio model only the percent her studio leaves her. Unlisted models count as independent.' }),
      h('table', { class: 'ptable' + (side ? ' side' : '') },
        h('thead', null, h('tr', null, h('th', { text: 'Model' }), h('th', { text: 'Works' }), side ? null : h('th', { text: 'Tipped while you watched' }), h('th', { text: 'Payout' }), h('th', { text: 'She keeps' }), side ? null : h('th', { text: 'From you' }), h('th'))),
        h('tbody', null, list.map(r => h('tr', { class: r.id === currentId ? 'cur' : '' },
          h('td', { title: r.name }, r.name || `Model ${r.id}`, r.id === currentId && !side ? h('span', { class: 'pill', style: 'margin-left:8px', text: 'this room' }) : null,
            !r.sh.tracked ? h('span', { class: 'pill', style: 'margin-left:8px', text: 'not listed' }) : null),
          h('td', { class: 'kind' }, kindControl(r.id, r.name, r.sh, side)),
          side ? null : h('td', { 'data-l': 'Tipped', text: fmt.tk(r.room) }),
          h('td', { 'data-l': 'Payout', title: fmt.tk(r.room), text: fmt.dollars(r.room) }),
          h('td', { class: 'cut', 'data-l': 'She keeps', title: r.sh.split ? r.sh.parts.map(p => `${p.name} ${p.pct}%`).join(' · ') : '',
            text: r.sh.split ? r.sh.parts.map(p => `${(p.name || '?').split(/[\s_-]/)[0]} ${fmt.part(r.room, p.pct)}`).join(' · ') : fmt.kept(r.room, r.id) + (r.sh.studio ? ` (${r.sh.pct}%)` : '') }),
          side ? null : h('td', { class: 'cost', 'data-l': 'From you', text: r.mine ? `${fmt.tk(r.mine)} → ${fmt.kept(r.mine, r.id)} to her` : '—' }),
          h('td', { class: 'rm' }, r.sh.tracked && r.id !== currentId ? h('button', { type: 'button', class: 'x', text: '✕', title: 'Remove from the list', 'aria-label': `Remove ${r.name || r.id}`,
            onclick: () => SCE.forgetShare(r.id) }) : null))))),
      h('div', { class: 'addrow' }, nameField, addSeg, addPct, addBtn, msg)),
      side ? null : peopleCard(list));
  };

  // The same person can appear in several rooms (her own account and a shared
  // one): add up what reached each person across every tracked room.
  function peopleCard(rooms) {
    const fmt = SCE.fmt;
    const people = {};
    for (const r of rooms) {
      if (!r.sh.tracked) continue;
      const parts = r.sh.parts;
      for (const p of parts) {
        const key = (p.name || r.name || '').trim().toLowerCase();
        if (!key) continue;
        const e = people[key] || (people[key] = { name: p.name || r.name, room: 0, mine: 0, rooms: [] });
        e.room += r.room * p.pct / 100; e.mine += r.mine * p.pct / 100; e.rooms.push(`${r.name || r.id} ${p.pct}%`);
      }
    }
    const list = Object.values(people).sort((a, b) => b.room - a.room);
    if (list.length < 2 && !(list[0] && list[0].rooms.length > 1)) return null;
    return h('div', { style: 'margin-top:14px' }, h('h2', { text: 'Per person, across rooms' }), h('div', { class: 'card', style: 'padding:6px 4px' },
      h('table', null,
        h('thead', null, h('tr', null, h('th', { text: 'Person' }), h('th', { text: 'Rooms' }), h('th', { text: 'Got while you watched' }), h('th', { text: 'From you' }))),
        h('tbody', null, list.map(p => h('tr', null,
          h('td', { text: p.name }),
          h('td', { class: 'cost', style: 'white-space:normal;text-align:left', text: p.rooms.join(' · ') }),
          h('td', { class: 'cut', text: fmt.dollars(p.room) }),
          h('td', { text: p.mine ? fmt.dollars(p.mine) : '—' })))))));
  }

  // ---------- rendering ----------
  const showKind = mode => /exclusive/i.test(mode) ? 'exclusive' : /p2p|cam2cam/i.test(mode) ? 'p2p' : /spy/i.test(mode) ? 'spy' : /group|ticket/i.test(mode) ? 'group' : 'private';

  P.render = function (container, info, opts) {
    const side = !!(opts && opts.side); // the narrow column beside the player: shorter tables, no cost column
    const fmt = SCE.fmt;
    const modelId = info.modelId, name = info.name;
    const money = n => fmt.dollars(n);
    const cutOf = n => fmt.cut(n, modelId);
    const costOf = n => fmt.dollars(n, Number(SCE.settings.tokenCostUsd) || 0.10);
    const tk = n => fmt.tk(n);
    const sh = SCE.share(modelId);
    const m = SCE.counter.models[modelId] || { room: 0, mine: 0, count: 0, tippers: {} };
    const u = info.user || {};
    const L = info.listing || {};
    const status = (L.status || u.status || '').toLowerCase();
    const live = status && !/off|idle/.test(status);
    const payout = Number(SCE.settings.tokenUsd) || 0.05, cost = Number(SCE.settings.tokenCostUsd) || 0.10;
    const avatar = u.avatarUrl || L.avatarUrl || '';
    const country = u.country || L.country || '';
    const first = ((sh && sh.name) || name || 'she').split(/\s/)[0];
    const R = (SCE.room && String(SCE.room.modelId) === String(modelId) && SCE.room.rates) || {};
    const stat = (l, v, s, cls) => h('div', { class: 'stat ' + (cls || '') }, h('div', { class: 'l', text: l }), h('div', { class: 'v', text: v }), h('div', { class: 's', text: s }));

    const wrap = h('div', { class: 'wrap' });
    wrap.append(h('div', { class: 'top' },
      avatar ? h('img', { class: 'avatar' + (live ? ' live' : ''), src: avatar, alt: '' }) : h('div', { class: 'avatar' + (live ? ' live' : '') }),
      h('div', { class: 'who' },
        h('h1', null, name || `Model ${modelId}`,
          status ? h('span', { class: 'pill ' + (live ? 'live' : ''), text: live ? status.replace(/^public$/, 'live') : 'offline' }) : null,
          L.isNew ? h('span', { class: 'pill warn', text: 'new' }) : null),
        h('div', { class: 'meta' },
          country ? h('span', { text: country.toUpperCase() }) : null,
          L.viewersCount ? h('span', { text: `${L.viewersCount} watching` }) : null,
          info.cam && info.cam.topic && !side ? h('span', { text: info.cam.topic }) : null,
          h('span', { text: `payout ${money(1)} per token · you pay ${costOf(1)}` }))),
      h('div', { class: 'share' },
        h('span', { class: 'muted small', text: sh.studio ? `${first} keeps` : (sh.tracked ? `${first} keeps the whole payout` : 'Not in your list yet') }),
        kindControl(modelId, name, sh, side)),
      SCE.site ? h('a', { class: 'btn primary', href: `${SCE.site}/${encodeURIComponent(name || modelId)}`, target: '_blank', rel: 'noopener', text: 'Open room' }) : null));
    if (!info.loaded) wrap.append(h('div', { class: 'small muted', text: 'Loading her details from the site…' }));
    if (info.error) wrap.append(h('div', { class: 'card muted', text: info.error }));

    // two-step reset of her numbers (store keeps the seen tip ids, so a reload can't recount)
    let armed = 0;
    const resetBtn = h('button', { class: 'btn quiet small', type: 'button', text: 'Reset', title: `Start ${first}'s numbers again from zero`, onclick: () => {
      if (!armed) { resetBtn.textContent = 'Sure? Reset'; armed = setTimeout(() => { armed = 0; resetBtn.textContent = 'Reset'; }, 3000); return; }
      clearTimeout(armed); armed = 0;
      SCE.count.resetModel(modelId);
      if (SCE.toast) SCE.toast(`${first}'s numbers reset`);
    } });
    const since = Math.max(SCE.counter.since || 0, m.since || 0);
    wrap.append(h('div', null, h('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap' },
      h('h2', { text: `Income while you watched · ${m.count} tips since ${new Date(since).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` }),
      m.room || m.count || m.mine || m.showSec || m.awaySec || m.awayEst ? resetBtn : null),
      h('div', { class: 'stats' },
        stat('Room was tipped', tk(m.room), `${money(m.room)} paid out by the site`, 'room'),
        sh.split
          ? sh.parts.map(p => stat(`${p.name || 'Performer'} gets`, fmt.part(m.room, p.pct), `${p.pct}% of the payout${m.mine ? ` · ${fmt.part(m.mine, p.pct)} from you` : ''}`, 'cut'))
          : stat(`${first} keeps`, fmt.kept(m.room, modelId), sh.studio ? `${sh.pct}% of the payout, the studio gets the rest` : 'the whole payout (independent)', 'cut'),
        sh.studioPct > 0 ? stat('Studio', fmt.part(m.room, sh.studioPct), `${sh.studioPct}% of the payout`, 'studio') : null,
        stat('From you', tk(m.mine), `${money(m.mine)} payout · cost you ${costOf(m.mine)}`, 'me'),
        (() => {
          // her privates with other people: estimated from minutes × rate (+ spies)
          const away = SCE.away(modelId);
          const sec = (m.awaySec || 0) + (away ? away.sec : 0);
          const est = (m.awayEst || 0) + (m.awaySpyEst || 0) + (away ? away.est + away.spyEst : 0);
          if (!sec && !est) return null;
          const n = (m.privates || []).length + (away ? 1 : 0);
          return stat(away ? `${fmt.showName(away.type)} with someone · running` : 'Privates with others', `${fmt.clock(sec)} · ~${money(est)}`,
            `${n} show${n === 1 ? '' : 's'} · ~${tk(est)} estimated${(m.awaySpyEst || (away && away.spyEst)) ? ' incl. spies' : ''}${sh.studio || sh.split ? ` · ~${fmt.kept(est, modelId)} to ${first}` : ''}`, 'studio');
        })(),
        (() => {
          const live = SCE.counter.show && String(SCE.counter.show.modelId) === String(modelId) ? SCE.counter.show : null;
          const sec = (m.showSec || 0) + (live ? SCE.showElapsed() : 0);
          const tokens = (m.showTokens || 0) + (live && !live.tokens ? SCE.showCost().tokens : 0);
          if (!sec && !tokens) return null;
          return stat(live ? `${fmt.showName(live.type)} · running` : 'Shows with you', `${fmt.clock(sec)}`,
            `${tk(tokens)} · ${money(tokens)} payout${sh.studio || sh.split ? ` · ${fmt.kept(tokens, modelId)} to ${first}` : ''}${(m.shows || []).length ? ` · ${(m.shows || []).length + (live ? 1 : 0)} shows` : ''}`, 'me');
        })(),
        sh.split ? null : stat('Of your money she got', fmt.kept(m.mine, modelId), `${Math.round(payout * sh.pct / cost)}% of ${m.mine > 0 ? 'what you paid' : 'every dollar'}`, 'cut'))));

    if (!side) {
      const site = Math.max(0, cost - payout), studio = payout * sh.studioPct / 100;
      const pct = x => Math.round((x / cost) * 100);
      const people = sh.parts.length ? sh.parts : [{ name: first, pct: sh.pct }];
      const hues = ['var(--good)', '#5fb8d0', '#b48ff0', '#f0a35f', '#d05f9a'];
      wrap.append(h('div', null, h('h2', { text: 'Where your money goes' }), h('div', { class: 'card' },
        h('div', { class: 'small muted', text: `Of ${costOf(1)} you pay for one token the site keeps ${money(site / payout)} (${pct(site)}%) and pays out ${money(1)}: ` +
          people.map(p => `${p.pct}% to ${p.name || 'performer'}`).join(', ') + (sh.studioPct > 0 ? `, ${sh.studioPct}% to the studio.` : '.') }),
        h('div', { class: 'moneybar' },
          people.map((p, i) => h('i', { style: `width:${pct(payout * p.pct / 100)}%;background:${hues[i % hues.length]}`, title: `${p.name}: ${pct(payout * p.pct / 100)}%` })),
          sh.studioPct > 0 ? h('i', { style: `width:${pct(studio)}%;background:var(--warn)`, title: `studio: ${pct(studio)}%` }) : null,
          h('i', { style: `width:${pct(site)}%;background:#555a66`, title: `site: ${pct(site)}%` })),
        h('div', { class: 'legend' },
          people.map((p, i) => h('span', null, h('b', { style: `background:${hues[i % hues.length]}` }), `${p.name || 'performer'} ${pct(payout * p.pct / 100)}% · ${money(p.pct / 100)}`)),
          sh.studioPct > 0 ? h('span', null, h('b', { style: 'background:var(--warn)' }), `studio ${pct(studio)}% · ${money(studio / payout)}`) : null,
          h('span', null, h('b', { style: 'background:#555a66' }), `site ${pct(site)}% · ${money(site / payout)}`)))));
    }

    const head = (first1, withCost) => h('thead', null, h('tr', null, h('th', { text: first1 }), h('th', { text: 'Tokens' }), h('th', { text: 'Payout' }),
      sh.studio ? h('th', { text: `${first} gets` }) : null, withCost && !side ? h('th', { text: 'You pay' }) : null));
    const cells = (n, withCost) => [h('td', { text: money(n) }), sh.studio ? h('td', { class: 'cut', text: cutOf(n) }) : null, withCost && !side ? h('td', { class: 'cost', text: costOf(n) }) : null];
    const two = h('div', { class: 'two' });
    if (info.menu.length) {
      const items = info.menu.slice().sort((a, b) => a.price - b.price);
      two.append(h('div', null, h('h2', { text: `Tip menu · ${items.length}` }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Activity', true),
          h('tbody', null, items.map(it => h('tr', null,
            h('td', { text: it.activity }),
            h('td', { text: String(it.price) + (it.full > it.price ? ` (was ${it.full})` : '') }),
            cells(it.price, true))))))));
    }
    const rates =[['Private', R.privateRate || L.privateRate], ['Spy', R.spyRate || L.spyRate], ['Cam2cam', R.p2pRate || L.cam2camRate || L.c2cRate], ['Group / ticket', R.groupRate || R.ticketRate]].filter(([, r]) => r > 0);
    const king = info.cam && info.cam.kingSettings && info.cam.kingSettings.becomeKingThreshold;
    if (rates.length || king) {
      two.append(h('div', null, h('h2', { text: 'Shows and rates' }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Per minute', true),
          h('tbody', null,
            rates.flatMap(([label, r]) => [1, 10, 60].map(min => h('tr', null,
              h('td', { text: `${label} · ${min === 1 ? '1 minute' : min === 60 ? '1 hour' : `${min} minutes`}` }),
              h('td', { text: String(r * min) }),
              cells(r * min, true)))),
            king ? h('tr', null, h('td', { text: 'Become King (threshold)' }), h('td', { text: String(king) }), cells(king, true)) : null)))));
    }
    if (two.childElementCount && !side) wrap.append(two); // beside the chat the site's own menu already shows the converted prices

    // private show details from the site's cam call (rates, minimums, what she does, rating)
    const P0 = SCE.room && String(SCE.room.modelId) === String(modelId) ? SCE.room.privates : null;
    if (P0) {
      const act = s => s.replace(/^do/, '').replace(/([A-Z])/g, ' $1').replace(/(\d+)/g, ' $1').trim().toLowerCase().replace(/^./, c => c.toUpperCase());
      const row = (l, v, cls) => v == null || v === '' ? null : h('div', { class: 'drow' }, h('span', { class: 'muted', text: l }), h('span', { class: cls || '', text: v }));
      const minLine = (rate, minMin, minTk) => rate ? `${money(rate)}/min` + (minMin ? ` · min ${minMin} min` : '') + (minTk ? ` · ${money(minTk)} to start` : '') : null;
      const cards = h('div', { class: 'card details' },
        row('Private', P0.doPrivate ? minLine(R.privateRate, P0.privateMinDuration, P0.privateMinimum) || 'yes' : 'not offered'),
        row('Cam2cam', P0.doP2p ? minLine(R.p2pRate, P0.p2pMinDuration, P0.p2pMinimum) || 'yes' : 'not offered'),
        R.p2pVoiceRate ? row('Cam2cam + voice', minLine(R.p2pVoiceRate, 0, P0.p2pVoiceMinimum)) : null,
        row('Spying', P0.doSpy ? (R.spyRate ? `${money(R.spyRate)}/min` + (P0.spyMinimum ? ` · ${money(P0.spyMinimum)} to start` : '') + (P0.trialSpyAvailable ? ' · free trial available' : '') : 'allowed') : 'not allowed'),
        R.groupRate || R.ticketRate ? row('Group / ticket show', `${R.groupRate ? money(R.groupRate) + '/min' : ''}${R.groupRate && R.ticketRate ? ' · ' : ''}${R.ticketRate ? 'ticket ' + money(R.ticketRate) : ''}`) : null,
        P0.groupShowAnnouncement ? row('Announced group show', `${P0.groupShowAnnouncement.topic || 'show'}${P0.groupShowAnnouncement.rate ? ' · ' + money(P0.groupShowAnnouncement.rate) : ''}${P0.groupShowUsersCount ? ` · ${P0.groupShowUsersCount} signed up` : ''}`) : null,
        P0.ratingPrivate ? row('Private rating', `${P0.ratingPrivate.toFixed(2)} / 5 from ${P0.ratingPrivateUsers} users`) : null,
        P0.sellsPrivateRecordings || P0.sellsPublicRecordings ? row('Recordings for sale', [P0.sellsPrivateRecordings ? 'private shows' : '', P0.sellsPublicRecordings ? `public (${money(P0.publicRecordingsRate)})` : ''].filter(Boolean).join(' · ')) : null,
        P0.lastShow && P0.lastShow.createdAt ? row(P0.lastShow.endedAt ? 'Last show' : 'Show running', `${fmt.showName(showKind(P0.lastShow.mode))}${P0.lastShow.topic ? ' · ' + P0.lastShow.topic : ''} · ${new Date(P0.lastShow.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${P0.lastShow.endedAt ? ` → ${new Date(P0.lastShow.endedAt).toLocaleTimeString([], { timeStyle: 'short' })}` : ''}${P0.lastShow.endBy ? ` · ended by ${P0.lastShow.endBy}` : ''}`) : null,
        P0.privateActivities.length ? h('div', { class: 'drow col' }, h('span', { class: 'muted', text: 'In private' }), h('span', { class: 'tags' }, P0.privateActivities.map(a => h('span', { class: 'pill', text: act(a) })))) : null,
        P0.exclusivePrivateActivities.length ? h('div', { class: 'drow col' }, h('span', { class: 'muted', text: 'Only in exclusive private' }), h('span', { class: 'tags' }, P0.exclusivePrivateActivities.map(a => h('span', { class: 'pill warn', text: act(a) })))) : null);
      wrap.append(h('div', null, h('h2', { text: 'Private show details · from the site' }), cards));
    }

    const top = Object.values(m.tippers).sort((a, b) => b.a - a.a).slice(0, side ? 6 : 25);
    if (top.length) {
      const max = top[0].a;
      wrap.append(h('div', null, h('h2', { text: 'Who tipped while you watched' }), h('div', { class: 'card', style: 'padding:6px 4px' },
        h('table', null, head('Tipper', false),
          h('tbody', null, top.map(t => h('tr', null,
            h('td', null, h('span', { class: 'tbar' }, h('i', { style: `width:${Math.max(3, (t.a / max) * 100)}%` })), t.n),
            h('td', { text: String(t.a) }),
            cells(t.a, false))))))));
    } else {
      wrap.append(h('div', { class: 'card muted small', text: 'No tips counted for this room yet. Keep her room open and this fills in live.' }));
    }
    // the Income tab is about this performer only; the list of all performers lives in Settings
    if (!side) wrap.append(P.performersTable(modelId, false));
    wrap.append(h('div', { class: 'small muted', text: side
      ? 'Payout per token from the Money settings; independent or studio and her percent from your performer list (Enhancer → Settings → Performers).'
      : 'Payout and cost rates come from the Money settings. The share is what she told you she keeps after the studio; it is an estimate, nothing here comes from the site.' }));
    container.textContent = '';
    container.append(wrap);
    // a mode button was just pressed: put the cursor where the number or name goes
    if (P.focusPct) {
      const f = wrap.querySelector(`.field[data-model="${P.focusPct}"]:not(:disabled)`);
      if (f) { P.focusPct = null; try { f.focus(); f.select(); } catch (e) {} }
    }
  };
})();
