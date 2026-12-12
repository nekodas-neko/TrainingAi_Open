#!/usr/bin/env node
/**
 * A source file nothing imports is dead weight that no other guard sees (#3768).
 *
 * TypeScript does not flag an unimported file, lint does not, and its own tests still pass. A scan
 * on 14 Nov found fifteen of them in 4,919 source files, plus a handful only tests reached; they were
 * deleted by hand in #3790 and the follow-up. This check is what keeps the number at zero.
 *
 * WHAT IT FLAGS: a runtime source file under `app/`, `components/`, `lib/`, `hooks/`,
 * `packages/shared/src/` or `mobile/src/` that no NON-test file imports. A file that only a test
 * imports counts as unimported, the same call the issue made: the test is not a user of it.
 *
 * WHAT COUNTS AS AN IMPORT: `import … from`, `import '…'`, `export … from`, `require('…')`, dynamic
 * `import('…')`, `new URL('…', import.meta.url)` (workers), `vi.mock`-style strings are NOT counted.
 * Specifiers resolve through the repo's two aliases (`@/` and `@trainingai/shared/`) and relative
 * paths, with the usual extensions, `index` files and the React Native platform variants
 * (`x.android.ts` is reached by `./x`).
 *
 * ENTRY POINTS, never flagged: Next's special files under `app/` (page, layout, route, …), and the
 * files a framework loads by convention. A file is also treated as referenced when its repo-relative
 * path is written in a script, a workflow, a config file or `package.json`, which is how a worker or
 * a CLI entry is usually wired.
 *
 * KNOWN BLIND SPOT: a file loaded through a string built at run time cannot be seen. Put it in the
 * baseline with the reason beside it in the PR that adds it.
 *
 * `lib/oura-models/` is skipped here: `check-oura-models-dormancy.js` owns that tree.
 *
 * BASELINE `scripts/unused-files-baseline.json` is SHRINK-ONLY, like the repo's other ratchets: a
 * path may leave it, none may join. Delete the file (or import it) and remove its line in the same PR.
 */
'use strict'
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const BASELINE_FILE = 'scripts/unused-files-baseline.json'

const SOURCE_RE = /\.(?:[cm]?[jt]s|[jt]sx)$/
const CANDIDATE_ROOTS = ['app/', 'components/', 'lib/', 'hooks/', 'packages/shared/src/', 'mobile/src/']
const SKIPPED_TREES = ['lib/oura-models/']
const NEXT_ENTRY_RE = /^app\/(?:.*\/)?(?:page|layout|route|loading|error|not-found|template|default|global-error|sitemap|robots|manifest|opengraph-image|twitter-image|icon|apple-icon)\.[jt]sx?$/
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']
const PLATFORMS = ['', '.android', '.ios', '.web', '.native']

function isTest(p) {
  return /(^|\/)(__tests__|__mocks__|__fixtures__|tests|e2e)\//.test(p) || /\.(?:test|spec)\.[jt]sx?$/.test(p) || /\.d\.ts$/.test(p)
}

function isCandidate(p) {
  if (!SOURCE_RE.test(p) || isTest(p)) return false
  if (SKIPPED_TREES.some(t => p.startsWith(t))) return false
  if (p.includes('/migrations/')) return false
  if (p.startsWith('app/') && NEXT_ENTRY_RE.test(p)) return false
  return CANDIDATE_ROOTS.some(r => p.startsWith(r))
}

const SPECIFIER_RES = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s*)?['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]/g,
  /new\s+URL\s*\(\s*['"]([^'"\n]+)['"]\s*,\s*import\.meta\.url/g,
]

function specifiers(text) {
  const out = []
  for (const re of SPECIFIER_RES) for (const m of text.matchAll(re)) out.push(m[1])
  return out
}

/** Every repo path a specifier written in `fromFile` can point at. `has` answers "is this a file". */
function resolve(spec, fromFile, has) {
  let base
  if (spec.startsWith('@/')) base = spec.slice(2)
  else if (spec.startsWith('@trainingai/shared/')) base = 'packages/shared/src/' + spec.slice('@trainingai/shared/'.length)
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec))
  else return []
  const hits = []
  const stems = [base, base.replace(/\.(?:[cm]?js|jsx)$/, '')]
  for (const stem of stems) {
    for (const plat of PLATFORMS) {
      for (const ext of ['', ...EXTENSIONS]) {
        const direct = stem + plat + ext
        if (has(direct)) hits.push(direct)
        const index = stem + '/index' + plat + ext
        if (has(index)) hits.push(index)
      }
    }
  }
  return hits
}

