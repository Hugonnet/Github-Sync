/* ==========================================================================
   Ainsite — Sync GitHub : logique de l'interface
   ========================================================================== */

'use strict';

const state = {
    repos: [],
    selected: new Set(),
    syncing: false,
    githubRepos: [],
    githubSelected: new Set(),
    githubImporting: false,
};

const $ = (sel) => document.querySelector(sel);

const els = {
    workspace: $('#workspace-label'),
    repos: $('#repos'),
    selectAll: $('#select-all'),
    selectionCount: $('#selection-count'),
    syncBtn: $('#sync-btn'),
    refreshBtn: $('#refresh-btn'),
    console: $('#console'),
    clearLog: $('#clear-log'),
    toast: $('#toast'),
    statTotal: $('#stat-total'),
    statBehind: $('#stat-behind'),
    statDirty: $('#stat-dirty'),
    statOk: $('#stat-ok'),
    remoteBanner: $('#remote-banner'),
    remoteStatus: $('#remote-status'),
    lanUrlRemote: $('#lan-url-remote'),
    copyLanRemote: $('#copy-lan-remote'),
    remoteHint: $('#remote-hint'),
    githubImportBtn: $('#github-import-btn'),
    githubModal: $('#github-modal'),
    closeGithubModal: $('#close-github-modal'),
    githubModalHint: $('#github-modal-hint'),
    githubSelectAll: $('#github-select-all'),
    githubSelectionCount: $('#github-selection-count'),
    githubRepos: $('#github-repos'),
    githubImportSelected: $('#github-import-selected'),
};

// --- Jeton d'accès (mode réseau) --------------------------------------------

const TOKEN = (() => {
    const fromUrl = new URLSearchParams(location.search).get('token');
    if (fromUrl) {
        localStorage.setItem('ainsite-sync-token', fromUrl);
        return fromUrl;
    }
    return localStorage.getItem('ainsite-sync-token') || '';
})();

function apiFetch(url, options = {}) {
    const opts = { ...options, headers: { ...(options.headers || {}) } };
    if (TOKEN) opts.headers['X-Auth-Token'] = TOKEN;
    return fetch(url, opts);
}

// --- Utilitaires ------------------------------------------------------------

function escapeHtml(str) {
    const map = {
        '&': '\u0026amp;',
        '<': '\u003C',
        '>': '\u003E',
        '"': '\u0022',
        "'": '\u0027',
    };
    return String(str).replace(/[&<>"']/g, (c) => map[c]);
}

let toastTimer = null;
function toast(message, kind = '') {
    els.toast.textContent = message;
    els.toast.className = 'toast show ' + kind;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        els.toast.className = 'toast ' + kind;
    }, 3200);
}

function logLine(text, cls = '') {
    const span = document.createElement('span');
    if (cls) span.className = cls;
    span.textContent = text + '\n';
    els.console.appendChild(span);
    els.console.scrollTop = els.console.scrollHeight;
}

// --- Rendu ------------------------------------------------------------------

function statusBadges(repo) {
    const badges = [];
    if (repo.error) {
        badges.push(`<span class="badge badge-error">${escapeHtml(repo.error)}</span>`);
        return badges.join('');
    }
    if (repo.behind > 0) badges.push(`<span class="badge badge-behind">↓ ${repo.behind} en retard</span>`);
    if (repo.ahead > 0) badges.push(`<span class="badge badge-ahead">↑ ${repo.ahead} en avance</span>`);
    if (repo.dirty > 0) badges.push(`<span class="badge badge-dirty">● ${repo.dirty} modif.</span>`);
    if (repo.behind === 0 && repo.ahead === 0 && repo.dirty === 0) {
        badges.push('<span class="badge badge-ok">✓ À jour</span>');
    }
    if (!repo.upstream && !repo.error) {
        badges.push('<span class="badge badge-neutral">sans upstream</span>');
    }
    return badges.join('');
}

