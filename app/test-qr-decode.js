#!/usr/bin/env node
'use strict';

/*
 * Validation du générateur QR autonome : on rend la matrice en PNG puis on la
 * décode avec `zbarimg`. Si le texte décodé correspond à l'entrée, le QR est
 * valide et scannable.
 *
 * Usage : node test-qr-decode.js
 */

const zlib = require('zlib');
const fs = require('fs');
const { execFileSync } = require('child_process');
const path = require('path');
const QR = require(path.join(__dirname, 'public', 'qrcode.js'));

// --- Encodeur PNG minimal (niveaux de gris 8 bits) --------------------------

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
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function pngFromMatrix(matrix, scale, quiet) {
    const n = matrix.length;
    const size = (n + quiet * 2) * scale;
    const raw = Buffer.alloc((size + 1) * size);
    for (let y = 0; y < size; y++) {
        raw[y * (size + 1)] = 0; // filtre 0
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
    ihdr[8] = 8; // profondeur
    ihdr[9] = 0; // niveaux de gris
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// --- Tests ------------------------------------------------------------------

const tests = [
    ['http://192.168.1.41:4321/?token=0123456789abcdef0123456789abcdef', 'M'],
    ['TEST', 'M'],
    ['HELLO WORLD', 'L'],
    ['1234567890', 'Q'],
    ['A', 'H'],
    ['Le café est prêt — caractères accentués éàüñ', 'M'],
    ['https://example.com/very/long/path?with=params&and=more&data=xyz', 'L'],
    ['x'.repeat(200), 'L'],
    ['y'.repeat(500), 'M'],
];

let ok = 0;
for (const [text, ec] of tests) {
    const m = QR.generate(text, ec);
    const png = pngFromMatrix(m, 8, 4);
    const file = '/tmp/qr-test.png';
    fs.writeFileSync(file, png);
    try {
        const out = execFileSync('zbarimg', ['--raw', '-q', file], { encoding: 'utf8' }).trim();
        if (out === text) {
            console.log(`✅ [${ec}] ${JSON.stringify(text.slice(0, 45))}`);
            ok++;
        } else {
            console.log(`❌ [${ec}] ${JSON.stringify(text.slice(0, 45))} -> décodé ${JSON.stringify(out.slice(0, 45))}`);
        }
    } catch (e) {
        console.log(`❌ [${ec}] ${JSON.stringify(text.slice(0, 45))} : échec décodage`);
    }
}
console.log(`\n${ok}/${tests.length} QR décodés correctement`);
process.exit(ok === tests.length ? 0 : 1);
