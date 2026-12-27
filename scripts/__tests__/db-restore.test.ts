// #5233 — scripts/db-restore.sh, run for real: a backup made by scripts/db-backup-verified.sh put
// over a database that has since gained things the backup doesn't hold.
//
// Runs only where there is a local server (DATABASE_URL on this machine), gpg, and Postgres client
// tools of its major version. With a DATABASE_URL in CI, a missing one fails instead of skipping.
// It makes and drops its own databases and roles, all named dbr_*.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const SCRIPTS = path.resolve(__dirname, '..')
const PASSPHRASE = 'a-made-up-passphrase-for-tests'
const SERVER = process.env.DATABASE_URL ?? ''

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: 'utf8' })

/**
 * The client tools must be the server's major version, as the workflows pin them: a newer pg_dump
 * writes settings an older server refuses, and an older one will not dump a newer server. A machine
 * can carry several, with a different one on PATH (CI's runner does).
 */
let PG_BIN = ''
const tool = (name: string) => (PG_BIN ? path.join(PG_BIN, name) : name)

/** Why this machine cannot run the restore for real, or null when it can. Sets PG_BIN. */
function missing(): string | null {
  if (!SERVER) return 'DATABASE_URL is not set'
  if (!['localhost', '127.0.0.1', '::1'].includes(new URL(SERVER).hostname)) return 'DATABASE_URL is not this machine'
  if (run('gpg', ['--version']).status !== 0) return 'gpg is not installed'
  const server = run('psql', [SERVER, '-XAtc', 'show server_version_num'])
  if (server.status !== 0) return 'psql is not installed, or the server does not answer'
  const serverMajor = Math.floor(Number(server.stdout.trim()) / 10000)
  const installed = `/usr/lib/postgresql/${serverMajor}/bin`
  if (existsSync(path.join(installed, 'pg_dump'))) PG_BIN = installed
  for (const name of ['pg_dump', 'pg_restore', 'psql']) {
    const major = Number(/\) (\d+)/.exec(run(tool(name), ['--version']).stdout ?? '')?.[1] ?? 0)
    if (major !== serverMajor) return `${name} ${major || '(absent)'} does not match the server (${serverMajor})`
  }
  return null
}

const reason = missing()
if (reason) console.warn(`[db-restore.test] SKIPPED, the restore was not tested: ${reason}.`)

const TAG = `${process.pid}`
const db = {
  live: `dbr_live_${TAG}`,
  ref: `dbr_ref_${TAG}`,
  scratch: `dbr_scratch_${TAG}`,
  pre: `dbr_pre_${TAG}`,
}
const READER = `dbr_reader_${TAG}`
const OWNER = `dbr_owner_${TAG}`

function url(name: string): string {
  const u = new URL(SERVER)
  u.pathname = `/${name}`
  return u.toString()
}

function sql(target: string, text: string): string {
  return execFileSync(tool('psql'), [target, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-c', text], {
    encoding: 'utf8',
  }).trim()
}

function recreate(name: string): void {
  sql(SERVER, `drop database if exists ${name} with (force)`)
  sql(SERVER, `create database ${name}`)
}

