#!/usr/bin/env bash
#
# stop-remote.sh — Arrête le tunnel d'accès distant (serveo.net / Cloudflare)
# ---------------------------------------------------------------------------

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$SCRIPT_DIR/app"
PID_FILE="$APP_DIR/.remote.pid"
URL_FILE="$APP_DIR/.remote-url"

STOPPED=0

if [ -f "$PID_FILE" ]; then
  PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    echo "Tunnel arrêté (PID $PID)."
    STOPPED=1
  fi
fi

# Nettoyage de sécurité : anciens tunnels éventuels.
pkill -f "bore local" 2>/dev/null && STOPPED=1 || true
pkill -f "ssh .*serveo.net" 2>/dev/null && STOPPED=1 || true
pkill -f "cloudflared tunnel --url http://127.0.0.1:4321" 2>/dev/null && STOPPED=1 || true

if [ "$STOPPED" = "0" ]; then
  echo "Aucun tunnel actif."
fi

rm -f "$PID_FILE" "$URL_FILE" "$APP_DIR/.cloudflared.pid"
