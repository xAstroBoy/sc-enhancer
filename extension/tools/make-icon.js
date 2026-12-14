#!/usr/bin/env node
// Writes extension/icon.png (64×64, the accent-red coin) with no dependencies.
// `node make-icon.js 128` writes icon-128.png instead (Safari wants a large one).
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const N = Number(process.argv[2]) || 64;
const RIM = 7 * N / 64;
const rows = [];
for (let y = 0; y < N; y++) {
  const row = [0];
  for (let x = 0; x < N; x++) {
    const dx = x + 0.5 - N / 2, dy = y + 0.5 - N / 2, d = Math.sqrt(dx * dx + dy * dy);
    const r = N / 2 - 1;
    const a = d <= r - 1 ? 255 : d <= r ? Math.round((r - d) * 255) : 0;
    const inner = d <= r - RIM;
    row.push(inner ? 224 : 180, inner ? 38 : 28, inner ? 60 : 44, a);
  }
  rows.push(Buffer.from(row));
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
const out = path.join(__dirname, '..', N === 64 ? 'icon.png' : `icon-${N}.png`);
fs.writeFileSync(out, png);
console.log('wrote', out, png.length, 'bytes');
