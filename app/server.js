#!/usr/bin/env node
'use strict';

/*
 * Ainsite — Sync GitHub
 * ---------------------------------------------------------------------------
 * Petite application locale (serveur Node.js sans dépendance) permettant de
 * synchroniser manuellement les dépôts Git du workspace avec GitHub, en
 * sélectionnant les dépôts à traiter.
 *
 * Politique « prioriser GitHub » :
 *   - fetch --prune
 *   - branche en retard et propre  -> fast-forward
 *   - modifications locales        -> stash (rien n'est perdu)
 *   - branche divergée             -> branche backup/auto-sync-* puis reset
 *
 * Accès :
 *   - Local  : http://127.0.0.1:4321
 *   - Réseau : LAN=1 node server.js  -> accessible depuis un smartphone
 *              (protégé par un jeton affiché au démarrage)
 *
 * Lancement : node server.js   (ou ./start.sh, ou LAN=1 ./start.sh)
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const PORT = parseInt(process.env.PORT || '4321', 10);
// Par défaut, le serveur est accessible sur le réseau local (QR code smartphone).
// Utiliser LOCAL=1 pour restreindre l'accès à la machine locale uniquement.
const LAN_MODE = process.env.LOCAL !== '1';
const HOST = LAN_MODE ? '0.0.0.0' : '127.0.0.1';

const CERT_FILE = path.join(__dirname, 'certs', 'cert.pem');
const KEY_FILE = path.join(__dirname, 'certs', 'key.pem');
const HTTPS_PORT = parseInt(process.env.HTTPS_PORT || '4443', 10);

// Vérifie et prépare automatiquement les certificats SSL si mkcert est disponible
function ensureCertificates(lanIp) {
    const certsDir = path.join(__dirname, 'certs');
    if (!fs.existsSync(certsDir)) {
        try { fs.mkdirSync(certsDir, { recursive: true }); } catch { }
    }

    // Copier le certificat CA mkcert dans public/ s'il est disponible
    const caSrc = path.join(os.homedir(), 'Library', 'Application Support', 'mkcert', 'rootCA.pem');
    const caDst = path.join(__dirname, 'public', 'ainsite-ca.crt');
    if (fs.existsSync(caSrc)) {
        try {
            const srcBuf = fs.readFileSync(caSrc);
            let shouldCopy = true;
            if (fs.existsSync(caDst)) {
                const dstBuf = fs.readFileSync(caDst);
                if (srcBuf.equals(dstBuf)) shouldCopy = false;
            }
            if (shouldCopy) {
                fs.writeFileSync(caDst, srcBuf);
            }
        } catch { }
    }

    let needsGen = !fs.existsSync(CERT_FILE) || !fs.existsSync(KEY_FILE);
    if (!needsGen && lanIp) {
        try {
            const { execFileSync } = require('child_process');
            const sanOut = execFileSync('openssl', ['x509', '-in', CERT_FILE, '-noout', '-text'], { encoding: 'utf8' });
            if (!sanOut.includes(lanIp)) {
                needsGen = true;
            }
        } catch {
            needsGen = true;
        }
    }

    if (needsGen) {
        try {
            const { execFileSync } = require('child_process');
            const hosts = ['localhost', '127.0.0.1', '::1'];
            if (lanIp) hosts.push(lanIp);
            execFileSync('mkcert', ['-cert-file', CERT_FILE, '-key-file', KEY_FILE, ...hosts], { stdio: 'ignore' });
            console.log(`  🔐 Certificat SSL généré pour ${hosts.join(', ')}`);
        } catch {
            // mkcert non disponible ou erreur
        }
    }
    return fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE);
}

const LAN_IP_INIT = getLanIp();
const HAS_CERT = ensureCertificates(LAN_IP_INIT);
const USE_HTTPS = process.env.HTTPS === '0' ? false : (HAS_CERT || fs.existsSync(CERT_FILE));

// URL publique HTTP (réseau local)
function getPublicBaseUrl() {
    const lanIp = getLanIp();
    if (!lanIp) return null;
    return `http://${lanIp}:${PORT}`;
}

// URL HTTPS (réseau local) — indispensable pour la PWA
function getHttpsBaseUrl() {
    const lanIp = getLanIp();
    if (!lanIp || !USE_HTTPS) return null;
    return `https://${lanIp}:${HTTPS_PORT}`;
}
const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const WORKSPACE = process.env.WORKSPACE || path.resolve(APP_DIR, '..', '..', '..');

const STASH_PREFIX = 'auto-sync';
const BACKUP_PREFIX = 'backup/auto-sync';

// Jeton d'accès : requis uniquement en mode réseau (LAN).
// Persistant (fichier .token) pour que l'application installée (PWA) reste
// connectée entre les redémarrages du serveur.
const TOKEN_FILE = path.join(APP_DIR, '.token');
function loadOrCreateToken() {
    if (process.env.TOKEN) return process.env.TOKEN;
    try {
        const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
        if (t) return t;
    } catch { /* pas encore de fichier */ }
    const t = crypto.randomBytes(16).toString('hex');
    try { fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 }); } catch { /* ignore */ }
    return t;
}
const TOKEN = loadOrCreateToken();
const REQUIRE_TOKEN = LAN_MODE;

