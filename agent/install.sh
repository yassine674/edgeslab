#!/usr/bin/env bash
{
# EdgesLab : installation et gestion de l'agent sur un edge device (Raspberry Pi, Jetson, Mac,
# carte Linux). Un seul script pour tout : installer, changer l'adresse du PC, mettre à jour,
# voir l'état, redémarrer, désinstaller.
#
#   depuis GitHub (l'appareil a Internet) :
#     curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash
#   depuis le PC (l'appareil n'a pas besoin d'Internet) : la commande affichée dans EdgesLab,
#     Appareils > Ajouter un appareil.
#
# Le script ne touche ni au bureau, ni au réseau, ni à la configuration de l'appareil.
# Garde contre un téléchargement coupé : tout est dans ce bloc { ... }, bash le lit en
# entier avant d'exécuter la moindre commande.
set -euo pipefail

VERSION_SCRIPT="0.2.0"
DEPOT="${EDGESLAB_DEPOT:-yassine674/edgeslab}"
PC_DEFAUT=""          # rempli par le PC quand le script est servi par EdgesLab
EMPREINTE_DEFAUT=""   # empreinte du certificat du PC, remplie de la même façon
BIN_DIR="$HOME/.local/bin"
AGENT="$BIN_DIR/edgeslab-agent"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/edgeslab"
DONNEES="$HOME/.local/share/edgeslab"
SERVICE="edgeslab-agent"

PC="${EDGESLAB_PC:-$PC_DEFAUT}"
EMPREINTE="${EDGESLAB_EMPREINTE:-$EMPREINTE_DEFAUT}"
JETON=""
ACTION=""
OUI=false
DEPUIS_PC=false
PC_OPTION=false

# --- apparence ------------------------------------------------------------------------------
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != "dumb" ]; then
  R=$'\033[0m'; G=$'\033[1m'; D=$'\033[38;5;245m'; ENCRE=$'\033[38;5;255m'
  BLEU=$'\033[38;5;111m'; VERT=$'\033[38;5;78m'; AMBRE=$'\033[38;5;179m'; ROUGE=$'\033[38;5;203m'
  COULEUR=true
else
  R=""; G=""; D=""; ENCRE=""; BLEU=""; VERT=""; AMBRE=""; ROUGE=""
  COULEUR=false
fi
INTERACTIF=false
if [ -r /dev/tty ] && [ -w /dev/tty ] && (exec </dev/tty) 2>/dev/null; then
  INTERACTIF=true
fi

curseur_cache() { $COULEUR && printf '\033[?25l' || true; }
curseur_visible() { $COULEUR && printf '\033[?25h' || true; }
trap 'curseur_visible' EXIT
trap 'curseur_visible; printf "\n"; exit 130' INT

banniere() {
  printf '\n'
  printf '   %s━━━━━━━━━━━━%s   %s%sEdgesLab%s\n' "$ENCRE" "$R" "$G" "$ENCRE" "$R"
  printf '   %s━━━━━━━━%s       %sagent des edge devices%s\n' "$BLEU" "$R" "$D" "$R"
  printf '   %s━━━━%s           %sscript %s%s\n\n' "$D" "$R" "$D" "$VERSION_SCRIPT" "$R"
}

ok()        { printf '  %s✓%s %s%s%s  %s%s%s\n' "$VERT" "$R" "$G" "$1" "$R" "$D" "${2:-}" "$R"; }
info()      { printf '  %s◇%s %s  %s%s%s\n' "$BLEU" "$R" "$1" "$D" "${2:-}" "$R"; }
attention() { printf '  %s!%s %s  %s%s%s\n' "$AMBRE" "$R" "$1" "$D" "${2:-}" "$R"; }
erreur()    { printf '  %s✗%s %s%s%s  %s%s%s\n' "$ROUGE" "$R" "$G" "$1" "$R" "$D" "${2:-}" "$R" >&2; }
echouer()   { erreur "$1" "${2:-}"; curseur_visible; exit 1; }
titre()     { printf '\n  %s%s%s\n' "$G" "$1" "$R"; }

IMAGES=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏)

# lance une commande en arrière-plan avec une animation ; renvoie son code de sortie
attendre() {
  local libelle="$1"; shift
  local journal; journal="$(mktemp)"
  "$@" >"$journal" 2>&1 &
  local pid=$! i=0
  curseur_cache
  while kill -0 "$pid" 2>/dev/null; do
    printf '\r  %s%s%s %s' "$BLEU" "${IMAGES[i % 10]}" "$R" "$libelle"
    i=$((i + 1)); sleep 0.08
  done
  local code=0
  wait "$pid" || code=$?
  printf '\r\033[K'
  curseur_visible
  SORTIE="$(cat "$journal")"; rm -f "$journal"
  return $code
}

