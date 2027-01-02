#!/usr/bin/env node
/**
 * Generates `lib/data/postgres/claude-ro-views.sql` — the read-only surface Claude sessions can query
 * (see docs/superpowers/plans/2026-07-26-claude-readonly-prod-db-access.md).
 *
 * The security model is DEFAULT-DENY: nothing is readable unless a view exists for it. Re-run this
 * in the same PR as any migration that adds or drops a table or column, OVERWRITING the one file:
 *
 *   CLAUDE_RO_OWNER_USER_ID=<uuid> node scripts/generate-claude-ro-views.js \\
 *     > lib/data/postgres/claude-ro-views.sql
 *
 * **Not a migration any more (BF-214), so overwriting is correct.** It used to be re-issued under a
 * NEW migration number on every schema change, because `ensureSchema` tracks migrations by filename
 * and skips one it has seen. The file is now applied after the migrations and re-applied whenever its
 * content hash changes, so an edit in place takes effect. `claude-ro-views-file.test.ts` regenerates
 * it against the test database and fails on any difference, so a schema change that forgets this
 * step cannot pass CI.
 *
 * Reads the live local schema, so the generated views always match reality rather than a hand-kept
 * list that drifts. Run it against a database built from migrations alone (`pnpm db:local`), not a
 * long-lived one with hand-applied changes: those would be written into the views.
 */
const { Client } = require('pg')
const { execFileSync } = require('child_process')
const path = require('path')

// Columns that must never leave the database. Verified against the live schema 2026-07-26 with a
// broad pattern scan (passw|secret|token|refresh|screenshot|credential|api_key|auth|endpoint|
// p256|salt|hash|cookie|session) rather than from memory — that scan is what caught
// oura_tokens.webhook_signing_key (and, until Q-285 deleted them, three push_subscriptions
// columns), which a hand-written
// list had missed. Re-run that scan when adding tables.
const DENY = {
  users: ['password_hash'],
  oura_tokens: ['personal_access_token', 'access_token', 'refresh_token', 'webhook_signing_key'],
  // #2076. A SHA-256 of a 256-bit random token cannot be turned back into the token, so this is
  // defence in depth rather than a live secret; but nothing an audit asks needs it. The rest of the
  // row (device, family, created/used/expires, rotated, revoked and why) is what answers "why was
  // the app signed out", so the table gets a view rather than going to DENIED.
  native_refresh_tokens: ['token_hash'],
  // #5019. As for `native_refresh_tokens` above: nothing an audit asks needs the hash.
  assistant_keys: ['key_hash'],
  feedback_submissions: ['screenshot_data'],
  // Q-396. A base64 thumbnail has no audit value and every row carries one, so a SELECT * over this
  // view would return kilobytes per meal for nothing. The size stand-in below is strictly MORE
  // useful than the value: this feature's whole stated risk is the 16 KB cap slipping unnoticed —
  // nothing fails loudly, the outbox just gets slower — so a queryable byte count is the tripwire.
  saved_meals: ['image_data_uri'],
  // BF-35. Same reasoning as `saved_meals` above, and the tripwire argument is stronger here:
  // `food_items` is a SYNCED domain, so an oversized image costs outbox and on-device bytes on every
  // device rather than server disk. The byte count is what makes that visible.
  food_items: ['image_data_uri'],
  // All three together ARE the Web Push credential — holding them lets anyone push to the device.
}

// Presence/size stand-ins for denied columns, so an audit can still answer "is a token configured?"
// or "how big is that screenshot?" without the value itself.
const DERIVED = {
  oura_tokens: [
    '(t.personal_access_token IS NOT NULL) AS has_pat',
    '(t.access_token IS NOT NULL) AS has_oauth_access',
    '(t.refresh_token IS NOT NULL) AS has_oauth_refresh',
    '(t.webhook_signing_key IS NOT NULL) AS has_webhook_key',
  ],
  feedback_submissions: ['octet_length(t.screenshot_data) AS screenshot_bytes'],
  saved_meals: ['octet_length(t.image_data_uri) AS image_bytes'],
  food_items: ['octet_length(t.image_data_uri) AS image_bytes'],
}


