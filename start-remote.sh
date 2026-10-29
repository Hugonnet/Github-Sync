#!/usr/bin/env bash
#
# start-remote.sh — Accès à « Ainsite — Sync GitHub » depuis n'importe où (5G)
# ---------------------------------------------------------------------------
# Ouvre un tunnel TCP vers bore.pub, puis affiche une URL publique à ouvrir
# sur le smartphone.
#
# Le tunnel tourne en arrière-plan : il reste actif même si vous fermez la
# fenêtre du Terminal. Utilisez stop-remote.sh pour l'arrêter.
#
# Aucune installation n'est nécessaire sur le téléphone.
#
# Prérequis : bore (brew install bore-cli)
#
# Usage :
#   bash start-remote.sh
#   bash stop-remote.sh
# ---------------------------------------------------------------------------

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$SCRIPT_DIR/app"
PORT="${PORT:-4321}"
LOCAL_URL="http://127.0.0.1:$PORT"

PID_FILE="$APP_DIR/.remote.pid"
URL_FILE="$APP_DIR/.remote-url"
LOG_FILE="$APP_DIR/.remote.log"

if ! command -v bore >/dev/null 2>&1; then
  echo "ERREUR : bore n'est pas installé."
  echo "Installez-le avec : brew install bore-cli"
  exit 1
fi

# --- 1) Démarre le serveur local s'il n'écoute pas déjà ---------------------
if ! lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Démarrage du serveur local sur le port $PORT…"
  (
    cd "$APP_DIR"
    PORT="$PORT" OPEN=0 nohup node server.js >/tmp/ainsite-sync-server.log 2>&1 &
  )
  for _ in $(seq 1 30); do
    if curl -sf "$LOCAL_URL/api/health" >/dev/null 2>&1; then break; fi
    sleep 0.5
  done
  if ! curl -sf "$LOCAL_URL/api/health" >/dev/null 2>&1; then
    echo "ERREUR : le serveur local n'a pas démarré. Voir /tmp/ainsite-sync-server.log"
    exit 1
  fi
else
  echo "Serveur local déjà actif sur $LOCAL_URL"
fi

# --- 2) Récupère le jeton d'accès -------------------------------------------
TOKEN=""
if [ -f "$APP_DIR/.token" ]; then
  TOKEN="$(tr -d '[:space:]' < "$APP_DIR/.token")"
fi

# --- 3) Réutilise un tunnel déjà actif --------------------------------------
PUBLIC_URL=""
if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    PUBLIC_URL="$(cat "$URL_FILE" 2>/dev/null || true)"
    if [ -n "$PUBLIC_URL" ]; then
      echo "Tunnel déjà actif (PID $OLD_PID)."
    fi
  fi
fi

# --- 4) Sinon, lance un nouveau tunnel bore.pub -----------------------------
if [ -z "$PUBLIC_URL" ]; then
  : > "$LOG_FILE"
  echo "Ouverture du tunnel bore.pub…"
  nohup bore local "$PORT" --to bore.pub >"$LOG_FILE" 2>&1 &
  TUNNEL_PID=$!
  echo "$TUNNEL_PID" > "$PID_FILE"

  BORE_ADDR=""
  for _ in $(seq 1 60); do
    BORE_ADDR="$(grep -oE 'bore\.pub:[0-9]+' "$LOG_FILE" | head -1 || true)"
    [ -n "$BORE_ADDR" ] && break
    if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
      echo "ERREUR : le tunnel s'est arrêté."
      cat "$LOG_FILE"
      rm -f "$PID_FILE"
      exit 1
    fi
    sleep 0.5
  done

  if [ -z "$BORE_ADDR" ]; then
    echo "ERREUR : impossible de récupérer l'URL du tunnel."
    cat "$LOG_FILE"
    rm -f "$PID_FILE"
    exit 1
  fi

  PUBLIC_URL="http://$BORE_ADDR"
  echo "$PUBLIC_URL" > "$URL_FILE"
fi

FULL_URL="$PUBLIC_URL"
if [ -n "$TOKEN" ]; then
  FULL_URL="$PUBLIC_URL/?token=$TOKEN"
fi

# --- 5) Attend que l'URL soit réellement joignable -------------------------
echo "Attente de la disponibilité du tunnel…"
REACHABLE=0
for _ in $(seq 1 60); do
  if curl -sf -o /dev/null --max-time 5 "$PUBLIC_URL/"; then
    REACHABLE=1
    break
  fi
  sleep 1
done

# --- 6) Affiche l'URL ------------------------------------------------------
echo ""
echo "============================================================"
echo "  🌍 Accès depuis n'importe où (5G / autre Wi-Fi)"
echo "============================================================"
echo ""
echo "  URL : $FULL_URL"
echo ""
if [ "$REACHABLE" != "1" ]; then
  echo "  ⚠️  Le tunnel n'est pas encore joignable. Patientez quelques secondes"
  echo "      puis rechargez la page sur le smartphone."
  echo ""
fi
echo "  📱 Ouvrez cette URL sur le smartphone (5G ou autre réseau)."
echo "  🔒 L'URL contient le jeton d'accès : ne la partagez pas."
echo "  ✅ Le tunnel reste actif en arrière-plan (même si vous fermez ce terminal)."
echo "  ⏹  Pour l'arrêter : bash \"$SCRIPT_DIR/stop-remote.sh\""
echo ""