octets_lisibles() {
  awk -v o="$1" 'BEGIN { if (o >= 1048576) printf "%.1f Mo", o/1048576; else printf "%d ko", o/1024 }' | sed 's/\./,/'
}

# téléchargement avec barre de progression
telecharger() {
  local url="$1" dest="$2" libelle="$3"; shift 3
  local total
  total="$(curl -fsSIL "$@" --max-time 10 "$url" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:" {v=$2} END {print v+0}')" || total=0
  rm -f "$dest.part"
  curl -fsSL "$@" --retry 2 --connect-timeout 8 -o "$dest.part" "$url" &
  local pid=$! i=0 largeur=28
  curseur_cache
  while kill -0 "$pid" 2>/dev/null; do
    local fait=0
    [ -f "$dest.part" ] && fait=$(wc -c <"$dest.part" | tr -d ' ')
    if [ "$total" -gt 0 ]; then
      local plein=$((fait * largeur / total)); [ $plein -gt $largeur ] && plein=$largeur
      local barre="" k=0
      while [ $k -lt $largeur ]; do
        if [ $k -lt $plein ]; then barre="$barre━"; else barre="$barre${D}━${R}"; fi
        k=$((k + 1))
      done
      printf '\r  %s%s%s %s  %s%s%s %3d %%' "$BLEU" "${IMAGES[i % 10]}" "$R" "$libelle" "$BLEU" "$barre" "$R" $((fait * 100 / total))
    else
      printf '\r  %s%s%s %s  %s%s%s' "$BLEU" "${IMAGES[i % 10]}" "$R" "$libelle" "$D" "$(octets_lisibles "$fait")" "$R"
    fi
    i=$((i + 1)); sleep 0.1
  done
  local code=0
  wait "$pid" || code=$?
  printf '\r\033[K'
  curseur_visible
  if [ $code -ne 0 ]; then rm -f "$dest.part"; return $code; fi
  mv "$dest.part" "$dest"
}

# menu aux flèches (ou par numéro) ; le choix est dans CHOIX (index à partir de 0)
menu() {
  local options=("$@") n=$# sel=0 touche reste
  if ! $INTERACTIF; then CHOIX=0; return; fi
  curseur_cache
  local premier=true
  while true; do
    $premier || printf '\033[%dA' "$n"
    premier=false
    local i=0
    for o in "${options[@]}"; do
      if [ $i -eq $sel ]; then
        printf '\r\033[K  %s❯%s %s%s%s\n' "$BLEU" "$R" "$G" "$o" "$R"
      else
        printf '\r\033[K    %s%s%s\n' "$D" "$o" "$R"
      fi
      i=$((i + 1))
    done
    IFS= read -rsn1 touche </dev/tty || true
    if [ "$touche" = $'\033' ]; then
      IFS= read -rsn2 reste </dev/tty || true
      case "$reste" in
        "[A") sel=$(((sel - 1 + n) % n)) ;;
        "[B") sel=$(((sel + 1) % n)) ;;
      esac
    elif [ -z "$touche" ]; then
      break
    else
      case "$touche" in
        k) sel=$(((sel - 1 + n) % n)) ;;
        j) sel=$(((sel + 1) % n)) ;;
        q) sel=$((n - 1)); break ;;
        [1-9]) if [ "$touche" -le "$n" ]; then sel=$((touche - 1)); break; fi ;;
      esac
    fi
  done
  curseur_visible
  CHOIX=$sel
}

demander() {
  local question="$1" defaut="${2:-}" reponse=""
  if ! $INTERACTIF; then REPONSE="$defaut"; return; fi
  if [ -n "$defaut" ]; then
    printf '  %s?%s %s %s(%s)%s ' "$BLEU" "$R" "$question" "$D" "$defaut" "$R"
  else
    printf '  %s?%s %s ' "$BLEU" "$R" "$question"
  fi
  IFS= read -r reponse </dev/tty || true
  REPONSE="${reponse:-$defaut}"
}