/**
 * The pure core, exported so it can be driven with fixtures.
 *
 * @param files  [path, contents] for every tracked and untracked source file
 * @param extra  [path, contents] for non-source files that may name a path (workflows, configs)
 * @returns sorted repo paths of candidate files nothing imports
 */
function findOrphans(files, extra = []) {
  const known = new Set(files.map(([p]) => p))
  const has = p => known.has(p)
  const imported = new Set()
  for (const [file, text] of files) {
    if (isTest(file)) continue
    for (const spec of specifiers(text)) for (const hit of resolve(spec, file, has)) imported.add(hit)
  }
  const orphans = []
  for (const [file] of files) {
    if (!isCandidate(file) || imported.has(file)) continue
    // A script, workflow or config naming the file by path. Expo's `app.json` lists its config
    // plugins relative to `mobile/` (`./src/...`), so the mobile-relative spelling counts too.
    const mobileRelative = file.startsWith('mobile/') ? file.slice('mobile/'.length) : null
    if (extra.some(([p, t]) => t.includes(file) || (mobileRelative && p.startsWith('mobile/') && t.includes(mobileRelative)))) continue
    orphans.push(file)
  }
  return orphans.sort()
}

function trackedAndUntracked() {
  return execSync('git ls-files --cached --others --exclude-standard', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .trim().split('\n').filter(Boolean)
}

function read(p) {
  try { return fs.readFileSync(p, 'utf8') } catch { return '' }
}

function main() {
  const all = trackedAndUntracked().filter(p => fs.existsSync(p))
  const source = all.filter(p => SOURCE_RE.test(p) && !p.startsWith('docs/')).map(p => [p, read(p)])
  const extra = all
    .filter(p => p !== BASELINE_FILE)
    .filter(p => /^(?:scripts\/|\.github\/|package\.json$|mobile\/(?:app\.|eas|metro|package\.json))/.test(p) || /(?:^|\/)[^/]*\.config\.[^/]+$/.test(p))
    .map(p => [p, read(p)])

  const orphans = findOrphans(source, extra)
  // { "<path>": "<why it is allowed to stay>" }. An entry with no reason is how a ratchet stops ratcheting.
  const baselineMap = JSON.parse(read(BASELINE_FILE) || '{}')
  const baseline = Object.keys(baselineMap)
  const baselineSet = new Set(baseline)

  const added = orphans.filter(p => !baselineSet.has(p))
  const stale = baseline.filter(p => !orphans.includes(p))

  if (added.length) {
    console.error('Source files nothing imports (a test importing it does not count):\n')
    for (const p of added) console.error(`  • ${p}`)
    console.error(`
Either import it from the code that should use it, or delete it together with its tests. A file
that is loaded some way this scan cannot follow (a path built at run time) goes in
${BASELINE_FILE} with the reason in the PR. See #3768.`)
    process.exit(1)
  }
  if (stale.length) {
    console.error(`${BASELINE_FILE} is shrink-only and ${stale.length} entr${stale.length === 1 ? 'y is' : 'ies are'} no longer unimported:\n`)
    for (const p of stale) console.error(`  • ${p}`)
    console.error('\nRemove the line(s) from the baseline in this PR.')
    process.exit(1)
  }
  console.log(`check-unused-files: OK (${orphans.length} known exception${orphans.length === 1 ? '' : 's'} in the baseline, none new)`)
}

if (require.main === module) main()

module.exports = { findOrphans, isCandidate, isTest, specifiers, resolve }