// ── Row scoping ───────────────────────────────────────────────────────────────
// Every view is restricted to ONE user. The production database holds several real accounts with
// months of sleep/weight/food data, so an unscoped read surface would expose other people's health
// records — data they cannot consent to on the owner's behalf. Set CLAUDE_RO_OWNER_USER_ID to the
// user whose data the endpoint may read.
//
// Classification is exhaustive by construction: a table that is neither user-scoped, reachable via
// a documented FK path, explicitly global, nor explicitly denied makes the generator FAIL rather
// than silently emitting an unscoped view. That is the same default-deny posture as the column
// withholding — a new table cannot leak by being forgotten.
/**
 * The owner is resolved AT QUERY TIME, not baked in here (Q-456).
 *
 * `fe481797-…` — the owner's production `users.id` — used to be interpolated into every view, and
 * the generated SQL is committed. That put it in **18 tracked files**, and `CLAUDE.md` requires
 * re-running this generator into a new migration whenever a table is added, so the process
 * *re-published it on every schema change*. Invisible while the repo was private; permanent once it
 * was not.
 *
 * It is not a credential — `/api/admin/db-query` needs `CLAUDE_DB_QUERY_SECRET` **and**
 * `requireAdmin`, and no health data, email or name is exposed with it. What it is, is one half of a
 * pair: `WEBHOOK_USER_ID` and `ADMIN_EXPORT_USER_ID` resolve to a user id that is almost certainly
 * this one, so a leak of either secret no longer needs the id guessed.
 *
 * `current_setting` puts it where the role's password already lives — in the database, set
 * out-of-band, never in a committed file:
 *
 *     ALTER ROLE claude_readonly SET app.claude_ro_owner = '<uuid>';
 *
 * **Fail-closed by construction.** The two-argument form returns NULL when the setting is absent,
 * and `user_id = NULL` is never true, so an unconfigured role reads **zero rows** rather than every
 * user's. The one-argument form would throw instead; NULL was chosen because a session hitting the
 * audit endpoint on a fresh database should get an empty result it can diagnose, not a driver error
 * from inside a view.
 */
const OWNER_SQL = "current_setting('app.claude_ro_owner', true)::uuid"

// Still read, and still required — not for the SQL, but for the report line below and for the
// generator's own refusal to run unconfigured. Dropping the requirement would make it easy to
// generate views against a database whose role setting nobody has set, which produces a schema that
// silently returns nothing.
const OWNER = process.env.CLAUDE_RO_OWNER_USER_ID
if (!OWNER) {
  console.error('CLAUDE_RO_OWNER_USER_ID is required — refusing to generate unscoped views.')
  process.exit(1)
}