confirmer() {
  local question="$1" defaut="${2:-n}"
  if $OUI; then return 0; fi
  if ! $INTERACTIF; then [ "$defaut" = "o" ]; return; fi
  local indice="o/N"; [ "$defaut" = "o" ] && indice="O/n"
  printf '  %s?%s %s %s[%s]%s ' "$BLEU" "$R" "$question" "$D" "$indice" "$R"
  local r=""; IFS= read -r r </dev/tty || true
  r="${r:-$defaut}"
  case "$r" in o|O|oui|y|Y|yes) return 0 ;; *) return 1 ;; esac
}

carte_code() {
  # $1 valeur mise en avant, $2 et $3 explications, $4 titre de la carte
  local code="$1" ligne1="$2" ligne2="$3" titre_carte="${4:-}"
  [ -n "$titre_carte" ] || titre_carte="Code d'appairage"
  local gauche=$(( (40 - ${#code}) / 2 )); [ $gauche -lt 0 ] && gauche=0
  local droite=$(( 40 - ${#code} - gauche )); [ $droite -lt 0 ] && droite=0
  printf '\n  %s╭──────────────────────────────────────────╮%s\n' "$D" "$R"
  printf '  %s│%s  %s%-40s%s%s│%s\n' "$D" "$R" "$D" "$titre_carte" "$R" "$D" "$R"
  printf '  %s│%s                                          %s│%s\n' "$D" "$R" "$D" "$R"
  printf '  %s│%s  %*s%s%s%s%s%*s%s│%s\n' "$D" "$R" "$gauche" "" "$G" "$BLEU" "$code" "$R" "$droite" "" "$D" "$R"
  printf '  %s│%s                                          %s│%s\n' "$D" "$R" "$D" "$R"
  printf '  %s│%s  %-40s%s│%s\n' "$D" "$R" "$ligne1" "$D" "$R"
  printf '  %s│%s  %s%-40s%s%s│%s\n' "$D" "$R" "$D" "$ligne2" "$R" "$D" "$R"
  printf '  %s╰──────────────────────────────────────────╯%s\n\n' "$D" "$R"
}

# --- l'appareil ------------------------------------------------------------------------------
detecter() {
  case "$(uname -s)" in
    Linux) OS=linux ;;
    Darwin) OS=darwin ;;
    *) echouer "Système non pris en charge" "$(uname -s)" ;;
  esac
  case "$(uname -m)" in
    aarch64|arm64) ARCH=arm64 ;;
    x86_64|amd64) ARCH=amd64 ;;
    armv7l|armv6l|armhf) ARCH=arm ;;
    *) echouer "Processeur non pris en charge" "$(uname -m)" ;;
  esac
  MODELE=""
  [ -r /proc/device-tree/model ] && MODELE="$(tr -d '\0' </proc/device-tree/model)"
  [ -z "$MODELE" ] && [ "$OS" = darwin ] && MODELE="$(sysctl -n hw.model 2>/dev/null || true)"
  [ -z "$MODELE" ] && MODELE="$(hostname)"
  RAM=""
  if [ -r /proc/meminfo ]; then
    RAM="$(awk '/MemTotal/ {printf "%.0f Mo", $2/1024}' /proc/meminfo)"
  elif [ "$OS" = darwin ]; then
    RAM="$(sysctl -n hw.memsize | awk '{printf "%.0f Go", $1/1073741824}')"
  fi
}

installe() { [ -x "$AGENT" ]; }

etat_json() { installe && "$AGENT" etat 2>/dev/null || echo '{}'; }
champ() { { printf '%s' "$1" | grep -o "\"$2\":[^,}]*" | head -1 | sed -e "s/\"$2\"://" -e 's/^"//' -e 's/"$//'; } || true; }

mode_service() {
  if [ -f "/etc/systemd/system/$SERVICE.service" ]; then echo systeme
  elif [ -f "$HOME/.config/systemd/user/$SERVICE.service" ]; then echo utilisateur
  elif [ -f "$HOME/Library/LaunchAgents/lab.edges.agent.plist" ]; then echo mac
  elif [ -f "$DONNEES/agent.pid" ]; then echo simple
  else echo aucun
  fi
}

avoir_sudo() {
  command -v sudo >/dev/null 2>&1 || return 1
  sudo -n true 2>/dev/null && return 0
  $INTERACTIF || return 1
  info "Le service doit démarrer avec l'appareil" "mot de passe administrateur (sudo)"
  sudo -v </dev/tty 2>/dev/null
}