/** Everything a dump carries (tables, rows, constraints, sequences, owners, grants), plus `public`. */
function picture(name: string): string {
  const dump = execFileSync(tool('pg_dump'), [url(name)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(l => !/^(\\(un)?restrict |-- Dumped )/.test(l))
    .join('\n')
  const schemas = sql(
    url(name),
    `select nspname, pg_get_userbyid(nspowner), coalesce(nspacl::text, ''), obj_description(oid, 'pg_namespace')
       from pg_namespace where nspname !~ '^pg_' order by 1`,
  )
  const lobs = sql(url(name), 'select count(*) from pg_largeobject_metadata')
  return `${dump}\n${schemas}\nlarge objects: ${lobs}`
}

/** What the backup is taken from: the shape production has, in miniature. */
const OLD_SCHEMA = `
  create extension pgcrypto;
  create table schema_migrations (filename text primary key, applied_at timestamptz not null default now());
  insert into schema_migrations (filename) values ('001_first.sql'), ('002_second.sql');
  create table users (id serial primary key, email text not null unique);
  insert into users (email) select 'person' || g || '@example.com' from generate_series(1, 3000) g;
  create table workouts (id serial primary key, user_id int not null references users on delete cascade, note text);
  insert into workouts (user_id, note) select 1 + g % 3000, 'made-up ' || g from generate_series(1, 3000) g;
  create index workouts_user on workouts (user_id);
  create view recent_workouts as select * from workouts where id > 10;
  alter table workouts owner to ${OWNER};
  create schema claude_ro;
  create table readings (day int not null, value int) partition by range (day);
  create table readings_low partition of readings for values from (0) to (100);
  insert into readings values (1, 10), (2, 20);
  create view claude_ro.users as select id from public.users;
  grant usage on schema claude_ro to ${READER};
  grant select on all tables in schema claude_ro to ${READER};
`

/** What a later release added: each of these used to stop the restore, or would be left behind. */
const NEWER = `
  create table badges (id serial primary key, user_id int not null references users);
  insert into badges (user_id) values (1);
  create view newer_view as select email from users;
  alter table users add column nickname text;
  create index users_nickname on users (nickname);
  create function newer_function() returns int language sql as 'select 1';
  create type newer_mood as enum ('a', 'b');
  alter table workouts add column mood newer_mood;
  create extension citext;
  create schema newer_schema;
  create table newer_schema.things (user_id int references public.users);
  create table readings_high partition of readings for values from (100) to (200);
  create table newer_events (day int, user_id int references public.users) partition by range (day);
  create table newer_events_low partition of newer_events for values from (0) to (100);
  create publication dbr_newer for table users;
  select lo_from_bytea(0, 'newer');
  grant select on users to ${READER};
  insert into users (email) values ('later@example.com');
  insert into schema_migrations (filename) values ('003_newer.sql');
`

let root: string
let backup: string
let reference: string

function restoreEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    BACKUP_FILE: backup,
    PASSPHRASE,
    TARGET: 'production',
    CONFIRM: 'restore production',
    SCRATCH_URL: url(db.scratch),
    PRE_SCRATCH_URL: url(db.pre),
    DATABASE_URL: url(db.live),
    OUT_DIR: mkdtempSync(path.join(root, 'pre-')),
    GITHUB_STEP_SUMMARY: '',
    PG_BIN,
    ...extra,
  }
}

function restore(extra: Record<string, string> = {}) {
  recreate(db.scratch)
  recreate(db.pre)
  return spawnSync('bash', [path.join(SCRIPTS, 'db-restore.sh')], { encoding: 'utf8', env: restoreEnv(extra) })
}

/** Run one of the repo's scripts; a failure carries what it printed, not a byte count. */
function script(name: string, env: NodeJS.ProcessEnv): void {
  const result = spawnSync('bash', [path.join(SCRIPTS, name)], { encoding: 'utf8', env })
  if (result.status !== 0) throw new Error(`${name} exited ${result.status}\n${result.stdout}${result.stderr}`)
}

