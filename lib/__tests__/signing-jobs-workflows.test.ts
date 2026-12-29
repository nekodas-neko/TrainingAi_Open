import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, it, expect } from 'vitest'
import { load } from 'js-yaml'

// #5139, #3947. Every workflow that signs an APK does it on a runner the build never touched:
// a build job with no secret, a sign job that installs nothing, then publish.

type Step = { name?: string; id?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown>; if?: string; 'continue-on-error'?: boolean }
type Job = { needs?: string | string[]; if?: string; permissions?: Record<string, string>; outputs?: Record<string, string>; env?: unknown; defaults?: unknown; container?: unknown; 'timeout-minutes': number; steps: Step[] }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a workflow file has no type
type Workflow = { env?: Record<string, any>; jobs: Record<string, Job> }

const read = (file: string) => readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')
const parse = (file: string) => load(read(file)) as Workflow

const WORKFLOWS = [
  { file: 'native-release.yml', build: 'build', secret: 'ANDROID_DEBUG_KEYSTORE_B64' },
  { file: 'native-side-by-side.yml', build: 'build', secret: 'SIDE_BY_SIDE_KEY_PASSWORD' },
  { file: 'android.yml', build: 'android', secret: 'ANDROID_DEBUG_KEYSTORE_B64' },
]

