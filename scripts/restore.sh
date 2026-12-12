#!/bin/sh
set -eu
umask 077
: "${PGDATABASE:?Set PGDATABASE to a new empty database name and provide libpq connection settings}"
case "$PGDATABASE" in *[!a-zA-Z0-9_-]*) echo 'Use a database name, not a connection string.' >&2; exit 2 ;; esac
[ "$#" -eq 2 ] || { echo 'Usage: restore.sh BACKUP_DIRECTORY CONFIRM_DATABASE_NAME' >&2; exit 2; }
[ "$PGDATABASE" = "$2" ] || { echo 'Database name confirmation does not match.' >&2; exit 2; }
case "$PGDATABASE" in postgres|template0|template1) echo 'Refusing a system database.' >&2; exit 2 ;; esac
scripts=$(CDPATH='' cd "$(dirname "$0")" && pwd)
cd "$1"
[ -s SHA256SUMS ] && [ -s manifest.tsv ] && [ -s database.dump ] || { echo 'Incomplete backup.' >&2; exit 1; }

# Hash exactly the two expected files. Reject unexpected paths in the checksum list.
if command -v sha256sum >/dev/null; then
  expected=$(sha256sum database.dump manifest.tsv)
else
  expected=$(shasum -a 256 database.dump manifest.tsv)
fi
[ "$(cat SHA256SUMS)" = "$expected" ] || { echo 'Backup checksum mismatch.' >&2; exit 1; }
database=$(psql -X -w -qAt -v ON_ERROR_STOP=1 <<'SQL'
SELECT current_database()
WHERE NOT EXISTS (SELECT FROM pg_namespace WHERE nspname <> 'public'
    AND nspname <> 'information_schema' AND nspname NOT LIKE 'pg_%')
  AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace)
  AND NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace)
  AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace='public'::regnamespace);
SQL
)
[ "$database" = "$PGDATABASE" ] || { echo 'Restore requires a fresh empty database.' >&2; exit 1; }

pg_restore -w --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$PGDATABASE" database.dump
result=$(mktemp)
trap 'unlink "$result"' EXIT
sh "$scripts/backup.sh" --manifest > "$result"
cmp "$result" manifest.tsv || { echo 'Keep the restored database offline. Row verification failed.' >&2; exit 1; }
echo 'Restored and verified row counts and SHA-256 digests for all public tables.'
cat "$result"
