#!/usr/bin/env bash
# Démonstrations. Usage : scripts/demo.sh <charge|panne|mots-de-passe|grafana>
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
KCTX=${KCTX:-collector}
K="kubectl --context $KCTX -n collector"
secret() { $K get secret "$1" -o jsonpath="{.data.$2}" | base64 -d; }

case "${1:-}" in
  charge) # test de charge k6 dans le cluster, avec suivi du HPA
    $K delete job k6 --ignore-not-found >/dev/null
    $K delete configmap k6-script --ignore-not-found >/dev/null
    $K create configmap k6-script --from-file=tests/load/catalog.js >/dev/null
    ip=$(kubectl --context "$KCTX" -n traefik get svc traefik -o jsonpath='{.spec.clusterIP}')
    sed "s/TRAEFIK_CLUSTER_IP/$ip/" tests/load/job.yaml | $K apply -f - >/dev/null
    until [ -n "$($K get job k6 -o jsonpath='{.status.succeeded}{.status.failed}')" ]; do
      echo "$(date +%T) $($K get hpa catalog --no-headers)"
      sleep 10
    done
    $K logs job/k6 --tail=60
    [ "$($K get job k6 -o jsonpath='{.status.succeeded}')" = 1 ]
    ;;
  panne) # supprime un pod du catalogue pendant des requêtes continues
    tmp=$(mktemp -d)
    command -v cygpath >/dev/null && tmp=$(cygpath -m "$tmp")
    $K get secret collector-tls -o jsonpath='{.data.ca\.crt}' | base64 -d > "$tmp/ca.crt"
    kubectl --context "$KCTX" -n traefik port-forward svc/traefik 18443:443 >/dev/null &
    pf=$!
    trap 'kill $pf 2>/dev/null || true; rm -rf "$tmp"' EXIT
    sleep 3
    ok=0 ko=0
    for i in $(seq 1 100); do
      [ "$i" != 20 ] || $K delete "$($K get pod -l app=catalog -o name | head -1)" --wait=false
      if curl -sf --ssl-no-revoke --max-time 3 --cacert "$tmp/ca.crt" \
        --resolve collector.localhost:18443:127.0.0.1 https://collector.localhost:18443/api/categories >/dev/null; then
        ok=$((ok + 1))
      else
        ko=$((ko + 1))
      fi
      sleep 0.2
    done
    echo "requetes_reussies=$ok requetes_en_echec=$ko"
    $K get pods -l app=catalog
    [ "$ko" -eq 0 ]
    ;;
  mots-de-passe)
    echo "vendeur  $(secret keycloak DEMO_SELLER_PASSWORD)"
    echo "acheteur $(secret keycloak DEMO_BUYER_PASSWORD)"
    echo "admin    $(secret keycloak DEMO_ADMIN_PASSWORD)"
    ;;
  grafana)
    echo "http://localhost:3000  utilisateur admin, mot de passe : $(secret grafana GF_SECURITY_ADMIN_PASSWORD)"
    $K port-forward svc/grafana 3000:3000
    ;;
  *)
    echo "Usage : $0 <charge|panne|mots-de-passe|grafana>" >&2
    exit 2
    ;;
esac