service_installer() {
  if [ "$OS" = darwin ]; then
    local plist="$HOME/Library/LaunchAgents/lab.edges.agent.plist"
    mkdir -p "$HOME/Library/LaunchAgents"
    cat >"$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>lab.edges.agent</string>
  <key>ProgramArguments</key><array><string>$AGENT</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
EOF
    launchctl unload "$plist" 2>/dev/null || true
    launchctl load "$plist"
    ok "Service installé" "lancé à chaque connexion (launchd)"
    return
  fi
  if command -v systemctl >/dev/null 2>&1 && avoir_sudo; then
    sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null <<EOF
[Unit]
Description=Agent EdgesLab
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
ExecStart=$AGENT
Restart=always
RestartSec=3
Nice=5

[Install]
WantedBy=multi-user.target
EOF
    sudo systemctl daemon-reload
    sudo systemctl enable "$SERVICE" >/dev/null 2>&1
    sudo systemctl restart "$SERVICE"
    ok "Service installé" "démarre avec l'appareil (systemd)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    mkdir -p "$HOME/.config/systemd/user"
    cat >"$HOME/.config/systemd/user/$SERVICE.service" <<EOF
[Unit]
Description=Agent EdgesLab

[Service]
ExecStart=$AGENT
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable "$SERVICE" >/dev/null 2>&1
    systemctl --user restart "$SERVICE"
    ok "Service utilisateur installé" "démarre à la connexion de $(id -un)"
  else
    mkdir -p "$DONNEES"
    nohup "$AGENT" >"$DONNEES/agent.log" 2>&1 &
    echo $! >"$DONNEES/agent.pid"
    attention "Agent lancé sans service" "il ne redémarrera pas tout seul après un redémarrage"
  fi
}

service_redemarrer() {
  case "$(mode_service)" in
    systeme) avoir_sudo && sudo systemctl restart "$SERVICE" ;;
    utilisateur) systemctl --user restart "$SERVICE" ;;
    mac) launchctl kickstart -k "gui/$(id -u)/lab.edges.agent" 2>/dev/null || { launchctl unload "$HOME/Library/LaunchAgents/lab.edges.agent.plist"; launchctl load "$HOME/Library/LaunchAgents/lab.edges.agent.plist"; } ;;
    simple) kill "$(cat "$DONNEES/agent.pid")" 2>/dev/null || true; nohup "$AGENT" >"$DONNEES/agent.log" 2>&1 & echo $! >"$DONNEES/agent.pid" ;;
    *) service_installer ;;
  esac
}

service_actif() {
  case "$(mode_service)" in
    systeme) systemctl is-active --quiet "$SERVICE" ;;
    utilisateur) systemctl --user is-active --quiet "$SERVICE" ;;
    mac) launchctl list 2>/dev/null | grep -q lab.edges.agent ;;
    simple) kill -0 "$(cat "$DONNEES/agent.pid" 2>/dev/null)" 2>/dev/null ;;
    *) return 1 ;;
  esac
}

service_supprimer() {
  case "$(mode_service)" in
    systeme)
      avoir_sudo || echouer "Droits administrateur nécessaires pour retirer le service"
      sudo systemctl disable --now "$SERVICE" >/dev/null 2>&1 || true
      sudo rm -f "/etc/systemd/system/$SERVICE.service"
      sudo systemctl daemon-reload ;;
    utilisateur)
      systemctl --user disable --now "$SERVICE" >/dev/null 2>&1 || true
      rm -f "$HOME/.config/systemd/user/$SERVICE.service"
      systemctl --user daemon-reload ;;
    mac)
      launchctl unload "$HOME/Library/LaunchAgents/lab.edges.agent.plist" 2>/dev/null || true
      rm -f "$HOME/Library/LaunchAgents/lab.edges.agent.plist" ;;
    simple)
      kill "$(cat "$DONNEES/agent.pid")" 2>/dev/null || true
      rm -f "$DONNEES/agent.pid" ;;
  esac
}

# --- le programme ----------------------------------------------------------------------------
# options de curl pour parler au PC : TLS, en n'acceptant que le certificat dont on connaît
# l'empreinte (-k car il n'est signé par aucune autorité ; --pinnedpubkey fait la vraie vérification)
options_pc() {
  OPTS_PC=()
  case "$PC" in https://*) OPTS_PC=(-k --pinnedpubkey "$EMPREINTE") ;; esac
}

