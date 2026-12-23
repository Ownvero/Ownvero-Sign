#!/bin/sh
# Use standard PostgreSQL connection settings. Never put a database password on the command line.
set -eu
umask 077
: "${PGDATABASE:?Set PGDATABASE to a database name and provide libpq connection settings}"
case "$PGDATABASE" in *[!a-zA-Z0-9_-]*) echo 'Use a database name, not a connection string.' >&2; exit 2 ;; esac
[ "$#" -eq 1 ] || { echo 'Usage: backup.sh NEW_DIRECTORY | --manifest' >&2; exit 2; }
case "$1" in
  --manifest) archive=false ;;
  -*) echo 'Use an absolute path or a directory name without a leading dash.' >&2; exit 2 ;;
  *) archive=true; mkdir -m 700 "$1"; cd "$1" ;;
esac

inventory() {
  # pg_dump imports the snapshot exported by this read-only transaction. Every row
  # in the manifest is from the same point in time even if someone signs during the dump.
  psql -X -w -qAt -F "$(printf '\t')" -v ON_ERROR_STOP=1 -v archive="$archive" <<'SQL'
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle = 'ISO, YMD';
SET LOCAL bytea_output = 'hex';
SELECT 'public.docs'::regclass AS docs, 'public.events'::regclass AS events,
       'public.decisions'::regclass AS decisions \gset
\if :archive
  SELECT pg_export_snapshot() AS snapshot \gset
  \setenv OWNVERO_SIGN_SNAPSHOT :snapshot
  \! pg_dump -w --format=custom --snapshot="$OWNVERO_SIGN_SNAPSHOT" --file=database.dump
  \if :SHELL_ERROR
    SELECT 1 / 0 AS backup_failed;
  \endif
\endif
SELECT format($stmt$
  SELECT %L, count(*), encode(sha256(convert_to(
    coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), ''), 'UTF8')), 'hex')
  FROM (
    SELECT encode(sha256(convert_to(to_jsonb(t)::text, 'UTF8')), 'hex') AS h
    FROM public.%I t
  ) hashed
$stmt$, tablename, tablename)
FROM pg_catalog.pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"
\gexec
COMMIT;
SQL
}

if [ "$archive" = false ]; then inventory; exit; fi
inventory > manifest.tsv
pg_restore --list database.dump > /dev/null
if command -v sha256sum >/dev/null; then
  sha256sum database.dump manifest.tsv > SHA256SUMS
else
  shasum -a 256 database.dump manifest.tsv > SHA256SUMS
fi
printf 'Backup complete. Preserve this directory privately and authenticate its checksums independently.\n'
cat manifest.tsv
