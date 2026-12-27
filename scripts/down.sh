#!/usr/bin/env bash
# Arrête la plateforme. Usage : scripts/down.sh [--supprimer]
# Sans option : le cluster est arrêté et conservé. --supprimer : le profil "collector" est détruit.
set -euo pipefail
PROFILE=${PROFILE:-collector}
if [ "${1:-}" = "--supprimer" ]; then
  minikube delete -p "$PROFILE"
else
  minikube stop -p "$PROFILE"
fi
