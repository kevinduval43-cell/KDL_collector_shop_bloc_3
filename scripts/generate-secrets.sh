#!/usr/bin/env bash
# Génère des secrets aléatoires directement dans le cluster : rien n'est écrit sur disque.
# Les secrets existants sont conservés (les bases sont initialisées avec eux).
set -euo pipefail
export MSYS_NO_PATHCONV=1
KCTX=${KCTX:-$(kubectl config current-context)}
K="kubectl --context $KCTX -n collector"
rand() { openssl rand -hex 18; }

$K get namespace collector >/dev/null 2>&1 || kubectl --context "$KCTX" create namespace collector
if $K get secret postgres >/dev/null 2>&1; then
  echo "Secrets déjà présents, conservés."
  exit 0
fi

pg_catalog=$(rand) pg_control=$(rand) pg_keycloak=$(rand) rabbit=$(rand)
create() { local name=$1; shift; $K delete secret "$name" --ignore-not-found >/dev/null; $K create secret generic "$name" "$@" >/dev/null; }

create rabbitmq --from-literal=RABBITMQ_DEFAULT_PASS="$rabbit"
for svc in catalog control; do
  var=pg_$svc
  create "$svc" \
    --from-literal=DATABASE_URL="postgres://$svc:${!var}@postgres:5432/$svc" \
    --from-literal=RABBITMQ_URL="amqp://collector:$rabbit@rabbitmq:5672"
done
create keycloak \
  --from-literal=KC_DB_PASSWORD="$pg_keycloak" \
  --from-literal=KC_BOOTSTRAP_ADMIN_USERNAME=kcadmin \
  --from-literal=KC_BOOTSTRAP_ADMIN_PASSWORD="$(rand)" \
  --from-literal=DEMO_SELLER_PASSWORD="$(rand)" \
  --from-literal=DEMO_BUYER_PASSWORD="$(rand)" \
  --from-literal=DEMO_ADMIN_PASSWORD="$(rand)"
create grafana --from-literal=GF_SECURITY_ADMIN_PASSWORD="$(rand)"
# Créé en dernier : sa présence indique que tous les secrets existent.
create postgres \
  --from-literal=POSTGRES_PASSWORD="$(rand)" \
  --from-literal=CATALOG_DB_PASSWORD="$pg_catalog" \
  --from-literal=CONTROL_DB_PASSWORD="$pg_control" \
  --from-literal=KEYCLOAK_DB_PASSWORD="$pg_keycloak"
echo "Secrets générés dans le namespace collector."
