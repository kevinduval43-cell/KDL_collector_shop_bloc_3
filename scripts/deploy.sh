#!/usr/bin/env bash
# Déploie un overlay Kustomize et attend que tout soit disponible.
# Usage : scripts/deploy.sh <local|ci> [tag-des-images]
# Prérequis : scripts/install-infra.sh, images présentes dans le cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
overlay=${1:?overlay manquant (local ou ci)}
tag=${2:-local}
KCTX=${KCTX:-$(kubectl config current-context)}
export KCTX
K="kubectl --context $KCTX"

kubectl kustomize deploy/base >/dev/null # échoue tôt si les manifestes sont invalides
$K apply -f deploy/base/namespace.yaml >/dev/null
scripts/generate-secrets.sh
kubectl kustomize "deploy/overlays/$overlay" | sed -E "s#(image: .*collector[^:]*/(catalog|control|web)):[^ ]+#\1:$tag#" | $K apply -f -

for d in postgres rabbitmq; do $K -n collector rollout status "statefulset/$d" --timeout=300s; done
for d in keycloak catalog control web prometheus grafana; do
  $K -n collector rollout status "deployment/$d" --timeout=420s
done
$K -n collector wait --for=condition=Ready certificate/collector-tls --timeout=120s
