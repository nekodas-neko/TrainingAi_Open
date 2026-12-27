#!/usr/bin/env bash
# Open a backup made by scripts/db-backup-verified.sh and restore it. Run by
# .github/workflows/db-restore.yml; the runbook is docs/runbooks/db-backup-restore.md.
#
#   BACKUP_FILE      the locked backup (trainingai-….dump.gpg)
#   PASSPHRASE       the BACKUP_PASSPHRASE secret
#   TARGET           "check" or "production"
#   SCRATCH_URL      an EMPTY throwaway database. `check` restores into it; `production` uses it
#                    to check the backup first
#   PRE_SCRATCH_URL  production only: a second empty database, for the pre-restore backup's check
#   DATABASE_URL     production only: the live database, backed up first and then replaced
#   CONFIRM          production only: must be exactly "restore production"
#   OUT_DIR          production only: where the pre-restore backup is written
#   PG_BIN           optional: the directory holding the client tools of the server's major version
#
# `check` touches nothing but the scratch database. `production` replaces the live data with the
# backup's: everything written since that backup was taken is lost, including ring data the ring
# will not send again. That makes it confirm-first, every time, on the owner's say-so (CLAUDE.md),
# and it is why production is backed up again just before it is overwritten.
set -euo pipefail
: "${BACKUP_FILE:?}" "${PASSPHRASE:?}" "${TARGET:?}" "${SCRATCH_URL:?}"

tool() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
PG_RESTORE="$(tool pg_restore)"; PSQL="$(tool psql)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
# shellcheck source=scripts/db-backup-lib.sh
. "$(dirname "$0")/db-backup-lib.sh"

summary() {
  echo "$1"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >> "$GITHUB_STEP_SUMMARY"; fi
}

case "$TARGET" in
  check) ;;
  production)
    : "${DATABASE_URL:?}" "${PRE_SCRATCH_URL:?}" "${OUT_DIR:?}"
    if [ "${CONFIRM:-}" != "restore production" ]; then
      echo "::error::Replacing production needs confirm set to exactly: restore production"
      exit 1
    fi
    for url in "$SCRATCH_URL" "$PRE_SCRATCH_URL"; do
      if [ "$url" = "$DATABASE_URL" ]; then
        echo "::error::A scratch database is the live one. Refusing."
        exit 1
      fi
    done
    ;;
  *) echo "::error::TARGET must be check or production, not '$TARGET'."; exit 1 ;;
esac

require_passphrase
NAME="$(basename "$BACKUP_FILE")"
unlock_file "$BACKUP_FILE" "$WORK/backup.dump"

echo "Restoring $NAME into the scratch database…"
restore_and_check "$WORK/backup.dump" "$SCRATCH_URL"
AS_OF="$("$PSQL" "$SCRATCH_URL" -XAtc "select coalesce(max(applied_at)::text, 'unknown') from schema_migrations")"
summary "Check: \`$NAME\` opens and restores: $CHECK_TABLES tables, $CHECK_ROWS rows, $CHECK_MIGRATIONS migrations (newest applied $AS_OF)."
[ "$TARGET" = production ] || exit 0

echo "Writing the whole restore out as SQL…"
write_replacement_sql "$WORK/backup.dump" "$WORK/replace.sql"

echo "Backing up production as it is now, so this restore can be undone…"
DATABASE_URL="$DATABASE_URL" SCRATCH_URL="$PRE_SCRATCH_URL" PASSPHRASE="$PASSPHRASE" \
  OUT_DIR="$OUT_DIR" LABEL=pre-restore GITHUB_OUTPUT='' GITHUB_STEP_SUMMARY='' \
  "$(dirname "$0")/db-backup-verified.sh"

# The restore makes schema_migrations again, so its object id tells afterwards whether it landed,
# even when both sides record the same migrations.
BEFORE_OID="$("$PSQL" "$DATABASE_URL" -XAtc "select coalesce(to_regclass('public.schema_migrations')::oid::text, 'none')")"
echo "schema_migrations is object $BEFORE_OID on production before the restore."

echo "Replacing production with $NAME…"
# One transaction, opened and committed inside the file: if any statement fails, or the job is
# cancelled or times out, production is left exactly as it was. (Not psql's --single-transaction,
# which commits whatever it has read when the input ends early.) It waits for the app's in-flight
# queries, and the app's requests wait for it. (A lock_timeout can't shorten that wait: every dump
# opens with `SET lock_timeout = 0`.)
status=0
"$PSQL" -X -q -v ON_ERROR_STOP=1 -f "$WORK/replace.sql" "$DATABASE_URL" \
  > /dev/null 2> "$WORK/prod-restore.log" || status=$?
# 3 is a statement failing under ON_ERROR_STOP, so COMMIT was never reached. Anything else (2 is a
# lost connection) can happen after the server has been sent the COMMIT.
if [ "$status" = 3 ]; then
  echo "::error::The restore into production failed and was rolled back; production is unchanged."
  tail -20 "$WORK/prod-restore.log"
  exit 1
elif [ "$status" != 0 ]; then
  summary "::error::The restore stopped with psql exit code $status, so whether production was replaced is UNKNOWN. On production run \`select 'schema_migrations'::regclass::oid\`: a number other than $BEFORE_OID means the restore landed, $BEFORE_OID means it did not."
  tail -20 "$WORK/prod-restore.log"
  exit 1
fi
if ! LIVE_MIGRATIONS="$("$PSQL" "$DATABASE_URL" -XAtc 'select count(*) from schema_migrations')"; then
  summary "::warning::Production WAS replaced with \`$NAME\`. Only the count afterwards failed; the backup has $CHECK_MIGRATIONS migrations (newest applied $AS_OF)."
  LIVE_MIGRATIONS=""
elif [ "$LIVE_MIGRATIONS" != "$CHECK_MIGRATIONS" ]; then
  summary "::error::Production WAS replaced with \`$NAME\`, but it records $LIVE_MIGRATIONS migrations where the backup has $CHECK_MIGRATIONS. An app start since the restore would add some; check before going on. The pre-restore backup is on this run."
  exit 1
fi
# The backup's own database-wide default privileges are loaded; ones added since it are still there.
if ! DEFAULTS="$("$PSQL" "$DATABASE_URL" -XAtc "select pg_catalog.pg_get_userbyid(defaclrole) || ' on ' || defaclobjtype::text || ': ' || defaclacl::text from pg_catalog.pg_default_acl where defaclnamespace = 0 order by 1")"; then
  echo "::warning::Could not read pg_default_acl; check for database-wide default privileges by hand."
elif [ -n "$DEFAULTS" ]; then
  echo "::warning::Database-wide default privileges are set on production. The restore does not reset them, so compare them with what you expect:"
  echo "$DEFAULTS"
fi
summary "Production now holds \`$NAME\` (${LIVE_MIGRATIONS:-uncounted} migrations recorded). The backup taken just before is the \`trainingai-pre-restore-…\` artifact on this run. Restart the app next with Release and rollback_to: the tag BEFORE the release if it or its migration is why you restored, else the current tag (see the runbook)."
