#!/usr/bin/env bash
#
# install-verify.sh
# ---------------------------------------------------------------------------
# Installe un agent launchd (macOS) qui exécute verify-github-repos.sh
# automatiquement CHAQUE MATIN, par défaut à 08:00.
#
# La vérification est en LECTURE SEULE : elle compare le local à GitHub et
# affiche une notification macOS en cas d'écart. Elle ne modifie rien.
#
# Personnalisation via variables d'environnement :
#   HOUR     heure (0-23)   (défaut : 8)
#   MINUTE   minute (0-59)  (défaut : 0)
#
# Exemples :
#   bash install-verify.sh                 # tous les jours à 08:00
#   HOUR=7 MINUTE=30 bash install-verify.sh  # tous les jours à 07:30
# ---------------------------------------------------------------------------

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERIFY_SCRIPT="$SCRIPT_DIR/verify-github-repos.sh"
LABEL="com.ainsite.github-verify"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/github-sync"

HOUR="${HOUR:-8}"
MINUTE="${MINUTE:-0}"

if [ ! -f "$VERIFY_SCRIPT" ]; then
  echo "ERREUR : script introuvable : $VERIFY_SCRIPT" >&2
  exit 1
fi

chmod +x "$VERIFY_SCRIPT"
mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents"

cat > "$PLIST_DST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$VERIFY_SCRIPT</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>$HOUR</integer>
        <key>Minute</key>
        <integer>$MINUTE</integer>
    </dict>
    <key>StandardOutPath</key>
    <string>$LOG_DIR/verify-launchd.out.log</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/verify-launchd.err.log</string>
    <key>RunAtLoad</key>
    <false/>
</dict>
</plist>
PLIST

# Rechargement de l'agent
launchctl unload "$PLIST_DST" 2>/dev/null || true
launchctl load "$PLIST_DST"

echo "Agent de vérification installé : $PLIST_DST"
echo "Planning                       : tous les jours à $(printf '%02d:%02d' "$HOUR" "$MINUTE")"
echo "Rapports                       : $LOG_DIR/verify-*.log"
echo ""
echo "Test manuel    : bash \"$VERIFY_SCRIPT\""
echo "Désinstallation: bash \"$SCRIPT_DIR/uninstall-verify.sh\""
