#!/bin/sh
# Dumps the LOCAL SAMPLE database, restores it into a throwaway database in the same
# container, compares row counts, then drops the throwaway database.
set -e
export MSYS_NO_PATHCONV=1
grep -q '^ECP_ENVIRONMENT=sample' server/.env || { echo "Not a sample environment."; exit 1; }
c=ecp-phase22-db
q() { docker exec "$c" psql -U postgres -d "$1" -Atc "$2"; }
counts="select string_agg(t || '=' || (xpath('/row/c/text()', query_to_xml('select count(*) c from ecp.' || quote_ident(t), false, true, '')))[1]::text, ',' order by t) from (select tablename t from pg_tables where schemaname='ecp') s"
docker exec "$c" pg_dump -U postgres -d postgres -n ecp -Fc -f /tmp/ecp.dump
q postgres "drop database if exists ecp_restore_check" >/dev/null
q postgres "create database ecp_restore_check template template0" >/dev/null
q ecp_restore_check "create extension postgis; create extension btree_gist; create extension pgcrypto" >/dev/null
docker exec "$c" pg_restore -U postgres -d ecp_restore_check --no-owner --exit-on-error /tmp/ecp.dump
a=$(q postgres "$counts"); b=$(q ecp_restore_check "$counts")
q postgres "drop database ecp_restore_check" >/dev/null
docker exec "$c" rm /tmp/ecp.dump
if [ "$a" = "$b" ]; then echo "PASS restore matches: $a"; else echo "FAIL"; echo "$a"; echo "$b"; exit 1; fi
