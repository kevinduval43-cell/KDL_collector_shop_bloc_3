#!/bin/sh
# Une base et un utilisateur distincts par service ; mots de passe fournis par le Secret.
# Fichier "sourcé" par le point d'entrée : pas de "set -u", qui le ferait échouer.
set -e
create() {
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v name="$1" -v pass="$2" <<'SQL'
CREATE ROLE :"name" LOGIN PASSWORD :'pass';
CREATE DATABASE :"name" OWNER :"name";
REVOKE ALL ON DATABASE :"name" FROM PUBLIC;
SQL
}
create catalog "$CATALOG_DB_PASSWORD"
create control "$CONTROL_DB_PASSWORD"
create keycloak "$KEYCLOAK_DB_PASSWORD"
