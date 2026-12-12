// SC Enhancer — Stripchat HLS "mouflon" handling for hls.js.
// Port of the key extraction and playlist decoding in StreaMonitor-CPP
// (src/net/mouflon.cpp). Without it an HLS playlist from the CDN plays the
// site's ad placeholder instead of the room.
//
//   master playlist  →  "#EXT-X-MOUFLON:<tag>:<psch>:<pkey>" gives the key id
//   media playlist   →  "#EXT-X-MOUFLON:URI:<name>" + "media.mp4" lines hide
//                       the real segment name; it is reversed, base64-decoded
//                       and XOR'd with sha256(pdkey)
(() => {
  'use strict';
  const SCE = globalThis.SCE;

  // Known pkey → pdkey pairs (StreaMonitor defaults). More are learned from the
  // player bundle at runtime when a playlist names a key we do not have.
  const keys = new Map([
    ['Zeechoej4aleeshi', 'ubahjae7goPoodi6'],
    ['Zokee2OhPh9kugh4', 'Quean4cai9boJa5a'],
    ['Ook7quaiNgiyuhai', 'EQueeGh2kaewa3ch'],
  ]);
  const hashes = new Map(); // pdkey -> Uint8Array(32)
  let doppioJs = '';        // player bundle text, searched for "pkey:pdkey"
  let doppioLoad = null;

  const enc = new TextEncoder();
  async function sha256(s) {
    if (hashes.has(s)) return hashes.get(s);
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
    hashes.set(s, h);
    return h;
  }
  function b64(s) {
    let t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    while (t.length % 4) t += '=';
    const bin = atob(t);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function xorAscii(data, hash) {
    let s = '';
    for (let i = 0; i < data.length; i++) {
      const c = data[i] ^ hash[i % hash.length];
      if (c < 0x20 || c > 0x7e) return null; // not printable: not our key
      s += String.fromCharCode(c);
    }
    return s;
  }

  // ---------- learning keys from the player bundle ----------
  async function loadDoppioJs() {
    if (doppioJs) return doppioJs;
    if (doppioLoad) return doppioLoad;
    doppioLoad = (async () => {
      try {
        const cached = await SCE.storage.get('mouflonKeys');
        if (cached) for (const [k, v] of Object.entries(cached)) keys.set(k, v);
        const cfg = await (await fetch((SCE.site || '') + '/api/front/v3/config/static', { credentials: 'include' })).json();
        const st = cfg.static || cfg;
        const ver = st.featuresV2 && st.featuresV2.playerModuleExternalLoading && st.featuresV2.playerModuleExternalLoading.mmpVersion;
        if (!ver) return '';
        const base = `https://mmp.doppiocdn.com/player/mmp/${ver}`;
        const main = await (await fetch(`${base}/main.js`)).text();
        let name = '';
        let m = main.match(/require\(["']\.\/(Doppio[^"']+\.js)["']\)/);
        if (m) name = m[1];
        if (!name && (m = main.match(/n\.e\((\d+)\)\]\)\.then\(n\.bind\(n,\d+\)\)\)\.DoppioWrapper/))) {
          const hm = main.match(/n\.u=e=>"chunk-"\+\{([^}]+)\}\[e\]\+"\.js"/);
          if (hm) {
            const entry = hm[1].split(',').map(x => x.split(':')).find(([id]) => id.trim() === m[1]);
            if (entry) name = `chunk-${entry[1].replace(/["'\s]/g, '')}.js`;
          }
        }
        if (!name && (m = main.match(/([0-9]+):"Doppio"/))) {
          const hm = main.match(new RegExp(m[1] + ':\\\\?"([a-zA-Z0-9]{20})\\\\?"'));
          if (hm) name = `chunk-Doppio-${hm[1]}.js`;
        }
        if (!name) return '';
        doppioJs = await (await fetch(`${base}/${name}`)).text();
        // plain "pkey:pdkey" pairs, when the bundle still carries them
        for (const pm of doppioJs.matchAll(/"(\w{8,24}):(\w{8,24})"/g)) keys.set(pm[1], pm[2]);
        return doppioJs;
      } catch (e) { return ''; }
    })();
    return doppioLoad;
  }
  async function pdkeyFor(pkey) {
    if (keys.has(pkey)) return keys.get(pkey);
    const js = await loadDoppioJs();
    if (keys.has(pkey)) return keys.get(pkey);
    if (js) {
      const i = js.indexOf(`"${pkey}:`);
      if (i >= 0) {
        const start = i + pkey.length + 2, end = js.indexOf('"', start);
        if (end > start) {
          const pd = js.slice(start, end);
          keys.set(pkey, pd);
          try { await SCE.storage.set('mouflonKeys', Object.fromEntries(keys)); } catch (e) {}
          return pd;
        }
      }
    }
    return null;
  }

  // ---------- playlist handling ----------
  // "#EXT-X-MOUFLON:PSCH:v2:<pkey>" lines: the master offers several keys and
  // the player uses one it knows. Returns every { psch, pkey } offered.
  function readKeys(text) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line.startsWith('#EXT-X-MOUFLON:')) continue;
      const parts = line.trim().split(':');
      if (parts.length >= 4 && parts[1] !== 'URI' && parts[1] !== 'FILE') out.push({ psch: parts[2], pkey: parts[3] });
    }
    return out;
  }
  async function chooseKey(text) {
    const offered = readKeys(text);
    for (const k of offered) if (keys.has(k.pkey)) return Object.assign({ pdkey: keys.get(k.pkey) }, k);
    for (const k of offered) { const pd = await pdkeyFor(k.pkey); if (pd) return Object.assign({ pdkey: pd }, k); }
    return null;
  }
  // variant URLs carry the chosen key id, exactly as the site's player sends it
  function rewriteVariant(url, info) {
    if (/[?&]pkey=/.test(url)) return url;
    return url + (url.includes('?') ? '&' : '?') + `psch=${info.psch}&pkey=${info.pkey}`;
  }
  const pathKey = url => { try { const u = new URL(url); return u.origin + u.pathname; } catch (e) { return url; } };
  function rewriteMaster(text, info, baseUrl) {
    return text.split('\n').map(line => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return line;
      let abs = t;
      try { abs = new URL(t, baseUrl).href; } catch (e) {}
      return rewriteVariant(abs, info);
    }).join('\n');
  }
  // "<base>_<seq>_<encrypted>_<ts>[_partN].mp4" → real name with the token decoded
  // A segment name is "<prefix>_<token>_<timestamp>.mp4". The token is base64,
  // so it can hold "+" and "/" — it is found by the last two underscores, never
  // by a character class, or a token with a slash in it is cut in half and the
  // name that goes out is the still-encoded one (which the CDN answers with 404).
  function decodeName(uri, hash) {
    const q = uri.indexOf('?');
    const path = q < 0 ? uri : uri.slice(0, q);
    const tail = q < 0 ? '' : uri.slice(q);
    if (path.slice(-4) !== '.mp4') return uri;
    const part = path.match(/(_part\d+)\.mp4$/);
    const base = part ? path.slice(0, -part[1].length - 4) + '.mp4' : path;
    const lastUs = base.lastIndexOf('_');
    if (lastUs <= 0) return uri;
    const stamp = base.slice(lastUs + 1);          // "<digits>.mp4"
    const head = base.slice(0, lastUs);
    const prevUs = head.lastIndexOf('_');
    if (prevUs <= 0) return uri;
    const prefix = head.slice(0, prevUs);
    const token = head.slice(prevUs + 1);
    if (!token) return uri;
    let dec = null;
    try { dec = xorAscii(b64([...token].reverse().join('')), hash); } catch (e) {}
    if (!dec) return uri;
    const out = `${prefix}_${dec}_${stamp}`;
    return (part ? out.slice(0, -4) + part[1] + '.mp4' : out) + tail;
  }
  function decodeMediaV2(text, hash) {
    const lines = text.split('\n').map(l => l.replace(/\r$/, ''));
    const out = [];
    let pending = ''; // decoded name waiting for its placeholder line
    for (const line of lines) {
      if (line.startsWith('#EXT-X-MOUFLON:URI:')) {
        pending = decodeName(line.slice('#EXT-X-MOUFLON:URI:'.length).trim(), hash);
        continue;
      }
      if (/media\.mp4/.test(line)) {
        if (!pending) { if (!line.startsWith('#')) continue; else if (/#EXT-X-MAP/.test(line)) continue; }
        if (line.startsWith('#')) {
          // attribute form: #EXT-X-PART:…,URI="…/media.mp4" / #EXT-X-PRELOAD-HINT
          out.push(pending ? line.replace(/URI="[^"]*media\.mp4"/, `URI="${pending}"`) : line);
        } else out.push(pending || line); // bare segment line
        pending = '';
        continue;
      }
      out.push(line);
    }
    return out.join('\n');
  }
  function decodeMediaV1(text, hash) {
    const out = [];
    let last = '';
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\r$/, '');
      if (line.startsWith('#EXT-X-MOUFLON:FILE:')) {
        try { last = xorAscii(b64(line.slice('#EXT-X-MOUFLON:FILE:'.length)), hash) || ''; } catch (e) { last = ''; }
      } else if (last && line.includes('media.mp4')) {
        out.push(line.replace('media.mp4', last)); last = '';
      } else out.push(line);
    }
    return out.join('\n');
  }

  // Per-stream state: the master tells us which key the media playlists use.
  const infoByUrl = new Map(); // playlist url -> { psch, pkey, pdkey }

  async function transform(url, text) {
    if (!/#EXTM3U/.test(text)) return text;
    const isMaster = /#EXT-X-STREAM-INF/.test(text);
    if (isMaster) {
      const info = await chooseKey(text);
      if (!info) return text;
      const out = rewriteMaster(text, info, url);
      for (const line of out.split('\n')) if (line && !line.startsWith('#')) infoByUrl.set(pathKey(line.trim()), info);
      return out;
    }
    let info = infoByUrl.get(pathKey(url));
    if (!info) {
      // the playlist names its own key; the query string names the one in use
      const q = new URL(url).searchParams;
      const want = q.get('pkey');
      if (want && keys.has(want)) info = { psch: q.get('psch') || 'v2', pkey: want, pdkey: keys.get(want) };
      else info = await chooseKey(text);
    }
    if (!info || !/#EXT-X-MOUFLON/.test(text)) return text;
    const hash = await sha256(info.pdkey);
    return info.psch === 'v1' ? decodeMediaV1(text, hash) : decodeMediaV2(text, hash);
  }

  // hls.js playlist loader that decodes on the way in
  function makeLoader(Hls) {
    const Base = Hls.DefaultConfig.loader;
    return class MouflonLoader extends Base {
      load(context, config, callbacks) {
        const onSuccess = callbacks.onSuccess;
        callbacks.onSuccess = (response, stats, ctx, xhr) => {
          if (typeof response.data !== 'string') return onSuccess(response, stats, ctx, xhr);
          transform(response.url || ctx.url, response.data)
            .then(data => { response.data = data; onSuccess(response, stats, ctx, xhr); })
            .catch(() => onSuccess(response, stats, ctx, xhr));
        };
        super.load(context, config, callbacks);
      }
    };
  }

  // Master playlist for a room, from its stream name (as the site's player uses).
  const masterUrl = (streamName, tld = 'media', auto = true) =>
    `https://edge-hls.doppiocdn.${tld}/hls/${streamName}/master/${streamName}${auto ? '_auto' : ''}.m3u8`;

  // The VR feed is a stream of its own: the same name with "_vr", asked for
  // exactly as the site's own VR player asks —
  //   https://edge-hls.doppiocdn.media/hls/<id>_vr/master/<id>_vr_auto.m3u8
  // It carries the two eyes side by side in one fish-eye picture, and it is
  // offered far larger than the flat room: 2880x1440 and 4320x2160, at 50 fps.
  const vrMasterUrl = (streamName, tld = 'media') =>
    masterUrl(`${streamName}_vr`, tld) + '?playlistType=lowLatency';

  SCE.mouflon = {
    masterUrl,
    vrMasterUrl,
    player(video, src, extra) {
      const Hls = globalThis.Hls;
      if (!Hls || !Hls.isSupported()) return null;
      // plain (non low-latency) playlists: simpler segments, H.264 variants
      const inst = new Hls(Object.assign({ enableWorker: false, pLoader: makeLoader(Hls), lowLatencyMode: false }, extra || {}));
      inst.loadSource(src);
      inst.attachMedia(video);
      return inst;
    },
    warm: () => { loadDoppioJs(); },
  };
})();
