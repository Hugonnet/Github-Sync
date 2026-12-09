#!/usr/bin/env bash
#
# verify-github-repos.sh
# ---------------------------------------------------------------------------
# Vérifie que chaque dépôt Git du workspace est IDENTIQUE à sa version sur
# GitHub (origin). C'est une routine de CONTRÔLE en LECTURE SEULE : elle ne
# modifie, ne commite, ne pousse et ne supprime jamais rien.
#
# Pour chaque dépôt, elle compare l'arbre de travail local à la branche
# distante (origin/<branche>) et signale :
#   - les commits locaux absents de GitHub (en avance) ;
#   - les commits GitHub absents en local (en retard) ;
#   - les fichiers suivis modifiés / ajoutés / supprimés localement ;
#   - les fichiers non suivis (présents en local, absents de GitHub).
#
# Un dépôt est déclaré « IDENTIQUE » si et seulement si :
#   en avance = 0, en retard = 0, aucun fichier suivi modifié, aucun non suivi.
#
# Un rapport est écrit dans ~/Library/Logs/github-sync/verify-<date>.log
# (et recopié dans verify-latest.log). Une notification macOS est affichée.
#
# Variables d'environnement optionnelles :
#   WORKSPACE            Racine à scanner (défaut : deux niveaux au-dessus)
#   LOG_DIR              Dossier des logs (défaut : ~/Library/Logs/github-sync)
#   LOG_RETENTION_DAYS   Purge des rapports (défaut : 90)
#   NOTIFY               1 = notification macOS (défaut), 0 = désactivée
#   SHOW_UNTRACKED       1 = détailler les fichiers non suivis (défaut), 0 = non
# ---------------------------------------------------------------------------

set -uo pipefail

# --- Configuration ----------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="${WORKSPACE:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
LOG_DIR="${LOG_DIR:-$HOME/Library/Logs/github-sync}"
LOG_RETENTION_DAYS="${LOG_RETENTION_DAYS:-90}"
NOTIFY="${NOTIFY:-1}"
SHOW_UNTRACKED="${SHOW_UNTRACKED:-1}"

mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/verify-$(date +%Y%m%d-%H%M%S).log"
LATEST_FILE="$LOG_DIR/verify-latest.log"

log() { printf '%s %s\n' "[$(date '+%Y-%m-%d %H:%M:%S')]" "$*" | tee -a "$LOG_FILE"; }

log "Workspace : $WORKSPACE"
log "Rapport   : $LOG_FILE"
log "Mode      : vérification en lecture seule (aucune modification)"
log "============================================================"