function renderRepos() {
    if (!state.repos.length) {
        els.repos.innerHTML = '<div class="loading">Aucun dépôt Git trouvé dans le workspace.</div>';
        return;
    }

    els.repos.innerHTML = state.repos.map((repo) => {
        const checked = state.selected.has(repo.path) ? 'checked' : '';
        const selected = state.selected.has(repo.path) ? 'selected' : '';
        const meta = [repo.branch && `⎇ ${repo.branch}`, repo.remote].filter(Boolean).join('  ·  ');
        return `
      <div class="repo ${selected}" data-path="${escapeHtml(repo.path)}">
        <div class="repo-check">
          <input type="checkbox" data-role="check" ${checked} />
        </div>
        <div class="repo-main">
          <div class="repo-name">
            <span class="repo-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            </span>
            ${escapeHtml(repo.name)}
          </div>
          <div class="repo-meta">${escapeHtml(meta)}</div>
        </div>
        <div class="repo-badges">${statusBadges(repo)}</div>
        <div class="repo-actions">
          <button class="btn btn-ghost" data-role="finder" title="Ouvrir dans le Finder">Finder</button>
          <button class="btn btn-ghost" data-role="github" title="Ouvrir sur GitHub">GitHub</button>
          <button class="btn btn-ghost" data-role="sync-one" title="Synchroniser ce dépôt">Sync</button>
        </div>
      </div>`;
    }).join('');

    updateStats();
    updateSelectionUI();
}

function updateStats() {
    const total = state.repos.length;
    const behind = state.repos.filter((r) => r.behind > 0).length;
    const dirty = state.repos.filter((r) => r.dirty > 0).length;
    const ok = state.repos.filter((r) => !r.error && r.behind === 0 && r.ahead === 0 && r.dirty === 0).length;
    els.statTotal.textContent = total;
    els.statBehind.textContent = behind;
    els.statDirty.textContent = dirty;
    els.statOk.textContent = ok;
}

function updateSelectionUI() {
    const n = state.selected.size;
    els.selectionCount.textContent = `${n} dépôt${n > 1 ? 's' : ''} sélectionné${n > 1 ? 's' : ''}`;
    els.syncBtn.disabled = n === 0 || state.syncing;
    els.selectAll.checked = n > 0 && n === state.repos.length;
    els.selectAll.indeterminate = n > 0 && n < state.repos.length;
}

// --- Chargement -------------------------------------------------------------

async function loadRepos(doFetch, retries = 2) {
    els.repos.innerHTML = '<div class="loading">Chargement des dépôts…</div>';
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const res = await apiFetch('/api/repos' + (doFetch ? '?fetch=1' : ''));
            if (res.status === 401) {
                showTokenPrompt();
                return;
            }
            const data = await res.json();
            if (data.error) throw new Error(data.error);
            state.repos = data.repos;
            els.workspace.textContent = data.workspace;
            // Conserver la sélection existante, sinon tout sélectionner par défaut
            const known = new Set(state.repos.map((r) => r.path));
            if (state.selected.size === 0) {
                state.repos.forEach((r) => state.selected.add(r.path));
            } else {
                state.selected = new Set([...state.selected].filter((p) => known.has(p)));
            }
            renderRepos();
            return; // succès, on sort
        } catch (e) {
            const isLast = attempt === retries;
            const delay = 800 + attempt * 1200; // 0.8s, 2s, 3.2s
            const msg = e.message;
            if (msg === 'Failed to fetch') {
                if (!isLast) {
                    logLine(`Tentative ${attempt + 1}/${retries + 1} échouée, nouvelle tentative dans ${(delay / 1000).toFixed(1)}s…`, 'l-warn');
                    await new Promise((r) => setTimeout(r, delay));
                    continue;
                }
                // Dernière tentative échouée : message explicite
                els.repos.innerHTML = `<div class="loading">
                    <strong>Serveur non joignable</strong><br><br>
                    ⚠️ La connexion au serveur local a échoué.<br><br>
                    Vérifiez que la fenêtre Terminal reste <strong>ouverte</strong> en arrière-plan.<br>
                    Si elle est fermée, relancez l'application :<br><br>
                    <code style="font-size:12px">Double-cliquez sur « Ainsite Sync GitHub.command »</code><br><br>
                    <button id="retry-now-btn" class="btn btn-primary" style="margin-top:8px">🔄 Réessayer maintenant</button>
                </div>`;
                document.getElementById('retry-now-btn')?.addEventListener('click', () => loadRepos(doFetch));
                toast('Serveur non joignable — vérifiez que la fenêtre Terminal est ouverte', 'error');
                return;
            }
            // Autre erreur
            els.repos.innerHTML = `<div class="loading">Erreur : ${escapeHtml(msg)}</div>`;
            toast('Erreur de chargement : ' + msg, 'error');
            return;
        }
    }
}

