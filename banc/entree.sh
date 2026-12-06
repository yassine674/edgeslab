#!/bin/sh
# démarre SSH, installe l'agent comme sur un vrai appareil (clé du PC bridée), puis reste en vie
set -e
ssh-keygen -A >/dev/null
/usr/sbin/sshd
su edge -c 'EDGESLAB_LIEN_ACCUEIL= EDGESLAB_SANS_QUESTION=1 EDGESLAB_BINAIRE=/agent EDGESLAB_CLE_PC="$(cat /cles/pc.pub)" bash /install.sh --installer --oui' >/tmp/install.log 2>&1 || { cat /tmp/install.log; }
exec tail -f /dev/null
