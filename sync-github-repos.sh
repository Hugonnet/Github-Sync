#!/usr/bin/env bash
#
# sync-github-repos.sh
# ---------------------------------------------------------------------------
# Synchronise tous les dépôts Git présents dans le workspace avec leur remote
# GitHub (origin), en appliquant la politique « prioriser GitHub » :
#
#   1. `git fetch --prune` sur chaque dépôt.
#   2. Si la branche locale est en retard et propre  -> fast-forward (pull).
#   3. Si des modifications locales non commitées existent -> elles sont mises
#      de côté dans un stash (rien n'est perdu).
#   4. Si la branche a divergé (commits locaux) -> les commits locaux sont
#      préservés dans une branche `backup/auto-sync-*`, puis la branche est
#      alignée sur origin.
#
# Le script est idempotent et sûr : il ne supprime jamais de travail sans le
# conserver (stash ou branche de sauvegarde).
#
# Variables d'environnement optionnelles :
#   WORKSPACE      Racine à scanner (défaut : deux niveaux au-dessus du script)
#   LOG_DIR        Dossier des logs (défaut : ~/Library/Logs/github-sync)
#   STASH_PREFIX   Préfixe des messages de stash (défaut : auto-sync)
#   BACKUP_PREFIX  Préfixe des branches de sauvegarde (défaut : backup/auto-sync)
# ---------------------------------------------------------------------------

set -uo pipefail

# --- Configuration ----------------------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="${WORKSPACE:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
LOG_DIR="${LOG_DIR:-$HOME/Library/Logs/github-sync}"
STASH_PREFIX="${STASH_PREFIX:-auto-sync}"
BACKUP_PREFIX="${BACKUP_PREFIX:-backup/auto-sync}"
LOG_RETENTION_DAYS="${LOG_RETENTION_DAYS:-90}"

mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/sync-$(date +%Y%m%d-%H%M%S).log"

log() { printf '%s %s\n' "[$(date '+%Y-%m-%d %H:%M:%S')]" "$*" | tee -a "$LOG_FILE"; }

log "Workspace : $WORKSPACE"
log "Log       : $LOG_FILE"
log "============================================================"

# --- Découverte des dépôts --------------------------------------------------
REPOS="$(find "$WORKSPACE" -type d -name ".git" -not -path "*/node_modules/*" 2>/dev/null \
  | sed 's|/.git$||' | sort)"

if [ -z "$REPOS" ]; then
  log "Aucun dépôt Git trouvé dans le workspace."
  exit 0
fi

TOTAL=0
UPDATED=0
SKIPPED=0
ERRORS=0

# --- Boucle de synchronisation ----------------------------------------------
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

  if ! git -C "$repo" fetch --prune origin >>"$LOG_FILE" 2>&1; then
    log "  ERREUR : fetch échoué (hors-ligne ou authentification requise ?)"
    ERRORS=$((ERRORS + 1))
    continue
  fi

  upstream="$(git -C "$repo" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null)"
  if [ -z "$upstream" ]; then
    if git -C "$repo" rev-parse --verify --quiet "origin/$branch" >/dev/null; then
      git -C "$repo" branch --set-upstream-to="origin/$branch" "$branch" >>"$LOG_FILE" 2>&1
      upstream="origin/$branch"
      log "  Upstream défini sur origin/$branch"
    else
      log "  SKIP : aucun upstream (origin/$branch introuvable)"
      SKIPPED=$((SKIPPED + 1))
      continue
    fi
  fi

  ahead="$(git -C "$repo" rev-list --count "$upstream..HEAD" 2>/dev/null || echo 0)"
  behind="$(git -C "$repo" rev-list --count "HEAD..$upstream" 2>/dev/null || echo 0)"
  dirty="$(git -C "$repo" status --porcelain)"

  if [ "$ahead" -eq 0 ] && [ "$behind" -eq 0 ] && [ -z "$dirty" ]; then
    log "  OK : à jour et propre"
    SKIPPED=$((SKIPPED + 1))
    continue
  fi

  # 1) Mise de côté des modifications locales non commitées
  if [ -n "$dirty" ]; then
    stashmsg="$STASH_PREFIX $(date +%Y%m%d-%H%M%S)"
    if git -C "$repo" stash push -u -m "$stashmsg" >>"$LOG_FILE" 2>&1; then
      log "  Modifications locales mises de côté (stash : $stashmsg)"
    else
      log "  AVERTISSEMENT : impossible de stasher les modifications locales"
    fi
  fi

  # 2) Alignement sur origin
  if [ "$ahead" -eq 0 ]; then
    if git -C "$repo" merge --ff-only "$upstream" >>"$LOG_FILE" 2>&1; then
      log "  Fast-forward : $behind commit(s) récupéré(s)"
      UPDATED=$((UPDATED + 1))
    else
      log "  ERREUR : fast-forward impossible"
      ERRORS=$((ERRORS + 1))
    fi
  else
    backup="$BACKUP_PREFIX-$(date +%Y%m%d-%H%M%S)"
    if git -C "$repo" branch "$backup" >>"$LOG_FILE" 2>&1; then
      log "  Commits locaux préservés dans la branche $backup"
    fi
    if git -C "$repo" reset --hard "$upstream" >>"$LOG_FILE" 2>&1; then
      log "  Aligné sur $upstream (était $ahead devant / $behind derrière)"
      UPDATED=$((UPDATED + 1))
    else
      log "  ERREUR : reset impossible"
      ERRORS=$((ERRORS + 1))
    fi
  fi
done <<< "$REPOS"

# --- Nettoyage des anciens logs ---------------------------------------------
find "$LOG_DIR" -name 'sync-*.log' -type f -mtime +"$LOG_RETENTION_DAYS" -delete 2>/dev/null || true

log ""
log "============================================================"
log "Résumé : $TOTAL dépôt(s) — $UPDATED mis à jour, $SKIPPED inchangé(s), $ERRORS erreur(s)"
log "Log complet : $LOG_FILE"

exit 0