// --- Saisie manuelle du jeton (repli) ---------------------------------------

function showTokenPrompt() {
    els.repos.innerHTML = `
      <div class="loading">
        <strong>Jeton d'accès requis.</strong><br><br>
        Saisissez le jeton affiché dans le terminal du serveur,<br>
        ou ouvrez l'URL complète (avec <code>?token=…</code>) :<br><br>
        <input type="text" id="token-input" placeholder="Jeton d'accès"
               style="max-width:340px;padding:10px 14px;border:1px solid #d1d5db;border-radius:12px;font-family:inherit;font-size:13px" />
        <button id="token-submit" class="btn btn-primary" style="margin-left:8px">Valider</button>
      </div>`;
    const input = document.getElementById('token-input');
    const submit = document.getElementById('token-submit');
    const apply = () => {
        const t = input.value.trim();
        if (t) {
            localStorage.setItem('ainsite-sync-token', t);
            location.reload();
        }
    };
    submit.addEventListener('click', apply);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') apply();
    });
    input.focus();
}

// --- Synchronisation --------------------------------------------------------

async function syncRepos(paths) {
    if (!paths.length || state.syncing) return;
    state.syncing = true;
    updateSelectionUI();
    els.syncBtn.querySelector('svg').classList.add('spin');

    logLine(`\n▶ Synchronisation de ${paths.length} dépôt(s)…`, 'l-dim');

    try {
        const res = await apiFetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repos: paths }),
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) {
                if (!line.trim()) continue;
                handleEvent(JSON.parse(line));
            }
        }
        if (buffer.trim()) handleEvent(JSON.parse(buffer));
    } catch (e) {
        logLine('ERREUR : ' + e.message, 'l-err');
        toast('Erreur : ' + e.message, 'error');
    } finally {
        state.syncing = false;
        els.syncBtn.querySelector('svg').classList.remove('spin');
        updateSelectionUI();
        await loadRepos(false);
    }
}

function handleEvent(ev) {
    if (ev.type === 'start') {
        logLine(`  ${ev.total} dépôt(s) à traiter`, 'l-dim');
    } else if (ev.type === 'repo-start') {
        logLine(`\n▸ ${ev.repo}`, 'l-repo');
        markRepo(ev.repo, 'syncing');
    } else if (ev.type === 'log') {
        const cls = /ERREUR/.test(ev.message) ? 'l-err'
            : /AVERTISSEMENT/.test(ev.message) ? 'l-warn'
                : /OK|fast-forward|aligné|mises de côté|préservés|défini/.test(ev.message) ? 'l-ok'
                    : '';
        logLine('    ' + ev.message, cls);
    } else if (ev.type === 'repo-end') {
        markRepo(ev.repo, ev.status === 'error' ? 'failed' : 'done');
    } else if (ev.type === 'done') {
        logLine(`\n✔ Terminé — ${ev.updated} mis à jour, ${ev.skipped} inchangé(s), ${ev.errors} erreur(s)`, 'l-ok');
        const kind = ev.errors > 0 ? 'error' : 'success';
        toast(`Synchronisation terminée : ${ev.updated} mis à jour, ${ev.errors} erreur(s)`, kind);
    }
}