recuperer_agent() {
  mkdir -p "$BIN_DIR"
  local tmp="$BIN_DIR/.edgeslab-agent.nouveau"
  local depuis_pc_ok=false
  options_pc
  if [ -n "$PC" ] && [ -n "$EMPREINTE" ] && { $DEPUIS_PC || [ -n "$PC_DEFAUT" ]; }; then
    if telecharger "$PC/api/agent/binaire/$OS-$ARCH" "$tmp" "Téléchargement de l'agent depuis le PC" ${OPTS_PC[@]+"${OPTS_PC[@]}"}; then
      depuis_pc_ok=true
    fi
  fi
  if ! $depuis_pc_ok; then
    if ! telecharger "https://github.com/$DEPOT/releases/latest/download/edgeslab-agent-$OS-$ARCH" "$tmp" "Téléchargement de l'agent depuis GitHub"; then
      # sans Internet, seule la commande copiée depuis EdgesLab permet de vérifier le PC
      [ -n "$PC" ] && [ -n "$EMPREINTE" ] \
        || echouer "GitHub injoignable (pas d'Internet ?)" "utilisez la commande affichée dans EdgesLab, Appareils > Ajouter : elle installe depuis le PC"
      telecharger "$PC/api/agent/binaire/$OS-$ARCH" "$tmp" "Téléchargement de l'agent depuis le PC" ${OPTS_PC[@]+"${OPTS_PC[@]}"} \
        || echouer "Agent introuvable" "ni sur GitHub ni sur le PC $PC"
    fi
  fi
  chmod +x "$tmp"
  "$tmp" version >/dev/null 2>&1 || { rm -f "$tmp"; echouer "L'agent téléchargé ne démarre pas sur cet appareil" "$OS-$ARCH"; }
  mv "$tmp" "$AGENT"
  ok "Agent installé" "$AGENT · $(octets_lisibles "$(wc -c <"$AGENT" | tr -d ' ')") · version $("$AGENT" version)"
}

pc_joignable() { options_pc; curl -fsS --max-time 5 ${OPTS_PC[@]+"${OPTS_PC[@]}"} "$1/api/agent/sante" >/dev/null 2>&1; }

# normalise l'adresse tapée : https, port des appareils 8485 par défaut
normaliser_pc() {
  local a="${1%/}"
  a="${a#https://}"; a="${a#http://}"
  case "$a" in *:8484) a="${a%:8484}:8485" ;; *:[0-9]*) ;; *) a="$a:8485" ;; esac
  printf 'https://%s' "$a"
}

# vérifie l'identité du PC : on lit l'empreinte de son certificat et, si on ne la connaît pas
# encore, on la fait comparer avec celle affichée dans EdgesLab (comme la première connexion SSH)
verifier_empreinte() {
  if ! attendre "Lecture de l'empreinte du PC" "$AGENT" empreinte "$PC"; then
    attention "Le PC ne répond pas" "$PC"
    return 1
  fi
  local e courte
  e="$(printf '%s' "$SORTIE" | cut -f1)"; courte="$(printf '%s' "$SORTIE" | cut -f2)"
  if [ -n "$EMPREINTE" ] && [ "$e" = "$EMPREINTE" ]; then
    ok "PC reconnu" "empreinte $courte"
    return 0
  fi
  [ -n "$EMPREINTE" ] && attention "L'empreinte du PC a changé" "nouveau PC, ou quelqu'un se fait passer pour lui"
  carte_code "$courte" "Comparez avec celle affichée dans" "EdgesLab, Appareils > Ajouter" "Empreinte du PC"
  # jamais acceptée d'office (même avec --oui) : c'est la seule protection contre un faux PC
  $INTERACTIF || echouer "Empreinte non confirmée" "relancez dans un terminal, ou utilisez la commande affichée dans EdgesLab"
  local oui_avant=$OUI; OUI=false
  if confirmer "Est-ce exactement la même empreinte ?" n; then
    OUI=$oui_avant
    EMPREINTE="$e"
    ok "PC vérifié"
    return 0
  fi
  OUI=$oui_avant
  erreur "Empreinte refusée" "rien n'a été envoyé à ce serveur"
  return 1
}

