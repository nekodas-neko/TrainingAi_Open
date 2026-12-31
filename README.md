# TrainingAI

Personal AI-powered gym training tracker and health dashboard. Logs workouts, tracks body
metrics, sleep, mood and biometrics, ingests Oura Ring data, and provides AI-driven periodization
and analysis via Gemini.

> **No third-party model weights are included in this repository.** A clone will build, start and
> pass its test suite, and the Oura-derived health figures will be unavailable until a source for
> them is configured — the application fetches them at runtime and fails the boot in production
> rather than serving a degraded result quietly. See [`NOTICE`](./NOTICE) for what that means, and
> `lib/oura-models/constants/README.md` for the mechanics.

Runs on a Samsung Galaxy S25 Ultra as an Android app. The server is on Railway. **A merge to `main`
deploys nothing**: production changes only when the Release workflow is run by hand
([`docs/owner-manual.md`](docs/owner-manual.md)).

> **New here? Start with [`docs/HANDOVER.md`](docs/HANDOVER.md).** It says what state things are in and
> where each job is described. [`CLAUDE.md`](CLAUDE.md) holds the rules, and they bind any contributor
> or tool despite the name. [`CONTRIBUTING.md`](CONTRIBUTING.md) gets you set up. Open work is in
> GitHub Issues, in order on
> [#5360](https://github.com/nekodas-neko/TrainingAi_Open/issues/5360).

---

## Tech Stack

| Layer | Detail |
|---|---|
| Framework | Next.js 15 + React 19 + TypeScript |
| Styling | Tailwind CSS v4 + Radix UI + shadcn/ui |
| AI | Google Gemini 3.1 Flash Lite via `@ai-sdk/google` |
| Database | PostgreSQL on Railway via Drizzle ORM (`DATABASE_URL`) |
| Offline store | On-device SQLite (`@capacitor-community/sqlite`) — the offline-first source of truth, synced to Postgres via a mutation outbox |
| Auth | Google OAuth2 + credentials — session stored in a JWT cookie |
| Biometrics | Oura Ring v2 Cloud API (readiness, sleep, HRV, SpO₂, activity) |
| Native shell | Capacitor (Android) |
| Hosting | Railway. Deployed only by the Release workflow (`.github/workflows/release.yml`), never by a merge |
| PWA | Service worker + Next.js manifest/icons |

---

## Architecture at a glance

- **Offline-first.** The on-device SQLite local store is the source of truth; the API/Postgres is
  backup + cross-device sync. Writes go to the local store **and** a mutation outbox, which pushes
  to the server in the background. UIs read local-first and fall back to the API. (Full rules in
  `CLAUDE.md`.)
- **Fully user-defined training.** No hardcoded session names or training cycles — programs,
  progression styles, and schedules all live in the DB and are edited in-app.
- **AI periodization.** A Gemini-driven engine prescribes sets/reps/intensity per session from RPE
  trend, ACWR, sleep/HRV, soreness and volume, with deterministic guards (emergency deload, phase
  ceilings) that never depend on an LLM's self-reported number.
- **Timezone-correct.** All "today" dates use the user's timezone (AEST default) via
  `packages/shared/src/date-utils.ts`, never raw UTC.

The tables are in `lib/data/postgres/schema.ts` and where each module lives is in
[`docs/module-map.md`](docs/module-map.md). The Oura Cloud connector is `lib/oura/cloud/`; how any
source feeds the app is in [`docs/data-source-connector-guide.md`](docs/data-source-connector-guide.md).

---

## Feature areas

- **Home** — Oura score chips, readiness card, Body Battery, day timeline (wakeup/workouts/meals/walks),
  training recommendation, customizable widgets.
- **Workout** — four-mode flow (pre → active → summary → done) with per-set logging, rest/set timers,
  RPE capture, live 1RM readout, supersets/circuits, injury-aware substitution.
- **Health** — Body / Training / Progress tabs; Oura detail pages (readiness/sleep/heart-rate/activity)
  with AI insight cards, hypnogram, trends, ACWR/training-load.
- **Nutrition** — food logging (scan/barcode/manual/saved meals), macro rings, supplements, End-of-Day
  review.
- **More** — programs & progression-style editor, profile, friends/leaderboard, achievements, admin.

---

## Environment Variables

Required in Railway (the full list is [`docs/environment-variables.md`](docs/environment-variables.md)):

```env
DATABASE_URL=                   # PostgreSQL connection string
AUTH_SECRET=                    # NextAuth session-cookie signing
GOOGLE_CLIENT_ID=               # OAuth
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=
GOOGLE_GENERATIVE_AI_API_KEY=   # Gemini
WEBHOOK_USER_ID=
NEXT_PUBLIC_THUNDERFOREST_API_KEY=  # optional — Atlas map tiles; falls back to OSM when unset (must be referrer-restricted)
```

---

## Running Locally

Use **pnpm** (Railway deploys with `pnpm install --frozen-lockfile`):

```bash
pnpm install
pnpm dev            # dev server (picks up .env.local)
pnpm build          # production build
pnpm start          # production server
pnpm lint           # lint
pnpm test           # unit tests
```

Open [http://localhost:3000](http://localhost:3000).

**Local database (Claude Code on the web):** sessions can't reach the production Railway Postgres,
so `pnpm db:local` provisions a local Postgres 16 instance (port 5433) with all migrations applied
and seed data. It runs automatically at session start; re-running is idempotent. On your own
machine, use the Docker steps at the top of
[`docs/local-dev-database.md`](docs/local-dev-database.md).

**The credentials you will find in this repo are fixtures, not leaks.** The seeded local user
(`test@local.dev` / `testpass123`, in `scripts/local-db/seed.sql` and `e2e/fixtures.ts`) exists only
in a throwaway local or CI database, and the signing keys inline in `.github/workflows/` are
throwaway values for jobs whose server and database are destroyed with the runner — each is
commented as such at its definition. No value in this repository grants access to anything.

---

## Documentation map

| Doc | Purpose |
|-----|---------|
| [`docs/HANDOVER.md`](docs/HANDOVER.md) | Where things stand, and how to carry on |
| [`CLAUDE.md`](CLAUDE.md) | The rules for working here, one line each |
| [`docs/module-map.md`](docs/module-map.md) | Where things live in the code |
| [`docs/owner-manual.md`](docs/owner-manual.md) | Releasing, rolling back, secrets, costs |
| [`docs/archive/planned_upgrades.md`](docs/archive/planned_upgrades.md) | Archived uplift ideas/findings (no longer maintained) |
| [`docs/overview/`](docs/overview/) | Session journal (completed work, batched) + shipped-uplift archive |
| [`docs/oura-ring-data-reference.md`](docs/oura-ring-data-reference.md) | Oura v2 field reference |
| [`docs/device-smoke-checklist.md`](docs/device-smoke-checklist.md) | On-device verification steps (Samsung S25) |