function markRepo(name, cls) {
    const el = els.repos.querySelector(`.repo[data-path$="${CSS.escape(name)}"]`);
    if (!el) return;
    el.classList.remove('syncing', 'done', 'failed');
    if (cls) el.classList.add(cls);
}

// --- Import depuis GitHub ---------------------------------------------------

function openGithubModal() {
    if (!els.githubModal) return;
    els.githubModal.hidden = false;
    loadGithubRepos();
}

function closeGithubModal() {
    if (els.githubModal) els.githubModal.hidden = true;
}

async function loadGithubRepos() {
    if (!els.githubRepos) return;
    els.githubRepos.innerHTML = '<div class="loading">Chargement des dépôts GitHub…</div>';
    if (els.githubModalHint) els.githubModalHint.textContent = 'Interrogation de votre compte GitHub…';
    try {
        const res = await apiFetch('/api/github/repos');
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        state.githubRepos = data.repos || [];
        state.githubSelected = new Set(
            state.githubRepos.filter((r) => !r.imported).map((r) => r.fullName)
        );
        if (els.githubModalHint) {
            els.githubModalHint.textContent =
                `${data.total} dépôt(s) sur GitHub — ${data.missing} absent(s) du workspace.`;
        }
        renderGithubRepos();
    } catch (e) {
        state.githubRepos = [];
        state.githubSelected.clear();
        if (els.githubModalHint) els.githubModalHint.textContent = 'Import impossible.';
        els.githubRepos.innerHTML = `<div class="loading">
            <strong>Impossible de récupérer les dépôts GitHub.</strong><br><br>
            ${escapeHtml(e.message)}<br><br>
            <span style="font-size:12px;color:#6b7280">
              Vérifiez que vos identifiants GitHub sont disponibles (trousseau macOS),
              ou définissez <code>GITHUB_TOKEN</code>, ou créez <code>app/.github-token</code>.
            </span>
        </div>`;
        updateGithubSelectionUI();
    }
}

function renderGithubRepos() {
    if (!els.githubRepos) return;
    if (!state.githubRepos.length) {
        els.githubRepos.innerHTML = '<div class="loading">Aucun dépôt trouvé sur ce compte GitHub.</div>';
        updateGithubSelectionUI();
        return;
    }

    els.githubRepos.innerHTML = state.githubRepos.map((repo) => {
        const checked = state.githubSelected.has(repo.fullName) ? 'checked' : '';
        const disabled = repo.imported ? 'disabled' : '';
        const badge = repo.imported
            ? '<span class="badge badge-ok">✓ Déjà présent</span>'
            : '<span class="badge badge-behind">⬇ À importer</span>';
        const priv = repo.private ? '<span class="badge badge-neutral">privé</span>' : '';
        const desc = repo.description ? `<div class="github-repo-desc">${escapeHtml(repo.description)}</div>` : '';
        return `
      <label class="github-repo ${repo.imported ? 'imported' : ''}">
        <input type="checkbox" data-role="github-check" data-fullname="${escapeHtml(repo.fullName)}" ${checked} ${disabled} />
        <div class="github-repo-main">
          <div class="github-repo-name">${escapeHtml(repo.fullName)} ${priv}</div>
          ${desc}
          <div class="github-repo-meta">${repo.localPath ? 'Local : ' + escapeHtml(repo.localPath) : 'Absent du workspace'}</div>
        </div>
        <div class="github-repo-badges">${badge}</div>
      </label>`;
    }).join('');

    updateGithubSelectionUI();
}

function updateGithubSelectionUI() {
    const n = state.githubSelected.size;
    if (els.githubSelectionCount) {
        els.githubSelectionCount.textContent = `${n} dépôt${n > 1 ? 's' : ''} à importer`;
    }
    if (els.githubImportSelected) {
        els.githubImportSelected.disabled = n === 0 || state.githubImporting;
        els.githubImportSelected.textContent = state.githubImporting
            ? 'Import en cours…'
            : `Importer la sélection (${n})`;
    }
    if (els.githubSelectAll) {
        const importable = state.githubRepos.filter((r) => !r.imported);
        els.githubSelectAll.checked = importable.length > 0 && n === importable.length;
        els.githubSelectAll.indeterminate = n > 0 && n < importable.length;
    }
}

