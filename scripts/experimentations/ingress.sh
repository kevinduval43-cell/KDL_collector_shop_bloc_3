#!/usr/bin/env bash
# Expérimentation D : Traefik contre ingress-nginx, même backend, même charge k6 (HTTPS).
# Prérequis : scripts/install-infra.sh. ingress-nginx est désinstallé à la fin.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
CTX=${KCTX:-collector}
K="kubectl --context $CTX -n exp-ingress"
H="helm --kube-context $CTX"
OUT=docs/experimentations/d-ingress.txt
kubectl --context "$CTX" create namespace exp-ingress
trap '$H uninstall ingress-nginx -n exp-nginx >/dev/null 2>&1 || true; kubectl --context "$CTX" delete ingressclass nginx --ignore-not-found; kubectl --context "$CTX" delete namespace exp-ingress exp-nginx --wait=false --ignore-not-found' EXIT
: > "$OUT"
log() { echo "$*" | tee -a "$OUT"; }

t0=$(date +%s)
$H upgrade --install ingress-nginx ingress-nginx --repo https://kubernetes.github.io/ingress-nginx \
  --version 4.15.1 -n exp-nginx --create-namespace --set controller.service.type=ClusterIP \
  --set controller.resources.requests.cpu=100m --set controller.resources.requests.memory=96Mi \
  --wait --timeout 5m >/dev/null
log "ingress-nginx chart=4.15.1 installation_s=$(($(date +%s) - t0))"
$K apply -f deploy/experimentations/ingress-compare.yaml >/dev/null
$K rollout status deployment/whoami --timeout=120s >/dev/null
sleep 5

load() { # nom cible
  $K delete pod k6 --ignore-not-found >/dev/null
  $K delete configmap script-$1 --ignore-not-found >/dev/null
  $K create configmap script-$1 --from-literal=t.js="
import http from 'k6/http';
export const options = { insecureSkipTLSVerify: true, hosts: { 'cmp.localhost': __ENV.IP },
  scenarios: { c: { executor: 'constant-arrival-rate', rate: 500, timeUnit: '1s', duration: '40s', preAllocatedVUs: 50 } },
  summaryTrendStats: ['med','p(95)','p(99)','max'] };
export default function () { http.get('https://cmp.localhost/'); }" >/dev/null
  local ip
  ip=$(kubectl --context "$CTX" get svc -n "$2" "$3" -o jsonpath='{.spec.clusterIP}')
  $K apply -f - >/dev/null <<YAML
apiVersion: v1
kind: Pod
metadata: { name: k6 }
spec:
  restartPolicy: Never
  containers:
    - name: k6
      image: grafana/k6:2.4.0
      args: [run, --quiet, -e, "IP=$ip", /s/t.js]
      volumeMounts: [{ name: s, mountPath: /s }]
  volumes: [{ name: s, configMap: { name: script-$1 } }]
YAML
  sleep 30
  log "$1 ressources_en_charge (cpu, memoire): $(kubectl --context "$CTX" top pod -n "$2" --no-headers | awk '{print $2, $3}' | head -1)"
  $K wait --for=jsonpath='{.status.phase}'=Succeeded pod/k6 --timeout=120s >/dev/null || true
  $K logs k6 | grep -E 'http_req_duration|http_reqs|http_req_failed|dropped' | sed "s/^ */$1 /" | tee -a "$OUT"
}
for i in 1 2; do
  load traefik traefik traefik
  load ingress-nginx exp-nginx ingress-nginx-controller
done
# Tailles lues dans l'état du nœud (même source pour les deux images).
kubectl --context "$CTX" get node "$CTX" -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const i of JSON.parse(s).status.images){const n=i.names[i.names.length-1];if(/ingress-nginx\/controller|(^|\/)traefik[:@]/.test(n))console.log("image "+n.split("@")[0]+" "+(i.sizeBytes/1e6).toFixed(0)+" MB")}})' | tee -a "$OUT"
