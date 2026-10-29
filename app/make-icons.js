#!/usr/bin/env node
'use strict';

/*
 * Génère les icônes PWA (PNG) aux couleurs d'Ainsite :
 * dégradé #2563eb -> #f43f5e + éclair blanc.
 *
 * Usage : node make-icons.js
 */

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, 'public');

// --- Encodeur PNG (couleur RGB, 8 bits) -------------------------------------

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

function pngFromRGB(rgb, width, height) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (width * 3 + 1)] = 0; // filtre 0
        rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // profondeur
    ihdr[9] = 2; // couleur RGB
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// --- Éclair (polygone normalisé 0-1) ----------------------------------------

const BOLT = [
    [13, 2], [4.5, 13.5], [11, 13.5], [10, 22], [19.5, 10], [13, 10], [13, 2],
].map(([x, y]) => [x / 24, y / 24]);

function pointInPolygon(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
}

// --- Rendu ------------------------------------------------------------------

function makeIcon(size, maskable) {
    const rgb = Buffer.alloc(size * size * 3);
    const scale = maskable ? 0.52 : 0.68; // zone de sécurité pour les icônes maskable
    const offset = (1 - scale) / 2;
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = x / (size - 1);
            const v = y / (size - 1);
            const t = (u + v) / 2;
            let r = Math.round(0x25 + (0xf4 - 0x25) * t);
            let g = Math.round(0x63 + (0x3f - 0x63) * t);
            let b = Math.round(0xeb + (0x5e - 0xeb) * t);
            const bu = (u - offset) / scale;
            const bv = (v - offset) / scale;
            if (bu >= 0 && bu <= 1 && bv >= 0 && bv <= 1 && pointInPolygon(bu, bv, BOLT)) {
                r = 255; g = 255; b = 255;
            }
            const idx = (y * size + x) * 3;
            rgb[idx] = r;
            rgb[idx + 1] = g;
            rgb[idx + 2] = b;
        }
    }
    return pngFromRGB(rgb, size, size);
}

const targets = [
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
    ['icon-maskable-512.png', 512, true],
    ['apple-touch-icon.png', 180, false],
];

for (const [name, size, maskable] of targets) {
    fs.writeFileSync(path.join(OUT_DIR, name), makeIcon(size, maskable));
    console.log(`✅ ${name} (${size}x${size}${maskable ? ', maskable' : ''})`);
}
