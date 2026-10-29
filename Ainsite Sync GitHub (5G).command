#!/usr/bin/env bash
#
# Ainsite Sync GitHub — lanceur double-cliquable (macOS) — ACCÈS 5G
# Ouvre un tunnel Cloudflare et affiche une URL HTTPS + QR code accessibles
# depuis n'importe où (smartphone en 5G, autre Wi-Fi, etc.).
#
cd "$(dirname "$0")"
exec bash "start-remote.sh"