# --- Découverte des dépôts --------------------------------------------------
REPOS="$(find "$WORKSPACE" -type d -name ".git" -not -path "*/node_modules/*" 2>/dev/null \
  | sed 's|/.git$||' | sort)"

if [ -z "$REPOS" ]; then
  log "Aucun dépôt Git trouvé dans le workspace."
  cp "$LOG_FILE" "$LATEST_FILE" 2>/dev/null || true
  exit 0
fi

TOTAL=0
IDENTICAL=0
DIFFERENT=0
ERRORS=0
SKIPPED=0
DIFF_LIST=""

# --- Boucle de vérification -------------------------------------------------
while IFS= read -r repo; do
  [ -z "$repo" ] && continue
  TOTAL=$((TOTAL + 1))
  name="${repo#"$WORKSPACE"/}"
  log ""
  log "=== $name ==="

  if ! git -C "$repo" rev-parse --git-dir >/dev/null 2>&1; then
    log "  SKIP : dépôt Git invalide"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  branch="$(git -C "$repo" symbolic-ref --short HEAD 2>/dev/null)"
  if [ -z "$branch" ]; then
    log "  SKIP : HEAD détaché"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  remote="$(git -C "$repo" remote get-url origin 2>/dev/null)"
  if [ -z "$remote" ]; then
    log "  SKIP : aucun remote « origin »"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  if ! git -C "$repo" fetch --prune origin >>"$LOG_FILE" 2>&1; then
    log "  ERREUR : fetch échoué (hors-ligne ou authentification requise ?)"
    ERRORS=$((ERRORS + 1))
    DIFF_LIST="$DIFF_LIST
  - $name (fetch échoué)"
    continue
  fi

  upstream="origin/$branch"
  if ! git -C "$repo" rev-parse --verify --quiet "$upstream" >/dev/null; then
    log "  SKIP : branche distante $upstream introuvable"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  ahead="$(git -C "$repo" rev-list --count "$upstream..HEAD" 2>/dev/null || echo 0)"
  behind="$(git -C "$repo" rev-list --count "HEAD..$upstream" 2>/dev/null || echo 0)"

  # Différence entre l'arbre de travail local et la branche distante
  # (couvre les modifications non commitées ET les commits locaux).
  diff_tracked="$(git -C "$repo" diff --name-status "$upstream" 2>/dev/null)"
  # Fichiers présents localement mais non suivis par Git (donc absents de GitHub).
  untracked="$(git -C "$repo" ls-files --others --exclude-standard 2>/dev/null)"

  if [ "$ahead" -eq 0 ] && [ "$behind" -eq 0 ] && [ -z "$diff_tracked" ] && [ -z "$untracked" ]; then
    log "  ✓ IDENTIQUE — local = GitHub (branche $branch)"
    IDENTICAL=$((IDENTICAL + 1))
    continue
  fi

  DIFFERENT=$((DIFFERENT + 1))
  DIFF_LIST="$DIFF_LIST
  - $name"
  log "  ✗ DIFFÉRENCES détectées (branche $branch) :"

  [ "$ahead" -gt 0 ] && log "    • $ahead commit(s) local(aux) absent(s) de GitHub"
  [ "$behind" -gt 0 ] && log "    • $behind commit(s) GitHub absent(s) en local"

  if [ -n "$diff_tracked" ]; then
    log "    • Fichiers suivis modifiés / ajoutés / supprimés :"
    while IFS= read -r line; do
      [ -n "$line" ] && log "        $line"
    done <<< "$diff_tracked"
  fi

  if [ -n "$untracked" ]; then
    if [ "$SHOW_UNTRACKED" = "1" ]; then
      log "    • Fichiers non suivis (présents en local, absents de GitHub) :"
      while IFS= read -r line; do
        [ -n "$line" ] && log "        ?? $line"
      done <<< "$untracked"
    else
      count_untracked="$(printf '%s\n' "$untracked" | grep -c . || true)"
      log "    • $count_untracked fichier(s) non suivi(s) (présents en local, absents de GitHub)"
    fi
  fi
done <<< "$REPOS"

# --- Nettoyage des anciens rapports -----------------------------------------
find "$LOG_DIR" -name 'verify-*.log' -type f -mtime +"$LOG_RETENTION_DAYS" -delete 2>/dev/null || true

# --- Résumé -----------------------------------------------------------------
log ""
log "============================================================"
log "Résumé : $TOTAL dépôt(s) — $IDENTICAL identique(s), $DIFFERENT différent(s), $ERRORS erreur(s), $SKIPPED ignoré(s)"

if [ "$DIFFERENT" -gt 0 ] || [ "$ERRORS" -gt 0 ]; then
  log ""
  log "Dépôts à examiner :$DIFF_LIST"
fi

log "Rapport complet : $LOG_FILE"

# Copie du dernier rapport (pratique pour consultation rapide)
cp "$LOG_FILE" "$LATEST_FILE" 2>/dev/null || true

# --- Notification macOS -----------------------------------------------------
if [ "$NOTIFY" = "1" ] && command -v osascript >/dev/null 2>&1; then
  if [ "$DIFFERENT" -eq 0 ] && [ "$ERRORS" -eq 0 ]; then
    osascript -e 'display notification "Tous les dépôts sont identiques à GitHub." with title "Ainsite — Vérification GitHub" sound name "Glass"' >/dev/null 2>&1 || true
  else
    osascript -e "display notification \"$DIFFERENT dépôt(s) différent(s), $ERRORS erreur(s). Consultez le rapport.\" with title \"Ainsite — Vérification GitHub\" sound name \"Basso\"" >/dev/null 2>&1 || true
  fi
fi

# Code de sortie : 0 si tout est identique, 1 sinon (utile pour scripts/CI).
if [ "$DIFFERENT" -gt 0 ] || [ "$ERRORS" -gt 0 ]; then
  exit 1
fi
exit 0
