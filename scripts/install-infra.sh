#!/usr/bin/env bash
# Installe les composants d'infrastructure aux versions figées : Traefik, cert-manager,
# metrics-server. Idempotent. Contexte : KCTX (défaut : contexte courant).
set -euo pipefail
cd "$(dirname "$0")/.."

TRAEFIK_CHART=43.4.0        # Traefik v3.8.3
CERT_MANAGER_CHART=v1.22.0
METRICS_SERVER_CHART=3.14.0 # metrics-server 0.9.0

KCTX=${KCTX:-$(kubectl config current-context)}
H="helm --kube-context $KCTX upgrade --install --wait --timeout 5m"

$H traefik traefik --repo https://traefik.github.io/charts --version "$TRAEFIK_CHART" \
  -n traefik --create-namespace -f deploy/helm/traefik-values.yaml
$H cert-manager cert-manager --repo https://charts.jetstack.io --version "$CERT_MANAGER_CHART" \
  -n cert-manager --create-namespace --set crds.enabled=true
# --kubelet-insecure-tls : les certificats des kubelets Minikube et kind sont auto-signés.
$H metrics-server metrics-server --repo https://kubernetes-sigs.github.io/metrics-server/ \
  --version "$METRICS_SERVER_CHART" -n kube-system --set 'args={--kubelet-insecure-tls}'
