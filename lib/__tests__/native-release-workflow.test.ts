import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, it, expect } from 'vitest'
import { load } from 'js-yaml'
import { NATIVE_CALLBACKS } from '@/lib/auth/mobile/native-transaction'

// .github/workflows/native-release.yml builds the REAL app's APK (#2840). lib/github-release.ts
// offers the first `.apk` on the `apk-latest` release to the installed app as an update, so a
// workflow that put its APK there could hand the owner the native app as an "update". It keeps a
// workflow artifact, and publishes to `native-release-latest` only after the switch (#3723).
const workflow = readFileSync(new URL('../../.github/workflows/native-release.yml', import.meta.url), 'utf8')
const code = workflow.replace(/^\s*#.*$/gm, '')
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a workflow file has no type
const parsed = load(workflow) as any

describe('native-release.yml', () => {
  it('runs only when dispatched by hand', () => {
    const triggers = code.match(/^on:\n((?: {2}.*\n|\n)+)/m)?.[1] ?? ''
    expect(triggers.match(/^ {2}\S+?:/gm)).toEqual(['  workflow_dispatch:'])
  })

  // #3723. The APK has the real app's ID and key and a higher version code: published before the
  // switch, opening it would install over the Capacitor app and skip the switch runbook.
  it('never touches apk-latest, and publishes only from the gated publish job', () => {
    expect(code).not.toMatch(/apk-latest/)
    expect(code).not.toMatch(/softprops|action-gh-release|create-release|upload-release-asset/)
    expect(code).not.toMatch(/\bgit\s+push\b/)
    const { build, sign, publish } = parsed.jobs
    // Neither the job that runs the checked-out code nor the one that holds the key has a write
    // token or a release call; the publish job has the token and builds nothing.
    expect(build.permissions).toBeUndefined()
    expect(sign.permissions).toEqual({ contents: 'read' })
    for (const job of [build, sign]) expect(JSON.stringify(job.steps)).not.toMatch(/\bgh\s+release\b|releases/)
    expect(publish.permissions).toEqual({ contents: 'write' })
    expect(Object.keys(parsed.jobs)).toEqual(['build', 'sign', 'publish'])
    expect(JSON.stringify(publish.steps)).not.toMatch(/secrets\.|gradlew|apksigner|checkout/)
    // Every release call names the rolling native tag.
    expect(publish.env.RELEASE_TAG).toBe('native-release-latest')
    const calls = [...code.matchAll(/gh release (\S+) (\S+)/g)]
    expect(calls.length).toBeGreaterThan(0)
    for (const [, , tag] of calls) expect(tag).toBe('"$RELEASE_TAG"')
  })

  it('publishes only when dispatched with both publish and confirm_switch_done', () => {
    const inputs = parsed.on.workflow_dispatch.inputs
    expect(inputs.publish).toMatchObject({ type: 'boolean', default: false })
    expect(inputs.confirm_switch_done).toMatchObject({ type: 'boolean', default: false })
    const condition: string = parsed.jobs.publish.if
    for (const term of [
      "github.event_name == 'workflow_dispatch'",
      'inputs.publish',
      'inputs.confirm_switch_done',
      '!inputs.emulator_abi',
      "github.ref == 'refs/heads/main'",
    ]) expect(condition).toContain(term)
    expect(condition).not.toMatch(/\|\|/)
    // And nothing else: a status function such as always() would publish after a failed `sign`.
    expect(condition.split('&&').map(term => term.trim()).sort()).toEqual([
      "!inputs.emulator_abi",
      "github.event_name == 'workflow_dispatch'",
      "github.ref == 'refs/heads/main'",
      "github.repository == 'nekodas-neko/TrainingAi_Open'",
      'inputs.confirm_switch_done',
      'inputs.publish',
    ])
  })

  it('refuses publish without confirm_switch_done before anything is built', () => {
    const steps = parsed.jobs.build.steps as { name?: string; uses?: string; run?: string; env?: Record<string, string> }[]
    const check = steps.findIndex(step => step.name === 'Check the publish request')
    const checkout = steps.findIndex(step => step.uses?.startsWith('actions/checkout@'))
    expect(check).toBeGreaterThanOrEqual(0)
    expect(check).toBeLessThan(checkout)
    expect(steps[check].env).toMatchObject({
      PUBLISH: '${{ inputs.publish }}',
      CONFIRMED: '${{ inputs.confirm_switch_done }}',
    })
    expect(steps[check].run).toMatch(/if \[ "\$CONFIRMED" != "true" \]; then\n\s+echo "::error::publish needs confirm_switch_done too\.[^\n]*"\n\s+exit 1/)
  })

  it('publishes a prerelease that is never marked latest', () => {
    const run = (parsed.jobs.publish.steps as { run?: string }[]).map(step => step.run ?? '').join('\n')
    const writes = run.split('\n').filter(line => /gh release (create|edit)/.test(line))
    expect(writes).toHaveLength(2)
    for (const line of writes) expect(line).toMatch(/--prerelease --latest=false/)
    // lib/github-release.ts reads these two back.
    expect(run).toContain('TITLE="TrainingAi release build (v$NAME)"')
    expect(run).toContain('version code $CODE (v$NAME)')
  })

  it('keeps its APK as a workflow artifact', () => {
    expect(code).toMatch(/uses:\s*actions\/upload-artifact@/)
    expect(code).toMatch(/retention-days: 14/)
    expect(code).toMatch(/^permissions:\n\s+contents:\s*read\s*$/m)
  })

  it('builds the real app ID, signed with the installed app\'s key and certificate', () => {
    expect(code).toMatch(/PACKAGE:\s*com\.trainingai\.app\s*$/m)
    expect(code).toMatch(/EAS_BUILD_PROFILE:\s*android-preview/)
    expect(code).not.toMatch(/APP_VARIANT/)
    expect(code).toMatch(/secrets\.ANDROID_DEBUG_KEYSTORE_B64/)
    const android = readFileSync(new URL('../../.github/workflows/android.yml', import.meta.url), 'utf8')
    const installed = android.match(/EXPECTED_CERT_SHA256:\s*([0-9a-f]{64})/)?.[1]
    expect(installed).toBeTruthy()
    expect(code).toContain(`EXPECTED_CERT_SHA256: ${installed}`)
  })

  // The switch rehearsal's emulator build (native-switch-rehearsal.yml) adds x86_64. It must never be
  // the artifact the owner installs, so it carries its own name, and the default build stays arm64.
  it('names the emulator build apart, and builds arm64 only unless asked', () => {
    expect(code).toContain("name: ${{ inputs.emulator_abi && 'trainingai-release-apk-emulator' || 'trainingai-release-apk' }}")
    expect(code).toMatch(/ABIS=arm64-v8a\n/)
    expect(code).toMatch(/if \[ "\$EMULATOR_ABI" = "true" \]; then ABIS=arm64-v8a,x86_64; fi/)
    expect(code).toContain('-PreactNativeArchitectures="$ABIS"')
    expect(code).toMatch(/emulator_abi:\n(?: {8}.*\n)*? {8}default: false/)
  })

  it('does not interpolate inputs into a script', () => {
    const scripts = [...code.matchAll(/run:\s*\|\n((?: {10,}.*\n|\n)+)/g)].map(m => m[1]).join('\n')
    expect(scripts).not.toMatch(/\$\{\{/)
  })
})

type Step = {
  name?: string
  id?: string
  uses?: string
  run?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
  if?: string
  'continue-on-error'?: boolean
}
const signSteps = (parsed.jobs.sign?.steps ?? []) as Step[]
const stepIndex = (name: string) => signSteps.findIndex(step => step.name === name)
const SIGN = 'Sign with the stable release key'
const CERT = 'Check the signing certificate'
const DIGEST = 'Check the unsigned APK and choose the build-tools'
const JAVA = 'Use the runner\'s Java 21'
const FULL_CHECK = 'Check the package, certificate, version code, backup rules and permissions'
// Anything that would run the project's or a dependency's code.
const RUNS_PROJECT_CODE = /\b(pnpm|npm|npx|yarn|expo|gradle|gradlew|node)\b/

// #3947. The build runs dependency code, which can leave things behind for a later step on the same
// runner (a PATH entry, a background process). The key is used on a runner the build never touched.
describe('the signing key is kept away from the build', () => {
  it('names the secret once, in the signing step', () => {
    expect(code.match(/secrets\.ANDROID_DEBUG_KEYSTORE_B64/g)).toHaveLength(1)
    expect(code.match(/secrets\b/g)).toHaveLength(1)
    expect(signSteps[stepIndex(SIGN)]?.env).toEqual({ KEY_B64: '${{ secrets.ANDROID_DEBUG_KEYSTORE_B64 }}' })
  })

  it('runs no project code in the signing job until the key is gone', () => {
    const before = signSteps.slice(0, stepIndex(SIGN) + 1)
    expect(before.length).toBeGreaterThan(1)
    expect(before.filter(step => step.uses).map(step => step.uses)).toEqual(['actions/download-artifact@018cc2cf5baa6db3ef3c5f8a56943fffe632ef53'])
    // Shell comments name files such as build.gradle; only the commands matter.
    for (const step of before) expect((step.run ?? '').replace(/^\s*#.*$/gm, '')).not.toMatch(RUNS_PROJECT_CODE)
    expect(parsed.jobs.sign.env).toBeUndefined()
    expect(parsed.jobs.sign.defaults).toBeUndefined()
    expect(parsed.jobs.sign.container).toBeUndefined()
    // No cache and no install anywhere in the job, before or after.
    expect(JSON.stringify(parsed.jobs.sign)).not.toMatch(/cache|setup-node|pnpm|gradlew|prebuild|\binstall --/i)
    // The script removes the key however it ends, and finds no tool through PATH.
    const script = (signSteps[stepIndex(SIGN)].run ?? '').replace(/^\s*#.*$/gm, '')
    expect(script).toMatch(/trap '\/usr\/bin\/rm -rf "\$KEY_DIR"' EXIT/)
    expect(script).not.toMatch(/(?<![/\w])(base64|mktemp|chmod|rm|apksigner) /)
  })

  it('puts the runner\'s Java 21 in place before the key is read', () => {
    expect(stepIndex(JAVA)).toBeGreaterThan(0)
    expect(stepIndex(JAVA)).toBeLessThan(stepIndex(SIGN))
  })

  it('runs under the build job\'s conditions, on its APK, with a short timeout', () => {
    const { build, sign } = parsed.jobs
    expect(sign.if).toBe(build.if)
    expect(sign.needs).toBe('build')
    expect(sign['timeout-minutes']).toBeLessThanOrEqual(15)
    expect(stepIndex(DIGEST)).toBeGreaterThan(0)
    expect(stepIndex(DIGEST)).toBeLessThan(stepIndex(SIGN))
    expect(signSteps[stepIndex(DIGEST)].env).toEqual({ EXPECTED_APK_SHA256: '${{ needs.build.outputs.apk_sha256 }}' })
    expect(build.outputs.apk_sha256).toBe('${{ steps.unsigned.outputs.sha256 }}')
    const uploads = (build.steps as Step[]).filter(step => step.uses?.startsWith('actions/upload-artifact@'))
    expect(uploads.map(step => step.with)).toEqual([expect.objectContaining({
      name: 'trainingai-apk-not-release-signed',
      'retention-days': 1,
    })])
    expect((signSteps[0].with as { name: string }).name).toBe('trainingai-apk-not-release-signed')
  })

  it('checks the certificate and then everything else before anything is uploaded', () => {
    const upload = signSteps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'))
    expect(stepIndex(CERT)).toBe(stepIndex(SIGN) + 1)
    expect(stepIndex(FULL_CHECK)).toBeGreaterThan(stepIndex(CERT))
    expect(upload).toBeGreaterThan(stepIndex(FULL_CHECK))
    expect(upload).toBe(signSteps.length - 1)
    // The signed file, not the one `build` handed over.
    expect(signSteps[upload].with?.path).toBe('${{ runner.temp }}/${{ env.APK_NAME }}')
    // A check that is allowed to fail, or an upload that runs anyway, is no check.
    for (const step of signSteps) {
      expect(step['continue-on-error']).toBeUndefined()
      expect(step.if).toBeUndefined()
    }
    const check = signSteps[stepIndex(FULL_CHECK)].run ?? ''
    const command = check.indexOf('node scripts/verify-release-apk.mjs')
    expect(command).toBeGreaterThanOrEqual(0)
    // `|| true` would let a failed check through to the upload.
    expect(check.slice(command)).not.toContain('||')
    expect(parsed.jobs.publish.needs).toEqual(['build', 'sign'])
  })

  it('checks with this workflow\'s own commit, leaving no token behind', () => {
    const checkouts = signSteps.filter(step => step.uses?.startsWith('actions/checkout@'))
    expect(checkouts.map(step => step.with)).toEqual([{ ref: '${{ github.sha }}', 'persist-credentials': false }])
    expect(signSteps.indexOf(checkouts[0])).toBeGreaterThan(stepIndex(CERT))
  })
})

// The workflow's own scripts, run here with a stand-in apksigner and a made-up "keystore".
describe.runIf(process.platform === 'linux')('the signing job\'s scripts', () => {
  const root = mkdtempSync(join(tmpdir(), 'native-release-sign-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const CERT_SHA: string = parsed.env.EXPECTED_CERT_SHA256
  const APK = 'pretend apk'
  const APK_SHA = createHash('sha256').update(APK).digest('hex')
  const KEY = Buffer.from('not a real keystore').toString('base64')

  function run(name: string, env: Record<string, string>, stub: { sign?: string; printed?: string } = {}) {
    const dir = mkdtempSync(join(root, 'run-'))
    const bin = join(dir, 'sdk/build-tools/99.0.0')
    mkdirSync(bin, { recursive: true })
    mkdirSync(join(dir, 'unsigned'))
    writeFileSync(join(dir, 'unsigned/app-release.apk'), APK)
    writeFileSync(join(dir, 'printed.txt'), stub.printed ?? '')
    // `sign` records what it could see of the key; `verify` prints what the test says.
    writeFileSync(join(bin, 'apksigner'), [
      '#!/bin/bash',
      'if [ "$1" = verify ]; then cat "$RUNNER_TEMP/printed.txt"; exit 0; fi',
      'env | grep -c "^KEY_B64=" > "$RUNNER_TEMP/key-in-env"',
      '/usr/bin/stat -c %a "$(dirname "$3")" > "$RUNNER_TEMP/key-dir-mode"',
      stub.sign ?? 'touch "$RUNNER_TEMP/$APK_NAME"',
    ].join('\n'))
    chmodSync(join(bin, 'apksigner'), 0o755)
    const result = spawnSync('bash', ['-c', signSteps[stepIndex(name)].run ?? 'exit 99'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        RUNNER_TEMP: dir,
        ANDROID_HOME: join(dir, 'sdk'),
        GITHUB_ENV: join(dir, 'github-env'),
        GITHUB_PATH: join(dir, 'github-path'),
        BT: bin,
        APK_NAME: parsed.env.APK_NAME,
        EXPECTED_CERT_SHA256: CERT_SHA,
        ...env,
      },
    })
    const read = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').trim() : null)
    const keyLeft = readdirSync(dir).some(file => file.startsWith('key.'))
    return { status: result.status, output: result.stdout + result.stderr, read, keyLeft }
  }

  it('signs with a good key, kept in a private folder that is removed, and not in apksigner\'s environment', () => {
    const result = run(SIGN, { KEY_B64: KEY })
    expect(result.output).toBe('')
    expect(result.status).toBe(0)
    expect(result.read('key-dir-mode')).toBe('700')
    expect(result.read('key-in-env')).toBe('0')
    expect(result.keyLeft).toBe(false)
  })

  it.each([
    ['an empty secret', '', undefined],
    ['a malformed secret', '!!not base64!!', undefined],
    ['a failing apksigner', KEY, 'exit 3'],
  ])('fails on %s, printing nothing of it and leaving no key', (_case, secret, sign) => {
    const result = run(SIGN, { KEY_B64: secret }, { sign })
    expect(result.status).not.toBe(0)
    expect(result.read(parsed.env.APK_NAME)).toBeNull()
    if (secret) expect(result.output).not.toContain(secret)
    expect(result.keyLeft).toBe(false)
  })

  it('uses Java 21 from the runner, and stops when the runner has none', () => {
    const good = run(JAVA, { JAVA_HOME_21_X64: '/opt/made-up-jdk' })
    expect(good.status).toBe(0)
    expect(good.read('github-env')).toBe('JAVA_HOME=/opt/made-up-jdk')
    expect(good.read('github-path')).toBe('/opt/made-up-jdk/bin')
    const none = run(JAVA, { JAVA_HOME_21_X64: '' })
    expect(none.status).toBe(1)
    expect(none.output).toContain('::error::JAVA_HOME_21_X64 is empty')
    expect(none.read('github-env')).toBeNull()
  })

  it('signs only the APK the build job made', () => {
    const good = run(DIGEST, { EXPECTED_APK_SHA256: APK_SHA })
    expect(good.status).toBe(0)
    expect(good.read('github-env')).toMatch(/^BT=.*build-tools\/99\.0\.0$/)
    for (const expected of ['0'.repeat(64), '']) {
      expect(run(DIGEST, { EXPECTED_APK_SHA256: expected }).status).toBe(1)
    }
  })

  const colons = CERT_SHA.toUpperCase().replace(/(..)(?=.)/g, '$1:')
  const other = 'ab'.repeat(32)

  it.each([
    ['the older line format', `Signer #1 certificate SHA-256 digest: ${CERT_SHA}`],
    ['the newer one, once per scheme', `V2 Signer: certificate SHA-256 digest: ${CERT_SHA}\nV3.0 Signer: certificate SHA-256 digest: ${colons}`],
  ])('accepts the installed app\'s certificate in %s', (_case, printed) => {
    expect(run(CERT, {}, { printed }).status).toBe(0)
  })

  it.each([
    ['another certificate', `Signer #1 certificate SHA-256 digest: ${other}`],
    ['a second signer', `Signer #1 certificate SHA-256 digest: ${CERT_SHA}\nSigner #2 certificate SHA-256 digest: ${other}`],
    ['only a source stamp with it', `Source Stamp Signer certificate SHA-256 digest: ${CERT_SHA}`],
    ['only the public key digest', `Signer #1 public key SHA-256 digest: ${CERT_SHA}`],
    ['no signer at all', ''],
  ])('refuses %s', (_case, printed) => {
    expect(run(CERT, {}, { printed }).status).toBe(1)
  })
})

describe('the real app\'s sign-in callback', () => {
  it('is the same on the server and in the app', () => {
    // Read as text: importing the app's module would make Vite load mobile/tsconfig.json, which
    // extends expo's base config, and that is not installed in the root-only CI install. The
    // mobile suite (native-release.test.ts) covers MOBILE_CALLBACKS itself.
    const session = readFileSync(new URL('../../mobile/src/features/account/session.ts', import.meta.url), 'utf8')
    expect(session).toContain("android: 'com.trainingai.app:/auth/callback'")
    expect(NATIVE_CALLBACKS.android).toBe('com.trainingai.app:/auth/callback')
  })
})

describe('the ref and the backup floor', () => {
  const steps = code.split(/^ {6}- /m)
  const stepNamed = (name: string) => steps.find(s => s.includes(`name: ${name}`)) ?? ''

  it('only builds main or a v* tag, checked before any code is checked out', () => {
    const check = stepNamed('Check the ref')
    expect(check).toContain('REF: ${{ inputs.ref }}')
    expect(check).toContain('"$REF" = "main"')
    expect(check).toContain('^v[0-9A-Za-z._-]+$')
    expect(check).toContain('exit 1')
    expect(code.indexOf('name: Check the ref')).toBeLessThan(code.indexOf('actions/checkout@'))
    expect(code.indexOf('name: Check the ref')).toBeLessThan(code.indexOf('actions/setup-node@'))
    expect(code).toMatch(/ref: refs\/\$\{\{ inputs\.ref == 'main' && 'heads' \|\| 'tags' \}\}\/\$\{\{ inputs\.ref \}\}/)
  })

  const pinned = () => {
    const block = workflow.match(/REQUIRED_BACKUP_EXCLUSIONS: \|\n((?: {4}\S+\n)+)/)?.[1] ?? ''
    return block.split('\n').map(l => l.trim()).filter(Boolean)
  }

  it('pins the required exclusions in the workflow and hands them to the verifier', () => {
    expect([...pinned()].sort()).toEqual([
      // #3728: the Capacitor app's leftover databases, each SQLite side file named.
      'database:oura_raw.db',
      'database:oura_raw.db-journal',
      'database:oura_raw.db-shm',
      'database:oura_raw.db-wal',
      'database:trainingaiSQLite.db',
      'database:trainingaiSQLite.db-journal',
      'database:trainingaiSQLite.db-shm',
      'database:trainingaiSQLite.db-wal',
      'file:SQLite',
      'root:app_webview',
      'sharedpref:SecureStore',
      'sharedpref:SecureStore.xml',
      'sharedpref:oura_ble.xml',
      'sharedpref:trainingai_home_widgets.xml',
      'sharedpref:workout-status.xml',
    ])
    expect(code).toContain('--require-exclusions "$REQUIRED_BACKUP_EXCLUSIONS"')
  })

  it('matches what the app\'s own backup plugin excludes', async () => {
    // Loaded, not text-matched: the old app's databases are built from two names and four suffixes.
    const { createRequire } = await import('node:module')
    const stub = { withAndroidManifest: () => undefined, withDangerousMod: () => undefined, AndroidConfig: {} }
    const plugin = readFileSync(new URL('../../mobile/src/integrations/auth/private-backups.cjs', import.meta.url), 'utf8')
    const loaded: { exports: { exclusions?: string[][] } } = { exports: {} }
    new Function('require', 'module', plugin)(
      (name: string) => (name === 'expo/config-plugins' ? stub : createRequire(import.meta.url)(name)),
      loaded,
    )
    const own = (loaded.exports.exclusions ?? []).map(([domain, path]) => `${domain}:${path}`)
    expect(own.length).toBeGreaterThan(8)
    // The release check requires these; the plugin may exclude more (map tiles, #4623).
    for (const entry of pinned()) expect(own).toContain(entry)
    expect(own).toContain('file:osm-tiles')
  })

  // #3947. The release checks run on a runner that has installed nothing.
  it('can be loaded for its exclusion list with no packages installed', async () => {
    const { createRequire } = await import('node:module')
    const plugin = readFileSync(new URL('../../mobile/src/integrations/auth/private-backups.cjs', import.meta.url), 'utf8')
    const loaded: { exports: { exclusions?: string[][] } } = { exports: {} }
    new Function('require', 'module', plugin)((name: string) => {
      if (!name.startsWith('node:')) throw new Error(`Cannot find module '${name}'`)
      return createRequire(import.meta.url)(name)
    }, loaded)
    expect(loaded.exports.exclusions?.length).toBeGreaterThan(8)
  })

  it('pins the permission floor, the forbidden list and both foreground services (#3722)', () => {
    const block = (name: string) =>
      (workflow.match(new RegExp(`^  ${name}: \\|\\n((?: {4}\\S+\\n)+)`, 'm'))?.[1] ?? '').split('\n').map(l => l.trim()).filter(Boolean)
    const permissions = block('REQUIRED_PERMISSIONS')
    expect(permissions).toContain('android.permission.SYSTEM_ALERT_WINDOW')
    expect(permissions).toContain('android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE')
    expect(permissions.length).toBeGreaterThanOrEqual(25)
    expect(block('FORBIDDEN_PERMISSIONS')).toEqual(['android.permission.ACCESS_BACKGROUND_LOCATION'])
    expect(block('REQUIRED_FOREGROUND_SERVICES')).toEqual([
      'expo.modules.location.services.LocationTaskService:location',
      'expo.modules.activityservice.ActivityForegroundService:connectedDevice',
    ])
    expect(code).toContain('--require-permissions "$REQUIRED_PERMISSIONS"')
    expect(code).toContain('--forbid-permissions "$FORBIDDEN_PERMISSIONS"')
    expect(code).toContain('--require-foreground-services "$REQUIRED_FOREGROUND_SERVICES"')
  })
})
