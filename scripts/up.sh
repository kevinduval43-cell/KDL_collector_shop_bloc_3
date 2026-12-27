#!/usr/bin/env bash
# Démarre toute la plateforme en local et ouvre https://collector.localhost:8443
# Usage : scripts/up.sh [--sans-ouverture]   (Ctrl+C arrête seulement la redirection de ports)
set -euo pipefail
cd "$(dirname "$0")/.."
PROFILE=${PROFILE:-collector}
export KCTX=$PROFILE

for tool in minikube kubectl helm docker openssl; do
  command -v "$tool" >/dev/null || { echo "Outil manquant : $tool" >&2; exit 1; }
done

if ! minikube status -p "$PROFILE" >/dev/null 2>&1; then
  # Calico : le réseau par défaut de Minikube n'applique pas les NetworkPolicies.
  minikube start -p "$PROFILE" --driver=docker --cpus="${CPUS:-6}" --memory="${MEMORY:-5g}" \
    --cni=calico --keep-context
fi
scripts/install-infra.sh

# Construction directement dans le Docker du nœud : pas de copie d'images sur l'hôte.
tag="dev-$(git rev-parse --short HEAD)-$(date +%H%M%S)"
(
  eval "$(minikube -p "$PROFILE" docker-env --shell bash)"
  docker build -q -t "collector/catalog:$tag" -f services/catalog/Dockerfile .
  docker build -q -t "collector/control:$tag" -f services/control/Dockerfile .
  docker build -q -t "collector/web:$tag" -f web/Dockerfile .
)

scripts/deploy.sh local "$tag"

mkdir -p .tls
kubectl --context "$KCTX" -n collector get secret collector-tls -o jsonpath='{.data.ca\.crt}' | base64 -d > .tls/collector-ca.crt

cat <<MSG

Plateforme prête : https://collector.localhost:8443
Autorité de certification à importer dans le navigateur (facultatif) : .tls/collector-ca.crt
Mots de passe de démonstration : scripts/demo.sh mots-de-passe
Grafana : scripts/demo.sh grafana
MSG

if [ "${1:-}" != "--sans-ouverture" ]; then
  (sleep 3
    case "$(uname -s)" in
      MINGW* | MSYS*) start https://collector.localhost:8443 ;;
      Darwin) open https://collector.localhost:8443 ;;
      *) xdg-open https://collector.localhost:8443 ;;
    esac) >/dev/null 2>&1 &
fi
if (exec 3<>/dev/tcp/127.0.0.1/8443) 2>/dev/null; then
  echo "Le port 8443 est déjà utilisé (autre redirection en cours ?) : plateforme déployée, rien à ouvrir de plus."
  exit 0
fi
echo "Redirection des ports 8443 (HTTPS) et 8080 (HTTP) active ; Ctrl+C pour l'arrêter."
while true; do
  kubectl --context "$KCTX" -n traefik port-forward svc/traefik 8443:443 8080:80 >/dev/null || true
  sleep 2
done
