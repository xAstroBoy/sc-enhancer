# SC Enhancer

A browser extension that overhauls Stripchat: a token→money counter, performer
payout economics, a model finder and DM media gallery as in-site views, a bulk
message cleaner, a better auto-translator, an always-largest player with the
room's VR feed shown flat or to look around, age and kind filters across the
grid/hub/category pages, an age range on every room (from the age band the site
tags her with), a lock on streams the site plays under DRM, and remote control
of a StreaMonitor recorder.

DRM-protected streams are only detected and labelled, never unlocked: the
site's own player still plays them, but they cannot be recorded or opened in
the extension's own players.

Built for Edge/Chrome (MV3). Also packaged for Firefox and Safari.

## Install on the desktop (Edge / Chrome)

1. Build the bundles (optional — `extension/dist/` already holds them):
   - `node extension/tools/build-userscript.js` → `extension/dist/sc-enhancer.user.js`
   - `powershell -File extension/tools/pack-zip.ps1` → `extension/dist/sc-enhancer.zip`
2. `edge://extensions` (or `chrome://extensions`) → Developer mode → **Load unpacked** → pick the `extension/` folder.

## Install on iPhone / iPad

See [extension/IPHONE.md](extension/IPHONE.md) — three routes, none needs a Mac.
The quickest is the **Userscripts** app with `dist/sc-enhancer.user.js`. For a
real signed Safari extension, the **iOS Safari extension** GitHub Action builds
an unsigned IPA on a cloud Mac that you sign from Windows with a free Apple ID.

## Layout

| Path | What |
| --- | --- |
| `extension/src/page.js` | MAIN-world hook: fetch / XHR / WebSocket interception |
| `extension/src/content.js` | extension-side state and logic |
| `extension/src/inline.js` | in-site DOM injections |
| `extension/src/player.js` | the player takeover and VR views |
| `extension/src/ui.js` | the shadow-DOM panel and views |
| `extension/manifest*.json` | per-browser manifests (Edge, Firefox, Safari) |
| `.github/workflows/ios-safari.yml` | cloud-Mac build of the Safari IPA |

A personal project, provided as is. Not affiliated with or endorsed by Stripchat.
