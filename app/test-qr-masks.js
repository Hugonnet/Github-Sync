#!/usr/bin/env node
'use strict';

/* Teste chaque masque (0-7) pour une chaîne longue, en décodant avec zbarimg. */

const zlib = require('zlib');
const fs = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');
const QR = require(path.join(__dirname, 'public', 'qrcode.js'));

const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();
function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, c]);
}
function pngFromMatrix(matrix, scale, quiet) {
    const n = matrix.length;
    const size = (n + quiet * 2) * scale;
    const raw = Buffer.alloc((size + 1) * size);
    for (let y = 0; y < size; y++) {
        raw[y * (size + 1)] = 0;
        for (let x = 0; x < size; x++) {
            const mx = Math.floor(x / scale) - quiet;
            const my = Math.floor(y / scale) - quiet;
            let val = 255;
            if (mx >= 0 && mx < n && my >= 0 && my < n && matrix[my][mx]) val = 0;
            raw[y * (size + 1) + 1 + x] = val;
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(size, 0);
    ihdr.writeUInt32BE(size, 4);
    ihdr[8] = 8;
    ihdr[9] = 0;
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

for (const len of [50, 100, 120, 130, 140, 150, 200, 300]) {
    const text = 'x'.repeat(len);
    const m = QR.generate(text, 'L');
    fs.writeFileSync('/tmp/q.png', pngFromMatrix(m, 8, 4));
    try {
        const out = execFileSync('zbarimg', ['--raw', '-q', '/tmp/q.png'], { encoding: 'utf8' }).trim();
        console.log(`len ${len} (${m.length}x${m.length}) : ${out === text ? 'OK' : 'mauvais (' + out.length + ')'}`);
    } catch (e) {
        console.log(`len ${len} (${m.length}x${m.length}) : ÉCHEC`);
    }
}