choisir_pc() {
  local trouves=""
  if installe; then
    attendre "Recherche du PC EdgesLab sur le réseau local" "$AGENT" chercher || true
    trouves="$SORTIE"
  fi
  local n=0
  [ -n "$trouves" ] && n=$(printf '%s\n' "$trouves" | grep -c '^http' || true)
  if [ "$n" -eq 1 ]; then
    PC="$(printf '%s' "$trouves" | cut -f1)"
    ok "PC trouvé" "$(printf '%s' "$trouves" | cut -f2) · $PC"
  elif [ "$n" -gt 1 ]; then
    info "Plusieurs PC EdgesLab répondent" "choisissez le vôtre"
    local options=() lignes=()
    while IFS=$'\t' read -r url nom _version; do
      [ -n "$url" ] || continue
      options+=("$nom  ${url}"); lignes+=("$url")
    done <<<"$trouves"
    options+=("Taper une autre adresse")
    menu "${options[@]}"
    if [ "$CHOIX" -lt "${#lignes[@]}" ]; then PC="${lignes[$CHOIX]}"; else PC=""; fi
  else
    info "Aucun PC trouvé automatiquement" "normal si l'appareil est derrière un téléphone ou un autre appareil"
  fi
  while [ -z "$PC" ]; do
    demander "Adresse du PC (affichée dans EdgesLab, Appareils > Ajouter) :" "${PC_DEFAUT:-}"
    PC="$REPONSE"
    $INTERACTIF || [ -n "$PC" ] || echouer "Adresse du PC inconnue" "relancez avec --pc <adresse du PC>"
  done
  PC="$(normaliser_pc "$PC")"
  if ! verifier_empreinte; then
    if $INTERACTIF && confirmer "Essayer une autre adresse ?" o; then PC=""; choisir_pc; return; fi
    echouer "PC non vérifié" "$PC"
  fi
  if attendre "Vérification de la liaison avec le PC" pc_joignable "$PC"; then
    ok "PC joignable" "$PC"
  else
    attention "Le PC ne répond pas" "$PC"
    printf '    %sVérifiez qu'"'"'EdgesLab tourne sur le PC et que les deux appareils sont sur le même réseau.%s\n' "$D" "$R"
    if $INTERACTIF && confirmer "Essayer une autre adresse ?" o; then PC=""; choisir_pc; fi
  fi
}

attendre_approbation() {
  local limite=$((SECONDS + ${1:-600})) code="" affiche=false i=0
  curseur_cache
  while [ $SECONDS -lt $limite ]; do
    local e; e="$(etat_json)"
    local connecte statut
    connecte="$(champ "$e" connecte)"; statut="$(champ "$e" statut)"; code="$(champ "$e" code)"
    if [ "$connecte" = "true" ] && [ "$statut" = "approuve" ]; then
      printf '\r\033[K'; curseur_visible
      ok "Appareil approuvé" "il apparaît dans EdgesLab, avec ses mesures en direct"
      return 0
    fi
    if [ "$connecte" = "true" ] && [ "$statut" = "en_attente" ] && ! $affiche; then
      printf '\r\033[K'; curseur_visible
      ok "Connecté au PC" "$PC"
      carte_code "$code" "Approuvez cet appareil dans EdgesLab :" "Appareils > Nouveaux appareils détectés"
      affiche=true; curseur_cache
    fi
    if [ "$statut" = "refuse" ]; then
      printf '\r\033[K'; curseur_visible
      erreur "Le PC a refusé cet appareil" "il a été oublié dans EdgesLab ; réinstallez pour le réappairer"
      return 1
    fi
    local libelle="Connexion au PC"
    $affiche && libelle="En attente de votre approbation dans EdgesLab  ${D}(Ctrl+C : l'agent continue en arrière-plan)${R}"
    printf '\r  %s%s%s %s' "$BLEU" "${IMAGES[i % 10]}" "$R" "$libelle"
    i=$((i + 1)); sleep 0.25
  done
  printf '\r\033[K'; curseur_visible
  attention "Pas encore de réponse du PC" "l'agent continue d'essayer en arrière-plan ; « État » dans le menu"
}

# --- les actions -----------------------------------------------------------------------------
action_installer() {
  titre "Installation"
  info "Appareil" "$MODELE · $OS-$ARCH · ${RAM:-RAM inconnue}"
  recuperer_agent
  if [ -n "$PC" ] && [ -n "$PC_DEFAUT" ] && [ "$PC" = "$PC_DEFAUT" ] && [ -n "$EMPREINTE" ]; then
    # commande copiée depuis EdgesLab : adresse et empreinte viennent du PC lui-même
    ok "PC" "$PC · empreinte $("$AGENT" empreinte "$PC" 2>/dev/null | cut -f2 || true)"
  else
    if [ -n "$PC" ]; then
      PC="$(normaliser_pc "$PC")"
      verifier_empreinte || PC=""
    fi
    [ -n "$PC" ] || choisir_pc
  fi
  local code; code="$("$AGENT" configurer "$PC" "$EMPREINTE" "$JETON")"
  ok "Configuration enregistrée" "$CONFIG_DIR/agent.json"
  service_installer
  if [ -n "$JETON" ]; then
    attendre_approbation 120
  else
    attendre_approbation 600
  fi
  fin_installation
}

