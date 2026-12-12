# SC Enhancer on iPhone / iPad — without a Mac

Three routes, none needs a Mac. Pick by how "native" you want it.

| Route | What you get | Effort |
| --- | --- | --- |
| A. Safari + Userscripts app | Everything, as a user script inside Safari | 5 min, works today |
| B. Orion browser | The real extension (Chrome format) in Orion, not Safari | 2 min to try; Orion's iOS extension support is beta |
| C. Safari extension, built in the cloud | The real Safari extension, signed with your free Apple ID | ~20 min once; re-sign weekly (AltStore/Sideloadly do it) |

## A. Safari + Userscripts (no build, no account)

1. On the PC: `node extension/tools/build-userscript.js` → `extension/dist/sc-enhancer.user.js`
2. iPhone: install **Userscripts** (free, App Store). Settings → Safari → Extensions → Userscripts → on, allow on `stripchat.com`.
3. Put the file in the folder Userscripts shows under *Set Userscripts Directory* (iCloud Drive / Files / AirDrop).
4. Open stripchat.com → "aA" menu → Userscripts → script on → reload.

Everything in the page works (counter, dollars, performer shares, Income tab, giveaway, finder/gallery as in-site views, spam filter, app disabler, video HUD); StreaMonitor LAN calls go through `GM_xmlhttpRequest`. Settings live in the Userscripts app storage.

## B. Orion browser (Kagi) — real extension file

1. On the PC: `powershell -File extension/tools/pack-zip.ps1` → `extension/dist/sc-enhancer.zip`
2. iPhone: install **Orion Browser** (free). Settings → Extensions → turn on Chrome extensions.
3. Send the zip to the phone (Files / iCloud / AirDrop). In Orion: ••• → Extensions → **+** → pick the file.
4. Open stripchat.com in Orion.

Apple limits which extension APIs Orion can offer, so parts may not run; if the page shows nothing, use route A or C. Kagi's notes: [Orion iOS extensions](https://help.kagi.com/orion/browser-extensions/ios-ipados-extensions.html).

## C. Real Safari extension, built on GitHub's Mac, signed from Windows

Apple requires Xcode on macOS to produce the app; GitHub gives you a Mac in the cloud for free (2,000 min/month on a private repo; macOS minutes count ×10, one build ≈ 10 min = 100).

1. Push this folder to a GitHub repo (private is fine). The workflow is in `.github/workflows/ios-safari.yml`.
2. GitHub → Actions → **iOS Safari extension (unsigned IPA)** → Run workflow. It converts the extension with `safari-web-extension-converter`, builds for iphoneos with signing disabled, and uploads `SC-Enhancer-unsigned.ipa`.
3. On Windows install **Sideloadly** (free) or **AltServer**. Plug in the iPhone, drop the IPA on Sideloadly, enter your Apple ID (a free one works), Start. It signs the app *and* the embedded extension and installs it.
4. iPhone: Settings → General → VPN & Device Management → trust your Apple ID. Then Settings → Safari → Extensions → **SC Enhancer** → on, and "Allow" on stripchat.com (choose *Always Allow*).

Free Apple IDs expire signatures after 7 days: AltStore refreshes them automatically while the PC's AltServer is reachable, or re-run Sideloadly. A paid developer account (99 $/yr) removes the limit.

`manifest.safari.json` is the manifest used for this build: same as Edge's except the background entry (Safari wants `scripts`) and `http://*/*` for the LAN (StreaMonitor) calls.

Sources for route C: [ipa-builder (unsigned IPAs on Actions + Sideloadly)](https://github.com/DoritosSpR/ipa-builder), [GitHub macOS runners](https://www.warpbuild.com/answers/can-github-actions-build-ios-apps-without-a-mac).
