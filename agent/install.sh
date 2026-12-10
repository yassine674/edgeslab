#!/usr/bin/env bash
{
# EdgesLab : installation et gestion de l'agent sur un edge device (Raspberry Pi, Jetson, Mac,
# carte Linux). Un seul script : installer, voir l'état, mettre à jour, redémarrer, désinstaller.
#
# Façon habituelle : rien à faire ici. Dans EdgesLab (sur le PC), « Ajouter un appareil » se
# connecte à l'appareil par SSH et installe tout. Ce script sert quand on préfère installer
# depuis l'appareil lui-même (il lui faut Internet) :
#
#   curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash -s -- --cle-pc '<clé du PC>'
#
# (la commande complète, avec la clé du PC, est affichée dans EdgesLab).
#
# Il installe l'agent, vérifie que SSH est actif (et propose de l'activer, seulement avec votre
# accord), puis autorise la clé SSH du PC, BRIDÉE : elle ne peut lancer que l'agent, sans
# terminal. L'agent n'ouvre aucun port : c'est le PC qui vient, par SSH.
#
# Garde contre un téléchargement coupé : tout est dans ce bloc { ... }, bash le lit en
# entier avant d'exécuter la moindre commande.
set -euo pipefail

VERSION_SCRIPT="1.7.0"
DEPOT="${EDGESLAB_DEPOT:-yassine674/edgeslab}"
BIN_DIR="$HOME/.local/bin"
AGENT="$BIN_DIR/edgeslab-agent"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/edgeslab"
DONNEES="$HOME/.local/share/edgeslab"
SERVICE="edgeslab-agent"
CLES="$HOME/.ssh/authorized_keys"
PORTS_ECRAN="5900 5901 5917"

CLE_PC="${EDGESLAB_CLE_PC:-}"
ACTION=""
OUI=false
TAILSCALE_TOUJOURS=false                # option : laisser Tailscale allumé en permanence (sinon éteint, réveillé à la demande)
TAILSCALE=false                       # option : mettre aussi l'appareil dans un tailnet Tailscale (jamais par défaut)
CLE_TAILSCALE="${EDGESLAB_CLE_TAILSCALE:-}"
KIOSQUE=false                         # option : ouvrir l'interface de l'edge en plein écran à l'ouverture de session

# --- apparence ------------------------------------------------------------------------------
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-dumb}" != "dumb" ]; then
  R=$'\033[0m'; G=$'\033[1m'; D=$'\033[38;5;245m'; ENCRE=$'\033[38;5;255m'
  BLEU=$'\033[38;5;111m'; VERT=$'\033[38;5;78m'; AMBRE=$'\033[38;5;179m'; ROUGE=$'\033[38;5;203m'
  COULEUR=true
else
  R=""; G=""; D=""; ENCRE=""; BLEU=""; VERT=""; AMBRE=""; ROUGE=""
  COULEUR=false
fi
PONT_URL=""; PONT_JETON=""; CODE_APPAIRAGE=""
# Lien de l'accueil de votre PC (EdgesLab > Ajouter un appareil > « Lien pour GitHub »). Une fois collé ici
# et le script publié sur GitHub, une seule commande suffit sur n'importe quel appareil. Laisser vide sinon.
LIEN_ACCUEIL="${EDGESLAB_LIEN_ACCUEIL-https://hp-elitebook-840-g5.tail3db437.ts.net/c/tOo1mC3YUqLKmIqURqZ0U-WTr_DE3xjG8xjBQsu9}"   # EDGESLAB_LIEN_ACCUEIL= (vide) : sans accueil (essais)
INTERACTIF=false
if [ -r /dev/tty ] && [ -w /dev/tty ] && (exec </dev/tty) 2>/dev/null; then
  INTERACTIF=true
fi
# EdgesLab (installation lancée depuis le PC) : jamais de question, même avec un terminal
[ -n "${EDGESLAB_SANS_QUESTION:-}" ] && INTERACTIF=false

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

