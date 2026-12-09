#!/usr/bin/env bash
#
# uninstall-verify.sh
# ---------------------------------------------------------------------------
# Désinstalle l'agent launchd de vérification quotidienne.
# ---------------------------------------------------------------------------

set -euo pipefail

LABEL="com.ainsite.github-verify"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ -f "$PLIST_DST" ]; then
  launchctl unload "$PLIST_DST" 2>/dev/null || true
  rm -f "$PLIST_DST"
  echo "Agent de vérification désinstallé : $PLIST_DST"
else
  echo "Aucun agent de vérification installé ($PLIST_DST introuvable)."
fi
