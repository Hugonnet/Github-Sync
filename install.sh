#!/usr/bin/env bash
#
# install.sh
# ---------------------------------------------------------------------------
# Installe un agent launchd (macOS) qui exécute sync-github-repos.sh
# automatiquement, par défaut chaque lundi à 09:00.
#
# Personnalisation via variables d'environnement :
#   WEEKDAY  0=dimanche, 1=lundi, ... 6=samedi   (défaut : 1)
#   HOUR     heure (0-23)                        (défaut : 9)
#   MINUTE   minute (0-59)                       (défaut : 0)
#
# Exemples :
#   bash install.sh                       # lundi 09:00
#   WEEKDAY=5 HOUR=18 bash install.sh     # vendredi 18:00
# ---------------------------------------------------------------------------

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SYNC_SCRIPT="$SCRIPT_DIR/sync-github-repos.sh"
LABEL="com.ainsite.github-sync"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/github-sync"

WEEKDAY="${WEEKDAY:-1}"
HOUR="${HOUR:-9}"
MINUTE="${MINUTE:-0}"

if [ ! -f "$SYNC_SCRIPT" ]; then
  echo "ERREUR : script introuvable : $SYNC_SCRIPT" >&2
  exit 1
fi

chmod +x "$SYNC_SCRIPT"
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
        <string>$SYNC_SCRIPT</string>
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Weekday</key>
        <integer>$WEEKDAY</integer>
        <key>Hour</key>
        <integer>$HOUR</integer>
        <key>Minute</key>
        <integer>$MINUTE</integer>
    </dict>
    <key>StandardOutPath</key>
    <string>$LOG_DIR/launchd.out.log</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/launchd.err.log</string>
    <key>RunAtLoad</key>
    <false/>
</dict>
</plist>
PLIST

# Rechargement de l'agent
launchctl unload "$PLIST_DST" 2>/dev/null || true
launchctl load "$PLIST_DST"

echo "Agent installé : $PLIST_DST"
echo "Planning       : weekday=$WEEKDAY hour=$HOUR minute=$MINUTE"
echo "Logs           : $LOG_DIR"
echo ""
echo "Test manuel    : bash \"$SYNC_SCRIPT\""
echo "Désinstallation: bash \"$SCRIPT_DIR/uninstall.sh\""
