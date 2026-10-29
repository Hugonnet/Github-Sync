#!/usr/bin/env bash
#
# uninstall.sh
# ---------------------------------------------------------------------------
# Désinstalle l'agent launchd de synchronisation hebdomadaire.
# ---------------------------------------------------------------------------

set -euo pipefail

LABEL="com.ainsite.github-sync"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"

if [ -f "$PLIST_DST" ]; then
  launchctl unload "$PLIST_DST" 2>/dev/null || true
  rm -f "$PLIST_DST"
  echo "Agent désinstallé : $PLIST_DST"
else
  echo "Aucun agent installé ($PLIST_DST introuvable)."
fi
