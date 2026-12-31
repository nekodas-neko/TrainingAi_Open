# Runbook: Database Backup & Restore

TrainingAI's only datastore is the Railway-hosted PostgreSQL instance
(`DATABASE_URL`).

## Automatic encrypted backups (the normal path)

`.github/workflows/db-backup.yml` takes a backup **before every release** (the Release workflow
calls it) and **every Monday at 02:17 Brisbane time**. Each run:

1. dumps production with `pg_dump`;
2. restores the dump into an empty Postgres on the runner, and fails if anything doesn't come back;
3. locks it with the `BACKUP_PASSPHRASE` secret (gpg, AES-256);
4. keeps the locked file as a workflow artifact for 90 days. Actions → the run → Artifacts.

The repository is public and anyone signed in to GitHub can download its artifacts, so only the
locked file is ever uploaded. The passphrase lives in two places: the `release` environment, so the
restore workflow can open backups unattended (owner, 13 Oct 2026: "I just need you to be able to
restore from backup if needed"), and the owner's password manager, as the copy that outlives
GitHub. That environment already holds the database's own address, so keeping the passphrase there
exposes nothing new.

The scripts are `scripts/db-backup-verified.sh`, `scripts/db-restore.sh` and their shared
`scripts/db-backup-lib.sh`. Run them locally against throwaway databases to test a change.

### One-off setup (owner)

1. In your password manager, generate a long random password (30+ characters) and save it as
   "TrainingAI backup passphrase".
2. In Railway → `prod_DB` → Variables, copy the value of `DATABASE_PUBLIC_URL`.
3. In GitHub → Settings → Environments → `release`, add two **secrets**:
   - `BACKUP_PASSPHRASE`, set to the password from step 1;
   - `BACKUP_DATABASE_URL`, set to the value from step 2.
4. Prove both work: run **Database backup**, then **Database restore** with `target` = `check`.

Until then, a release fails at its backup step. Run Release with `skip_backup` ticked to deploy
without one.

### Restoring (the owner, or someone with the owner's yes)

**Actions** → **Database restore** → **Run workflow** (`.github/workflows/db-restore.yml`), or
`gh api -X POST repos/<owner>/<repo>/actions/workflows/db-restore.yml/dispatches`:

- **`target: check`** (the default) opens a backup and restores it into a throwaway database on
  the runner, then reports tables, rows and the newest migration. It changes nothing, so it's safe
  any time; run it after setup and whenever there's doubt that backups work.
- **`target: production`** replaces the live database with the backup. Everything written since
  that backup is lost, including ring data the ring won't send again. So it is **confirm-first,
  every time, on the owner's say-so**, and needs `confirm` set to exactly `restore production`. It
  first checks the backup restores, writes the whole restore out as SQL, and backs up production as
  it is now (`trainingai-pre-restore-…`, kept on the run). Then it restores in one transaction: on
  any error, or if the job is cancelled, production is left as it was. It waits for the app's
  in-flight queries, and the app's requests wait while it runs. **Anything the app writes after the
  pre-restore backup and before the restore takes its locks is lost, and is in neither backup.**
  "Unchanged" is only said when a statement failed. If the connection is lost, or the job is
  cancelled or times out while replacing, the outcome is unknown. The log prints the object id of
  `schema_migrations` before it starts; run `select 'schema_migrations'::regclass::oid` on
  production. A **different** number means the restore landed, the **same** number means it did
  not. (The migrations listed can't tell: both sides match when none has run since the backup.)
- **Which version to run against the restored data.** Every start applies whatever migrations the
  running release has and the database doesn't record. So:
  - **The release, or its migration, is why you are restoring:** first **Release** with
    `rollback_to` set to the tag **before** it, and wait for that to finish. Then restore. Then run
    the same `rollback_to` again to restart it. The bad code never runs against the restored data.
    Restarting the current tag instead would apply the bad migration again. Don't release `main`
    again until it is fixed. Check [the owner manual](../owner-manual.md) for limits on how far
    back the server may go.
  - **Something else caused it** (a mistaken bulk change, say): restore, then `rollback_to` the
    current tag. Migrations newer than the backup re-run on that start.

  `rollback_to` redeploys that tag's commit, takes no backup and makes no tag (`release.yml`). When
  the tag is already live, its "production serves this commit" check passes at once, so confirm in
  Railway that a new deployment started.
- **To undo a production restore,** run it again with `backup` set to that run's
  `trainingai-pre-restore-…` name.
- `backup` blank means the newest backup (pre-restore copies excluded). Otherwise give the exact
  file name.

By hand, without GitHub: download the artifact, run
`gpg --decrypt -o backup.dump trainingai-….dump.gpg` with the passphrase, then `pg_restore` **18**
into a new Postgres **18** database (below). `pg_dump` 18 makes these backups, and older tools and
servers can't read them.

### What a production restore does to the database (#5233)

It **empties** the database and loads the backup into it, in one transaction: every schema,
extension, publication and large object goes, then `public` is made again as a new database has it.
So it works however far production has moved on since the backup (a newer table or view depending on
an old one used to stop it), and nothing newer is left behind. `schema_migrations` is the backup's,
so the next start applies the newer migrations again.

The SQL is written to a file and checked for its closing lines before production is touched, and the
file opens and commits its own transaction, so a file that stops early commits nothing.

It does not change what a dump of one database doesn't carry: roles, database settings (the
`claude_ro` owner id) and database grants. A dump does carry database-wide default privileges, so
the backup's are loaded, but ones added since are not reset: the restore prints a warning naming any
that are set. No migration sets any. The restore fails, and changes nothing, if the backup names a
role the server no longer has.

`scripts/__tests__/db-restore.test.ts` runs the whole path against a local server, including a
failure half way, SQL cut short and a job killed mid-restore. It is skipped, saying so, without a
local `DATABASE_URL`, gpg, or client tools of the server's major version; in CI, with a database, a
missing tool fails it instead. CI runs it on Postgres 18, as production does; local development is
on 16.

### Restore drill: every three months

Run `db-restore.yml` with `target: check` and `backup` blank. It opens the newest locked backup with
the real passphrase and restores it, which is the only proof that the backups and the secret still
work. It changes nothing. It does **not** run the step that replaces a live database; the restore
test in CI does. Record it here:

- **Last drill:** 1 January 2027, run 53053936297: the backup from 1.561.0 opened and restored in full
  (133 tables). **Next: by the end of March 2027.** Put it in a calendar; nothing reminds anyone.
- Before that: 13 Oct 2026, run 38483337809.

**The weekly backup can stop by itself.** GitHub switches off a public repository's scheduled
workflows after 60 days with no activity, and emails about it. Then: Actions → Database backup →
**Enable workflow**.

## Railway's built-in backups

**Not available on this plan** (checked 13 Oct 2026): Railway refuses manual backups and backup
schedules with "only available for Pro workspaces". The two backups on the volume were made
automatically when it was resized, in July and August 2026.

## Manual backup

```bash
# From a machine with pg_dump installed and network access to Railway,
# using the connection string from the Railway dashboard → Postgres → Connect:
DATABASE_URL='postgresql://...' ./scripts/db-backup.sh ./backups
```

This wraps `pg_dump --format=custom` with a datestamped filename
(`trainingai-backup-YYYY-MM-DD_HHMMSS.dump`). The custom format is required
for `pg_restore` (below) and supports selective table restore.

Equivalent manual command (if not using the wrapper script):

```bash
pg_dump --format=custom --file=trainingai-backup-$(date +%Y-%m-%d).dump "$DATABASE_URL"
```

**When to take one by hand:** before a bulk data operation that doesn't go
through a release. Releases and the weekly copy are covered by the automatic
backups above.

## Restore to the same instance

⚠️ Destructive — this overwrites existing data. Confirm you actually want to
replace the current database contents before running.

Use `db-restore.yml` (above), or the script it runs, `scripts/db-restore.sh`, whose header lists
what it needs: the locked backup, the passphrase and two empty scratch databases. Don't use
`pg_restore --clean` over a live database: it drops only what the backup lists, so it stops as soon
as something newer depends on one of those, and leaves newer tables behind.

## Restore to a new instance (disaster recovery walkthrough)

1. Provision a new Postgres instance (Railway dashboard → New → Database →
   PostgreSQL, or any Postgres **18** host), and use `pg_restore` 18.
2. Get its connection string (`NEW_DATABASE_URL`).
3. Restore the dump into it:
   ```bash
   pg_restore --format=custom --dbname="$NEW_DATABASE_URL" trainingai-backup-<date>.dump
   ```
   (No `--clean` needed against a fresh, empty database.)
4. Verify row counts against the source instance for a few key tables
   (`users`, `workout_sessions`, `body_metrics`) before cutting over.
5. Update the Railway app service's `DATABASE_URL` environment variable to
   point at the new instance, then redeploy.

## Admin DB snapshot — a different tool for a different job (Q-530)

`pnpm db:snapshot` (backed by `GET /api/admin/db-snapshot`) is **not** a replacement for the
`pg_dump`/`pg_restore` flow above — it exists for a consumer that cannot use that flow at all.

|  | `pg_dump` / `pg_restore` (above) | `pnpm db:snapshot` |
|---|---|---|
| Who it's for | anyone with network access to Railway | an agent sandbox — HTTPS (80/443) only, Railway's Postgres port is blocked by the network policy |
| Fidelity | full — schema, indexes, constraints, every column | data only, through the `claude_ro` view schema — no schema (migrations are the schema), 9 columns withheld |
| Scope | the whole database | one user's rows (whichever user `CLAUDE_RO_OWNER_USER_ID`/`ADMIN_EXPORT_USER_ID`/`WEBHOOK_USER_ID` resolves to) |
| Auth | Railway's own Postgres credentials | `ADMIN_SNAPSHOT_SECRET` (separate from `ADMIN_EXPORT_SECRET`) + `requireAdmin` |
| Use it for | real backup/restore, disaster recovery | rehearsing a migration against prod-shaped rows, `pnpm dev` against realistic data |

If you have `pg_dump` and network access, it is strictly better than the snapshot endpoint for
every purpose above — lower fidelity, more code, another secret to manage. Reach for it. The
snapshot endpoint exists only because the sandbox that runs Lane A/B implementation sessions has no
other way to reach production data at all.

**Restoring a snapshot into the local dev DB:**

```bash
SNAPSHOT_URL='https://<railway-app>/api/admin/db-snapshot?bulk=0' \
ADMIN_SNAPSHOT_SECRET=<the secret> \
pnpm db:snapshot
```

- `bulk=0` (or omitted) excludes the four large tables (`oura_raw_samples`, `oura_heartrate`,
  `rr_intervals`, `error_events`) — the default, and "a few megabytes" covering every shaped
  domain (plan §1). `bulk=all` includes them whole; `bulk=<days>` includes a trailing window.
- **Refuses to run against anything but the local dev DB** (loopback/socket host, port 5433) —
  hard guard, checked before any fetch. This command `TRUNCATE`s tables.
- `push_subscriptions` cannot round-trip (its three withheld columns are `NOT NULL`) and is
  skipped, reported in the output. The owner's `users.password_hash` (withheld, nullable) is
  stamped with the same bcrypt hash `scripts/local-db/seed.sql` uses, so `pnpm dev` logs in
  immediately with the standard local dev password.
- Prints loaded row counts against the snapshot's own manifest and fails loudly on any mismatch.

## Verifying a dump without restoring

To sanity-check a dump file's contents without touching any live database:

```bash
pg_restore --list trainingai-backup-<date>.dump | head -50
```

This prints the table of contents (schemas, tables, and row-count-bearing
objects) without executing anything.