# Boutons « interface graphique » et « libérer la mémoire » d'EdgesLab : l'utilisateur peut démarrer ou
# arrêter ces services sans mot de passe, vider les caches et remettre le swap à zéro, et rien d'autre.
# La liste des services est la même que dans agent/memoire.go.
autoriser_bureau() {
  local sc regle="" tmp tee so sn
  sc="$(command -v systemctl)" || return 0
  tee="$(command -v tee)"; so="$(command -v swapoff)"; sn="$(command -v swapon)"
  for g in gdm3 lightdm sddm ollama docker.socket docker containerd snapd.socket snapd cups cups-browsed \
           bluetooth ModemManager whoopsie apport packagekit unattended-upgrades; do
    "$sc" cat "$g" >/dev/null 2>&1 || continue
    regle="$regle$(id -un) ALL=(root) NOPASSWD: $sc start $g, $sc stop $g
"
  done
  [ -n "$tee" ] && regle="$regle$(id -un) ALL=(root) NOPASSWD: $tee /proc/sys/vm/drop_caches
"
  [ -n "$so" ] && [ -n "$sn" ] && regle="$regle$(id -un) ALL=(root) NOPASSWD: $so -a, $sn -a
"
  [ -n "$regle" ] || return 0
  tmp="$(mktemp)"
  printf '%s' "$regle" >"$tmp"
  if command -v visudo >/dev/null 2>&1 && ! sudo visudo -cf "$tmp" >/dev/null 2>&1; then rm -f "$tmp"; return 0; fi
  sudo install -m 0440 -o root -g root "$tmp" /etc/sudoers.d/edgeslab-bureau
  rm -f "$tmp"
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
    autoriser_bureau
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
      sudo rm -f "/etc/systemd/system/$SERVICE.service" /etc/sudoers.d/edgeslab-bureau /etc/sudoers.d/edgeslab-tailscale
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
recuperer_agent() {
  mkdir -p "$BIN_DIR"
  local tmp="$BIN_DIR/.edgeslab-agent.nouveau"
  if [ -n "${EDGESLAB_BINAIRE:-}" ]; then   # agent déjà copié sur l'appareil (essais, hors ligne)
    cp "$EDGESLAB_BINAIRE" "$tmp"
  elif [ -n "${EDGESLAB_AGENT_URL:-}" ]; then   # commande venue du PC : l'agent est téléchargé chez lui
    telecharger "$EDGESLAB_AGENT_URL/$OS-$ARCH" "$tmp" "Téléchargement de l'agent depuis votre PC" \
      || echouer "Le PC est injoignable" "$EDGESLAB_AGENT_URL"
  else
  telecharger "https://github.com/$DEPOT/releases/latest/download/edgeslab-agent-$OS-$ARCH" "$tmp" "Téléchargement de l'agent depuis GitHub" \
    || echouer "GitHub injoignable (pas d'Internet ?)" "sans Internet, ajoutez l'appareil depuis EdgesLab : le PC installe tout par SSH"
  fi
  chmod +x "$tmp"
  "$tmp" version >/dev/null 2>&1 || { rm -f "$tmp"; echouer "L'agent téléchargé ne démarre pas sur cet appareil" "$OS-$ARCH"; }
  mv "$tmp" "$AGENT"
  ok "Agent installé" "$AGENT · $(octets_lisibles "$(wc -c <"$AGENT" | tr -d ' ')") · version $("$AGENT" version)"
}

# --- SSH : c'est par lui que le PC se connecte ---------------------------------------------------
ssh_actif() {
  if command -v systemctl >/dev/null 2>&1; then
    systemctl is-active --quiet ssh 2>/dev/null && return 0
    systemctl is-active --quiet sshd 2>/dev/null && return 0
  fi
  (exec 3<>/dev/tcp/127.0.0.1/22) 2>/dev/null && return 0
  return 1
}

verifier_ssh() {
  if ssh_actif; then
    ok "SSH actif" "c'est par lui que le PC se connectera"
    return 0
  fi
  attention "SSH n'est pas actif sur cet appareil" "EdgesLab en a besoin : le PC se connecte par SSH"
  if [ "$OS" = darwin ]; then
    info "Sur Mac" "Réglages Système > Général > Partage > Session à distance (Remote Login)"
    return 1
  fi
  $INTERACTIF || { info "Relancez dans un terminal pour l'activer"; return 1; }
  if ! command -v sshd >/dev/null 2>&1 && [ ! -x /usr/sbin/sshd ]; then
    if command -v apt-get >/dev/null 2>&1 && confirmer "Installer le serveur SSH (sudo apt install openssh-server) ?" o; then
      avoir_sudo || echouer "Droits administrateur nécessaires"
      attendre "Installation du serveur SSH" sudo apt-get install -y openssh-server || echouer "Installation impossible" "$SORTIE"
      ok "Serveur SSH installé"
    else
      info "Installez un serveur SSH, puis relancez ce script"
      return 1
    fi
  fi
  if confirmer "Activer SSH maintenant et à chaque démarrage (sudo systemctl enable --now ssh) ?" o; then
    avoir_sudo || echouer "Droits administrateur nécessaires"
    sudo systemctl enable --now ssh >/dev/null 2>&1 || sudo systemctl enable --now sshd >/dev/null 2>&1 || true
    if ssh_actif; then ok "SSH activé"; return 0; fi
    erreur "SSH ne démarre pas" "voir : sudo systemctl status ssh"
    return 1
  fi
  info "SSH laissé tel quel" "le PC ne pourra pas se connecter tant qu'il n'est pas actif"
  return 1
}

# ligne de authorized_keys : la clé du PC ne peut lancer que l'agent, sans terminal, et n'ouvre
# que le partage d'écran local (même règle que celle écrite par le PC, voir serveur/ssh.py)
ligne_cle_pc() {
  local ouvertures="" p v maj min
  for p in $PORTS_ECRAN; do ouvertures="${ouvertures}permitopen=\"127.0.0.1:$p\","; done
  v="$(ssh -V 2>&1 | grep -o 'OpenSSH_[0-9]*\.[0-9]*' | head -1 | sed 's/OpenSSH_//')"
  maj="${v%%.*}"; min="${v#*.}"
  if [ -z "$v" ] || [ "${maj:-0}" -gt 7 ] || { [ "${maj:-0}" -eq 7 ] && [ "${min:-0}" -ge 2 ]; }; then
    printf 'restrict,port-forwarding,%scommand="%s ssh" %s' "$ouvertures" "$AGENT" "$CLE_PC"
  else
    printf 'no-pty,no-agent-forwarding,no-X11-forwarding,%scommand="%s ssh" %s' "$ouvertures" "$AGENT" "$CLE_PC"
  fi
}

autoriser_cle_pc() {
  if [ -z "$CLE_PC" ]; then
    info "Clé du PC" "un code d'appairage va s'afficher (à taper dans EdgesLab)"
    return 0
  fi
  [[ "$CLE_PC" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa)\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]] \
    || echouer "Clé du PC invalide" "copiez la commande complète depuis EdgesLab"
  local b64; b64="$(printf '%s' "$CLE_PC" | cut -d' ' -f2)"
  ( umask 077
    mkdir -p "$HOME/.ssh"
    touch "$CLES"
    { grep -v -F "$b64" "$CLES" || true; ligne_cle_pc; printf '\n'; } > "$CLES.edgeslab"
    mv -f "$CLES.edgeslab" "$CLES"
    chmod 600 "$CLES" )
  ok "Clé du PC autorisée" "bridée : elle ne lance que l'agent, sans terminal"
}