/** A PG_BIN whose `swapped` tool is the given bash, with the real one as `$REAL`; the others are untouched. */
function binWith(swapped: string, body: string): string {
  const dir = mkdtempSync(path.join(root, 'bin-'))
  for (const name of ['pg_dump', 'pg_restore', 'psql']) {
    const real = execFileSync('bash', ['-c', `command -v ${tool(name)}`], { encoding: 'utf8' }).trim()
    const script = name === swapped ? `REAL=${real}\n${body}` : `exec ${real} "$@"`
    writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${script}\n`)
    chmodSync(path.join(dir, name), 0o755)
  }
  return dir
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (check()) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`timed out waiting for ${what}`)
}

// A skip in CI would leave the restore untested with nobody noticing. Without a DATABASE_URL (the
// docs-only job) there is no server to test against, and it stays a skip.
it.runIf(reason !== null && SERVER !== '' && !!process.env.CI)('can run the restore in CI', () => {
  expect(reason).toBeNull()
})

describe.skipIf(reason !== null)('scripts/db-restore.sh over a newer database (#5233)', () => {
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'db-restore-'))
    sql(SERVER, `create role ${READER}`)
    sql(SERVER, `create role ${OWNER}`)
    recreate(db.live)
    sql(url(db.live), OLD_SCHEMA)
    recreate(db.scratch)
    const out = path.join(root, 'backups')
    script('db-backup-verified.sh', {
      ...process.env,
      DATABASE_URL: url(db.live),
      SCRATCH_URL: url(db.scratch),
      PASSPHRASE,
      OUT_DIR: out,
      LABEL: 'test',
      PG_BIN,
      GITHUB_OUTPUT: '',
      GITHUB_STEP_SUMMARY: '',
    })
    backup = path.join(out, readdirSync(out)[0])

    // The yardstick: the same backup restored into an empty database.
    const plain = path.join(root, 'plain.dump')
    execFileSync('gpg', [
      '--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase', PASSPHRASE,
      '--output', plain, '--decrypt', backup,
    ], { stdio: 'pipe' })
    recreate(db.ref)
    execFileSync(tool('pg_restore'), ['--exit-on-error', `--dbname=${url(db.ref)}`, plain], { stdio: 'pipe' })
    reference = picture(db.ref)
    // Its objects would otherwise keep the owner role from being dropped below.
    sql(SERVER, `drop database ${db.ref}`)
  }, 120_000)

  afterAll(() => {
    for (const name of Object.values(db)) sql(SERVER, `drop database if exists ${name} with (force)`)
    sql(SERVER, `drop role if exists ${READER}`)
    sql(SERVER, `drop role if exists ${OWNER}`)
    rmSync(root, { recursive: true, force: true })
  }, 60_000)

  beforeEach(() => {
    sql(SERVER, `do $$ begin create role ${OWNER}; exception when duplicate_object then null; end $$`)
    recreate(db.live)
    sql(url(db.live), OLD_SCHEMA)
    sql(url(db.live), NEWER)
  }, 60_000)

  it('leaves the database exactly as the backup, with nothing newer left over', () => {
    const result = restore()
    expect(result.stdout + result.stderr).toContain('Production now holds')
    expect(result.status).toBe(0)
    // 2 migrations, 3000 users, 3000 workouts, 2 readings: a partition's rows count once.
    expect(result.stdout).toContain('tables, 6004 rows')
    expect(picture(db.live)).toBe(reference)
    expect(sql(url(db.live), 'select count(*) from schema_migrations')).toBe('2')
    expect(sql(url(db.live), `select has_table_privilege('${READER}', 'claude_ro.users', 'select')`)).toBe('t')
  }, 120_000)

  it('names database-wide default privileges added since the backup, which it does not reset', () => {
    sql(url(db.live), `alter default privileges grant select on tables to ${READER}`)
    const result = restore()
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Database-wide default privileges are set')
    expect(result.stdout).toContain(`${READER}=r/`)
  }, 120_000)

  // What follows the COMMIT, with a psql that misbehaves only once the live database is replaced.
  const afterReplacing = (then: string) => binWith('psql', `
    for a in "$@"; do
      case "$a" in */replace.sql)
        "$REAL" "$@" || exit $?
        touch "$(dirname "$0")/replaced"
        ${then}
        exit 0 ;;
      *schema_migrations*)
        if [ -e "$(dirname "$0")/count-fails" ]; then exit 2; fi ;;
      esac
    done
    exec "$REAL" "$@"`)

  it('says production WAS replaced when only the count afterwards fails', () => {
    const result = restore({ PG_BIN: afterReplacing('touch "$(dirname "$0")/count-fails"') })
    expect(result.stdout).toContain('Production WAS replaced')
    expect(result.stdout).not.toContain('unchanged')
    expect(result.status).toBe(0)
  }, 120_000)

  it('fails loudly when the replaced database does not record the backup\u2019s migrations', () => {
    const extra = `"$REAL" "\${@: -1}" -Xqc "insert into schema_migrations (filename) values ('004_extra.sql')"`
    const result = restore({ PG_BIN: afterReplacing(extra) })
    expect(result.stdout).toContain('records 3 migrations where the backup has 2')
    expect(result.status).toBe(1)
  }, 120_000)

  const tableOid = () => sql(url(db.live), `select 'schema_migrations'::regclass::oid`)
  const oidInMessage = (out: string) => /a number other than (\d+) means the restore landed/.exec(out)?.[1]

  it('says the outcome is unknown when the connection is lost after the restore landed', () => {
    const before = tableOid()
    const result = restore({ PG_BIN: afterReplacing('exit 2') })
    expect(oidInMessage(result.stdout)).toBe(before)
    expect(tableOid()).not.toBe(before)
    expect(result.stdout).toContain('UNKNOWN')
    expect(result.stdout).toContain('schema_migrations')
    expect(result.stdout).not.toContain('production is unchanged')
    expect(result.status).toBe(1)
  }, 120_000)

  it('gives the object id that shows a restore did not land', () => {
    const before = tableOid()
    const bin = binWith('psql', `
      for a in "$@"; do case "$a" in */replace.sql) exit 2 ;; esac; done
      exec "$REAL" "$@"`)
    const result = restore({ PG_BIN: bin })
    expect(oidInMessage(result.stdout)).toBe(before)
    expect(tableOid()).toBe(before)
    expect(result.status).toBe(1)
  }, 120_000)

  it('changes nothing when a statement fails half way', () => {
    // The backup names an owner that no longer exists: the database has been emptied and partly
    // filled by the time that statement runs.
    sql(url(db.live), `alter table workouts owner to current_user`)
    sql(SERVER, `drop role ${OWNER}`)
    const before = picture(db.live)
    const result = restore()
    expect(result.stdout).toContain('rolled back')
    expect(result.stdout).toContain(OWNER)
    expect(result.status).toBe(1)
    expect(picture(db.live)).toBe(before)
  }, 120_000)

  it('never touches the database with SQL that was cut short on the way out', () => {
    const before = picture(db.live)
    // Writes half the script and reports success, as a broken pipe would.
    const bin = binWith('pg_restore', `
      "$REAL" "$@" || exit 1
      for a in "$@"; do
        case "$a" in --file=*) f="\${a#--file=}"; truncate -s $(( $(stat -c %s "$f") / 2 )) "$f" ;; esac
      done`)
    const result = restore({ PG_BIN: bin })
    expect(result.stdout).toContain('cut short')
    expect(result.status).toBe(1)
    expect(picture(db.live)).toBe(before)
  }, 120_000)

  it('changes nothing when the job is cancelled while the restore is running', async () => {
    const before = picture(db.live)
    const sent = path.join(root, 'sent')
    // Sends psql the first half of the file and then stalls, so the kill lands mid-restore.
    const bin = binWith('psql', `
      for a in "$@"; do
        case "$a" in */replace.sql)
          { head -c $(( $(stat -c %s "$a") / 2 )) "$a"; touch ${sent}; sleep 60; } |
            "$REAL" -X -q -v ON_ERROR_STOP=1 -f - "\${@: -1}"
          exit $? ;;
        esac
      done
      exec "$REAL" "$@"`)
    recreate(db.scratch)
    recreate(db.pre)
    const child = spawn('bash', [path.join(SCRIPTS, 'db-restore.sh')], {
      env: restoreEnv({ PG_BIN: bin }),
      detached: true,
      stdio: 'ignore',
    })
    const exited = new Promise(r => child.on('exit', r))
    const sessions = (and: string) =>
      sql(SERVER, `select count(*) from pg_stat_activity where datname = '${db.live}' ${and}`)
    // In a transaction and waiting on the client for the rest of the file.
    await until(
      () => existsSync(sent) && sessions(`and xact_start is not null and wait_event = 'ClientRead'`) === '1',
      'the restore to be under way',
    )
    process.kill(-child.pid!, 'SIGKILL')
    await exited
    await until(() => sessions('') === '0', 'the server to drop the session')
    expect(picture(db.live)).toBe(before)
  }, 120_000)
})
