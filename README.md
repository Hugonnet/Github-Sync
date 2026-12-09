# Synchronisation GitHub — Ainsite

Ce dossier regroupe les outils de synchronisation des dépôts Git du workspace
avec GitHub :

1. **Une application locale** (interface graphique aux couleurs d'Ainsite) pour
   synchroniser manuellement et **sélectionner les dépôts** à traiter —
   utilisable depuis le Mac **ou depuis un smartphone** (même Wi-Fi).
2. **Un script** + **un agent `launchd`** pour une synchronisation automatique
   **hebdomadaire**.

## Contenu

| Fichier | Rôle |
|---|---|
| [`app/`](app) | Application locale (serveur Node.js + interface web) |
| [`sync-github-repos.sh`](sync-github-repos.sh) | Script de synchronisation en ligne de commande |
| [`install.sh`](install.sh) | Installe l'agent `launchd` hebdomadaire |
| [`uninstall.sh`](uninstall.sh) | Désinstalle l'agent |
| [`verify-github-repos.sh`](verify-github-repos.sh) | Vérifie (lecture seule) que le local est identique à GitHub |
| [`install-verify.sh`](install-verify.sh) | Installe l'agent `launchd` de vérification quotidienne |
| [`uninstall-verify.sh`](uninstall-verify.sh) | Désinstalle l'agent de vérification |
| `README.md` | Cette documentation |

---

## 1. Application « Ainsite — Sync GitHub »

Petite application locale (aucune dépendance à installer) qui affiche tous les
dépôts du workspace, leur état (en retard / en avance / modifications locales)
et permet de **cocher les dépôts à synchroniser**.

### Lancement

Double-cliquez sur **`Ainsite Sync GitHub.command`** dans
`ANTIGRAVITY/GITHUB-SYNC/`, ou en ligne de commande depuis la racine du workspace :

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/app/start.sh"
```

L'interface s'ouvre dans le navigateur sur `http://127.0.0.1:4321`.

Par défaut, le serveur est **accessible sur le réseau local** (Wi-Fi).

Pour restreindre l'accès à la machine locale uniquement :

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/app/start.sh" --local
```

### Connexion depuis le smartphone

Le terminal affiche une **URL d'accès** du type :

```
📱 Accès réseau (smartphone sur le même Wi-Fi) :
   http://192.168.1.41:4321/?token=xxxxxxxxxxxxxxxx
```

Ouvrez cette URL dans le navigateur du smartphone (le jeton est inclus).
L'interface s'affiche, adaptée aux écrans mobiles : cochez les dépôts et lancez
la synchronisation.

> 💡 Le jeton est persistant (fichier `app/.token`).

### Accès depuis l'extérieur (5G) — bore.pub

Pour utiliser l'application depuis un smartphone en **5G** (ou depuis un autre
réseau que votre Wi-Fi), lancez le tunnel bore.pub :

- **Double-cliquez sur `Ainsite Sync GitHub (5G).command`** dans
  `ANTIGRAVITY/GITHUB-SYNC/` ;
- ou en ligne de commande :

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/start-remote.sh"
```

Le script :

1. démarre le serveur local s'il ne tourne pas déjà ;
2. ouvre un tunnel TCP vers `bore.pub` ;
3. attend que l'URL soit joignable ;
4. affiche une **URL publique** (sans QR code).

Le tunnel tourne **en arrière-plan** : il reste actif même si vous fermez la
fenêtre du Terminal. Pour l'arrêter :

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/stop-remote.sh"
```

Aucune installation n'est nécessaire sur le téléphone. L'URL contient
automatiquement le jeton d'accès (`?token=…`). Copiez-la et ouvrez-la sur le
smartphone.

> ⚠️ **Sécurité** : l'URL `http://bore.pub:…` est publique. Elle est protégée
> par le jeton de l'application, mais **ne la partagez pas**. Le port change à
> chaque lancement du tunnel.

Prérequis : `bore` (installé via `brew install bore-cli`).

### Sécurité

- En mode réseau, **toutes les routes `/api/*` exigent le jeton** (généré
  aléatoirement à chaque démarrage). Sans jeton → `401`.
- Le serveur n'écoute **que sur le réseau local** (pas d'exposition Internet).
- Le jeton est mémorisé dans le navigateur après la première ouverture.
- ⚠️ Au premier lancement, macOS peut demander d'**autoriser `node` à accepter
  les connexions entrantes** : cliquez sur « Autoriser ».

### Fonctionnalités

- Liste des dépôts avec badges d'état : `↓ en retard`, `↑ en avance`,
  `● modifications locales`, `✓ à jour`.
- Cases à cocher par dépôt + « Tout sélectionner ».
- Bouton **Synchroniser la sélection** (ou **Sync** par dépôt).
- Journal en direct (fetch, fast-forward, stash, sauvegardes).
- Boutons **Finder** (ouvrir le dossier) et **GitHub** (ouvrir le dépôt distant).
- Bouton **Rafraîchir** qui effectue un `fetch` pour un état à jour.
- Bouton **⬇️ Importer depuis GitHub** : vérifie tous les dépôts de votre compte
  GitHub, indique ceux qui sont absents du workspace et permet de les cloner
  en un clic (voir ci-dessous).

### Importer les dépôts présents sur GitHub

Le bouton **⬇️ Importer depuis GitHub** interroge l'API GitHub et affiche :

- la liste complète des dépôts du compte (publics et privés) ;
- pour chacun, s'il est **déjà présent** localement (badge `✓ Déjà présent`)
  ou **absent** (badge `⬇ À importer`) ;
- une case à cocher par dépôt absent, avec « Tout sélectionner les dépôts absents ».