describe.each(WORKFLOWS)('$file signs away from the build', ({ file, build, secret }) => {
  const { jobs } = parse(file)

  it('has a build, a sign and a publish job, in that order', () => {
    expect(Object.keys(jobs)).toEqual([build, 'sign', 'publish'])
    expect([jobs.sign.needs].flat()).toEqual([build])
    expect([jobs.publish.needs].flat()).toContain('sign')
    // A status function would publish after a failed `sign`.
    expect(jobs.publish.if).not.toMatch(/always\(|failure\(|cancelled\(/)
    for (const job of Object.values(jobs)) expect(job['timeout-minutes']).toBeGreaterThan(0)
  })

  it('names the key in the sign job only, in one step', () => {
    expect(JSON.stringify(jobs[build])).not.toMatch(/secrets\b/)
    expect(JSON.stringify(jobs.publish)).not.toContain(secret)
    const named = jobs.sign.steps.filter(step => JSON.stringify(step).includes('secrets.'))
    expect(named).toHaveLength(1)
    expect(JSON.stringify(named[0].env)).toContain(`secrets.${secret}`)
    expect(read(file).replace(/^\s*#.*$/gm, '').split(`secrets.${secret}`)).toHaveLength(2)
  })

  it('installs nothing in the sign job and restores no cache', () => {
    expect(jobs.sign.env).toBeUndefined()
    expect(jobs.sign.defaults).toBeUndefined()
    expect(jobs.sign.container).toBeUndefined()
    expect(JSON.stringify(jobs.sign)).not.toMatch(/actions\/cache|setup-node|setup-java|pnpm|gradlew|gradle-retry|prebuild|\bnpm |\bnpx |apt-get|pip install|\.\/\.github/i)
  })

  it('pins every action in the sign job to a full commit id, with the version beside it', () => {
    const uses = jobs.sign.steps.flatMap(step => (step.uses ? [step.uses] : []))
    expect(uses.length).toBeGreaterThan(1)
    for (const action of uses) {
      expect(action).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/)
      expect(read(file)).toMatch(new RegExp(`uses: ${action} # v\\d+`))
    }
  })

  it('gives only publish a write token', () => {
    expect(JSON.stringify([jobs[build].permissions ?? {}, jobs.sign.permissions ?? {}])).not.toContain('write')
    expect(jobs.sign.permissions).toBeDefined()
    expect(jobs.publish.permissions).toEqual({ contents: 'write' })
  })

  it('hands the sign job a digest, checked before the key is read', () => {
    expect(Object.values(jobs[build].outputs ?? {}).join(' ')).toContain('steps.unsigned.outputs.sha256')
    const steps = jobs.sign.steps
    const digest = steps.findIndex(step => step.env?.EXPECTED_APK_SHA256?.includes(`needs.${build}.outputs.apk_sha256`))
    const key = steps.findIndex(step => JSON.stringify(step).includes('secrets.'))
    expect(digest).toBeGreaterThan(0)
    expect(digest).toBeLessThan(key)
  })

  it('checks the certificate before the sign job uploads anything', () => {
    const steps = jobs.sign.steps
    const key = steps.findIndex(step => JSON.stringify(step).includes('secrets.'))
    const cert = steps.findIndex(step => step.run?.includes('verify --print-certs'))
    const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'))
    expect(cert).toBeGreaterThan(key)
    expect(upload).toBeGreaterThan(cert)
    for (const step of steps) expect(step['continue-on-error']).toBeUndefined()
  })
})

// #5299. The signed file itself is checked: what it says it is before the key is used, and that the
// publish job holds the same bytes before it touches a release.
describe.each([
  { file: 'native-release.yml', build: 'build', digests: ['apk_sha256'] },
  { file: 'native-side-by-side.yml', build: 'build', digests: ['apk_sha256'] },
  { file: 'android.yml', build: 'android', digests: ['apk_sha256', 'dev_apk_sha256'] },
])('$file checks the signed file', ({ file, build, digests }) => {
  const { jobs } = parse(file)

  it('reads the package and version code in the sign job, before the key is read', () => {
    const steps = jobs.sign.steps
    const badging = steps.findIndex(step => step.run?.includes('aapt2" dump badging "$RUNNER_TEMP/unsigned/'))
    const key = steps.findIndex(step => JSON.stringify(step).includes('secrets.'))
    expect(badging).toBeGreaterThan(0)
    expect(badging).toBeLessThan(key)
    // Its bounds are its own: nothing the build job reported.
    expect(JSON.stringify(steps[badging])).not.toContain(`needs.${build}.`)
  })

  it('passes each signed file\'s digest to publish, which compares it before anything else', () => {
    const record = jobs.sign.steps.findIndex(step => step.id === 'signed')
    const key = jobs.sign.steps.findIndex(step => JSON.stringify(step).includes('secrets.'))
    const upload = jobs.sign.steps.findIndex(step => step.uses?.startsWith('actions/upload-artifact@'))
    expect(record).toBeGreaterThan(key)
    expect(record).toBeLessThan(upload)

    const steps = jobs.publish.steps
    const compare = steps.findIndex(step => step.env?.EXPECTED_SIGNED_SHA256 !== undefined)
    const releases = steps.flatMap((step, index) => (/\bgh release\b/.test(step.run ?? '') ? [index] : []))
    expect(releases.length).toBeGreaterThan(0)
    expect(compare).toBeGreaterThanOrEqual(0)
    expect(compare).toBeLessThan(releases[0])
    expect(steps[compare].if).toBeUndefined()
    expect(steps[compare]['continue-on-error']).toBeUndefined()
    const env = Object.values(steps[compare].env ?? {})
    expect(env).toEqual(digests.map(name => `\${{ needs.sign.outputs.${name} }}`))
    for (const name of digests) expect(jobs.sign.outputs?.[name]).toMatch(/^\$\{\{ steps\.signed\.outputs\.\w+ \}\}$/)
    // Downloads come first; nothing may rewrite a file between the comparison and the upload.
    for (const step of steps.slice(compare + 1)) expect(step.uses).toBeUndefined()
  })
})

// #5299. `.*versionCode=` takes the last match, and the version name printed after it is not escaped.
describe('every read of the version code', () => {
  const lines = WORKFLOWS.flatMap(({ file }) =>
    Object.values(parse(file).jobs).flatMap(job => job.steps.flatMap(step => (step.run ?? '').split('\n'))),
  ).filter(line => /\bsed\b.*versionCode='/.test(line))

  it('is anchored to the field after the package name', () => {
    expect(lines.length).toBe(5)
    for (const line of lines) expect(line).toContain("^package: name='[^']+' versionCode='([0-9]+)' .*")
  })

  it('offers no override that the sign job would refuse', () => {
    expect(read('android.yml')).toContain('override the versionCode (1 to 3999999)')
  })
})

describe('the triggers and keys that must not change', () => {
  it('opens Preview\'s key on main only', () => {
    const key = parse('native-side-by-side.yml').jobs.sign.steps.find(step => step.id === 'key')
    expect(key?.env?.PASSWORD).toBe("${{ github.ref == 'refs/heads/main' && secrets.SIDE_BY_SIDE_KEY_PASSWORD || '' }}")
  })

  it('signs the old app on published runs only', () => {
    const { sign, publish } = parse('android.yml').jobs
    const published = "github.event_name == 'push' || inputs.release_tag != ''"
    expect(sign.if).toBe(published)
    expect(publish.if).toBe(published)
  })
})

// The sign jobs' own scripts, run with a real keytool and gpg on a key made here, and stand-ins
// for apksigner, aapt2 and gh. No Android tool is needed.
describe.runIf(process.platform === 'linux')('the sign jobs\' scripts', () => {
  const root = mkdtempSync(join(tmpdir(), 'sign-jobs-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const preview = parse('native-side-by-side.yml')
  const android = parse('android.yml')
  const script = (workflow: Workflow, match: (step: Step) => boolean) => workflow.jobs.sign?.steps.find(match)?.run ?? 'exit 99'
  const named = (name: string) => (step: Step) => step.name === name
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')

  function sandbox(tools: Record<string, string>) {
    const dir = mkdtempSync(join(root, 'run-'))
    const bin = join(dir, 'sdk/build-tools/99.0.0')
    mkdirSync(bin, { recursive: true })
    mkdirSync(join(dir, 'unsigned'))
    mkdirSync(join(dir, 'path'))
    for (const [name, body] of Object.entries(tools)) {
      const file = join(dir, name === 'gh' ? 'path' : 'sdk/build-tools/99.0.0', name)
      writeFileSync(file, `#!/bin/bash\n${body}\n`)
      chmodSync(file, 0o755)
    }
    const run = (source: string, env: Record<string, string> = {}) => {
      const result = spawnSync('bash', ['-c', source], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${join(dir, 'path')}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          ANDROID_HOME: join(dir, 'sdk'),
          GITHUB_ENV: join(dir, 'github-env'),
          GITHUB_OUTPUT: join(dir, 'github-output'),
          GITHUB_STEP_SUMMARY: join(dir, 'summary'),
          GITHUB_REPOSITORY: 'nekodas-neko/TrainingAi_Open',
          BT: bin,
          ...env,
        },
      })
      return { status: result.status, output: result.stdout + result.stderr }
    }
    const file = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim() : null)
    const keyLeft = () => readdirSync(dir).some(name => name.startsWith('key.'))
    return { dir, run, file, keyLeft }
  }

  describe('Preview: the signing step', () => {
    const PASSWORD = 'made-up-password-for-this-test'
    const KEY_ASSET: string = preview.env!.KEY_ASSET
    const APK_NAME: string = preview.env!.APK_NAME
    const source = script(preview, step => step.id === 'key')
    // `sign` keeps a copy of the key it was given, so two runs can be compared.
    const apksigner = [
      'while [ $# -gt 0 ]; do case "$1" in --ks) KS="$2";; --out) OUT="$2";; esac; shift; done',
      'cp "$KS" "$RUNNER_TEMP/used-key"',
      'keytool -list -keystore "$KS" -storepass "$KS_PASS" -alias preview > /dev/null || exit 4',
      'touch "$OUT"',
    ].join('\n')
    const found = `echo ${KEY_ASSET}`
    const notFound = 'echo "gh: Not Found (HTTP 404)" >&2; exit 1'

    function sign(options: { password?: string; lookup?: string; asset?: string; download?: string }) {
      const box = sandbox({
        apksigner,
        gh: [
          `if [ "$1" = api ]; then ${options.lookup ?? 'echo "gh must not be asked" >&2; exit 9'}; exit 0; fi`,
          options.download ?? `cp "$RUNNER_TEMP/served" "$7/${KEY_ASSET}"`,
        ].join('\n'),
      })
      if (options.asset) copyFileSync(options.asset, join(box.dir, 'served'))
      const result = box.run(source, {
        PASSWORD: options.password ?? PASSWORD,
        RELEASE_TAG: preview.env!.RELEASE_TAG,
        KEY_ASSET,
        APK_NAME,
      })
      return { ...box, ...result, mode: box.file('github-output'), newKey: join(box.dir, 'new-key', KEY_ASSET) }
    }

    const shownOutsideTheMask = (output: string) => output.split('\n').filter(line => !line.startsWith('::add-mask::')).join('\n').includes(PASSWORD)

    it('makes a locked key when the release has none, and opens that same key next time', () => {
      const first = sign({ lookup: notFound })
      expect(first.output).toContain('Created a side-by-side signing key')
      expect(first.status).toBe(0)
      expect(first.mode).toBe('mode=new')
      expect(existsSync(first.newKey)).toBe(true)
      expect(shownOutsideTheMask(first.output)).toBe(false)
      expect(first.keyLeft()).toBe(false)

      const second = sign({ lookup: found, asset: first.newKey })
      expect(second.status).toBe(0)
      expect(second.mode).toBe('mode=existing')
      expect(existsSync(second.newKey)).toBe(false)
      expect(readFileSync(join(second.dir, 'used-key')).equals(readFileSync(join(first.dir, 'used-key')))).toBe(true)
      expect(shownOutsideTheMask(second.output)).toBe(false)
      expect(second.keyLeft()).toBe(false)

      const wrong = sign({ password: 'another-password', lookup: found, asset: first.newKey })
      expect(wrong.status).not.toBe(0)
      expect(wrong.output).toContain('could not be opened')
      expect(existsSync(wrong.newKey)).toBe(false)
      expect(wrong.file(APK_NAME)).toBeNull()
      expect(wrong.keyLeft()).toBe(false)
    }, 120_000)

    it.each([
      ['the release lookup fails', { lookup: 'echo "gh: Server Error (HTTP 502)" >&2; exit 1' }, 'not known whether a key exists'],
      ['the key cannot be downloaded', { lookup: found, download: 'exit 1' }, 'could not be downloaded'],
    ])('stops, and makes no key, when %s', (_case, options, message) => {
      const result = sign(options)
      expect(result.status).not.toBe(0)
      expect(result.output).toContain(message)
      expect(result.file('used-key')).toBeNull()
      expect(existsSync(result.newKey)).toBe(false)
      expect(result.keyLeft()).toBe(false)
    })

    it('signs with a throwaway key, asking GitHub nothing, when there is no password', () => {
      const result = sign({ password: '' })
      expect(result.status).toBe(0)
      expect(result.mode).toBe('mode=throwaway')
      expect(existsSync(result.newKey)).toBe(false)
      expect(result.keyLeft()).toBe(false)
    }, 120_000)
  })

  describe('Preview: the check before upload', () => {
    const PIN: string = preview.env!.PREVIEW_CERT_SHA256 ?? ''
    const REAL: string = android.jobs.sign?.steps.find(step => step.env?.EXPECTED_CERT_SHA256)?.env?.EXPECTED_CERT_SHA256 ?? ''
    const other = 'ab'.repeat(32)
    const check = (cert: string, mode: string, env: Record<string, string> = {}) => {
      const box = sandbox({
        apksigner: `echo "Signer #1 certificate SHA-256 digest: ${cert}"`,
        aapt2: `echo "package: name='com.trainingai.app.preview' versionCode='7' versionName='1.0.0'"; echo "application-label:'TrainingAi Preview'"`,
      })
      writeFileSync(join(box.dir, 'a.apk'), 'apk')
      return box.run(script(preview, step => step.id === 'verify'), {
        APK_NAME: 'a.apk', PACKAGE: preview.env!.PACKAGE, PREVIEW_CERT_SHA256: PIN, EXPECTED_CODE: '7', MODE: mode, ...env,
      }).status
    }

    it('accepts Preview\'s certificate, and any but the real app\'s for a throwaway key', () => {
      expect(preview.env!.PREVIEW_CERT_SHA256).toMatch(/^([0-9a-f]{64})?$/)
      expect(REAL).toMatch(/^[0-9a-f]{64}$/)
      expect(check(PIN || other, 'existing')).toBe(0)
      expect(check(other, 'throwaway')).toBe(0)
    })

    it('refuses another certificate from the stored or a new key, the real app\'s, and another version code', () => {
      expect(check(other, 'existing')).toBe(1)
      expect(check(other, 'new')).toBe(1)
      expect(check(REAL, 'throwaway')).toBe(1)
      expect(check(PIN, 'existing', { EXPECTED_CODE: '8' })).toBe(1)
      // A fork has its own key; an emptied pin is the documented way to replace ours.
      expect(check(other, 'existing', { GITHUB_REPOSITORY: 'someone/fork' })).toBe(0)
      expect(check(other, 'new', { PREVIEW_CERT_SHA256: '' })).toBe(0)
    })
  })

  // Each made-up "APK" holds what the stand-in aapt2 reports for it.
  describe('the package and version code, before the key is used', () => {
    const release = parse('native-release.yml')
    const badging = (pkg: string, code: number | string) =>
      `package: name='${pkg}' versionCode='${code}' versionName='1.0.0'\napplication-label:'Made up'\n`
    const stepRun = (workflow: Workflow) =>
      script(workflow, step => !!step.run?.includes('aapt2" dump badging "$RUNNER_TEMP/unsigned/'))

    // What `dump xmltree` prints for a manifest; `null` makes the read fail.
    const manifest = (...extra: string[]) => [
      'N: android=http://schemas.android.com/apk/res/android (line=1)',
      '  E: manifest (line=1)',
      '    A: http://schemas.android.com/apk/res/android:versionCode(0x0101021b)=7',
      ...extra,
    ].join('\n')
    const MAJOR = '    A: http://schemas.android.com/apk/res/android:versionCodeMajor(0x01010576)=1'
    type Manifests = Record<string, string | null>

    function check(workflow: Workflow, files: Record<string, string>, env: Record<string, string> = {}, manifests: Manifests = {}) {
      const box = sandbox({
        aapt2: [
          'if [ "$2" = xmltree ]; then',
          '  [ "$3 $4" = "--file AndroidManifest.xml" ] && [ -f "$5.xml" ] || { echo "ERROR: no manifest" >&2; exit 1; }',
          '  cat "$5.xml"; exit 0',
          'fi',
          'grep -q "^package:" "$3" || { echo "ERROR: not an APK" >&2; exit 1; }',
          'cat "$3"',
        ].join('\n'),
      })
      for (const [name, body] of Object.entries(files)) {
        writeFileSync(join(box.dir, 'unsigned', name), body)
        const xml = manifests[name] === undefined ? manifest() : manifests[name]
        if (xml !== null) writeFileSync(join(box.dir, 'unsigned', `${name}.xml`), xml)
      }
      return box.run(stepRun(workflow), { PACKAGE: workflow.env?.PACKAGE ?? '', DISPATCHED_CODE: '', ...env })
    }
    const refused = (result: { status: number | null; output: string }, message: string) => {
      expect(result.output).toContain(message)
      expect(result.output).toContain('Nothing was signed.')
      expect(result.status).toBe(1)
    }

    describe('Preview', () => {
      const PACKAGE = 'com.trainingai.app.preview'
      const DAY = 1440
      // Minutes since 2026-01-01, as the build job's "Choose the version code" counts them.
      const now = () => Math.floor((Date.now() / 1000 - 1767225600) / 60)
      const run = (body: string, xml?: string | null) =>
        check(preview, { 'app-release.apk': body }, {}, { 'app-release.apk': xml === undefined ? manifest() : xml })

      it('counts from the same moment the build job does', () => {
        expect(preview.jobs.build.steps.find(step => step.id === 'version')?.run).toContain('1767225600')
        expect(stepRun(preview)).toContain('1767225600')
      })

      it.each([
        ['built just now', 0],
        ['from a runner clock an hour ahead', 60],
        ['that waited hours', -12 * 60],
        ['from a run re-run after 30 days', -30 * DAY],
        ['from the longest run GitHub allows', -35 * DAY],
      ])('accepts a build %s', (_case, offset) => {
        expect(run(badging(PACKAGE, now() + offset)).status).toBe(0)
      })

      it.each([
        ['two days ahead', () => now() + 2 * DAY],
        ['the largest Android takes', () => 2100000000],
        ['91 days old', () => now() - 91 * DAY],
        ['missing', () => ''],
      ])('refuses a version code %s', (_case, code) => {
        refused(run(badging(PACKAGE, code())), 'version code')
      })

      it('refuses the wrong package and output it cannot read', () => {
        refused(run(badging('com.trainingai.app', now())), 'package is \'com.trainingai.app\'')
        refused(run('not an apk'), 'aapt2 could not read')
        refused(run('package: something else entirely\n'), 'package is \'\'')
      })

      it('reads the version code from its own place, whatever the version name holds', () => {
        const named = (code: number, name: string) => `package: name='${PACKAGE}' versionCode='${code}' versionName='${name}'\n`
        refused(run(named(2100000000, `1' versionCode='${now()}`)), 'version code is \'2100000000\'')
        expect(run(named(now(), "1' versionCode='2100000000")).status).toBe(0)
      })

      it('refuses a manifest with versionCodeMajor, or one it cannot read', () => {
        refused(run(badging(PACKAGE, now()), manifest(MAJOR)), 'declares versionCodeMajor')
        refused(run(badging(PACKAGE, now()), null), 'could not read the APK\'s manifest')
      })
    })

    describe('the native release', () => {
      const run = (body: string, dispatched: string) =>
        check(release, { 'app-release.apk': body }, { DISPATCHED_CODE: dispatched })

      it('accepts the dispatched code, from a test build of 1 to a rollback-era one', () => {
        for (const code of ['1', '2561000', '3000499']) expect(run(badging('com.trainingai.app', code), code).status).toBe(0)
      })

      it('refuses another code, one too high, the wrong package and unreadable output', () => {
        refused(run(badging('com.trainingai.app', 2561001), '2561000'), 'version code')
        refused(run(badging('com.trainingai.app', 4000000), '4000000'), 'version code')
        refused(run(badging('com.trainingai.app.preview', 2561000), '2561000'), 'package is')
        refused(run('not an apk', '2561000'), 'aapt2 could not read')
      })

      it('reads the code from its own place, and refuses versionCodeMajor or an unreadable manifest', () => {
        const app = 'com.trainingai.app'
        const quoted = `package: name='${app}' versionCode='4000000' versionName='1' versionCode='2561000'\n`
        refused(run(quoted, '2561000'), 'version code is \'4000000\'')
        for (const [xml, message] of [[manifest(MAJOR), 'declares versionCodeMajor'], [null, 'manifest. Nothing']] as const) {
          refused(check(release, { 'app-release.apk': badging(app, 2561000) }, { DISPATCHED_CODE: '2561000' }, { 'app-release.apk': xml }), message)
        }
      })

      it('takes the number from the dispatch', () => {
        const step = release.jobs.sign.steps.find(candidate => candidate.env?.DISPATCHED_CODE !== undefined)
        expect(step?.env?.DISPATCHED_CODE).toBe('${{ inputs.version_code }}')
      })
    })

    describe('the old app', () => {
      const real = 'com.trainingai.app'
      const dev = 'com.trainingai.app.dev'
      const run = (app: string, devApp: string, dispatched = '') =>
        check(android, { 'app-debug.apk': app, 'app-dev-debug.apk': devApp }, { DISPATCHED_CODE: dispatched })

      it('accepts the formula\'s codes, and a rollback\'s dispatched one', () => {
        for (const code of [1000000, 1561000, 2000000]) expect(run(badging(real, code), badging(dev, code)).status).toBe(0)
        expect(run(badging(real, 2561500), badging(dev, 2561500), '2561500').status).toBe(0)
      })

      it('checks both files', () => {
        const good = [badging(real, 1561000), badging(dev, 1561000)]
        const bad = [
          [badging(dev, 1561000), 'package is'],
          [badging(real, 4000000), 'version code'],
          [badging(real, 999999), 'below 1000000'],
          ['not an apk', 'aapt2 could not read'],
        ]
        for (const [body, message] of bad) refused(run(body, good[1]), message)
        refused(run(good[0], badging(real, 1561000)), 'package is')
        refused(run(good[0], badging(dev, 4000000)), 'version code')
        refused(run(good[0], badging(dev, 999999)), 'below 1000000')
        refused(run(good[0], 'not an apk'), 'aapt2 could not read')
        refused(run(badging(real, 2561500), badging(dev, 1561000), '2561500'), 'not the dispatched')
      })

      it('reads each code from its own place, and refuses versionCodeMajor or an unreadable manifest', () => {
        const good = { 'app-debug.apk': badging(real, 1561000), 'app-dev-debug.apk': badging(dev, 1561000) }
        for (const [name, pkg] of [['app-debug.apk', real], ['app-dev-debug.apk', dev]]) {
          const quoted = `package: name='${pkg}' versionCode='4000000' versionName='1' versionCode='1561000'\n`
          refused(check(android, { ...good, [name]: quoted }), 'version code is \'4000000\'')
          refused(check(android, good, {}, { [name]: manifest(MAJOR) }), `${name} declares versionCodeMajor`)
          refused(check(android, good, {}, { [name]: null }), `could not read ${name}'s manifest`)
        }
      })

      it('takes the override from the dispatch', () => {
        const step = android.jobs.sign.steps.find(candidate => candidate.env?.DISPATCHED_CODE !== undefined)
        expect(step?.env?.DISPATCHED_CODE).toBe('${{ inputs.version_code }}')
      })
    })
  })

  describe('publish compares the signed file', () => {
    const compare = (workflow: Workflow) =>
      workflow.jobs.publish.steps.find(step => step.env?.EXPECTED_SIGNED_SHA256 !== undefined)?.run ?? 'exit 99'
    const record = (workflow: Workflow) => workflow.jobs.sign.steps.find(step => step.id === 'signed')?.run ?? 'exit 99'

    function run(source: string, files: Record<string, string>, env: Record<string, string>) {
      const box = sandbox({})
      for (const [name, body] of Object.entries(files)) writeFileSync(join(box.dir, name), body)
      // The publish job's downloads land in its working directory.
      return { ...box, ...box.run(`cd "$RUNNER_TEMP"\n${source}`, env) }
    }

    it.each([
      ['native-release.yml', parse('native-release.yml').env!.APK_NAME],
      ['native-side-by-side.yml', preview.env!.APK_NAME],
    ])('%s: accepts what sign recorded, and refuses anything else', (file, apk: string) => {
      const workflow = parse(file)
      const signed = run(record(workflow), { [apk]: 'signed' }, { APK_NAME: apk })
      expect(signed.status).toBe(0)
      expect(signed.file('github-output')).toBe(`sha256=${sha('signed')}`)

      const publish = (body: string, expected: string) =>
        run(compare(workflow), { [apk]: body }, { APK_NAME: apk, EXPECTED_SIGNED_SHA256: expected })
      expect(publish('signed', sha('signed')).status).toBe(0)
      for (const [body, expected] of [['swapped', sha('signed')], ['signed', '0'.repeat(64)], ['signed', '']]) {
        const refusal = publish(body, expected)
        expect(refusal.output).toContain('Nothing is published.')
        expect(refusal.status).toBe(1)
      }
    })

    it('android.yml: accepts what sign recorded, and refuses either APK changed or unrecorded', () => {
      const box = sandbox({})
      mkdirSync(join(box.dir, 'signed'))
      writeFileSync(join(box.dir, 'signed/app-debug.apk'), 'real')
      writeFileSync(join(box.dir, 'signed/app-dev-debug.apk'), 'dev')
      expect(box.run(record(android)).status).toBe(0)
      expect(box.file('github-output')).toBe(`sha256=${sha('real')}\ndev_sha256=${sha('dev')}`)

      const files = { 'app-debug.apk': 'real', 'app-dev-debug.apk': 'dev' }
      const good = { EXPECTED_SIGNED_SHA256: sha('real'), EXPECTED_SIGNED_DEV_SHA256: sha('dev') }
      expect(run(compare(android), files, good).status).toBe(0)
      for (const name of Object.keys(good)) {
        for (const value of ['0'.repeat(64), '']) {
          const refusal = run(compare(android), files, { ...good, [name]: value })
          expect(refusal.output).toContain('Nothing is published.')
          expect(refusal.status).toBe(1)
        }
      }
    })
  })

  describe('the old app', () => {
    const apks = ['app-debug.apk', 'app-dev-debug.apk']
    const digest = script(android, named('Check the unsigned APKs and choose the build-tools'))
    const signing = script(android, named('Sign with the stable debug key'))
    const signer = [
      'while [ $# -gt 0 ]; do case "$1" in --ks) KS="$2";; --out) OUT="$2";; --ks-key-alias) ALIAS="$2";; esac; shift; done',
      '/usr/bin/env | /usr/bin/grep -c "^KEY_B64=" > "$RUNNER_TEMP/key-in-env"',
      'keytool -list -keystore "$KS" -storepass android -alias "$ALIAS" > /dev/null || exit 4',
      'echo signed > "$OUT"',
    ].join('\n')
    const box = () => {
      const made = sandbox({ apksigner: signer })
      for (const apk of apks) writeFileSync(join(made.dir, 'unsigned', apk), apk)
      return made
    }
    const key = () => {
      const file = join(mkdtempSync(join(root, 'key-')), 'debug.p12')
      const made = spawnSync('keytool', ['-genkeypair', '-keystore', file, '-storepass', 'android', '-keypass', 'android',
        '-alias', 'androiddebugkey', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '1', '-dname', 'CN=Test'])
      expect(made.status).toBe(0)
      return readFileSync(file).toString('base64')
    }

    it('signs only the APKs the build job made', () => {
      const expected = { EXPECTED_APK_SHA256: sha(apks[0]), EXPECTED_DEV_APK_SHA256: sha(apks[1]) }
      expect(box().run(digest, expected).status).toBe(0)
      for (const name of Object.keys(expected)) {
        for (const value of ['0'.repeat(64), '']) expect(box().run(digest, { ...expected, [name]: value }).status).toBe(1)
      }
    })

    it('signs both with the key, which it keeps from apksigner\'s environment and removes', () => {
      const made = box()
      const secret = key()
      const result = made.run(signing, { KEY_B64: secret })
      expect(result.output).not.toContain(secret)
      expect(result.status).toBe(0)
      for (const apk of apks) expect(made.file(`signed/${apk}`)).toBe('signed')
      expect(made.file('key-in-env')).toBe('0')
      expect(made.keyLeft()).toBe(false)
    }, 60_000)

    it('fails on a malformed secret, signing nothing and leaving no key', () => {
      const made = box()
      expect(made.run(signing, { KEY_B64: '!!not base64!!' }).status).toBe(1)
      expect(made.file(`signed/${apks[0]}`)).toBeNull()
      expect(made.keyLeft()).toBe(false)
    })

    it('leaves the APKs as built when the secret is unset, for the certificate check to refuse', () => {
      const made = box()
      const result = made.run(signing, { KEY_B64: '' })
      expect(result.status).toBe(0)
      expect(result.output).toContain('::warning::ANDROID_DEBUG_KEYSTORE_B64 is not set')
      expect(made.file(`signed/${apks[0]}`)).toBe(apks[0])
    })
  })
})