/** Tables owned transitively: predicate template joining up to a table that carries user_id. */
const VIA = {
  exercise_logs:          t => `EXISTS (SELECT 1 FROM public.workout_sessions p WHERE p.id = ${t}.workout_session_id AND p.user_id = $OWNER)`,
  set_logs:               t => `EXISTS (SELECT 1 FROM public.exercise_logs e JOIN public.workout_sessions p ON p.id = e.workout_session_id WHERE e.id = ${t}.exercise_log_id AND p.user_id = $OWNER)`,
  program_sessions:       t => `EXISTS (SELECT 1 FROM public.programs p WHERE p.id = ${t}.program_id AND p.user_id = $OWNER)`,
  // Scoped through phase_sets, NOT program_id. `program_id` is nullable (migration 024 made it so
  // deliberately) and the modern write path — createPhaseSet / updatePhaseSet, and the 042 seed —
  // inserts phases with only `phase_set_id`. A program_id-only predicate therefore hid EVERY phase
  // row, which is how a 2026-08-05 audit came to report "eight phase sets contain no phases" when
  // the table was fine. The program_id arm went with the column (LA-159): 0 rows ever held one.
  program_phases:         t => `EXISTS (SELECT 1 FROM public.phase_sets ps WHERE ps.id = ${t}.phase_set_id AND ps.user_id = $OWNER)`,
  program_volume_targets: t => `EXISTS (SELECT 1 FROM public.programs p WHERE p.id = ${t}.program_id AND p.user_id = $OWNER)`,
  schedules:              t => `EXISTS (SELECT 1 FROM public.programs p WHERE p.id = ${t}.program_id AND p.user_id = $OWNER)`,
  schedule_days:          t => `EXISTS (SELECT 1 FROM public.schedules s JOIN public.programs p ON p.id = s.program_id WHERE s.id = ${t}.schedule_id AND p.user_id = $OWNER)`,
  session_exercises:      t => `EXISTS (SELECT 1 FROM public.program_sessions ps JOIN public.programs p ON p.id = ps.program_id WHERE ps.id = ${t}.session_id AND p.user_id = $OWNER)`,
  style_sets:             t => `EXISTS (SELECT 1 FROM public.progression_styles ps WHERE ps.id = ${t}.style_id AND ps.user_id = $OWNER)`,
  saved_meal_items:       t => `EXISTS (SELECT 1 FROM public.saved_meals sm WHERE sm.id = ${t}.saved_meal_id AND sm.user_id = $OWNER)`,
  // BF-41. The region rows hang off the scan and have no user of their own — the same shape as
  // `saved_meal_items` above.
  dexa_scan_regions:      t => `EXISTS (SELECT 1 FROM public.dexa_scans d WHERE d.id = ${t}.scan_id AND d.user_id = $OWNER)`,
  // BF-11e. Scoped through the MEAL, not the meal type — both FKs lead to a user and either would
  // scope correctly, but a row is a fact about the meal, and matching `saved_meal_items` above keeps
  // one rule for the two tables that hang off `saved_meals`.
  saved_meal_meal_types:  t => `EXISTS (SELECT 1 FROM public.saved_meals sm WHERE sm.id = ${t}.saved_meal_id AND sm.user_id = $OWNER)`,
  // Meal Plan (Q-186). Variants hang off the plan, and meals off the variant — so the meal
  // predicate is two joins deep. That extra level is exactly where a scoping check gets skipped,
  // which is why it is written out here rather than left to the reader.
  meal_plan_variants:     t => `EXISTS (SELECT 1 FROM public.meal_plans mp WHERE mp.id = ${t}.meal_plan_id AND mp.user_id = $OWNER)`,
  meal_plan_meals:        t => `EXISTS (SELECT 1 FROM public.meal_plan_variants v JOIN public.meal_plans mp ON mp.id = v.meal_plan_id WHERE v.id = ${t}.variant_id AND mp.user_id = $OWNER)`,
  // BF-1. Results hang off the panel and have no user of their own — the same shape as
  // `saved_meal_items` and `dexa_scan_regions` above. Scoped through `blood_panels`, which is the
  // only FK there is, so there is no second path to choose wrongly.
  blood_analytes:         t => `EXISTS (SELECT 1 FROM public.blood_panels bp WHERE bp.id = ${t}.panel_id AND bp.user_id = $OWNER)`,
  users:                  t => `${t}.id = $OWNER`,
  // #2381. An ops log, not health data, but a run can target ONE account and its parameters name
  // that account's dates and ids, so the rule that every view is row-scoped still holds: the
  // owner's runs plus the global ones (VACUUM, target NULL), never a run on another account. A row
  // whose account was deleted is unlinked (SET NULL) and shows as global; the migration keeps
  // personal data out of `parameters` for exactly that reason.
  agent_action_log:       t => `${t}.target_user_id IS NULL OR ${t}.target_user_id = $OWNER`,
  // #4744. The audit trail of admin SQL. Only the admin routes write it and the only admin is the
  // owner, so today it holds the owner's own queries, but a pivoted query's text can name another
  // user's id (`scoped_user_id`). Null is the owner scope (every row written before the column);
  // a row scoped to anyone else is not the owner's to read through this view.
  db_query_log:           t => `${t}.scoped_user_id IS NULL OR ${t}.scoped_user_id = $OWNER`,
  trainer_relationships:  t => `${t}.trainer_id = $OWNER OR ${t}.trainee_id = $OWNER`,
  trainer_program_assignments: t => `EXISTS (SELECT 1 FROM public.trainer_relationships tr WHERE tr.id = ${t}.relationship_id AND (tr.trainer_id = $OWNER OR tr.trainee_id = $OWNER))`,
  friendships:            t => `${t}.requester_id = $OWNER OR ${t}.addressee_id = $OWNER`,
  // #4946. A declined request is seen by the two people it is between, like the friendship it was.
  friend_request_declines: t => `${t}.requester_id = $OWNER OR ${t}.recipient_id = $OWNER`,
  // #4680. A reaction is seen by the person who gave it and the owner of the event, nobody else.
  friend_reactions:       t => `${t}.from_user_id = $OWNER OR ${t}.to_user_id = $OWNER`,
  // #4694. A challenge is seen by whoever made it or is a member; a membership row only by its own person.
  friend_challenges:      t => `${t}.creator_id = $OWNER OR EXISTS (SELECT 1 FROM public.friend_challenge_members m WHERE m.challenge_id = ${t}.id AND m.user_id = $OWNER)`,
  friend_challenge_members: t => `${t}.user_id = $OWNER`,
}

