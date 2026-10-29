#!/usr/bin/env node
'use strict';

/*
 * Test de validation du générateur QR autonome (public/qrcode.js)
 * en le comparant à la sortie de `qrencode` (mode octet forcé avec -8).
 *
 * Usage : node test-qr.js
 */

const { execFileSync } = require('child_process');
const path = require('path');
const QR = require(path.join(__dirname, 'public', 'qrcode.js'));

function qrencodeMatrix(text, ec) {
    const out = execFileSync('qrencode', ['-t', 'ASCII', '-8', '-l', ec, '-o', '-', text], {
        encoding: 'utf8',
    });
    const lines = out.split('\n').filter((l) => l.length > 0);
    const QUIET = 4; // modules de zone calme (haut/bas/gauche/droite)
    const coreLines = lines.slice(QUIET, lines.length - QUIET);
    const rows = [];
    for (const line of coreLines) {
        const core = line.slice(QUIET * 2, line.length - QUIET * 2);
        const row = [];
        for (let i = 0; i < core.length; i += 2) {
            row.push(core.slice(i, i + 2) === '##' ? 1 : 0);
        }
        rows.push(row);
    }
    return rows;
}

function compare(text, ec) {
    const mine = QR.generate(text, ec);
    const ref = qrencodeMatrix(text, ec);
    const n = mine.length;
    if (ref.length !== n) {
        console.log(`❌ "${text}" [${ec}] : taille différente (mine=${n}, ref=${ref.length})`);
        return false;
    }
    let diff = 0;
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (mine[r][c] !== ref[r][c]) diff++;
        }
    }
    if (diff === 0) {
        console.log(`✅ "${text}" [${ec}] : identique (${n}x${n})`);
        return true;
    }
    console.log(`❌ "${text}" [${ec}] : ${diff} différence(s) sur ${n * n} modules`);
    return false;
}

const tests = [
    ['TEST', 'M'],
    ['HELLO WORLD', 'L'],
    ['A', 'H'],
    ['1234567890', 'Q'],
    ['http://192.168.1.41:4321/?token=0123456789abcdef0123456789abcdef', 'M'],
    ['https://example.com/very/long/path?with=params&and=more&data=xyz', 'L'],
    ['Le café est prêt — caractères accentués éàüñ', 'M'],
    ['x'.repeat(200), 'L'],
    ['y'.repeat(500), 'M'],
];

let ok = 0;
for (const [t, ec] of tests) {
    try {
        if (compare(t, ec)) ok++;
    } catch (e) {
        console.log(`❌ "${t}" [${ec}] : erreur — ${e.message}`);
    }
}
console.log(`\n${ok}/${tests.length} tests identiques`);
process.exit(ok === tests.length ? 0 : 1);
