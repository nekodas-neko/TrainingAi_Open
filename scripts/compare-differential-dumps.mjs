#!/usr/bin/env node
// Compares two dumps written by `stored-plan-differential-4128.test.ts` (one JSON object per line, keyed by `key`): one made on
// `main`, one on a branch. Prints the byte counts and, for every case, whether it is byte-identical, differs ONLY in the
// record #4128 adds (`liftPreference.generated`, and the `repRange` record it rides with), or differs otherwise.
// Exit code 1 if any case differs otherwise, or the two dumps do not hold the same cases.
//
//   node scripts/compare-differential-dumps.mjs main.jsonl branch.jsonl
import { readFileSync } from 'node:fs'

const [mainPath, branchPath] = process.argv.slice(2)
if (!mainPath || !branchPath) { console.error('usage: compare-differential-dumps.mjs <main.jsonl> <branch.jsonl>'); process.exit(2) }
const read = path => {
  const text = readFileSync(path, 'utf8')
  const byKey = new Map()
  for (const line of text.split('\n')) if (line) byKey.set(JSON.parse(line).key, line)
  return { bytes: Buffer.byteLength(text), byKey }
}
const a = read(mainPath), b = read(branchPath)

// The record #4128 adds, taken out of a case: `generated`, and `repRange` where it sits in a row's `liftPreference`.
const withoutRecord = line => JSON.stringify(JSON.parse(line), (k, v) => {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'liftPreference' in v && v.liftPreference && typeof v.liftPreference === 'object') {
    const { generated: _g, repRange: _r, ...rest } = v.liftPreference
    const out = { ...v }
    if (Object.keys(rest).length > 0) out.liftPreference = rest
    else delete out.liftPreference
    return out
  }
  return v
})

let identical = 0, recordOnly = 0, other = 0, missing = 0
const others = []
for (const [key, line] of a.byKey) {
  const other_ = b.byKey.get(key)
  if (other_ === undefined) { missing++; continue }
  if (other_ === line) identical++
  else if (withoutRecord(other_) === withoutRecord(line)) recordOnly++
  else { other++; others.push(key) }
}
for (const key of b.byKey.keys()) if (!a.byKey.has(key)) missing++
console.log(`main:   ${a.byKey.size} cases, ${a.bytes} bytes`)
console.log(`branch: ${b.byKey.size} cases, ${b.bytes} bytes`)
console.log(`byte-identical: ${identical}`)
console.log(`differ only in the generated record: ${recordOnly}`)
console.log(`differ otherwise: ${other}`)
console.log(`in only one dump: ${missing}`)
for (const k of others.slice(0, 20)) console.log(`  differs: ${k}`)
process.exit(other > 0 || missing > 0 ? 1 : 0)