// --- Utilitaires ------------------------------------------------------------

function timestamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function getLanIp() {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
        for (const iface of ifaces[name] || []) {
            if (iface.family === 'IPv4' && !iface.internal) return iface.address;
        }
    }
    return null;
}

async function git(repo, args) {
    const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
        maxBuffer: 20 * 1024 * 1024,
    });
    return stdout.replace(/\s+$/, '');
}

async function gitSafe(repo, args, fallback = '') {
    try {
        return await git(repo, args);
    } catch {
        return fallback;
    }
}

function relName(repo) {
    const rel = path.relative(WORKSPACE, repo);
    return rel && !rel.startsWith('..') ? rel : path.basename(repo);
}

function toWebUrl(remote) {
    if (!remote) return '';
    let url = remote.trim();
    const ssh = url.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
    if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
    url = url.replace(/\.git$/, '');
    return url;
}

// --- GitHub : authentification, listing et import ---------------------------

// Récupère un jeton GitHub, par ordre de priorité :
//   1. variable d'environnement GITHUB_TOKEN
//   2. fichier app/.github-token
//   3. trousseau macOS via le helper git credential-osxkeychain
async function getGitHubToken() {
    if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
    const tokenFile = path.join(APP_DIR, '.github-token');
    try {
        const t = fs.readFileSync(tokenFile, 'utf8').trim();
        if (t) return t;
    } catch { /* fichier absent */ }
    try {
        const { stdout } = await execFileAsync('/bin/sh', [
            '-c',
            'printf "protocol=https\\nhost=github.com\\n\\n" | git credential-osxkeychain get',
        ]);
        const m = stdout.match(/^password=(.+)$/m);
        if (m) return m[1].trim();
    } catch { /* pas de trousseau / helper indisponible */ }
    return null;
}

// Appel GET à l'API GitHub (sans dépendance externe).
function githubApi(token, apiPath) {
    return new Promise((resolve, reject) => {
        const req = https.request({
            hostname: 'api.github.com',
            path: apiPath,
            method: 'GET',
            headers: {
                'User-Agent': 'Ainsite-Sync-GitHub',
                'Accept': 'application/vnd.github+json',
                'Authorization': `Bearer ${token}`,
            },
        }, (res) => {
            let data = '';
            res.on('data', (c) => { data += c; });
            res.on('end', () => {
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    try { resolve(JSON.parse(data)); }
                    catch { reject(new Error('Réponse GitHub invalide')); }
                } else {
                    let msg = `GitHub API ${res.statusCode}`;
                    try {
                        const j = JSON.parse(data);
                        if (j.message) msg += ` : ${j.message}`;
                    } catch { /* ignore */ }
                    reject(new Error(msg));
                }
            });
        });
        req.on('error', reject);
        req.end();
    });
}