/** Shared catalogue/operational tables that carry no personal health data — readable in full. */
const GLOBAL = new Set([
  'activity_types', 'exercise_library', 'exercise_media', 'exercise_gif_cache',
  'seasons', 'schema_migrations',
  // Seeded catalogue of selectable dietary restrictions — labels and synonyms, no personal data.
  // The per-user selections live in `user_dietary_restrictions`, which is user_id-scoped normally.
  'dietary_restrictions',
])

/** Third-party personal data with no audit value — no view is generated at all. */
const DENIED = new Set([
  'auth_identities',
  'apple_auth_attempts',
  'invited_emails', // other people's email addresses
  'rate_limits',    // keys embed other users' ids and request timing
  'email_normalisation_preimage', // LA-61's undo record: every account's pre-backfill address
])

// ── error_event_counts (#5232) ───────────────────────────────────────────────
// The one view that counts other people's rows: how many faults, never whose or what they said.
// A stored url can be written by a person (a client report sends its own), so a path segment is shown
// only when it is a fixed word: a tracked folder name under `app/`, or one of the report labels built
// below from the lists. Everything else, ids, emails and free text included, becomes `:x`. A new route
// or label is masked until the file is regenerated; `claude-ro-report-labels.test.ts` reads the report
// urls out of the source and fails when one would be.
const REPORT_LABELS = [
  // `reportServerError` urls that are not routes, and the `#stage` suffixes on those that are.
  'action:signOut', 'ai-daily-limit', 'ai-provider', 'ingredient-densities', 'meal-top-up',
  'native-build-sighting', 'oura-autopack', 'periodization', 'prescription', 'program-write',
  'sync-provider', 'walking-plan settle',
  'aggregate', 'hr-pipeline', 'initSQLite', 'prescribe', 'recost', 'set-hr-stats', 'store', 'stress',
  'workout-boundary', 'workout-hr-stats',
]
// The other labels are a listed word and a listed suffix or prefix.
/** `AI_SECTIONS` in `lib/ai/instrument.ts`, reported as `ai:<section>`. */
const AI_SECTION_NAMES = [
  'builder-chat', 'coach', 'exercise-image', 'exercises-generate', 'generate-program', 'meal-plan-edit-meal',
  'meal-plan-generate', 'meal-plan-generate-meal', 'meal-plan-top-up', 'nutrition-scan', 'prescription',
]
/** Kinds of `reportOuraCloudIssue`, up to their first `:`, reported as `oura:<kind>`. */
const OURA_KINDS = [
  'connect-backfill', 'document', 'freshness', 'reconcile', 'refresh', 'sleep', 'still-rhr', 'webhook',
  'webhook-delete', 'webhook-heartrate', 'webhook-renewal', 'webhook-ring-battery', 'webhook-signature',
]
/** Tables `recordPruneFailure` is called for, reported as `prune:<table>`. */
const PRUNED_TABLES = ['oura_heartrate', 'rr_intervals']
/** `lostReads` routes and withheld writes, reported as `<name>:lost-read`. */
const LOST_READ_NAMES = [
  'ai-periodization-warm', 'body-battery', 'cardio-trends', 'cardio-week', 'coach-lift-preference',
  'daily-digest', 'day-log', 'health-insight', 'health-trends', 'month-window', 'next-session-prescription',
  'readiness-score', 'run-type-stats', 'running-bests', 'segment-stats', 'set log (workout_log)',
  'shadow-readiness', 'sleep-rescore', 'week-window', 'weekly-digest', 'workout finish (complete_workout)',
  'workout-data',
]
/** Writes stored without a read, reported as `<name>:stored-without-read`. */
const STORED_WITHOUT_READ_NAMES = ['set log (workout_log)', 'workout finish (complete_workout)']

