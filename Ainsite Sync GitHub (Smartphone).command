#!/usr/bin/env bash
#
# Ainsite Sync GitHub — lanceur double-cliquable (macOS) — MODE SMARTPHONE
# Démarre l'application avec accès réseau local (Wi-Fi), protégé par un jeton.
# L'URL d'accès (avec jeton) est affichée dans le terminal et dans l'interface.
#
cd "$(dirname "$0")"
exec bash "app/start.sh" --lan