async function importGithubRepos() {
    const paths = [...state.githubSelected];
    if (!paths.length || state.githubImporting) return;
    state.githubImporting = true;
    updateGithubSelectionUI();
    logLine(`\n▶ Import de ${paths.length} dépôt(s) depuis GitHub…`, 'l-dim');

    try {
        const res = await apiFetch('/api/github/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ repos: paths }),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || `HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            for (const line of lines) {
                if (!line.trim()) continue;
                handleGithubEvent(JSON.parse(line));
            }
        }
        if (buffer.trim()) handleGithubEvent(JSON.parse(buffer));
    } catch (e) {
        logLine('ERREUR import : ' + e.message, 'l-err');
        toast('Erreur import : ' + e.message, 'error');
    } finally {
        state.githubImporting = false;
        updateGithubSelectionUI();
        await loadRepos(false);
        await loadGithubRepos();
    }
}

function handleGithubEvent(ev) {
    if (ev.type === 'start') {
        logLine(`  ${ev.total} dépôt(s) à importer`, 'l-dim');
    } else if (ev.type === 'repo-start') {
        logLine(`\n▸ ${ev.repo}`, 'l-repo');
    } else if (ev.type === 'log') {
        const cls = /ERREUR/.test(ev.message) ? 'l-err'
            : /ignoré/.test(ev.message) ? 'l-warn'
                : /cloné/.test(ev.message) ? 'l-ok' : '';
        logLine('    ' + ev.message, cls);
    } else if (ev.type === 'done') {
        logLine(`\n✔ Import terminé — ${ev.imported} importé(s), ${ev.skipped} ignoré(s), ${ev.errors} erreur(s)`, 'l-ok');
        toast(`Import terminé : ${ev.imported} dépôt(s) importé(s)`, ev.errors > 0 ? 'error' : 'success');
    }
}

// --- Événements -------------------------------------------------------------

els.repos.addEventListener('change', (e) => {
    const check = e.target.closest('input[data-role="check"]');
    if (!check) return;
    const card = check.closest('.repo');
    const p = card.dataset.path;
    if (check.checked) state.selected.add(p);
    else state.selected.delete(p);
    card.classList.toggle('selected', check.checked);
    updateSelectionUI();
});

els.repos.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-role]');
    if (!btn) return;
    const card = btn.closest('.repo');
    const p = card.dataset.path;
    const role = btn.dataset.role;

    if (role === 'sync-one') {
        await syncRepos([p]);
    } else if (role === 'finder' || role === 'github') {
        try {
            const res = await apiFetch('/api/open', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path: p, target: role }),
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);
        } catch (err) {
            toast('Impossible d\'ouvrir : ' + err.message, 'error');
        }
    }
});

els.selectAll.addEventListener('change', () => {
    if (els.selectAll.checked) {
        state.repos.forEach((r) => state.selected.add(r.path));
    } else {
        state.selected.clear();
    }
    renderRepos();
});

els.syncBtn.addEventListener('click', () => {
    syncRepos([...state.selected]);
});

els.refreshBtn.addEventListener('click', async () => {
    els.refreshBtn.querySelector('svg').classList.add('spin');
    await loadRepos(true);
    els.refreshBtn.querySelector('svg').classList.remove('spin');
    toast('État distant récupéré (fetch)', 'success');
});

els.clearLog.addEventListener('click', () => {
    els.console.innerHTML = '';
});

// --- Import GitHub : événements ---------------------------------------------