cle_pc_presente() { [ -f "$CLES" ] && grep -q "edgeslab-agent ssh" "$CLES"; }

empreinte_ssh() {
  local f
  for f in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
    [ -r "$f" ] && { ssh-keygen -lf "$f" 2>/dev/null | awk '{print $2}'; return; }
  done
}

adresses() {
  if [ "$OS" = darwin ]; then
    ipconfig getifaddr en0 2>/dev/null || true
  else
    hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.' | grep -v '^172\.1[7-9]\.' || true
  fi
}

afficher_pour_edgeslab() {
  local a e
  a="$(adresses | head -3 | tr '\n' ' ')"
  e="$(empreinte_ssh || true)"
  printf '\n  %sDans EdgesLab (sur le PC) :%s Appareils > Ajouter un appareil\n\n' "$G" "$R"
  printf '    %sAdresse      %s %s%s%s\n' "$D" "$R" "$G" "${a:-inconnue (hostname -I)}" "$R"
  printf '    %sUtilisateur  %s %s\n' "$D" "$R" "$(id -un)"
  printf '    %sEmpreinte    %s %s\n' "$D" "$R" "${e:-inconnue}"
  printf '    %sMot de passe %s %s\n\n' "$D" "$R" "$(cle_pc_presente && echo "inutile : laissez vide" || echo "celui de l'utilisateur ci-dessus")"
  printf '  %sEdgesLab affichera la même empreinte : vérifiez qu'"'"'elle est identique avant d'"'"'accepter.%s\n' "$D" "$R"
}