Le bouton **Importer la sélection** clone les dépôts choisis directement à la
racine du workspace, puis les rend immédiatement disponibles pour la
synchronisation. Le jeton n'est jamais conservé dans la configuration Git des
dépôts clonés.

**Authentification GitHub** — le serveur récupère automatiquement un jeton dans
cet ordre :

1. variable d'environnement `GITHUB_TOKEN` ;
2. fichier `app/.github-token` (contenant uniquement le jeton) ;
3. trousseau macOS via `git credential-osxkeychain` (identifiants déjà utilisés
   pour `git push` / `git pull`).

Si aucun jeton n'est trouvé, l'interface affiche la marche à suivre. Pour
enregistrer un jeton manuellement :

```bash
printf '%s' 'ghp_votre_jeton' > "ANTIGRAVITY/GITHUB-SYNC/app/.github-token"
chmod 600 "ANTIGRAVITY/GITHUB-SYNC/app/.github-token"
```

### Politique appliquée

Identique au script : `fetch` → fast-forward si en retard et propre →
stash des modifications locales → branche `backup/auto-sync-*` + reset si
divergence. **Rien n'est jamais perdu.**

### Arrêt

Fermez le terminal qui exécute le serveur (ou `Ctrl+C`).

---

## 2. Script en ligne de commande

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/sync-github-repos.sh"
```

Synchronise **tous** les dépôts du workspace. Logs dans
`~/Library/Logs/github-sync/` (conservés 90 jours).

---

## 3. Tâche hebdomadaire automatique

```bash
# Par défaut : chaque lundi à 09:00
bash "ANTIGRAVITY/GITHUB-SYNC/install.sh"

# Personnaliser le créneau (ex. vendredi 18:00)
WEEKDAY=5 HOUR=18 bash "ANTIGRAVITY/GITHUB-SYNC/install.sh"
```

`WEEKDAY` : `0`=dimanche, `1`=lundi, … `6`=samedi.

L'agent est installé dans `~/Library/LaunchAgents/com.ainsite.github-sync.plist`.

### Vérifier / piloter l'agent

```bash
launchctl list | grep com.ainsite.github-sync   # est-il chargé ?
launchctl start com.ainsite.github-sync          # exécution immédiate
ls -lt ~/Library/Logs/github-sync/               # consulter les logs
```

### Désinstallation

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/uninstall.sh"
```

---

## 4. Vérification quotidienne (local = GitHub ?)

Une routine de **contrôle en lecture seule** qui vérifie, chaque matin, que
chaque dépôt local est **identique** à sa version sur GitHub. Elle ne modifie,
ne commite, ne pousse et ne supprime **jamais** rien.

### Ce qui est vérifié

Pour chaque dépôt, le script compare l'arbre de travail local à la branche
distante `origin/<branche>` et signale :

- les **commits locaux absents de GitHub** (en avance) ;
- les **commits GitHub absents en local** (en retard) ;
- les **fichiers suivis** modifiés / ajoutés / supprimés localement ;
- les **fichiers non suivis** (présents en local, absents de GitHub).

Un dépôt est déclaré **`✓ IDENTIQUE`** uniquement si tout est aligné.

### Exécution manuelle

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/verify-github-repos.sh"
```

Le rapport est écrit dans `~/Library/Logs/github-sync/verify-<date>.log`
(et recopié dans `verify-latest.log`). Une **notification macOS** s'affiche :
« Tous les dépôts sont identiques à GitHub » ou un avertissement en cas d'écart.

Le code de sortie vaut `0` si tout est identique, `1` sinon (pratique pour un
usage dans un script ou une CI).

### Installation de la routine matinale automatique

```bash
# Par défaut : tous les jours à 08:00
bash "ANTIGRAVITY/GITHUB-SYNC/install-verify.sh"

# Personnaliser l'heure (ex. 07:30)
HOUR=7 MINUTE=30 bash "ANTIGRAVITY/GITHUB-SYNC/install-verify.sh"
```

L'agent est installé dans `~/Library/LaunchAgents/com.ainsite.github-verify.plist`.

### Vérifier / piloter l'agent

```bash
launchctl list | grep com.ainsite.github-verify   # est-il chargé ?
launchctl start com.ainsite.github-verify          # exécution immédiate
cat ~/Library/Logs/github-sync/verify-latest.log   # dernier rapport
```

### Désinstallation

```bash
bash "ANTIGRAVITY/GITHUB-SYNC/uninstall-verify.sh"
```

> 💡 Cette routine est **complémentaire** de la synchronisation (sections 1–3) :
> la synchronisation *aligne* le local sur GitHub, la vérification *contrôle*
> que l'alignement est bien effectif.

---

## Restaurer un travail local mis de côté

```bash
cd "chemin/du/depot"
git stash list          # repérer le stash « auto-sync ... »
git stash pop           # ou : git stash apply stash@{0}
```

Pour un dépôt ayant divergé, les commits locaux sont conservés dans une branche
`backup/auto-sync-<date>` :

```bash
git branch --list "backup/auto-sync-*"
```

## Notes

- Aucun outil ne **pousse** vers GitHub : ils ne font qu'aligner le local sur
  le distant (sens descendant uniquement).
- Pour un dépôt privé, assurez-vous que les identifiants Git sont disponibles
  (trousseau macOS / `gh auth login`).
- Le workspace scanné est, par défaut, la racine située deux niveaux au-dessus
  de ce dossier (`APPLIS IA`). Il peut être surchargé via la variable
  d'environnement `WORKSPACE`.
- Variables utiles du serveur : `PORT` (défaut 4321), `LAN=1` (mode réseau),
  `TOKEN` (jeton fixe), `HOST` (interface d'écoute).
