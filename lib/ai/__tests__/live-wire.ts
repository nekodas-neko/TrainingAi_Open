// #4504 — the hard stop at the wire for the live measurement (#4505).
//
// ⚠️ This is the guard that holds the owner's ceiling, so it depends on nothing beside it: not on the
// cap's JSON store (which fails open), not on `NODE_ENV`, not on any Railway variable, not on the
// arithmetic over worst cases that `LiveRun` does as a courtesy. It wraps `globalThis.fetch` and counts
// every ATTEMPT to any host but this machine (a refused connection counts; so does every retry the SDK makes). When
// the count has reached the ceiling it throws BEFORE sending and latches: nothing more leaves for the rest
// of the process, whatever retries.
//
// The count is kept in memory and in a file of this harness's own, so the file survives the process:
// a file left behind by a finished or partly finished run closes the gate (`liveGate`) until a person
// deletes it on purpose. This module makes no request itself.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

type Env = Record<string, string | undefined>

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1'])

/**
 * Fails closed: during a live run every `fetch` attempt is counted unless it is plainly to this machine
 * (`localhost`, `127.0.0.1`, `::1`). The model's host is not named, so a trailing dot, user-info, a regional
 * or `aiplatform` host, a bare IP or a `//host` form is counted like any other. A URL that cannot be read is
 * counted too.
 */
export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url, 'http://localhost').hostname.toLowerCase().replace(/^\[|\]$/g, '')
    return LOOPBACK.has(host)
  } catch {
    return false
  }
}

/** Where the harness keeps its own count. `LIVE_AI_COUNT_FILE` overrides it (tests do). */
export function wireCountFile(env: Env = process.env): string {
  return env.LIVE_AI_COUNT_FILE?.trim() || path.join(os.tmpdir(), 'trainingai-live-ai-wire-count.json')
}

/** Why the count file cannot be used for a run, or null when it can: it must be absent, and its folder must take a write, a read-back and a delete. */
export function countFileProblem(env: Env = process.env): string | null {
  const file = wireCountFile(env)
  if (fs.existsSync(file)) return `the harness's own count file ${file} exists: a run has started before. Delete it on purpose to run again`
  const probe = `${file}.probe-${process.pid}`
  const mark = `probe-${Date.now()}-${Math.random()}`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(probe, mark)
    const back = fs.readFileSync(probe, 'utf8')
    fs.unlinkSync(probe)
    if (back !== mark) return `the harness's own count file ${file} cannot be read back`
  } catch {
    try { fs.unlinkSync(probe) } catch { /* nothing to remove */ }
    return `the harness's own count file ${file} cannot be written`
  }
  return null
}

/** Thrown, before anything is sent, when the guard refuses an attempt. Carries no URL, header or body. */
export class WireStopError extends Error {
  constructor(why: string) {
    super(`live harness wire stop: ${why}`)
    this.name = 'WireStopError'
  }
}

export interface Wire {
  /** Attempts to reach the model so far (sent, and refused connections). Never counts an attempt the guard stopped. */
  attempts(): number
  /** One entry per attempt, in order: the HTTP status, or 0 when no answer came back. */
  statuses(): number[]
  /** Whether Google has refused on billing (a depleted balance). */
  billing(): boolean
  /** Whether the guard has stopped an attempt: from then on nothing leaves. */
  latched(): boolean
  /** Puts the original `fetch` back. The count file stays. */
  dispose(): void
}

function readAttempts(file: string): number {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  const n = (parsed as { attempts?: unknown } | null)?.attempts
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new Error('count file is corrupt')
  return n
}

/**
 * Installs the guard. Creates the count file (it must not exist), writes it and reads it back before
 * returning; throws, with `fetch` untouched, when it cannot. Install it before any route is imported.
 */
/** How long the guard waits for an error reply's body when it looks for a billing refusal. */
const BILLING_READ_MS = 2000

/** The URL `fetch` will use for `input`, as `fetch` itself would read it; null when it cannot be read. */
function urlOf(input: unknown): string | null {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  const url = (input as { url?: unknown } | null)?.url
  if (typeof url === 'string') return url
  // Anything else `fetch` turns into a string (an object with `toString`, a URL from another realm).
  try { return String(input) } catch { return null }
}

export function installWire(opts: { env?: Env; ceiling: number; billingReadMs?: number }): Wire {
  const env = opts.env ?? process.env
  const file = wireCountFile(env)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ attempts: 0 }), { flag: 'wx' })
  if (readAttempts(file) !== 0) throw new Error('live harness: the count file did not read back')

  const original = globalThis.fetch
  let attempts = 0
  let latched = false
  let billing = false
  const statuses: number[] = []

  const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // A destination that cannot be read is counted like any other: only a URL that is plainly this
    // machine goes through uncounted.
    const url = urlOf(input)
    if (url !== null && isLoopbackUrl(url)) return original(input, init)
    if (latched) throw new WireStopError('the ceiling was reached; nothing more is sent')
    // Another writer of the file (a second process) counts too: take the larger total.
    let seen: number
    try { seen = Math.max(attempts, readAttempts(file)) } catch { latched = true; throw new WireStopError('the count file cannot be read') }
    if (seen >= opts.ceiling) { latched = true; throw new WireStopError(`${opts.ceiling} requests have been attempted`) }
    attempts = seen + 1
    try { fs.writeFileSync(file, JSON.stringify({ attempts })) } catch { latched = true; throw new WireStopError('the count file cannot be written') }
    let res: Response
    try {
      res = await original(input, init)
    } catch (e) {
      statuses.push(0)
      throw e
    }
    statuses.push(res.status)
    if (!res.ok) {
      try {
        const { isAiBillingError } = await import('@/lib/ai/provider-paused')
        // Google's error bodies are small. The wait is bounded all the same, so a body that dribbles or
        // never ends cannot hold the reply back: it is then read as "not a billing refusal".
        const body = await Promise.race([
          res.clone().text().catch(() => null),
          new Promise<null>(resolve => { setTimeout(() => resolve(null), opts.billingReadMs ?? BILLING_READ_MS).unref?.() }),
        ])
        if (body !== null && isAiBillingError({ statusCode: res.status, message: '', responseBody: body })) {
          // Mid-turn too: the SDK's own retries of this turn find the wire latched, so nothing more leaves.
          billing = true
          latched = true
        }
      } catch { /* an unreadable error body is not a billing signal */ }
    }
    return res
  }
  globalThis.fetch = guarded as typeof fetch

  return {
    attempts: () => attempts,
    statuses: () => statuses,
    billing: () => billing,
    latched: () => latched,
    dispose: () => { if (globalThis.fetch === (guarded as typeof fetch)) globalThis.fetch = original },
  }
}