// Liste tous les dépôts accessibles au compte (pagination incluse).
async function listGitHubRepos(token) {
    const all = [];
    for (let page = 1; page <= 20; page++) {
        const batch = await githubApi(
            token,
            `/user/repos?per_page=100&page=${page}&affiliation=owner,collaborator,organization_member&sort=updated`
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        all.push(...batch);
        if (batch.length < 100) break;
    }
    return all;
}

// Normalise une URL de remote pour comparer local et distant.
function normalizeRemote(url) {
    if (!url) return '';
    let u = String(url).trim().toLowerCase();
    u = u.replace(/^git@([^:]+):/, 'https://$1/');
    u = u.replace(/^ssh:\/\/git@/, 'https://');
    u = u.replace(/\.git$/, '');
    u = u.replace(/\/+$/, '');
    return u;
}

// Indexe les dépôts locaux par URL de remote et par nom de dossier.
async function buildLocalIndex() {
    const repos = findRepos(WORKSPACE);
    const byRemote = new Map();
    const byName = new Map();
    for (const repo of repos) {
        const remote = await gitSafe(repo, ['remote', 'get-url', 'origin']);
        const norm = normalizeRemote(remote);
        if (norm) byRemote.set(norm, repo);
        byName.set(path.basename(repo).toLowerCase(), repo);
    }
    return { repos, byRemote, byName };
}

// --- Découverte des dépôts --------------------------------------------------

function findRepos(root) {
    const results = [];
    const skip = new Set(['node_modules', '.git', '.Trash']);
    const walk = (dir) => {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        if (entries.some((e) => e.isDirectory() && e.name === '.git')) {
            results.push(dir);
            return; // ne pas descendre dans un dépôt (évite node_modules, etc.)
        }
        for (const e of entries) {
            if (!e.isDirectory() || skip.has(e.name)) continue;
            walk(path.join(dir, e.name));
        }
    };
    walk(root);
    return results.sort((a, b) => relName(a).localeCompare(relName(b)));
}

// --- Informations sur un dépôt ----------------------------------------------

async function getRepoInfo(repo, doFetch) {
    const info = {
        name: relName(repo),
        path: repo,
        remote: '',
        webUrl: '',
        branch: '',
        upstream: '',
        ahead: 0,
        behind: 0,
        dirty: 0,
        dirtyFiles: [],
        error: null,
    };

    try {
        info.remote = await gitSafe(repo, ['remote', 'get-url', 'origin']);
        info.webUrl = toWebUrl(info.remote);

        if (doFetch) {
            await gitSafe(repo, ['fetch', '--prune', 'origin']);
        }

        info.branch = await gitSafe(repo, ['symbolic-ref', '--short', 'HEAD']);
        if (!info.branch) {
            info.error = 'HEAD détaché';
            return info;
        }

        info.upstream = await gitSafe(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
        if (!info.upstream) {
            const has = await gitSafe(repo, ['rev-parse', '--verify', '--quiet', `origin/${info.branch}`]);
            if (has) info.upstream = `origin/${info.branch}`;
        }

        if (info.upstream) {
            info.ahead = parseInt(await gitSafe(repo, ['rev-list', '--count', `${info.upstream}..HEAD`], '0'), 10) || 0;
            info.behind = parseInt(await gitSafe(repo, ['rev-list', '--count', `HEAD..${info.upstream}`], '0'), 10) || 0;
        }

        const porcelain = await gitSafe(repo, ['status', '--porcelain']);
        info.dirtyFiles = porcelain ? porcelain.split('\n').filter(Boolean) : [];
        info.dirty = info.dirtyFiles.length;
    } catch (e) {
        info.error = e.message;
    }

    return info;
}

// --- Synchronisation d'un dépôt ---------------------------------------------

async function syncRepo(repo, emit) {
    const name = relName(repo);
    const result = { name, path: repo, status: 'ok' };
    const log = (message) => emit({ type: 'log', repo: name, message });

    try {
        await git(repo, ['fetch', '--prune', 'origin']);
        log('fetch --prune OK');
    } catch (e) {
        log('ERREUR fetch : ' + e.message);
        result.status = 'error';
        return result;
    }

    const branch = await gitSafe(repo, ['symbolic-ref', '--short', 'HEAD']);
    if (!branch) {
        log('HEAD détaché — ignoré');
        result.status = 'skipped';
        return result;
    }

    let upstream = await gitSafe(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    if (!upstream) {
        const has = await gitSafe(repo, ['rev-parse', '--verify', '--quiet', `origin/${branch}`]);
        if (has) {
            await gitSafe(repo, ['branch', '--set-upstream-to', `origin/${branch}`, branch]);
            upstream = `origin/${branch}`;
            log(`upstream défini sur ${upstream}`);
        } else {
            log(`aucun upstream (origin/${branch} introuvable) — ignoré`);
            result.status = 'skipped';
            return result;
        }
    }

    const ahead = parseInt(await gitSafe(repo, ['rev-list', '--count', `${upstream}..HEAD`], '0'), 10) || 0;
    const behind = parseInt(await gitSafe(repo, ['rev-list', '--count', `HEAD..${upstream}`], '0'), 10) || 0;
    const porcelain = await gitSafe(repo, ['status', '--porcelain']);

    if (ahead === 0 && behind === 0 && !porcelain) {
        log('déjà à jour et propre');
        result.status = 'uptodate';
        return result;
    }

    if (porcelain) {
        const msg = `${STASH_PREFIX} ${timestamp()}`;
        try {
            await git(repo, ['stash', 'push', '-u', '-m', msg]);
            log(`modifications locales mises de côté (stash : ${msg})`);
        } catch (e) {
            log('AVERTISSEMENT : stash impossible — ' + e.message);
        }
    }

    if (ahead === 0) {
        try {
            await git(repo, ['merge', '--ff-only', upstream]);
            log(`fast-forward : ${behind} commit(s) récupéré(s)`);
            result.status = 'updated';
        } catch (e) {
            log('ERREUR fast-forward : ' + e.message);
            result.status = 'error';
        }
    } else {
        const backup = `${BACKUP_PREFIX}-${timestamp()}`;
        try {
            await git(repo, ['branch', backup]);
            log(`commits locaux préservés dans la branche ${backup}`);
        } catch (e) {
            log('AVERTISSEMENT : branche de sauvegarde impossible — ' + e.message);
        }
        try {
            await git(repo, ['reset', '--hard', upstream]);
            log(`aligné sur ${upstream} (était ${ahead} devant / ${behind} derrière)`);
            result.status = 'updated';
        } catch (e) {
            log('ERREUR reset : ' + e.message);
            result.status = 'error';
        }
    }

    return result;
}

// --- Serveur HTTP -----------------------------------------------------------

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.crt': 'application/x-x509-ca-cert',
};

// Fichiers statiques servis publiquement (sans jeton).
const STATIC_FILES = [
    '/styles.css',
    '/app.js',
    '/icon-192.png',
];

function serveStatic(req, res, filePath) {
    fs.stat(filePath, (err, stat) => {
        if (err || !stat.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
        }
        const ext = path.extname(filePath);
        const headers = {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Content-Length': stat.size,
        };
        // Pour les scripts et le manifest, éviter la mise en cache agressive pour que les mises à jour PWA soient immédiates
        if (ext === '.js' || ext === '.webmanifest') {
            headers['Cache-Control'] = 'no-cache, must-revalidate';
            // Service Worker : en-tête requis pour autoriser le scope racine
            if (filePath.endsWith('sw.js')) {
                headers['Service-Worker-Allowed'] = '/';
            }
        } else if (ext === '.crt') {
            headers['Content-Disposition'] = 'attachment; filename="ainsite-ca.crt"';
            headers['Cache-Control'] = 'no-cache';
        } else {
            headers['Cache-Control'] = 'public, max-age=3600';
        }

        res.writeHead(200, headers);
        if (req.method === 'HEAD') {
            res.end();
            return;
        }
        fs.createReadStream(filePath).pipe(res);
    });
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', (c) => {
            body += c;
            if (body.length > 5 * 1024 * 1024) reject(new Error('payload too large'));
        });
        req.on('end', () => resolve(body));
        req.on('error', reject);
    });
}