fin_installation() {
  printf '\n  %sC'"'"'est prêt.%s Rien d'"'"'autre ne tourne sur cet appareil que l'"'"'agent (environ 10 Mo de RAM).\n' "$G" "$R"
  printf '  %sPour revenir à ce menu :%s  curl -fsSL https://github.com/%s/releases/latest/download/install.sh | bash\n\n' "$D" "$R" "$DEPOT"
}

action_changer_pc() {
  titre "Changer l'adresse du PC"
  installe || echouer "L'agent n'est pas installé" "choisissez d'abord « Installer »"
  local ancien; ancien="$(champ "$(etat_json)" pc)"
  [ -n "$ancien" ] && info "Adresse actuelle" "$ancien"
  [ -n "$EMPREINTE" ] || EMPREINTE="$(champ "$(etat_json)" empreinte)"
  if $PC_OPTION; then
    PC="$(normaliser_pc "$PC")"
    verifier_empreinte || echouer "PC non vérifié" "$PC"
  else
    PC=""
    choisir_pc
  fi
  "$AGENT" configurer "$PC" "$EMPREINTE" >/dev/null
  ok "Nouvelle adresse enregistrée" "$PC"
  service_redemarrer || attention "Redémarrage impossible" "relancez « Redémarrer » dans le menu"
  ok "Agent redémarré"
  attendre_approbation 60
}

action_mettre_a_jour() {
  titre "Mise à jour"
  installe || echouer "L'agent n'est pas installé" "choisissez d'abord « Installer »"
  local avant; avant="$("$AGENT" version 2>/dev/null || echo "?")"
  [ -n "$PC" ] || PC="$(champ "$(etat_json)" pc)"
  [ -n "$EMPREINTE" ] || EMPREINTE="$(champ "$(etat_json)" empreinte)"
  recuperer_agent
  service_redemarrer || attention "Redémarrage impossible" "relancez « Redémarrer » dans le menu"
  ok "Agent à jour" "$avant → $("$AGENT" version)"
}

action_etat() {
  titre "État"
  if ! installe; then
    info "L'agent n'est pas installé sur cet appareil"
    return
  fi
  local e; e="$(etat_json)"
  local connecte statut pc code
  connecte="$(champ "$e" connecte)"; statut="$(champ "$e" statut)"; pc="$(champ "$e" pc)"; code="$(champ "$e" code)"
  ok "Agent installé" "version $("$AGENT" version) · $AGENT"
  if service_actif; then ok "Service actif" "$(mode_service)"; else attention "Service arrêté" "« Redémarrer » dans le menu"; fi
  if [ "$connecte" = "true" ]; then ok "Connecté au PC" "$pc"; else attention "Pas connecté au PC" "${pc:-adresse inconnue} · « Changer l'adresse du PC » si le réseau a changé"; fi
  case "$statut" in
    approuve) ok "Approuvé dans EdgesLab" ;;
    en_attente) attention "En attente d'approbation" "code $code" ;;
    refuse) erreur "Refusé par le PC" ;;
  esac
  local rss; rss="$(ps -o rss= -p "$(pgrep -f "$AGENT" | head -1)" 2>/dev/null | tr -d ' ' || true)"
  [ -n "$rss" ] && info "Mémoire de l'agent" "$(octets_lisibles $((rss * 1024)))"
  [ -d "$DONNEES/modeles" ] && info "Modèles sur l'appareil" "$(du -sh "$DONNEES/modeles" 2>/dev/null | cut -f1)"
}

action_redemarrer() {
  titre "Redémarrage"
  installe || echouer "L'agent n'est pas installé"
  service_redemarrer || attention "Redémarrage impossible"
  ok "Agent redémarré"
  PC="$(champ "$(etat_json)" pc)"
  attendre_approbation 30
}

