# Canonical Runtime — Android APK Release & Signing

Moved out of `CLAUDE.md` on 2026-09-02 to keep that file to what every session needs —
this is consulted when touching `android/**`, cutting a release, or debugging an APK
install/signing problem, not on every session. Nothing changed in the move.


**Policy (2026-07-06, see `docs/superpowers/plans/2026-07-06-apk-canonical-target-dual-path-tax.md`):**
the app's single canonical, supported runtime is the APK on the Samsung S25 Ultra. The web build
exists solely as a dev/QA surface (`pnpm dev` pre-merge testing). This section exists so the
question is never re-litigated per change.

> **Amended 2026-08-02 — this is now a *current* target, not a permanent one.** The owner has
> stated two things that bound it: **other people already use the app** (one friend has an account
> today), and the long-term intent is **production and a Play Store listing**. So "the S25 APK is
> the only runtime" stays true for *engineering trade-offs today* — device-first verification, no
> web-only features — but it is no longer safe to treat "single user, sideloaded, no store" as a
> permanent premise when making architectural decisions. In particular: every write stays `user_id`
> scoped, the sync engine is **maintained and extended rather than reduced**, and no user-visible
> surface should assume the owner's own device or wearable. See
> [`docs/device-agnostic-source-architecture.md`](device-agnostic-source-architecture.md).
> A Play Store listing additionally requires a privacy policy, data-safety declarations, and a
> **declared-use-case review for Health Connect access** — that last one gates real multi-user
> support and is not a formality.

- **When behaviour must diverge, the device wins.** Never add product features or affordances that
  only make sense on web; web-only UI work is frozen.
- **The web online-only read fallback exists only so `pnpm dev` renders.** It must stay
  logic-free: a pure fetch → render pass-through. It must never carry defaults, derivations,
  band/threshold math, or write semantics the device path lacks — a fallback that holds no logic
  structurally cannot drift. Reference pattern: the supplements reads in
  `app/nutrition/nutrition-content.tsx`.
- **One write function per domain.** The web API route and the `pushMutations` branch in
  `lib/data/postgres/adapter.ts` must call the same shared function — `logExerciseFromPayload`
  (`packages/shared/src/workout/log-exercise.ts`) is the reference. The push branch may parse/validate the payload,
  but every actual write goes through the shared function.
  CI enforces this: `scripts/check-push-mutations.js` fails the Custom Rules check if
  `pushMutations` touches `this.db` or raw `sql` directly.
- **Do NOT delete the PWA plumbing** (`app/manifest.ts`, the service worker, the install
  affordance). The APK is a WebView loading the Railway URL remotely (`capacitor.config.ts`
  `server.url`), so the SW is what gives the APK offline cold-start. (It is no longer a push
  transport: the web-push stack was deleted in #441 and migration 214.) Removing it is a device regression, not a cleanup. Full PWA removal only makes sense
  once the v2 native app replaces the WebView screens. The owner decided on 2026-10-09 that v2 is
  native, not a bundled shell; the toolkit is open in #2765. See
  `docs/superpowers/plans/2026-08-02-native-convergence-goal-layout.md`.
- **Green `pnpm dev` is necessary, never sufficient.** For any change touching an offline-first
  domain, a native plugin, safe-area, gestures, or notifications, the merge gate is the on-device
  smoke run (`docs/device-smoke-checklist.md`) — or, when no device is available in-session, a
  plain statement on the PR and its issue that the change has NOT been verified on device.

### Getting a new APK — CI already built it; a local Gradle build is the fallback

**First: check whether an APK is needed at all.** The APK is a WebView loading the app from
Railway (`capacitor.config.ts` `server.url`), so **JS, TypeScript and server changes reach the
device through a Railway deploy with no rebuild** — including everything under `lib/`, `app/`,
`components/` and `packages/`. Only `android/**` (Kotlin), `capacitor.config.ts`, and dependency
changes need a new APK. A session should say which half its PR touches; if it's the JS half, no
APK is needed — but **a merge deploys nothing**: production changes only through a release, a `v*`
tag deployed after the owner says "approve" (`docs/owner-manual.md`).

**When one IS needed, download it — don't build it.** `.github/workflows/android.yml` compiles the
Kotlin, runs the JVM protocol tests, and builds two debug APKs on every PR touching native paths:
the real app (`prod` flavour) and **TrainingAi Dev** (`dev` flavour, below). On merge to `main` it
publishes each to its own rolling release at a stable URL:

```
https://github.com/nekodas-neko/TrainingAi_Open/releases/download/apk-latest/app-debug.apk
https://github.com/nekodas-neko/TrainingAi_Open/releases/download/apk-dev-latest/app-dev-debug.apk
```

Always the newest `main` build, non-expiring, and genuinely no login required — verified in a
logged-out browser on 2026-08-17, which is the entire point of the public-repo migration (Q-49). For an unmerged PR the APKs are
workflow artifacts (`app-debug-apk`, `app-dev-debug-apk`) on that PR's Android run, kept 14 days.
**A PR's real-app artifact is signed with a throwaway key** (the signing key is restored on
published runs only, RV-198), so it will not install over the owner's app — never uninstall to get
past that.