function reportWords() {
  return [
    ...REPORT_LABELS,
    ...AI_SECTION_NAMES.map(x => `ai:${x}`),
    ...OURA_KINDS.map(x => `oura:${x}`),
    ...PRUNED_TABLES.map(x => `prune:${x}`),
    ...LOST_READ_NAMES.map(x => `${x}:lost-read`),
    ...STORED_WITHOUT_READ_NAMES.map(x => `${x}:stored-without-read`),
    ...['daily', 'fuel'].map(x => `shadow-readiness:${x}`),
  ]
}
const HTTP_METHODS = 'GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS'

/**
 * Folder names under `app/` that stand for themselves in a url or in a route's own report label
 * (`[id]` included: a report writes it literally), not `(group)`, `@slot` or `_private`. Read from
 * git, so an empty or untracked folder on one machine cannot change the file CI regenerates.
 */
function routeWords() {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'app'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean)
  if (files.length === 0) throw new Error('git lists no file under app/: refusing to mask every route')
  const words = []
  for (const file of files) {
    const folders = file.split('/').slice(1, -1)
    const tests = folders.indexOf('__tests__')
    for (const name of tests === -1 ? folders : folders.slice(0, tests)) {
      if (/^([a-z0-9][a-z0-9._-]*|\[(\.\.\.)?[a-z0-9]+\])$/i.test(name)) words.push(name)
    }
  }
  return words
}

/** `expr` masked segment by segment against `w.words`. */
function maskedPath(expr) {
  return `(SELECT string_agg(CASE WHEN s.seg = '' OR s.seg = ANY (w.words) THEN s.seg ELSE ':x' END, '/' ORDER BY s.n)
         FROM unnest(string_to_array(${expr}, '/')) WITH ORDINALITY AS s(seg, n))`
}

function errorEventCountsView() {
  const words = [...new Set([...routeWords(), ...reportWords()])].sort()
  return `-- #5232: fault counts across every account. No message, stack, user id, user agent or raw url.
-- A path segment is shown only if it is one of the words below; the query string is dropped.
CREATE VIEW claude_ro.error_event_counts AS
SELECT
  date_trunc('hour', t.created_at, 'UTC') AS hour,
  t.source,
  substring(t.url from '^(${HTTP_METHODS}) ') AS method,
  -- A native app row is 'native://<screen>?api=<path>': the screen is the device's text and is
  -- dropped; only 'native' and the masked api path are shown.
  CASE WHEN t.url IS NULL THEN NULL ELSE
    CASE WHEN NOT u.native THEN '' WHEN u.bare = '' THEN 'native' ELSE 'native?api=' END
    || coalesce(${maskedPath("split_part(u.bare, '#', 1)")}, '')
    || CASE WHEN position('#' in u.bare) = 0 THEN ''
            WHEN substr(u.bare, position('#' in u.bare) + 1) = ANY (w.words) THEN substr(u.bare, position('#' in u.bare))
            ELSE '#:x' END
  END AS path,
  CASE WHEN t.user_id IS NULL THEN 'none' WHEN t.user_id = ${OWNER_SQL} THEN 'owner' ELSE 'other' END AS whose,
  count(*) AS faults
FROM public.error_events t
-- The url (for a native row, its api path) without its method, origin or query string.
CROSS JOIN LATERAL (SELECT t.url LIKE 'native://%' AS native) n
CROSS JOIN LATERAL (SELECT n.native, regexp_replace(split_part(
    CASE WHEN n.native THEN coalesce(substring(t.url from '[?]api=(.*)$'), '')
         ELSE regexp_replace(t.url, '^(${HTTP_METHODS}) ', '') END,
    '?', 1), '^https?://[^/]*', '') AS bare) u
CROSS JOIN (SELECT ARRAY[
${words.map(x => `  ${lit(x)}`).join(',\n')}
]::text[] AS words) w
-- Fails closed like every other view: a role with no owner set reads nothing.
WHERE ${OWNER_SQL} IS NOT NULL
GROUP BY 1, 2, 3, 4, 5;`
}