action_desinstaller() {
  titre "Désinstallation"
  if ! installe && [ "$(mode_service)" = aucun ]; then info "Rien à désinstaller"; return; fi
  confirmer "Retirer l'agent EdgesLab de cet appareil ?" n || { info "Annulé"; return; }
  service_supprimer
  ok "Service retiré"
  rm -f "$AGENT"
  ok "Agent supprimé"
  if [ -d "$DONNEES/modeles" ] && confirmer "Garder les modèles téléchargés ($(du -sh "$DONNEES/modeles" 2>/dev/null | cut -f1)) ?" n; then
    find "$DONNEES" -mindepth 1 -maxdepth 1 ! -name modeles -exec rm -rf {} +
    info "Modèles gardés" "$DONNEES/modeles"
  else
    rm -rf "$DONNEES"
    ok "Modèles et moteur supprimés"
  fi
  rm -rf "$CONFIG_DIR"
  ok "Configuration supprimée" "pensez à oublier l'appareil dans EdgesLab"
}

aide() {
  cat <<EOF
Usage : install.sh [action] [options]

Sans action, un menu s'ouvre.

Actions
  --installer          installer l'agent
  --changer-pc         changer l'adresse du PC (nouveau réseau)
  --mettre-a-jour      télécharger la dernière version de l'agent
  --etat               afficher l'état
  --redemarrer         redémarrer l'agent
  --desinstaller       retirer l'agent

Options
  --pc ADRESSE         adresse du PC, ex. 192.168.1.10 (port 8485, https)
  --empreinte E        empreinte du certificat du PC (sha256//...), sinon elle est demandée
  --jeton JETON        jeton d'installation donné par EdgesLab (approbation automatique)
  --depuis-pc          télécharger l'agent depuis le PC plutôt que GitHub (sans Internet)
  --oui                répondre oui aux questions
EOF
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --installer) ACTION=installer ;;
      --changer-pc) ACTION=changer_pc ;;
      --mettre-a-jour) ACTION=mettre_a_jour ;;
      --etat) ACTION=etat ;;
      --redemarrer) ACTION=redemarrer ;;
      --desinstaller) ACTION=desinstaller ;;
      --pc) [ $# -ge 2 ] || echouer "--pc demande une adresse"; PC="$2"; PC_OPTION=true; shift ;;
      --empreinte) [ $# -ge 2 ] || echouer "--empreinte demande une valeur"; EMPREINTE="$2"; shift ;;
      --jeton) [ $# -ge 2 ] || echouer "--jeton demande une valeur"; JETON="$2"; shift ;;
      --depuis-pc) DEPUIS_PC=true ;;
      --oui|-y) OUI=true ;;
      --aide|--help|-h) aide; exit 0 ;;
      *) # ancien format : la commande du PC passait le jeton seul
        if [ -z "$JETON" ] && [[ "$1" =~ ^[A-Za-z0-9_-]{16,}$ ]]; then JETON="$1"; else echouer "Option inconnue" "$1 (voir --aide)"; fi ;;
    esac
    shift
  done
  command -v curl >/dev/null 2>&1 || echouer "curl est nécessaire" "sudo apt install curl"
  detecter
  banniere
  [ -n "$JETON" ] && [ -z "$ACTION" ] && ACTION=installer

  if [ -n "$ACTION" ]; then
    "action_$ACTION"
    return
  fi
  if ! $INTERACTIF; then
    action_installer
    return
  fi

  while true; do
    if installe; then
      local e; e="$(etat_json)"
      local statut pc connecte
      statut="$(champ "$e" statut)"; pc="$(champ "$e" pc)"; connecte="$(champ "$e" connecte)"
      local etat_txt="${ROUGE}pas connecté${R}"
      [ "$connecte" = "true" ] && etat_txt="${VERT}connecté${R}"
      printf '  %s%s%s · agent %s · %s · %s%s%s\n\n' "$G" "$MODELE" "$R" "$("$AGENT" version)" "$etat_txt" "$D" "${pc:-PC inconnu}" "$R"
      menu "Voir l'état" "Changer l'adresse du PC" "Mettre à jour l'agent" "Redémarrer l'agent" "Désinstaller" "Quitter"
      case "$CHOIX" in
        0) action_etat ;;
        1) action_changer_pc ;;
        2) action_mettre_a_jour ;;
        3) action_redemarrer ;;
        4) action_desinstaller ;;
        *) printf '\n'; return ;;
      esac
    else
      printf '  %s%s%s · %s-%s · %s\n\n' "$G" "$MODELE" "$R" "$OS" "$ARCH" "${RAM:-}"
      menu "Installer l'agent EdgesLab" "Quitter"
      case "$CHOIX" in
        0) action_installer ;;
        *) printf '\n'; return ;;
      esac
    fi
    printf '\n'
    $INTERACTIF || return
    confirmer "Revenir au menu ?" o || { printf '\n'; return; }
    printf '\n'
  done
}

main "$@"
}
