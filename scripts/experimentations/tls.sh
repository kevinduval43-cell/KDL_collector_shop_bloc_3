#!/usr/bin/env bash
# Expérimentation B : émission, vérification HTTPS, ré-émission et renouvellement.
# Prérequis : scripts/install-infra.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
CTX=${KCTX:-collector}
K="kubectl --context $CTX -n exp-tls"
OUT=docs/experimentations/b-tls.txt
TMP=$(mktemp -d)
# Git Bash : chemin au format Windows, car MSYS_NO_PATHCONV désactive la conversion.
command -v cygpath >/dev/null && TMP=$(cygpath -m "$TMP")
kubectl --context "$CTX" create namespace exp-tls
PF=
trap 'kill $PF 2>/dev/null || true; kubectl --context "$CTX" delete namespace exp-tls --wait=false; rm -rf "$TMP"' EXIT
now() { date +%s%3N; }
log() { echo "$*" | tee -a "$OUT"; }
serial() { $K get secret web-tls -o jsonpath='{.data.tls\.crt}' | base64 -d | openssl x509 -noout -serial; }
: > "$OUT"

t0=$(now)
$K apply -f deploy/experimentations/tls.yaml >/dev/null
$K wait --for=condition=Ready certificate/web --timeout=120s >/dev/null
log "emission_initiale_ms=$(($(now) - t0)) $(serial)"
$K rollout status deployment/whoami --timeout=120s >/dev/null

$K get secret web-tls -o jsonpath='{.data.ca\.crt}' | base64 -d > "$TMP/ca.crt"
kubectl --context "$CTX" -n traefik port-forward svc/traefik 18443:443 18080:80 >/dev/null 2>&1 &
PF=$!
sleep 3

probe() { # étiquette, options openssl
  local label=$1; shift
  local res
  res=$(echo | openssl s_client -connect 127.0.0.1:18443 -servername exp.localhost "$@" 2>&1 || true)
  log "$label: $(echo "$res" | grep -m1 -E 'Verify return code' | sed 's/^ *//') $(echo "$res" | grep -m1 -oE '(Protocol *:|New,) .*' )"
}
probe "openssl_avec_CA" -CAfile "$TMP/ca.crt" -verify_hostname exp.localhost
probe "openssl_sans_CA" -verify_hostname exp.localhost
probe "openssl_tls1.1" -CAfile "$TMP/ca.crt" -tls1_1
log "http_vers_https: $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Host: exp.localhost' http://127.0.0.1:18080/)"
log "https_avec_CA_http_code=$(curl -s --ssl-no-revoke --cacert "$TMP/ca.crt" --resolve exp.localhost:18443:127.0.0.1 -o /dev/null -w '%{http_code}' https://exp.localhost:18443/ 2>&1)"

# Ré-émission après suppression du secret
before=$(serial)
t0=$(now)
$K delete secret web-tls >/dev/null
until $K get secret web-tls >/dev/null 2>&1; do sleep 0.2; done
$K wait --for=condition=Ready certificate/web --timeout=120s >/dev/null
log "reemission_apres_suppression_ms=$(($(now) - t0)) avant=$before apres=$(serial)"

# Renouvellement automatique (attendu environ 2 minutes après l'émission)
before=$(serial)
log "renewalTime=$($K get certificate web -o jsonpath='{.status.renewalTime}') notBefore=$($K get certificate web -o jsonpath='{.status.notBefore}')"
t0=$(date +%s)
until [ "$(serial)" != "$before" ]; do
  sleep 5
  [ $(($(date +%s) - t0)) -lt 240 ] || { log "renouvellement_automatique=absent_apres_240s"; exit 1; }
done
log "renouvellement_automatique_observe_apres_s=$(($(date +%s) - t0)) avant=$before apres=$(serial)"
$K get secret web-tls -o jsonpath='{.data.ca\.crt}' | base64 -d > "$TMP/ca.crt"
sleep 3
probe "openssl_apres_renouvellement" -CAfile "$TMP/ca.crt" -verify_hostname exp.localhost
$K get events --field-selector involvedObject.name=web --no-headers 2>/dev/null | awk '{print "evenement: "$0}' | head -12 >> "$OUT"
