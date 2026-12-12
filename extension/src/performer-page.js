// SC Enhancer — performer.html: the performer income view as its own page
// (performer.html?model=<id>&name=<username>). The same view opens inside the
// site; this page is for keeping it on another screen.
(() => {
  'use strict';
  const SCE = globalThis.SCE;
  SCE.site = 'https://stripchat.com';
  SCE.modelNames = SCE.modelNames || {};
  SCE.room = { modelId: null };
  const q = new URLSearchParams(location.search);
  const modelId = String(q.get('model') || '');
  const app = document.getElementById('app');
  const note = document.getElementById('note');
  document.head.append(Object.assign(document.createElement('style'), { textContent: SCE.performer.CSS }));

  SCE.ready.then(async () => {
    if (!/^\d+$/.test(modelId)) { note.textContent = 'No model given. Open this page from a room\'s Enhancer panel.'; return; }
    let info = { modelId, name: q.get('name') || '', user: null, cam: null, menu: [], listing: null, error: '', loaded: false };
    const paint = () => { SCE.performer.render(app, info); document.title = `${info.name || 'Performer'} · income`; };
    SCE.on('counter', paint);
    SCE.on('settings', paint);
    paint();
    note.remove();
    app.hidden = false;
    info = await SCE.performer.load(modelId, info.name);
    paint();
  });
})();
