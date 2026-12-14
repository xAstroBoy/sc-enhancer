// SC Enhancer — the finder as its own extension page (finder.html).
// Same finder as on the site, but full-window and away from the site's page.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  SCE.site = 'https://stripchat.com';   // API and room links go to the site
  SCE.me = null; SCE.room = { modelId: null, chatters: {}, muted: {} }; SCE.modelNames = SCE.modelNames || {};
  // The panel (the finder's Settings button) reads these; on the site content.js
  // and inline.js provide them. Here there is no room, so they stay empty.
  SCE.catalog = SCE.catalog || { apps: {}, exts: {} };
  SCE.isKnight = SCE.isKnight || (() => false);
  SCE.privacy = SCE.privacy || {
    toggle() { return SCE.setSetting('blur', !SCE.settings.blur); },
    panic() { return SCE.setSetting('blur', true); },
  };
  SCE.ready.then(async () => {
    SCE.ui.mount();
    SCE.ui.openFinder();
    document.title = 'Find models';
    const note = document.getElementById('note');
    if (note) note.remove();
    // signed in? the listing works for guests too, but favorites need the account
    try {
      const r = await fetch(SCE.site + '/api/front/v3/config/initial-dynamic', { credentials: 'include' });
      const d = r.ok ? await r.json() : null;
      const u = d && d.initialDynamic && d.initialDynamic.user;
      if (u && u.id != null) SCE.me = { id: String(u.id), username: u.username || '' };
    } catch (e) {}
  });
})();