function getCookie(req, name) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        if (part.slice(0, idx).trim() === name) {
            return decodeURIComponent(part.slice(idx + 1).trim());
        }
    }
    return '';
}

function isLocalRequest(req) {
    const remote = req.socket.remoteAddress || '';
    if (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1') return true;
    // La machine elle-même, même accédée via son IP réseau, est de confiance.
    const lanIp = getLanIp();
    if (lanIp && (remote === lanIp || remote === `::ffff:${lanIp}`)) return true;
    return false;
}

function isAuthorized(req, url) {
    if (!REQUIRE_TOKEN) return true;
    // Les requêtes provenant de la machine elle-même sont toujours autorisées.
    if (isLocalRequest(req)) return true;
    const provided = req.headers['x-auth-token']
        || url.searchParams.get('token')
        || getCookie(req, 'ainsite_token');
    return provided === TOKEN;
}

function json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(obj));
}

const requestHandler = async (req, res) => {
    const isGetOrHead = req.method === 'GET' || req.method === 'HEAD';
    const url = new URL(req.url, `http://${req.headers.host}`);

    // --- Fichiers statiques (publics, sans secret)
    if (isGetOrHead && (url.pathname === '/' || url.pathname === '/index.html')) {
        // Mémorise le jeton dans un cookie pour les requêtes suivantes.
        if (REQUIRE_TOKEN && url.searchParams.get('token') === TOKEN) {
            res.setHeader('Set-Cookie', `ainsite_token=${TOKEN}; Path=/; SameSite=Lax; Max-Age=2592000`);
        }
        return serveStatic(req, res, path.join(PUBLIC_DIR, 'index.html'));
    }
    if (isGetOrHead && STATIC_FILES.includes(url.pathname)) {
        return serveStatic(req, res, path.join(PUBLIC_DIR, url.pathname.slice(1)));
    }

    // --- Toutes les routes /api/* sont protégées par jeton en mode réseau
    if (url.pathname.startsWith('/api/') && !isAuthorized(req, url)) {
        return json(res, 401, { error: 'Jeton d\'accès invalide ou manquant.' });
    }

    // --- Informations générales
    if (req.method === 'GET' && url.pathname === '/api/info') {
        const lanIp = getLanIp();

        // URL du tunnel Cloudflare (écrite par start-remote.sh) et état du processus.
        let remoteUrl = null;
        try {
            const v = fs.readFileSync(path.join(APP_DIR, '.remote-url'), 'utf8').trim();
            if (v) remoteUrl = v;
        } catch { /* tunnel non lancé */ }
        let remoteActive = false;
        try {
            const pid = parseInt(fs.readFileSync(path.join(APP_DIR, '.remote.pid'), 'utf8').trim(), 10);
            if (pid > 0) {
                process.kill(pid, 0);
                remoteActive = true;
            }
        } catch { /* pas de tunnel actif */ }

        return json(res, 200, {
            workspace: WORKSPACE,
            host: HOST,
            port: PORT,
            httpsPort: HTTPS_PORT,
            lanMode: LAN_MODE,
            lanIp: lanIp,
            lanUrl: getPublicBaseUrl(),
            httpsUrl: getHttpsBaseUrl(),
            caUrl: lanIp ? `http://${lanIp}:${PORT}/ainsite-ca.crt` : null,
            hasHttps: Boolean(USE_HTTPS),
            remoteUrl,
            remoteActive,
            // Le jeton n'est renvoyé qu'aux requêtes déjà autorisées (accès local),
            // afin que l'interface puisse construire le QR code complet.
            token: REQUIRE_TOKEN ? TOKEN : null,
        });
    }

    // --- Health check rapide (sans jeton strict si local)
    if (req.method === 'GET' && url.pathname === '/api/health') {
        if (!isAuthorized(req, url)) {
            // Pour le health check, on autorise aussi les requêtes sans jeton
            // venant du réseau local (pratique pour le diagnostic)
            if (!isLocalRequest(req)) {
                return json(res, 401, { error: 'Jeton d\'accès manquant' });
            }
        }
        const lanIp = getLanIp();
        return json(res, 200, {
            status: 'ok',
            uptime: Math.floor(process.uptime()),
            workspace: WORKSPACE,
            lanIp,
            https: USE_HTTPS,
        });
    }

    // --- Liste des dépôts
    if (req.method === 'GET' && url.pathname === '/api/repos') {
        const doFetch = url.searchParams.get('fetch') === '1';
        try {
            const repos = findRepos(WORKSPACE);
            const infos = [];
            for (const repo of repos) {
                infos.push(await getRepoInfo(repo, doFetch));
            }
            return json(res, 200, { workspace: WORKSPACE, repos: infos });
        } catch (e) {
            return json(res, 500, { error: e.message });
        }
    }

    // --- Dépôts présents sur GitHub (compte connecté)
    if (req.method === 'GET' && url.pathname === '/api/github/repos') {
        try {
            const token = await getGitHubToken();
            if (!token) {
                return json(res, 400, {
                    error: 'Aucun identifiant GitHub trouvé. Installez « gh », définissez GITHUB_TOKEN, ou enregistrez un jeton dans app/.github-token.',
                });
            }
            const remoteRepos = await listGitHubRepos(token);
            const local = await buildLocalIndex();
            const repos = remoteRepos.map((r) => {
                const norm = normalizeRemote(r.clone_url || r.html_url);
                const localPath = local.byRemote.get(norm)
                    || local.byName.get(String(r.name).toLowerCase())
                    || null;
                return {
                    fullName: r.full_name,
                    name: r.name,
                    owner: r.owner && r.owner.login,
                    private: Boolean(r.private),
                    description: r.description || '',
                    htmlUrl: r.html_url,
                    cloneUrl: r.clone_url,
                    sshUrl: r.ssh_url,
                    defaultBranch: r.default_branch,
                    updatedAt: r.updated_at,
                    localPath,
                    imported: Boolean(localPath),
                };
            }).sort((a, b) => a.fullName.localeCompare(b.fullName));
            return json(res, 200, {
                workspace: WORKSPACE,
                total: repos.length,
                missing: repos.filter((r) => !r.imported).length,
                repos,
            });
        } catch (e) {
            return json(res, 500, { error: e.message });
        }
    }

    // --- Import (clone) de dépôts GitHub absents du workspace (flux NDJSON)
    if (req.method === 'POST' && url.pathname === '/api/github/import') {
        let payload;
        try {
            payload = JSON.parse(await readBody(req));
        } catch {
            return json(res, 400, { error: 'JSON invalide' });
        }

        const requested = Array.isArray(payload.repos) ? payload.repos : [];
        const token = await getGitHubToken();
        if (!token) {
            return json(res, 400, { error: 'Aucun identifiant GitHub trouvé.' });
        }

        let remoteRepos;
        try {
            remoteRepos = await listGitHubRepos(token);
        } catch (e) {
            return json(res, 500, { error: e.message });
        }

        const byFull = new Map(remoteRepos.map((r) => [r.full_name, r]));
        const targets = requested
            .filter((f) => typeof f === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(f))
            .map((f) => byFull.get(f))
            .filter(Boolean);

        if (!targets.length) {
            return json(res, 400, { error: 'Aucun dépôt valide sélectionné.' });
        }

        // Indexe les dépôts déjà présents n'importe où dans le workspace
        // (pas seulement à la racine) pour éviter les doublons.
        const local = await buildLocalIndex();

        res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        });

        const emit = (obj) => res.write(JSON.stringify(obj) + '\n');
        emit({ type: 'start', total: targets.length });

        let imported = 0;
        let skipped = 0;
        let errors = 0;

        for (const r of targets) {
            emit({ type: 'repo-start', repo: r.full_name });
            const dest = path.join(WORKSPACE, r.name);

            const existing = local.byRemote.get(normalizeRemote(r.clone_url))
                || local.byName.get(String(r.name).toLowerCase())
                || (fs.existsSync(dest) ? dest : null);

            if (existing) {
                emit({
                    type: 'log',
                    repo: r.full_name,
                    message: `déjà présent (${relName(existing)}) — ignoré`,
                });
                emit({ type: 'repo-end', repo: r.full_name, status: 'skipped' });
                skipped++;
                continue;
            }

            const authUrl = `https://x-access-token:${encodeURIComponent(token)}@github.com/${r.full_name}.git`;
            try {
                emit({ type: 'log', repo: r.full_name, message: `clonage vers ${dest}` });
                await execFileAsync('git', ['clone', '--quiet', authUrl, dest], {
                    maxBuffer: 20 * 1024 * 1024,
                });
                // Ne pas laisser le jeton dans la configuration du dépôt.
                await gitSafe(dest, ['remote', 'set-url', 'origin', r.clone_url]);
                emit({ type: 'log', repo: r.full_name, message: 'cloné — origin nettoyé' });
                emit({ type: 'repo-end', repo: r.full_name, status: 'imported' });
                imported++;
            } catch (e) {
                // Nettoie un clone partiel éventuel.
                try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
                emit({ type: 'log', repo: r.full_name, message: 'ERREUR : ' + e.message });
                emit({ type: 'repo-end', repo: r.full_name, status: 'error' });
                errors++;
            }
        }

        emit({ type: 'done', imported, skipped, errors });
        res.end();
        return;
    }

    // --- Synchronisation (flux NDJSON)
    if (req.method === 'POST' && url.pathname === '/api/sync') {
        let payload;
        try {
            payload = JSON.parse(await readBody(req));
        } catch {
            return json(res, 400, { error: 'JSON invalide' });
        }

        const requested = Array.isArray(payload.repos) ? payload.repos : [];
        const known = new Set(findRepos(WORKSPACE));
        const repos = requested.filter((r) => known.has(r));

        res.writeHead(200, {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Accel-Buffering': 'no',
        });

        const emit = (obj) => res.write(JSON.stringify(obj) + '\n');
        emit({ type: 'start', total: repos.length });

        let updated = 0;
        let skipped = 0;
        let errors = 0;

        for (const repo of repos) {
            emit({ type: 'repo-start', repo: relName(repo) });
            const r = await syncRepo(repo, emit);
            if (r.status === 'updated') updated++;
            else if (r.status === 'error') errors++;
            else skipped++;
            emit({ type: 'repo-end', repo: r.name, status: r.status });
        }

        emit({ type: 'done', updated, skipped, errors });
        res.end();
        return;
    }

    // --- Ouvrir dans le Finder / sur GitHub
    if (req.method === 'POST' && url.pathname === '/api/open') {
        try {
            const payload = JSON.parse(await readBody(req));
            const known = new Set(findRepos(WORKSPACE));
            if (!known.has(payload.path)) {
                return json(res, 400, { error: 'dépôt inconnu' });
            }
            if (payload.target === 'github') {
                const remote = await gitSafe(payload.path, ['remote', 'get-url', 'origin']);
                const web = toWebUrl(remote);
                if (!web) throw new Error('aucun remote GitHub');
                await execFileAsync('open', [web]);
            } else {
                await execFileAsync('open', [payload.path]);
            }
            return json(res, 200, { ok: true });
        } catch (e) {
            return json(res, 500, { error: e.message });
        }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
};

