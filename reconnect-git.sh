#!/usr/bin/env bash
#
# reconnect-git.sh — Rattache le suivi Git des dossiers déplacés lors de la
# réorganisation d'APPLIS IA, SANS modifier ni supprimer aucun fichier.
#
# Principe : `git init` + `git remote add` + `git fetch` + `git reset --mixed`.
# Le `--mixed` met à jour l'index Git depuis GitHub mais laisse le contenu du
# dossier intact. Aucun `reset --hard`, aucun `checkout` destructif.
#
# Usage :
#   bash reconnect-git.sh          # simulation (aucune modification)
#   bash reconnect-git.sh --apply  # exécution
#
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="$(cd "$SCRIPT_DIR/../.." && pwd)"
APPLY=0
[ "${1:-}" = "--apply" ] && APPLY=1

echo "Workspace : $WORKSPACE"
echo "Mode      : $([ "$APPLY" = "1" ] && echo "EXÉCUTION" || echo "simulation")"
echo

reconnect() {
  local rel="$1" url="$2" name="$3"
  local dir="$WORKSPACE/$rel"
  echo "== $name =="
  echo "  dossier : $rel"
  echo "  remote  : $url"

  if [ ! -d "$dir" ]; then
    echo "  IGNORÉ : dossier absent"
    return
  fi
  if [ -d "$dir/.git" ]; then
    echo "  IGNORÉ : déjà un dépôt Git"
    return
  fi

  local branch
  branch="$(git ls-remote --symref "$url" HEAD 2>/dev/null | awk '/^ref:/ {sub("refs/heads/","",$2); print $2; exit}')"
  if [ -z "$branch" ]; then
    echo "  ERREUR : branche distante introuvable (authentification GitHub ?)"
    return
  fi
  echo "  branche : $branch"

  if [ "$APPLY" != "1" ]; then
    echo "  (simulation — relancer avec --apply)"
    return
  fi

  if (
    cd "$dir" &&
      git init -q &&
      git remote add origin "$url" &&
      git fetch -q origin &&
      git symbolic-ref HEAD "refs/heads/$branch" &&
      git reset -q --mixed "origin/$branch" &&
      git branch -q --set-upstream-to="origin/$branch" "$branch"
  ); then
    echo "  OK — suivi Git rétabli sur origin/$branch"
  else
    echo "  ERREUR pendant la reconnexion"
  fi
}

reconnect "LOVABLE/BE-COURT" "https://github.com/Hugonnet/Be-court.git" "Be-court"
reconnect "LOVABLE/LESPINAT-PAUGET-FACADES" "https://github.com/Hugonnet/Lespinat-Pauget-Fa-ades-.git" "Lespinat-Pauget-Fa-ades-"
reconnect "GOOGLE-AI-STUDIO/HANDBALL-OYONNAX" "https://github.com/Hugonnet/Handball-Oyonnax-.git" "Handball-Oyonnax-"

# Les deux projets Lyane sont distincts :
#   - maquette-lyane : projet Lovable (@lovable.dev, supabase, .lovable)
#   - Lyane-Google   : projet Google AI Studio (@google/genai, metadata.json, assets)
reconnect "LOVABLE/LIANE" "https://github.com/Hugonnet/maquette-lyane.git" "maquette-lyane → LOVABLE/LIANE"
reconnect "GOOGLE-AI-STUDIO/LYANE-Ai-STUDIO" "https://github.com/Hugonnet/Lyane-Google.git" "Lyane-Google → GOOGLE-AI-STUDIO/LYANE-Ai-STUDIO"

echo
echo "Terminé. Les dépôts « cabinet-jaquot » et « Ainsitenet-Seo-Dashboard »"
echo "sont volontairement ignorés (considérés comme obsolètes)."