# --- les actions -----------------------------------------------------------------------------
# commande venue du PC : l'agent appellera l'accueil du PC (pont) tant qu'il tourne, où que soit l'appareil
ecrire_pont() {
  [ -n "$PONT_URL" ] || return 0
  mkdir -p "$DONNEES"
  printf '{"url":"%s","jeton":"%s","code":"%s"}\n' "$PONT_URL" "$PONT_JETON" "$CODE_APPAIRAGE" >"$DONNEES/pont.json"
  chmod 600 "$DONNEES/pont.json"
  ok "Lien avec votre PC" "$PONT_URL"
}

# Tailscale : OPTION (--tailscale), jamais lancée au premier lancement. Tailscale occupe de la mémoire en plus sur
# l'appareil : on ne l'installe que si l'utilisateur le demande. L'agent le détecte ensuite tout seul et EdgesLab
# propose la route « Tailscale ».
installer_tailscale() {
  titre "Tailscale (option)"
  if [ "$OS" != linux ]; then
    attention "Installation automatique de Tailscale : Linux seulement" "https://tailscale.com/download"
    return 0
  fi
  if ! command -v tailscale >/dev/null 2>&1; then
    info "Tailscale occupe de la mémoire en plus" "à ne garder que si vous voulez cette route"
    avoir_sudo || { attention "Droits administrateur nécessaires pour installer Tailscale" "relancez dans un terminal"; return 0; }
    attendre "Installation de Tailscale (script officiel tailscale.com)" sh -c 'curl -fsSL https://tailscale.com/install.sh | sudo sh' \
      || { attention "Installation de Tailscale impossible" "$(printf '%s' "$SORTIE" | tail -3)"; return 0; }
  fi
  ok "Tailscale installé" "$(tailscale version 2>/dev/null | head -1)"
  if tailscale ip -4 >/dev/null 2>&1; then
    ok "Déjà dans un tailnet" "$(tailscale ip -4 2>/dev/null | head -1)"
  elif [ -n "$CLE_TAILSCALE" ]; then
    avoir_sudo || { attention "Droits administrateur nécessaires pour connecter Tailscale"; return 0; }
    attendre "Connexion au tailnet" sudo tailscale up --authkey "$CLE_TAILSCALE" \
      || { attention "Connexion à Tailscale impossible" "clé expirée ou déjà utilisée ? Créez-en une dans EdgesLab (Comptes et clés)"; return 0; }
    ok "Connecté au tailnet" "$(tailscale ip -4 2>/dev/null | head -1)"
  else
    info "Pour le connecter" "sudo tailscale up (un lien de connexion s'affiche), ou relancez avec --cle-tailscale"
    return 0
  fi
  rendre_tailscale_latent
}

