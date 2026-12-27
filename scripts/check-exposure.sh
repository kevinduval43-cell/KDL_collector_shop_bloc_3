#!/usr/bin/env bash
# Vérifie, de l'extérieur, que seuls les chemins prévus sont publiés par Traefik.
# Usage : scripts/check-exposure.sh [URL]   (défaut : https://collector.localhost:8443)
set -euo pipefail
base=${1:-https://collector.localhost:8443}
fail=0

check() { # code attendu, chemin
  local code
  code=$(curl -sk --path-as-is --max-time 10 --resolve collector.localhost:8443:127.0.0.1 \
    -o /dev/null -w '%{http_code}' "$base$2")
  if [ "$code" = "$1" ]; then
    echo "ok      $code $2"
  else
    echo "ECHEC   $code (attendu $1) $2"
    fail=1
  fi
}

# Publié : ce dont la connexion a besoin.
check 200 /auth/realms/collector/.well-known/openid-configuration
# Refusé : console d'administration, realm master, variantes de casse et d'encodage.
for path in /auth /auth/ /auth/admin/ /auth/admin/master/console/ /auth/admin/realms \
  /auth/realms/master /auth/realms/master/.well-known/openid-configuration \
  /AUTH/admin/master/console/ /Auth/realms/master /auth/ADMIN/master/console/ \
  /auth/%61dmin/master/console/ /%61uth/admin/master/console/ \
  /auth/resources/../admin/master/console/ /auth/realms/collector/../master \
  /auth/realms/collector/%2e%2e/master /auth/metrics /auth/health \
  /metrics /health/ready /api/metrics /api/health/live; do
  check 403 "$path"
done
exit "$fail"