- **The Dev APK never goes on `apk-latest`.** `lib/github-release.ts` serves the first `.apk` there
  to the in-app update card, so a second one could offer the owner the Dev app as an "update".
- **Published runs check the certificate before releasing anything.** Both APKs must carry the
  SHA-256 in `EXPECTED_CERT_SHA256` (android.yml), the installed app's; a mismatch, including an
  unset signing secret, fails the job and publishes nothing.
- **The build never has the key** (#5139). The `android` job builds; on published runs the `sign`
  job, a fresh runner that checks out and installs nothing, checks each file's package and version
  code, re-signs those exact files with `apksigner` and checks the certificate; `publish` compares
  their SHA-256 and then uploads them.

> ### ⛔ Before telling anyone to uninstall the app, read this
>
> **Since the Oura Cloud switch (17 Oct, #2808) the reason that still holds is the last one below:
> an uninstall wipes the on-device store and every change not yet synced.** The ring key is no
> longer in use; the history below is kept for the day direct BLE returns (owner, 16 Nov).
>
> **An uninstall destroys the Oura ring key, and it is not recoverable from this repository, the
> server, or any log.** `OuraBlePlugin.kt` keeps it in Android SharedPreferences and says so in its
> own comment — *"the key never leaves SharedPreferences; never logged"*. That is deliberate and
> correct, and it means an uninstall leaves the BLE service logging `no key stored` and the ring
> unreachable. The only copy is the `key.hex` produced by the original `open_oura` re-key, on
> whoever's machine ran it.
>
> **The obvious recovery is the one that must not be taken.** Re-onboarding the official Oura app
> re-keys the ring — and can force a firmware update that changes the BLE event encoding, which is
> what the frozen firmware exists to prevent. That converts a lost-credential problem into a full
> protocol re-validation.
>
> So: **confirm the owner has `key.hex` in hand before any uninstall**, and say so explicitly rather
> than assuming. This cost a live session on 2026-08-17. The uninstall was correct and necessary
> (see the signing note below); the omission was enumerating only the JS local store as "what you
> lose" and never checking the native side. An uninstall also wipes the 14-day local raw window
> (harmless — the server holds the archive) and any unsynced outbox mutation (**not** harmless —
> flush it first with pull-to-refresh on More, which pushes; the "Sync now" button in Data & Sync
> only pulls and will not flush anything).
>
> **Owner confirmed holding `key.hex` on 2026-08-25** — so the ring is recoverable, and an uninstall
> is a decision rather than a gamble. Still ask: one file on one machine goes stale silently, and
> this line would never know.

**These APKs upgrade in place only while the `ANDROID_DEBUG_KEYSTORE_B64` repository secret is
set.** Gradle's fallback debug keystore is generated per machine, and a GitHub runner is a fresh
machine every run — so before that secret existed, every published APK carried a **different**
signing key, Android refused to install each one over the last (`App not installed`), and the only
way through was to uninstall. On an offline-first app **an uninstall drops every outbox mutation
that has not yet reached the server**, which made routine APK delivery a data-loss hazard rather
than an inconvenience. The Android job warns loudly when the secret is missing. To (re)create it:

```bash
keytool -genkeypair -v -keystore debug-signing.keystore \
  -storepass android -keypass android -alias androiddebugkey \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=TrainingAI Debug, OU=Dev, O=TrainingAI, C=AU"
base64 -w0 debug-signing.keystore    # macOS: base64 -i debug-signing.keystore
```

Paste the output into **Settings → Secrets and variables → Actions → New repository secret**, named
`ANDROID_DEBUG_KEYSTORE_B64`. It is a credential: never commit it (`android/.gitignore` excludes
it), and never reuse it as a release/Play Store key. **Changing it invalidates in-place upgrades
once more**, so a device carrying an APK signed by the old key has to uninstall one final time, and
`EXPECTED_CERT_SHA256` in android.yml changes in the same PR or every publish fails.

Note the workflow is **path-gated** on `android/**`, `capacitor.config.ts`, `pnpm-lock.yaml` and its
own file — **not** `package.json` (this line claimed it until 2026-08-31): a version bump must not
mint an APK the WebView already has. A JS-only PR produces no Android run, which is correct and not
a failure, and it is deliberately **not** a required check, so a filtered-out run leaves none pending.

**Local build — only if CI is unavailable or you need an unpushed working tree.** Sessions can't
do this (no Android SDK in the sandbox; the Gradle download is proxy-blocked), so it is yours to
run. It jumps to the repo root itself, so it is safe to re-run from inside `android/` after a
failed attempt:

```bash
cd "$(git rev-parse --show-toplevel)" && \
git checkout main && git pull origin main && \
npx cap sync android && \
export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr" && \
cd android && ./gradlew :app:assembleProdDebug :app:assembleDevDebug && cd ..
```

The real app lands at `android/app/build/outputs/apk/prod/debug/app-prod-debug.apk` and the Dev app
at `.../apk/dev/debug/app-dev-debug.apk`. **Without `android/debug-signing.keystore` a local build
is signed with this machine's own debug key**, so the real-app APK will not install over the
owner's app: compare `apksigner verify --print-certs` against `apk-latest` before installing it, and
never uninstall to get past a mismatch. The Dev APK has no such risk. If `pnpm`-managed deps
changed, run `pnpm install` before `npx cap sync android`.

The `JAVA_HOME` export points Gradle at the JDK bundled inside Android Studio (git-bash/Windows
path — adjust if Android Studio is installed elsewhere, or drop the line entirely once `JAVA_HOME`
is set permanently via Windows Environment Variables).

### TrainingAi Dev — unreleased code on the phone (#2367)

The real app loads production and holds the owner's data and the ring key, so it never runs
unreleased code and never points at a local server. **TrainingAi Dev** is the same APK built as a
second Android product flavour, for device passes on PRs and release candidates.

- **It installs beside the real app and can never replace it.** Package `com.trainingai.app.dev`,
  label "TrainingAi Dev", the dumbbell on an amber icon, its own storage, login and local SQLite.
  Uninstalling *it* loses nothing that matters.
- **It loads `http://localhost:3000`**, which `adb reverse tcp:3000 tcp:<port>` carries to the
  laptop's `pnpm dev`. Cleartext is allowed for localhost only (`src/dev/res/xml/network_security_config.xml`).
  Sign in with the seeded test user; Google sign-in returns to the real app, so it does not work here.
- **The real app's `server.url` is untouched.** The Dev app's Capacitor config and plugin list are
  generated at build time from what `npx cap sync` wrote (`android/app/build.gradle`), so a sync
  can never overwrite them or move the real app.
- **It can never talk to the ring, the strap or the scale, or read Health Connect.** The ring's
  history only moves forward, so a Dev app that drained it would lose those nights from production.
  `src/dev/AndroidManifest.xml` removes the three BLE services, their boot and scan receivers, and
  every Bluetooth and Health Connect permission except `READ_HEALTH_DATA_HISTORY` (issue 2712: declared so
  the permission prompt can exist, but with the plugin left out Dev still cannot read Health Connect); `MainActivity` skips the three device plugins
  (`BuildConfig.DEVICE_BLE_ENABLED`); the in-WebView BLE and Health Connect plugins are left out of
  its plugin list. BLE and Health Connect changes are therefore still checked on the real app.
- **The build enforces it.** `verifyDevDebugFlavour` reads the merged manifest and assets and fails
  if any of that comes back; `verifyProdDebugFlavour` fails if the real app's package or Capacitor
  config drifts from the synced one. Both run in their own CI step and before every assemble.
- **Airplane mode does not take it offline** — `adb reverse` runs over USB. Stop `pnpm dev` or run
  `adb reverse --remove tcp:3000` to test offline.
- **Reinstall it only when `android/**` changes**, the same rule as the real app. Install it from
  `apk-dev-latest` (the stable key, so it upgrades in place); a PR's `app-dev-debug-apk` artifact
  has a throwaway key and needs a Dev-app uninstall to swap, which is harmless.
- **The device driver targets it with `TRAININGAI_APP_ID=com.trainingai.app.dev`**
  ([`scripts/device/README.md`](../scripts/device/README.md)); with that set it never falls back
  to the real app's WebView.

---