# Tailscale consomme de la mémoire tant que son service tourne. Une fois l'appareil dans le tailnet, on éteint le
# service et on autorise l'agent à le rallumer (et SEULEMENT cela : start/stop de tailscaled). EdgesLab le démarre
# quand « Tailscale » devient la route de communication, et l'éteint dès qu'une autre route prend le relais.
rendre_tailscale_latent() {
  if $TAILSCALE_TOUJOURS; then
    info "Tailscale reste allumé" "option --tailscale-toujours"
    return 0
  fi
  avoir_sudo || { attention "Droits administrateur nécessaires pour régler Tailscale à la demande"; return 0; }
  local tmp utilisateur systemctl_bin
  utilisateur="$(id -un)"
  systemctl_bin="$(command -v systemctl || echo /usr/bin/systemctl)"
  tmp="$(mktemp)"
  printf '%s ALL=(root) NOPASSWD: %s start tailscaled, %s stop tailscaled\n' "$utilisateur" "$systemctl_bin" "$systemctl_bin" > "$tmp"
  if command -v visudo >/dev/null 2>&1 && ! sudo visudo -cf "$tmp" >/dev/null 2>&1; then
    rm -f "$tmp"
    attention "Règle sudo pour Tailscale refusée par visudo" "Tailscale reste allumé"
    return 0
  fi
  sudo install -m 0440 -o root -g root "$tmp" /etc/sudoers.d/edgeslab-tailscale && rm -f "$tmp"
  sudo systemctl disable --now tailscaled >/dev/null 2>&1 \
    && ok "Tailscale éteint pour économiser la mémoire" "EdgesLab l'allume quand c'est la route choisie" \
    || attention "Impossible d'éteindre Tailscale" "il reste allumé"
}

action_tailscale() {
  installe || attention "L'agent EdgesLab n'est pas installé" "Tailscale seul est mis en place ; installez l'agent ensuite"
  installer_tailscale
}

# Tailscale depuis le menu : tout se règle ici (installer, connecter, mode, retirer)
tailscale_present() { command -v tailscale >/dev/null 2>&1; }

action_tailscale_connecter() {
  tailscale_present || { installer_tailscale; return; }
  if tailscale ip -4 >/dev/null 2>&1; then
    ok "Déjà dans un tailnet" "$(tailscale ip -4 2>/dev/null | head -1)"
  else
    avoir_sudo || { attention "Droits administrateur nécessaires"; return 0; }
    info "Un lien de connexion va s'afficher" "ouvrez-le sur un appareil qui a un navigateur"
    sudo systemctl enable --now tailscaled >/dev/null 2>&1 || true
    sudo tailscale up || { attention "Connexion à Tailscale impossible"; return 0; }
    ok "Connecté au tailnet" "$(tailscale ip -4 2>/dev/null | head -1)"
  fi
  rendre_tailscale_latent
}

action_tailscale_toujours() {
  tailscale_present || { attention "Tailscale n'est pas installé" "choisissez d'abord « Installer et connecter »"; return 0; }
  avoir_sudo || { attention "Droits administrateur nécessaires"; return 0; }
  sudo rm -f /etc/sudoers.d/edgeslab-tailscale
  sudo systemctl enable --now tailscaled >/dev/null 2>&1 \
    && ok "Tailscale reste allumé en permanence" "il occupe de la mémoire en plus" \
    || attention "Impossible d'allumer Tailscale"
}

action_tailscale_retirer() {
  tailscale_present || { info "Tailscale n'est pas installé"; return 0; }
  confirmer "Déconnecter et retirer Tailscale de cet appareil ?" n || { info "Annulé"; return 0; }
  avoir_sudo || { attention "Droits administrateur nécessaires"; return 0; }
  sudo tailscale logout >/dev/null 2>&1 || true
  sudo systemctl disable --now tailscaled >/dev/null 2>&1 || true
  sudo rm -f /etc/sudoers.d/edgeslab-tailscale
  if command -v apt-get >/dev/null 2>&1; then sudo apt-get remove -y tailscale >/dev/null 2>&1 && ok "Tailscale retiré" || attention "Paquet non retiré" "sudo apt remove tailscale"; else ok "Tailscale déconnecté et éteint" "le paquet reste installé"; fi
}

