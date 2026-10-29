#!/usr/bin/env bash
#
# start.sh — Lance l'application « Ainsite — Sync GitHub » et ouvre le navigateur.
#
# Usage :
#   ./start.sh          # accès réseau local (smartphone) — par défaut
#   ./start.sh --local  # accès restreint à la machine locale (127.0.0.1)
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT="${PORT:-4321}"
URL="http://127.0.0.1:$PORT"

LAN=1
if [ "${1:-}" = "--local" ]; then
  LAN=0
  export LOCAL=1
fi

# Détecte un serveur déjà en écoute sur le port.
LISTENING="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)"

# Si le serveur en écoute provient d'un ancien emplacement du dossier (après
# une réorganisation), on l'arrête : sinon le nouveau démarrage échoue avec
# EADDRINUSE et l'application semble ne plus se lancer.
if [ -n "$LISTENING" ]; then
  EXISTING_PID="$(echo "$LISTENING" | awk 'NR==1{print $2}')"
  EXISTING_CMD="$(ps -o command= -p "$EXISTING_PID" 2>/dev/null || true)"
  if [ -n "$EXISTING_CMD" ] && [ "$EXISTING_CMD" != *"$SCRIPT_DIR/server.js"* ]; then
    echo "Serveur obsolète détecté (PID $EXISTING_PID) : arrêt avant redémarrage…"
    kill "$EXISTING_PID" 2>/dev/null || true
    sleep 1
    kill -9 "$EXISTING_PID" 2>/dev/null || true
    LISTENING=""
  fi
fi

if [ -n "$LISTENING" ]; then
  # Récupère le jeton depuis le fichier .token pour l'URL
  TOKEN_FILE="$SCRIPT_DIR/.token"
  TOKEN_PARAM=""
  if [ -f "$TOKEN_FILE" ]; then
    TOKEN=$(cat "$TOKEN_FILE" 2>/dev/null | tr -d '[:space:]')
    if [ -n "$TOKEN" ]; then
      TOKEN_PARAM="?token=$TOKEN"
    fi
  fi

  if [ "$LAN" = "1" ]; then
    # En mode réseau, on vérifie que le serveur écoute bien sur toutes les
    # interfaces (0.0.0.0 / *). Sinon, on le redémarre en mode réseau.
    if echo "$LISTENING" | grep -qE "(\*|0\.0\.0\.0):$PORT"; then
      open "${URL}${TOKEN_PARAM}"
      exit 0
    fi
    echo "Un serveur local est déjà actif : redémarrage en mode réseau…"
    echo "$LISTENING" | awk '{print $2}' | sort -u | xargs kill 2>/dev/null || true
    sleep 1
  else
    # Mode local : le serveur existant convient.
    open "${URL}${TOKEN_PARAM}"
    exit 0
  fi
fi

# Le serveur ouvre lui-même le navigateur (avec le jeton si nécessaire).
exec node "$SCRIPT_DIR/server.js"