// Serveur HTTP principal (port 4321) : compatibilité + téléchargement du CA.
const server = http.createServer(requestHandler);

// Serveur HTTPS (port 4443) : nécessaire pour l'installation PWA complète.
let httpsServer = null;
if (USE_HTTPS) {
    httpsServer = https.createServer(
        { cert: fs.readFileSync(CERT_FILE), key: fs.readFileSync(KEY_FILE) },
        requestHandler
    );
}

server.listen(PORT, HOST, () => {
    const lanIp = getLanIp();
    const localUrl = `http://127.0.0.1:${PORT}`;
    const lanUrl = lanIp ? `http://${lanIp}:${PORT}` : null;
    const httpsLanUrl = lanIp && USE_HTTPS ? `https://${lanIp}:${HTTPS_PORT}` : null;

    console.log('');
    console.log('  ⚡ Ainsite — Sync GitHub');
    console.log('  ─────────────────────────────────────────────');
    console.log(`  Workspace : ${WORKSPACE}`);
    console.log(`  Local     : ${localUrl}`);
    if (LAN_MODE) {
        console.log('');
        console.log('  📱 Accès réseau (smartphone sur le même Wi-Fi) :');
        if (httpsLanUrl) {
            console.log(`     ${httpsLanUrl}/?token=${TOKEN}   (PWA / HTTPS)`);
        }
        if (lanUrl) {
            console.log(`     ${lanUrl}/?token=${TOKEN}   (HTTP)`);
        }
        if (!lanUrl) {
            console.log('     (aucune adresse IP locale détectée)');
        }
        console.log('');
        console.log(`  🔑 Jeton d'accès : ${TOKEN}`);
        console.log('     (inclus dans l\'URL ci-dessus ; requis pour l\'API)');
    } else {
        console.log('');
        console.log('  Astuce : pour un accès depuis un smartphone, lancez avec LAN=1');
    }
    if (USE_HTTPS) {
        const ip = lanIp || '127.0.0.1';
        console.log('');
        console.log('  🔐 Certificat CA (à installer sur le téléphone) :');
        console.log(`     http://${ip}:${PORT}/ainsite-ca.crt`);
    }
    console.log('');
    console.log('  Ctrl+C pour arrêter.');
    console.log('');

    // Ouvre automatiquement le navigateur local (avec le jeton si nécessaire).
    if (process.env.OPEN !== '0') {
        const openUrl = REQUIRE_TOKEN ? `${localUrl}/?token=${TOKEN}` : localUrl;
        execFile('open', [openUrl], () => { });
    }
});

if (httpsServer) {
    httpsServer.listen(HTTPS_PORT, HOST, () => {
        /* silencieux */
    });
}