menu_tailscale() {
  local etat_txt="non installé"
  tailscale_present && { etat_txt="installé"; tailscale ip -4 >/dev/null 2>&1 && etat_txt="dans un tailnet ($(tailscale ip -4 2>/dev/null | head -1))"; }
  titre "Tailscale · $etat_txt"
  menu "Installer et connecter Tailscale" "Le garder allumé en permanence" "Le remettre à la demande (économise la mémoire)" "Retirer Tailscale" "Retour"
  case "$CHOIX" in
    0) action_tailscale_connecter ;;
    1) action_tailscale_toujours ;;
    2) rendre_tailscale_latent ;;
    3) action_tailscale_retirer ;;
    *) return 0 ;;
  esac
}

action_tailscale_menu() { menu_tailscale; }

action_installer() {
  if [ -n "$LIEN_ACCUEIL" ] && [ -z "$PONT_URL" ] && [ -z "$CLE_PC" ]; then lier_accueil; fi
  titre "Installation"
  info "Appareil" "$MODELE · $OS-$ARCH · ${RAM:-RAM inconnue}"
  recuperer_agent
  ecrire_pont
  service_installer
  verifier_ssh || attention "À régler avant d'ajouter l'appareil" "SSH doit être actif"
  autoriser_cle_pc
  ! $TAILSCALE || installer_tailscale
  ! $KIOSQUE || "$AGENT" kiosque activer || attention "Kiosque non activé" "installez un navigateur (chromium, firefox) puis : edgeslab-agent kiosque activer"
  if [ -n "$PONT_URL" ]; then
    titre "Dans EdgesLab (sur votre PC)"
    info "Cet appareil demande à rejoindre" "acceptez-le dans la notification, ou dans Ajouter un appareil"
    if [ -n "$CODE_APPAIRAGE" ]; then
      printf '\n  Code à vérifier dans EdgesLab : %s%s%s\n\n' "$G" "$CODE_APPAIRAGE" "$R"
    fi
    return
  fi
  afficher_pour_edgeslab
  [ -n "$CLE_PC" ] || action_appairer
}

# code d'appairage à taper dans EdgesLab (valable 10 minutes) : remplace le mot de passe
action_appairer() {
  titre "Appairage avec le PC"
  installe || echouer "L'agent n'est pas installé" "choisissez d'abord « Installer »"
  "$AGENT" appairer || attention "Appairage non terminé" "relancez : $AGENT appairer"
}

action_mettre_a_jour() {
  titre "Mise à jour"
  installe || echouer "L'agent n'est pas installé" "choisissez d'abord « Installer »"
  local avant; avant="$("$AGENT" version 2>/dev/null || echo "?")"
  recuperer_agent
  service_redemarrer || attention "Redémarrage impossible" "relancez « Redémarrer » dans le menu"
  ok "Agent à jour" "$avant -> $("$AGENT" version)"
  info "Astuce" "EdgesLab met aussi l'agent à jour tout seul, à la connexion du PC"
}

action_etat() {
  titre "État"
  if ! installe; then
    info "L'agent n'est pas installé sur cet appareil"
    return
  fi
  local e; e="$(etat_json)"
  ok "Agent installé" "version $("$AGENT" version) · $AGENT"
  if service_actif; then ok "Service actif" "$(mode_service)"; else attention "Service arrêté" "« Redémarrer » dans le menu"; fi
  if ssh_actif; then ok "SSH actif"; else attention "SSH inactif" "le PC ne peut pas se connecter"; fi
  if cle_pc_presente; then ok "Clé du PC autorisée" "bridée à l'agent"; else attention "Clé du PC absente" "ajoutez l'appareil depuis EdgesLab"; fi
  if [ "$(champ "$e" pc_connecte)" = "true" ]; then ok "PC connecté" "en ce moment"; else info "PC pas connecté" "en ce moment"; fi
  local rss; rss="$(ps -o rss= -p "$(pgrep -f "$AGENT\$" | head -1)" 2>/dev/null | tr -d ' ' || true)"
  [ -n "$rss" ] && info "Mémoire de l'agent" "$(octets_lisibles $((rss * 1024)))"
  [ -d "$DONNEES/modeles" ] && info "Modèles sur l'appareil" "$(du -sh "$DONNEES/modeles" 2>/dev/null | cut -f1)"
  return 0
}