if (els.githubImportBtn) {
    els.githubImportBtn.addEventListener('click', openGithubModal);
}
if (els.closeGithubModal) {
    els.closeGithubModal.addEventListener('click', closeGithubModal);
}
if (els.githubModal) {
    els.githubModal.addEventListener('click', (e) => {
        if (e.target === els.githubModal) closeGithubModal();
    });
}
if (els.githubRepos) {
    els.githubRepos.addEventListener('change', (e) => {
        const check = e.target.closest('input[data-role="github-check"]');
        if (!check) return;
        const fullName = check.dataset.fullname;
        if (check.checked) state.githubSelected.add(fullName);
        else state.githubSelected.delete(fullName);
        updateGithubSelectionUI();
    });
}
if (els.githubSelectAll) {
    els.githubSelectAll.addEventListener('change', () => {
        if (els.githubSelectAll.checked) {
            state.githubRepos.filter((r) => !r.imported).forEach((r) => state.githubSelected.add(r.fullName));
        } else {
            state.githubSelected.clear();
        }
        renderGithubRepos();
    });
}
if (els.githubImportSelected) {
    els.githubImportSelected.addEventListener('click', importGithubRepos);
}

// --- Bandeau accès smartphone & PWA -----------------------------------------

let serverInfo = null;

async function loadRemoteInfo() {
    try {
        const res = await apiFetch('/api/info');
        serverInfo = await res.json();

        const token = serverInfo.token || TOKEN;
        const remoteUrl = serverInfo.remoteUrl ? `${serverInfo.remoteUrl}/?token=${token}` : '';

        if (els.lanUrlRemote) els.lanUrlRemote.textContent = remoteUrl || 'Tunnel non démarré';
        if (els.remoteStatus) {
            els.remoteStatus.textContent = serverInfo.remoteActive ? 'Tunnel actif' : 'Tunnel non démarré';
            els.remoteStatus.className = 'badge ' + (serverInfo.remoteActive ? 'badge-ok' : 'badge-neutral');
        }
        if (els.remoteHint) {
            els.remoteHint.innerHTML = serverInfo.remoteUrl
                ? '✅ Tunnel actif. Copiez le lien et ouvrez-le sur le smartphone.'
                : '💡 Pour activer l\'accès 5G, lancez <strong>Ainsite Sync GitHub (5G).command</strong>.';
        }
        if (els.remoteBanner) els.remoteBanner.hidden = false;
    } catch {
        /* silencieux */
    }
}

// Copie de l'URL d'accès distant
async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        toast('Lien copié dans le presse-papier', 'success');
    } catch {
        toast('Copie impossible', 'error');
    }
}

if (els.copyLanRemote && els.lanUrlRemote) {
    els.copyLanRemote.addEventListener('click', () => copyText(els.lanUrlRemote.textContent));
}

// --- Démarrage --------------------------------------------------------------

if (location.protocol === 'file:') {
    els.workspace.textContent = 'Non démarré — ouverture directe du fichier';
    els.repos.innerHTML = `
    <div class="loading">
      <strong>Cette application doit être lancée via son serveur local.</strong><br><br>
      Double-cliquez sur <code>Ainsite Sync GitHub.command</code> dans <code>ANTIGRAVITY/GITHUB-SYNC/</code>,<br>
      ou exécutez : <code>bash "ANTIGRAVITY/GITHUB-SYNC/app/start.sh"</code><br><br>
      Puis ouvrez <code>http://127.0.0.1:4321</code> dans le navigateur.
    </div>`;
    els.syncBtn.disabled = true;
    els.refreshBtn.disabled = true;
} else {
    // Vérification rapide de la connectivité (health check)
    checkServerHealth().then((ok) => {
        if (!ok) {
            els.repos.innerHTML = `<div class="loading">
                <strong>⚠️ Serveur non joignable</strong><br><br>
                La connexion au serveur local a échoué.<br>
                Vérifiez que la fenêtre Terminal est ouverte en arrière-plan.<br><br>
                <button id="retry-start-btn" class="btn btn-primary">🔄 Réessayer</button>
            </div>`;
            document.getElementById('retry-start-btn')?.addEventListener('click', () => location.reload());
            return;
        }
        loadRemoteInfo();
        loadRepos(false);
    });
}

async function checkServerHealth() {
    try {
        const res = await apiFetch('/api/health');
        return res.ok;
    } catch {
        return false;
    }
}