async function main() {
  const client = new Client({
    connectionString: process.env.LOCAL_DATABASE_URL
      ?? 'postgresql://postgres:postgres@localhost:5433/trainingai_dev',
  })
  await client.connect()

  const { rows } = await client.query(`
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.ordinal_position
  `)
  await client.end()

  const byTable = new Map()
  for (const r of rows) {
    if (!byTable.has(r.table_name)) byTable.set(r.table_name, [])
    byTable.get(r.table_name).push(r.column_name)
  }

  const out = []
  out.push('-- GENERATED by scripts/generate-claude-ro-views.js — do not hand-edit.')
  out.push('-- Read-only view surface for the claude_readonly role (default-deny: a table with no')
  out.push('-- view here is unreadable). Plan: docs/superpowers/plans/2026-07-26-claude-readonly-prod-db-access.md')
  out.push('')
  // Rebuild the schema from scratch every run. CREATE OR REPLACE VIEW leaves behind any view that
  // is no longer generated — so a table moved to DENIED, or a view whose scoping predicate changed
  // shape, would silently keep serving its OLD definition in production. Dropping first makes the
  // committed migration the whole truth. Grants are re-applied at the bottom.
  out.push('DROP SCHEMA IF EXISTS claude_ro CASCADE;')
  out.push('CREATE SCHEMA claude_ro;')
  out.push('')

  let denied = 0
  const skipped = []
  for (const [table, cols] of [...byTable].sort((a, b) => a[0].localeCompare(b[0]))) {
    const deny = DENY[table] ?? []
    const kept = cols.filter(c => !deny.includes(c))
    const derived = DERIVED[table] ?? []
    denied += deny.length

    if (DENIED.has(table)) { skipped.push(table); continue }

    // Exhaustive classification — an unclassified table fails the build rather than shipping
    // an unscoped view.
    const hasUserId = cols.includes('user_id')
    let where = null
    if (hasUserId) where = `t.user_id = ${OWNER_SQL}`
    else if (VIA[table]) where = VIA[table]('t').replace(/\$OWNER/g, OWNER_SQL)
    else if (!GLOBAL.has(table)) {
      console.error(`\nUNCLASSIFIED TABLE: "${table}" has no user_id, no VIA path, and is not in GLOBAL or DENIED.`)
      console.error('Add it to one of those lists in scripts/generate-claude-ro-views.js — refusing to emit an unscoped view.')
      process.exit(1)
    }

    const select = [...kept.map(c => `  t.${quote(c)}`), ...derived.map(d => `  ${d}`)].join(',\n')
    if (deny.length > 0) {
      out.push(`-- ${table}: withholding ${deny.map(d => `"${d}"`).join(', ')}`)
    }
    if (!where) out.push(`-- ${table}: shared reference data, not row-scoped`)
    out.push(
      `CREATE VIEW claude_ro.${quote(table)} AS\nSELECT\n${select}\nFROM public.${quote(table)} t` +
      (where ? `\nWHERE ${where};` : ';'),
    )
    out.push('')
  }

  out.push(errorEventCountsView())
  out.push('')

  // Q-530: the export drift gate reads these two at request time to prove no table/column was added
  // without regenerating this migration. Emitted from the SAME DENIED/DENY objects that built the
  // views above — one source, so the meta views cannot drift from what was actually withheld.
  out.push('-- Q-530: the tables this generator deliberately excludes (no view at all).')
  out.push('CREATE VIEW claude_ro._meta_excluded_tables AS')
  out.push('SELECT * FROM (VALUES')
  out.push([...DENIED].map(t => `  (${lit(t)})`).join(',\n'))
  out.push(') AS t(table_name);')
  out.push('')

  out.push('-- Q-530: every column withheld from an emitted view, so a drift check can be column-level.')
  out.push('CREATE VIEW claude_ro._meta_withheld_columns AS')
  const withheldRows = Object.entries(DENY).flatMap(([table, cols]) => cols.map(c => `  (${lit(table)}, ${lit(c)})`))
  out.push('SELECT * FROM (VALUES')
  out.push(withheldRows.join(',\n'))
  out.push(') AS t(table_name, column_name);')
  out.push('')

  // BF-21 — query TIMINGS, which is the one thing in this schema that is not about the owner's rows.
  //
  // **Not user-scoped, and that is correct rather than an omission.** `pg_stat_statements` stores
  // NORMALISED query text: literals are replaced with `$n` placeholders, so it carries query shapes
  // and timings and never a parameter value or a row. Every other view here is row-scoped because it
  // exposes health data; this one has none to expose. Only five columns are emitted — there is no
  // reason to expose `queryid`, `userid`, `dbid`, or the block-I/O counters.
  //
  // Emitted inside a guard because the extension is a PRODUCTION-only thing: it needs
  // `shared_preload_libraries` plus a restart, so the local dev DB and CI's Postgres container do
  // not have it, and an unguarded `CREATE VIEW` over a missing relation would fail every migration
  // run and take the app down on cold start. `to_regclass` asks about the relation the view will
  // actually reference, rather than about the extension being registered somewhere else.
  //
  // It lives in the GENERATOR rather than in a one-off migration because this file DROPs and
  // rebuilds the whole schema on every run — a hand-written view would survive exactly until the
  // next table was added, then vanish with nothing to say so.
  out.push('DO $$')
  out.push('BEGIN')
  out.push("  IF to_regclass('public.pg_stat_statements') IS NOT NULL THEN")
  out.push('    EXECUTE $v$')
  out.push('      CREATE VIEW claude_ro.pg_stat_statements AS')
  out.push('      SELECT query, calls, total_exec_time, mean_exec_time, rows')
  out.push('      FROM public.pg_stat_statements')
  out.push('    $v$;')
  out.push('  END IF;')
  out.push('END $$;')
  out.push('')

  // #5362: each view limits rows with a WHERE. `security_barrier` makes Postgres apply it before any
  // condition in the caller's own query, so a function there cannot see another account's row first.
  // Set on whatever views exist by now, so a new one cannot be left out.
  out.push('DO $$')
  out.push('DECLARE v name;')
  out.push('BEGIN')
  out.push("  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'claude_ro' LOOP")
  out.push("    EXECUTE format('ALTER VIEW claude_ro.%I SET (security_barrier = true)', v);")
  out.push('  END LOOP;')
  out.push('END $$;')
  out.push('')

  // The role is created out-of-band by the owner (it carries a password, which must never live in a
  // committed file). `ensureSchema` applies this file on a cold start whenever its content changes,
  // so the GRANT is guarded: without the guard, a database where the owner has not created the role
  // would fail the whole file.
  out.push('DO $$')
  out.push('BEGIN')
  out.push("  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'claude_readonly') THEN")
  out.push("    EXECUTE 'GRANT USAGE ON SCHEMA claude_ro TO claude_readonly';")
  out.push("    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA claude_ro TO claude_readonly';")
  out.push("    EXECUTE 'ALTER ROLE claude_readonly SET search_path = claude_ro';")
  out.push('  END IF;')
  out.push('END $$;')

  process.stdout.write(out.join('\n') + '\n')
  process.stderr.write(`[claude-ro] ${byTable.size - skipped.length} views, ${denied} columns withheld, ` +
    `${skipped.length} tables denied (${skipped.join(', ')}), scoped to app.claude_ro_owner\n`)
  process.stderr.write(`[claude-ro] the id is NOT in the output — the role needs it set once, out of band:\n` +
    `           ALTER ROLE claude_readonly SET app.claude_ro_owner = '${OWNER}';\n`)
}

/** A safely-quoted SQL string literal. */
function lit(v) {
  return `'${String(v).replace(/'/g, "''")}'`
}

/** Quote an identifier only when it isn't a plain lowercase snake_case name. */
function quote(id) {
  return /^[a-z_][a-z0-9_]*$/.test(id) ? id : `"${id.replace(/"/g, '""')}"`
}

main().catch(err => { console.error(err); process.exit(1) })