action_adresse() {
  titre "Pour ajouter cet appareil dans EdgesLab"
  afficher_pour_edgeslab
}

action_redemarrer() {
  titre "Redémarrage"
  installe || echouer "L'agent n'est pas installé"
  service_redemarrer || attention "Redémarrage impossible"
  ok "Agent redémarré"
}

action_desinstaller() {
  titre "Désinstallation"
  if ! installe && [ "$(mode_service)" = aucun ] && ! cle_pc_presente; then info "Rien à désinstaller"; return; fi
  confirmer "Retirer l'agent EdgesLab et la clé du PC de cet appareil ?" n || { info "Annulé"; return; }
  service_supprimer
  ok "Service retiré"
  rm -f "$AGENT"
  ok "Agent retiré"
  if [ -f "$CLES" ]; then
    ( umask 077; { grep -v "edgeslab-agent ssh" "$CLES" || true; } > "$CLES.edgeslab"; mv -f "$CLES.edgeslab" "$CLES" )
    ok "Clé du PC retirée" "le PC ne peut plus se connecter"
  fi
  if [ -d "$DONNEES" ] && confirmer "Effacer aussi les modèles et moteurs reçus ($(du -sh "$DONNEES" 2>/dev/null | cut -f1)) ?" n; then
    rm -rf "$DONNEES" "$CONFIG_DIR"
    ok "Données effacées"
  fi
  if [ -f /etc/sudoers.d/edgeslab-tailscale ] && avoir_sudo; then
    sudo rm -f /etc/sudoers.d/edgeslab-tailscale && ok "Règle sudo de Tailscale retirée"
  fi
  if tailscale_present && confirmer "Retirer aussi Tailscale de cet appareil ?" n; then
    action_tailscale_retirer
  fi
  rm -f "$BIN_DIR/edgeslab"
  info "SSH est laissé tel quel"
}

aide() {
  cat <<EOF
Usage : install.sh [action] [options]

Sans action, un menu s'ouvre.

Actions
  --installer          installer l'agent (et autoriser la clé du PC)
  --mettre-a-jour      télécharger la dernière version de l'agent
  --etat               afficher l'état
  --appairer           afficher un code d'appairage à taper dans EdgesLab
  --tailscale-menu     ouvrir le menu Tailscale (installer, connecter, mode, retirer)
  --adresse            afficher l'adresse, l'utilisateur et l'empreinte à donner à EdgesLab
  --redemarrer         redémarrer l'agent
  --desinstaller       retirer l'agent et la clé du PC

Options
  --cle-pc "CLÉ"       clé publique SSH du PC (affichée dans EdgesLab, Ajouter un appareil)
  --tailscale          mettre aussi l'appareil dans un tailnet Tailscale (option : n'est jamais fait par défaut)
  --tailscale-toujours   garder Tailscale allumé en permanence (par défaut : éteint, allumé à la demande par EdgesLab)
  --cle-tailscale "CLÉ"  clé d'appairage Tailscale (créée dans EdgesLab, Comptes et clés) pour le connecter sans navigateur
  --kiosque            ouvrir l'interface de l'edge en plein écran à l'ouverture de session (écran branché à l'appareil)
  --oui                répondre oui aux questions
EOF
}

