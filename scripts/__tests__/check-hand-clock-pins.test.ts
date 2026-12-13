/**
 * #4549 — a hand-written midday clock pin in a test, instead of `holdClockAtMiddayOf`.
 *
 * `findHits` is the scanner; the second block builds a small tree in a temp directory (`--root`) and
 * runs the script the way Custom Rules does, so the exit code and the stale-allowlist branch are covered.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { findHits, ALLOWED } = require('../check-hand-clock-pins.js') as {
  findHits: (src: string) => { line: number; text: string }[]
  ALLOWED: Record<string, string>
}

const flagged = [
  ['an offset midday literal', "beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00+10:00`) }) })"],
  ['the midday built from a zone midnight', "beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(dateStrMidnightInTz(today, TZ).getTime() + 12 * 3_600_000) }) })"],
  ['fromZonedTime at 12:00', "vi.useFakeTimers({ toFake: ['Date'], now: fromZonedTime(`${TODAY}T12:00:00`, TZ) })"],
  ['a named MIDDAY constant', "const MIDDAY = new Date(`${today}T12:00:00+10:00`)\nbeforeAll(async () => {\n  vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })\n})"],
  ['a multi-line call with double quotes', 'vi.useFakeTimers({\n  toFake: ["Date"],\n  now: new Date(`${day}T12:00:00Z`),\n})'],
  ['the option order reversed', "vi.useFakeTimers({ now: new Date(`${d}T12:00:00+10:00`), toFake: ['Date'] })"],
  ['the calendar form 12 * 3600000', "vi.useFakeTimers({ toFake: ['Date'], now: new Date(start.getTime() + 12 * 3600000) })"],
  ['a Date-only fake then setSystemTime at a midday', "vi.useFakeTimers({ toFake: ['Date'] })\nvi.setSystemTime(new Date(todayMidnightUtc(TZ).getTime() + 12 * 3_600_000))"],
  ['a Date-only fake then setSystemTime at an offset midday', "vi.useFakeTimers({ toFake: [\"Date\"] })\nvi.setSystemTime(new Date(`${today}T12:00:00+10:00`))"],
  ['a Date-only fake then setSystemTime of a named midday', "const MIDDAY = new Date(`${today}T12:00:00Z`)\nbeforeAll(() => {\n  vi.useFakeTimers({ toFake: ['Date'] })\n  vi.setSystemTime(MIDDAY)\n})"],
] as const

const clean = [
  ['a full fake-timers call', "vi.useFakeTimers({ now: new Date(`${today}T12:00:00+10:00`) })"],
  ['Date and setTimeout faked together', "vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: new Date(`${today}T12:00:00+10:00`) })"],
  ['setSystemTime in a test body', "it('x', () => { vi.setSystemTime(new Date(`${today}T12:00:00+10:00`)) })"],
  ['the helper call', "holdClockAtMiddayOf(today, TZ)"],
  ['a comment quoting the pin', "// vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00+10:00`) })\nconst x = 1"],
  ['a string quoting the pin', "const s = \"vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T12:00:00Z') })\""],
  ['a Date-only pin at another hour', "vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-24T02:00:00Z') })"],
  ['a Date-only pin moved on from the real clock', "vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 60_000 })"],
  ['a Date-only fake with no now', "vi.useFakeTimers({ toFake: ['Date'] })"],
  ['a Date-only fake then setSystemTime at another hour', "vi.useFakeTimers({ toFake: ['Date'] })\nvi.setSystemTime(new Date('2026-11-24T02:00:00Z'))"],
  ['a full fake then setSystemTime at a midday', "vi.useFakeTimers()\nvi.setSystemTime(new Date(`${today}T12:00:00+10:00`))"],
  ['a Date-and-timer fake then setSystemTime at a midday', "vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })\nvi.setSystemTime(new Date(`${today}T12:00:00+10:00`))"],
] as const

describe('check-hand-clock-pins — findHits', () => {
  it.each(flagged)('flags %s', (_name, src) => {
    expect(findHits(src).length).toBe(1)
  })
  it.each(clean)('does not flag %s', (_name, src) => {
    expect(findHits(src)).toEqual([])
  })
  it('reports the line the call is on', () => {
    expect(findHits("const a = 1\n\nvi.useFakeTimers({ toFake: ['Date'], now: new Date(`${d}T12:00:00Z`) })")[0].line).toBe(3)
  })
})

describe('check-hand-clock-pins — the script', () => {
  const script = path.join(__dirname, '..', 'check-hand-clock-pins.js')
  let root: string
  const put = (rel: string, src: string) => {
    const full = path.join(root, rel)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, src)
  }
  const run = (): { code: number; out: string } => {
    try {
      return { code: 0, out: execFileSync('node', [script, '--root', root], { encoding: 'utf8', stdio: 'pipe' }) }
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string }
      return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
    }
  }
  beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'hand-clock-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('passes a tree whose tests call the helper', () => {
    put('lib/__tests__/a.test.ts', "holdClockAtMiddayOf('2026-01-01', 'Australia/Brisbane')\n")
    expect(run().code).toBe(0)
  })
  it('fails on a new hand pin and names the file and line', () => {
    put('lib/__tests__/a.test.ts', "vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T12:00:00Z') })\n")
    const r = run()
    expect(r.code).toBe(1)
    expect(r.out).toContain('lib/__tests__/a.test.ts:1')
  })
  it('does not scan application code or the helper file', () => {
    const pin = "vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T12:00:00Z') })\n"
    put('lib/not-a-test.ts', pin)
    put('lib/__tests__/helpers/hold-clock.ts', pin)
    expect(run().code).toBe(0)
  })
  it('every allowlisted file carries a reason', () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      expect(file).toMatch(/\.test\.ts$/)
      expect(reason.length).toBeGreaterThan(20)
    }
  })
})
