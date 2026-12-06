#!/bin/bash
# Lance les tests de la base sur un Postgres local : ./tests/run.sh "host=... port=... user=postgres"
set -e
set -o pipefail
CONN="${1:-}"
cd "$(dirname "$0")"
psql "$CONN dbname=postgres" -qAt -c "drop database if exists lavraisap_test" -c "create database lavraisap_test"
psql "$CONN dbname=lavraisap_test" -v ON_ERROR_STOP=1 -q -f supabase_stub.sql $(printf -- "-f %s " ../migrations/*.sql) -f rls_test.sql 2>&1 | grep -v -e "^$" -e "already been granted" | sed "s/^psql:[^ ]* NOTICE:  //"