# lien de l'accueil (LIEN_ACCUEIL) : https://hôte/c/<jeton>. Le jeton long fait office de clé d'entrée ;
# le PC répond avec sa clé SSH publique, et l'appareil se présente avec un code court à comparer.
lier_accueil() {
  case "$LIEN_ACCUEIL" in
    https://*/c/?*) ;;
    *) echouer "LIEN_ACCUEIL invalide" "attendu : https://…/c/… (copiez-le depuis EdgesLab)" ;;
  esac
  PONT_URL="${LIEN_ACCUEIL%/c/*}"
  PONT_JETON="${LIEN_ACCUEIL##*/}"
  CLE_PC="$(curl -fsS --max-time 20 "$LIEN_ACCUEIL" 2>/dev/null || true)"
  case "$CLE_PC" in
    ssh-*) ;;
    *) echouer "Le PC ne répond pas" "EdgesLab est-il lancé, avec « Ajouter un appareil » ouvert ? (lien périmé ?)" ;;
  esac
  CODE_APPAIRAGE="$({ tr -dc 'A-HJ-NP-Z2-9' </dev/urandom | head -c5; } 2>/dev/null || true)"
}

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --installer) ACTION=installer ;;
      --mettre-a-jour) ACTION=mettre_a_jour ;;
      --etat) ACTION=etat ;;
      --adresse) ACTION=adresse ;;
      --appairer) ACTION=appairer ;;
      --redemarrer) ACTION=redemarrer ;;
      --desinstaller) ACTION=desinstaller ;;
      --cle-pc) [ $# -ge 2 ] || echouer "--cle-pc demande la clé du PC"; CLE_PC="$2"; shift ;;
      --pont) [ $# -ge 2 ] || echouer "--pont demande l'adresse du PC"; PONT_URL="$2"; shift ;;
      --jeton) [ $# -ge 2 ] || echouer "--jeton demande le jeton du PC"; PONT_JETON="$2"; shift ;;
      --tailscale-menu) ACTION=tailscale_menu ;;
      --tailscale) TAILSCALE=true ;;
      --tailscale-toujours) TAILSCALE=true; TAILSCALE_TOUJOURS=true ;;
      --kiosque) KIOSQUE=true ;;
      --cle-tailscale) [ $# -ge 2 ] || echouer "--cle-tailscale demande la clé"; CLE_TAILSCALE="$2"; TAILSCALE=true; shift ;;
      --oui|-y) OUI=true ;;
      --aide|--help|-h) aide; exit 0 ;;
      *) echouer "Option inconnue" "$1 (voir --aide)" ;;
    esac
    shift
  done
  command -v curl >/dev/null 2>&1 || echouer "curl est nécessaire" "sudo apt install curl"
  detecter
  banniere
  # sans terminal (curl | bash sans clavier) et sans action demandée : installation directe via le lien d'accueil.
  # Avec un terminal : le menu s'ouvre, et le lien n'est utilisé que si l'on choisit « Installer ».
  if [ -n "$LIEN_ACCUEIL" ] && [ -z "$PONT_URL" ] && [ -z "$ACTION" ] && ! $INTERACTIF; then
    lier_accueil
    ACTION=installer
  fi
  [ -n "$CLE_PC" ] && [ -z "$ACTION" ] && ACTION=installer
  $TAILSCALE && [ -z "$ACTION" ] && ACTION=tailscale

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
      local e etat_txt
      e="$(etat_json)"
      etat_txt="${D}PC pas connecté${R}"
      [ "$(champ "$e" pc_connecte)" = "true" ] && etat_txt="${VERT}PC connecté${R}"
      printf '  %s%s%s · agent %s · %s\n\n' "$G" "$MODELE" "$R" "$("$AGENT" version)" "$etat_txt"
      menu "Voir l'état" "Afficher l'adresse pour EdgesLab" "Appairer avec le PC (code)" "Tailscale" "Mettre à jour l'agent" "Redémarrer l'agent" "Désinstaller" "Quitter"
      case "$CHOIX" in
        0) action_etat ;;
        1) action_adresse ;;
        2) action_appairer ;;
        3) menu_tailscale ;;
        4) action_mettre_a_jour ;;
        5) action_redemarrer ;;
        6) action_desinstaller ;;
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
