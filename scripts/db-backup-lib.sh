# Shared by scripts/db-backup-verified.sh and scripts/db-restore.sh. Source it; don't run it.
#
# Expects PG_RESTORE, PSQL and WORK (a private temp directory) to be set by the caller.
# Backups are locked with one passphrase (the `BACKUP_PASSPHRASE` secret, also kept in the owner's
# password manager), so the restore workflow can open them without anyone at a keyboard (owner,
# 13 Oct 2026: "I just need you to be able to restore from backup if needed").

USER_TABLES_SQL="select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')"

# Every write in these scripts that is not production lands in a database this has checked is empty,
# which is what stops a mis-set scratch URL from restoring on top of production.
require_empty_db() {
  local url="$1" name="$2"
  if [ "$("$PSQL" "$url" -XAtc "$USER_TABLES_SQL")" != "0" ]; then
    echo "::error::$name already has tables. Refusing to restore into it."
    return 1
  fi
}

require_passphrase() {
  if [ "${#PASSPHRASE}" -lt 20 ]; then
    echo "::error::BACKUP_PASSPHRASE must be at least 20 characters. Generate a long one in a password manager."
    return 1
  fi
  ( umask 077; printf '%s' "$PASSPHRASE" > "$WORK/passphrase" )
  export GNUPGHOME="$WORK/gnupg"
  [ -d "$GNUPGHOME" ] || mkdir -m 700 "$GNUPGHOME"
}

lock_file() {
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$WORK/passphrase" \
    --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 \
    --compress-algo none --output "$2" "$1"
}

# Fails on a wrong passphrase and on a file that was altered or cut short.
unlock_file() {
  if ! gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$WORK/passphrase" \
      --output "$2" --decrypt "$1" 2> "$WORK/gpg.log"; then
    echo "::error::The backup could not be opened: a wrong BACKUP_PASSPHRASE, or a damaged file."
    tail -3 "$WORK/gpg.log"
    return 1
  fi
}

# Restore a plaintext dump into an empty database and check it all came back. Owners and grants are
# left out because a scratch server has none of production's roles; whether the data returns is the
# question. Sets CHECK_TABLES, CHECK_ROWS and CHECK_MIGRATIONS.
restore_and_check() {
  local dump="$1" scratch="$2" expected_migrations="${3:-}"
  local dump_tables
  require_empty_db "$scratch" "The scratch database" || return 1
  # A table appears twice in the list, as `TABLE` (its definition) and `TABLE DATA` (its rows), and a
  # partition a third time, as `TABLE ATTACH`.
  dump_tables="$("$PG_RESTORE" --list "$dump" | awk '$4 == "TABLE" && $5 != "DATA" && $5 != "ATTACH"' | wc -l)"
  if ! "$PG_RESTORE" --no-owner --no-privileges --exit-on-error --dbname="$scratch" "$dump" \
      2> "$WORK/restore.log"; then
    echo "::error::The dump did not restore into an empty database, so it is not a usable backup."
    tail -20 "$WORK/restore.log"
    return 1
  fi
  CHECK_TABLES="$("$PSQL" "$scratch" -XAtc "$USER_TABLES_SQL")"
  CHECK_MIGRATIONS="$("$PSQL" "$scratch" -XAtc 'select count(*) from schema_migrations')"
  CHECK_ROWS="$("$PSQL" "$scratch" -XAtc "
    select coalesce(sum((xpath('/row/n/text()',
             query_to_xml(format('select count(*) as n from only %I.%I', schemaname, tablename), false, true, '')
           ))[1]::text::bigint), 0)
    from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")"

  local problems=()
  [ "$dump_tables" -gt 0 ] || problems+=("the dump lists no tables")
  [ "$CHECK_TABLES" = "$dump_tables" ] || problems+=("the dump lists $dump_tables tables but $CHECK_TABLES came back")
  if [ -n "$expected_migrations" ] && [ "$CHECK_MIGRATIONS" != "$expected_migrations" ]; then
    problems+=("schema_migrations has $expected_migrations rows at the source but $CHECK_MIGRATIONS came back")
  fi
  [ "$CHECK_ROWS" -gt 0 ] || problems+=("no rows came back")
  if [ "${#problems[@]}" -gt 0 ]; then
    for p in "${problems[@]}"; do echo "::error::Restore check failed: $p."; done
    return 1
  fi
}

# Empties the database it runs in, back to what `createdb` gives, so that nothing newer than the
# backup is left behind. `pg_restore --clean` can't do this: it drops only what the backup lists,
# and Postgres refuses once a newer table or view depends on one of those (#5233).
# Not touched, because a dump of one database does not carry them either: roles, database settings
# (`claude_ro`'s owner id) and database grants. Database-wide default privileges are different: the
# dump does carry the backup's, but newer ones are not reset here. db-restore.sh names them.
EMPTY_DATABASE_SQL="$(cat <<'SQL'
-- As the dump sets them a few lines further down: waiting for the app is fine, giving up is not.
SET statement_timeout = 0;
SET lock_timeout = 0;
DO $empty$
DECLARE r record;
BEGIN
  FOR r IN SELECT extname AS n FROM pg_catalog.pg_extension WHERE extname <> 'plpgsql' LOOP
    EXECUTE pg_catalog.format('DROP EXTENSION IF EXISTS %I CASCADE', r.n);
  END LOOP;
  FOR r IN SELECT evtname AS n FROM pg_catalog.pg_event_trigger LOOP
    EXECUTE pg_catalog.format('DROP EVENT TRIGGER %I', r.n);
  END LOOP;
  FOR r IN SELECT pubname AS n FROM pg_catalog.pg_publication LOOP
    EXECUTE pg_catalog.format('DROP PUBLICATION %I', r.n);
  END LOOP;
  FOR r IN SELECT fdwname AS n FROM pg_catalog.pg_foreign_data_wrapper LOOP
    EXECUTE pg_catalog.format('DROP FOREIGN DATA WRAPPER %I CASCADE', r.n);
  END LOOP;
  PERFORM pg_catalog.lo_unlink(oid) FROM pg_catalog.pg_largeobject_metadata;
  FOR r IN SELECT nspname AS n FROM pg_catalog.pg_namespace
           WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP
    EXECUTE pg_catalog.format('DROP SCHEMA IF EXISTS %I CASCADE', r.n);
  END LOOP;
END
$empty$;
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
COMMENT ON SCHEMA public IS 'standard public schema';
GRANT USAGE ON SCHEMA public TO PUBLIC;
SQL
)"

# Write one SQL file that replaces a database with the dump: BEGIN, empty it, load the dump with its
# owners and grants, COMMIT. Nothing is touched here. It fails unless the whole dump was written.
write_replacement_sql() {
  local dump="$1" out="$2"
  # --single-transaction makes pg_restore write the one BEGIN and COMMIT itself (and none of its own
  # around large objects, which would commit the emptying early).
  if ! "$PG_RESTORE" --single-transaction --file="$WORK/dump.sql" "$dump" 2> "$WORK/render.log"; then
    echo "::error::The backup could not be written out as SQL. Production has not been touched."
    tail -20 "$WORK/render.log"
    return 1
  fi
  # pg_restore's closing lines. A file that stops early lacks them.
  if ! tail -n 12 "$WORK/dump.sql" | grep -qx -- '-- PostgreSQL database dump complete' ||
     ! tail -n 12 "$WORK/dump.sql" | grep -qx 'COMMIT;'; then
    echo "::error::The restore SQL is cut short. Production has not been touched."
    return 1
  fi
  # The emptying goes straight after the first BEGIN, which comes before any of the dump's content.
  EMPTY_DATABASE_SQL="$EMPTY_DATABASE_SQL" awk '
    { print }
    !done && $0 == "BEGIN;" { print ENVIRON["EMPTY_DATABASE_SQL"]; done = 1 }
    END { if (!done) exit 1 }
  ' "$WORK/dump.sql" > "$out" || {
    echo "::error::The restore SQL opens no transaction. Production has not been touched."
    return 1
  }
}
