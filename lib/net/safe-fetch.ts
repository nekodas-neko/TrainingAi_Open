import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'

export type SafeFetchFailure =
  | 'bad_url'
  | 'bad_scheme'
  | 'bad_port'
  | 'has_credentials'
  | 'private_address'
  | 'dns_failed'
  | 'too_many_redirects'
  | 'bad_content_type'
  | 'too_large'
  | 'timeout'
  | 'unreachable'
  | 'http_error'

export type SafeFetchResult =
  | { ok: true; text: string; finalUrl: string; contentType: string }
  | { ok: false; reason: SafeFetchFailure; status?: number }

export interface SafeFetchOptions {
  maxBytes?: number
  timeoutMs?: number
  maxRedirects?: number
  /** Lowercased content-type prefixes that are accepted. */
  allowedContentTypes?: readonly string[]
  /** Injectable for tests; defaults to the real resolver. */
  resolve?: (hostname: string) => Promise<string[]>
  /**
   * Injectable for tests; defaults to `pinnedHttpsTransport`. It is handed the addresses that were
   * checked and must connect to one of them, never resolve the name again (#4149).
   */
  fetchImpl?: PinnedTransport
}

/** The addresses `validateHop` checked for this hop, and the name they were checked for. */
export interface PinnedTarget {
  hostname: string
  addresses: readonly string[]
}

export type PinnedTransport = (url: string, init: RequestInit, target: PinnedTarget) => Promise<Response>

const DEFAULTS = {
  // Measured, not guessed: bbcgoodfood.com/recipes/easy-pancakes is 553 KB of markup, and it is
  // not an outlier. A 1 MB cap rejected ordinary recipe pages.
  maxBytes: 3 * 1024 * 1024,
  timeoutMs: 6_000,
  maxRedirects: 3,
  allowedContentTypes: ['text/html', 'application/xhtml+xml'] as const,
}

function ipv4ToInt(a: number, b: number, c: number, d: number): number {
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d
}

function parseIpv4(addr: string): number | null {
  const parts = addr.split('.')
  if (parts.length !== 4) return null
  const nums: number[] = []
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n > 255) return null
    nums.push(n)
  }
  return ipv4ToInt(nums[0], nums[1], nums[2], nums[3])
}

// Everything that is not globally-routable unicast. 100.64/10 is carrier-grade NAT and
// 198.18/15 is the benchmarking range — both reach infrastructure rather than the internet,
// so they are rejected alongside the obvious RFC1918 blocks.
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // cloud instance metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes 255.255.255.255
]

function isPublicIpv4(addr: string): boolean {
  const ip = parseIpv4(addr)
  if (ip === null) return false
  for (const [base, bits] of BLOCKED_V4) {
    const baseInt = parseIpv4(base)
    if (baseInt === null) continue
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    if ((ip & mask) >>> 0 === (baseInt & mask) >>> 0) return false
  }
  return true
}

/**
 * Parse an IPv6 literal into its eight 16-bit groups, or null when it is not one. Handles `::`
 * compression and a trailing dotted quad (`::ffff:127.0.0.1`), so every spelling of an address
 * reaches the same groups. This matters because the URL parser rewrites the host before it gets
 * here: `https://[::ffff:127.0.0.1]/` arrives as `::ffff:7f00:1`, which a pattern looking for a
 * dotted quad never matches (#3673).
 */
function parseIpv6(addr: string): number[] | null {
  let text = addr
  const tail: number[] = []
  const dotted = text.match(/^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (dotted) {
    const v4 = parseIpv4(dotted[2])
    if (v4 === null) return null
    tail.push(v4 >>> 16, v4 & 0xffff)
    text = dotted[1].endsWith('::') ? dotted[1] : dotted[1].slice(0, -1)
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = (part: string): number[] | null => {
    if (part === '') return []
    const out: number[] = []
    for (const g of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null
      out.push(parseInt(g, 16))
    }
    return out
  }
  const head = groups(halves[0])
  if (head === null) return null
  if (halves.length === 1) {
    const all = [...head, ...tail]
    return all.length === 8 ? all : null
  }
  const rest = groups(halves[1])
  if (rest === null) return null
  const known = head.length + rest.length + tail.length
  if (known > 7) return null
  return [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail]
}

const v4From = (hi: number, lo: number): string =>
  `${hi >>> 8}.${hi & 0xff}.${lo >>> 8}.${lo & 0xff}`

/**
 * Judged on the parsed groups, never on the spelling. Any form that carries an IPv4 destination
 * (mapped `::ffff:0:0/96`, compatible `::/96`, SIIT `::ffff:0:0:0/96`, 6to4 `2002::/16`) is judged
 * by the IPv4 rules on the address it carries. Translation and tunnelling prefixes whose IPv4 end
 * cannot be read off reliably (NAT64, Teredo) are refused outright. Anything that does not parse
 * is refused.
 */
function isPublicIpv6(addr: string): boolean {
  const g = parseIpv6(addr.toLowerCase().split('%')[0])
  if (g === null) return false
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0) {
    // ::/96 compatible (this includes `::` and `::1`), ::ffff:0:0/96 mapped, ::ffff:0:0:0/96 SIIT.
    if (g4 === 0 && (g5 === 0 || g5 === 0xffff)) return isPublicIpv4(v4From(g6, g7))
    if (g4 === 0xffff && g5 === 0) return isPublicIpv4(v4From(g6, g7))
    return false // nothing else in ::/64 is routable unicast
  }
  // The rest of ::/8 (0000–00ff) is reserved by IANA and is not routable unicast: this is what is
  // left of it once ::/64 (above), 64:ff9b::/96 (NAT64) and 100::/64 (discard) are accounted for.
  if ((g0 & 0xff00) === 0) return false
  if (g0 === 0x2002) return isPublicIpv4(v4From(g1, g2)) // 6to4 carries its IPv4 in groups 1–2
  if (g0 === 0x64 && g1 === 0xff9b) return false // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (g0 === 0x2001 && g1 === 0) return false // Teredo 2001::/32
  if (g0 === 0x2001 && g1 === 2 && g2 === 0) return false // 2001:2::/48 benchmarking (RFC 5180)
  if (g0 === 0x2001 && g1 === 0x0db8) return false // documentation
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return false // 3fff::/20 documentation (RFC 9637)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false // discard 100::/64
  if ((g0 & 0xfe00) === 0xfc00) return false // fc00::/7 unique-local
  if ((g0 & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return false // fec0::/10 site-local (deprecated, still private)
  if ((g0 & 0xff00) === 0xff00) return false // ff00::/8 multicast
  return true
}

export function isPublicAddress(addr: string): boolean {
  return addr.includes(':') ? isPublicIpv6(addr) : isPublicIpv4(addr)
}

/**
 * A `lookup` for `https.request` that answers with the addresses that were checked, whatever name it
 * is asked about, and never touches the resolver. Both shapes of the callback are served: Node's
 * connect path asks for `all: true` when it tries several families in turn.
 */
export function pinnedLookup(addresses: readonly string[]) {
  const entries = addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 }))
  return (
    _hostname: string,
    options: { all?: boolean } | number | undefined,
    cb: (err: Error | null, address?: unknown, family?: number) => void,
  ): void => {
    const all = typeof options === 'object' && options !== null && options.all === true
    if (entries.length === 0) return cb(new Error('no checked address'))
    if (all) cb(null, entries)
    else cb(null, entries[0].address, entries[0].family)
  }
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304])

/**
 * The default transport: `https.request` with `lookup` pinned to the checked addresses. The URL's
 * hostname stays as the Host header and the TLS server name, so the certificate is still verified
 * against the name; only the address underneath it is fixed. No redirect is followed here.
 */
export const pinnedHttpsTransport: PinnedTransport = (rawUrl, init, target) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(rawUrl)
    const hostname = url.hostname.replace(/^\[|\]$/g, '')
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((v, k) => { headers[k] = v })
    const req = httpsRequest({
      protocol: 'https:',
      hostname,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers,
      // The default agent pools keep-alive sockets by host:port, not by the pinned address, and would
      // let an inherited proxy setting resolve the name itself. One request, one fresh socket.
      agent: false,
      lookup: pinnedLookup(target.addresses) as never,
      // A literal address has no name to verify; a DNS name is verified as itself.
      ...(isIP(hostname) === 0 ? { servername: hostname } : {}),
      signal: init.signal ?? undefined,
    })
    req.on('error', reject)
    req.on('response', (res) => {
      const responseHeaders = new Headers()
      for (const [k, v] of Object.entries(res.headers)) {
        if (Array.isArray(v)) v.forEach(x => responseHeaders.append(k, x))
        else if (v !== undefined) responseHeaders.set(k, v)
      }
      const status = res.statusCode ?? 0
      if (NULL_BODY_STATUS.has(status)) { res.resume(); resolve(new Response(null, { status, headers: responseHeaders })); return }
      resolve(new Response(Readable.toWeb(res) as ReadableStream, { status, headers: responseHeaders }))
    })
    req.end()
  })

async function defaultResolve(hostname: string): Promise<string[]> {
  const results = await lookup(hostname, { all: true })
  return results.map((r) => r.address)
}

/** Rejects with `{ deadline: true }` when `signal` fires before `work` settles; never leaves `work` unhandled. */
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  work.catch(() => {})
  if (signal.aborted) return Promise.reject({ deadline: true })
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject({ deadline: true })
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      v => { signal.removeEventListener('abort', onAbort); resolve(v) },
      e => { signal.removeEventListener('abort', onAbort); reject(e) },
    )
  })
}

/**
 * Validate one hop: https only, no credentials, port 443, and every address the hostname
 * resolves to must be globally routable. Rejecting on the hostname alone is not enough —
 * a public name can resolve to 169.254.169.254.
 */
async function validateHop(
  raw: string,
  resolve: (h: string) => Promise<string[]>,
  deadline: AbortSignal,
): Promise<{ ok: true; url: URL; addresses: string[] } | { ok: false; reason: SafeFetchFailure }> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: 'bad_url' }
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'bad_scheme' }
  if (url.username || url.password) return { ok: false, reason: 'has_credentials' }
  if (url.port && url.port !== '443') return { ok: false, reason: 'bad_port' }

  // A literal IP in the URL never reaches the resolver, so check it directly first.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (/^[\d.]+$/.test(host) || host.includes(':')) {
    return isPublicAddress(host) ? { ok: true, url, addresses: [host] } : { ok: false, reason: 'private_address' }
  }

  // The lookup has no timeout of its own, so a resolver that never answers would hold the request
  // past the limit that bounds the fetch. It shares the fetch's deadline and ends in `timeout`.
  let addresses: string[]
  try {
    addresses = await withDeadline(resolve(host), deadline)
  } catch (err) {
    return { ok: false, reason: (err as { deadline?: true })?.deadline ? 'timeout' : 'dns_failed' }
  }
  if (addresses.length === 0) return { ok: false, reason: 'dns_failed' }
  if (!addresses.every(isPublicAddress)) return { ok: false, reason: 'private_address' }
  return { ok: true, url, addresses }
}

/**
 * Fetch a user-supplied URL with SSRF guards. The server sits on Railway's private network
 * with the database on it, so this fails closed at every step: scheme, port, resolved
 * address, each redirect hop, response size, and content type.
 *
 * Each hop resolves the name once, checks every address, and then connects to those addresses and
 * to nothing else (`pinnedHttpsTransport`), so a name whose answer changes between the check and the
 * connection (DNS rebinding) cannot send the request somewhere that was not checked. Host and TLS
 * server name stay the URL's own, so the certificate is still verified against the name (#4149).
 */
export async function fetchPublicUrl(raw: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const maxBytes = opts.maxBytes ?? DEFAULTS.maxBytes
  const timeoutMs = opts.timeoutMs ?? DEFAULTS.timeoutMs
  const maxRedirects = opts.maxRedirects ?? DEFAULTS.maxRedirects
  const allowed = opts.allowedContentTypes ?? DEFAULTS.allowedContentTypes
  const resolve = opts.resolve ?? defaultResolve
  const doFetch = opts.fetchImpl ?? pinnedHttpsTransport

  const deadline = AbortSignal.timeout(timeoutMs)
  let current = raw

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const checked = await validateHop(current, resolve, deadline)
    if (!checked.ok) return { ok: false, reason: checked.reason }

    let res: Response
    try {
      res = await doFetch(checked.url.toString(), {
        redirect: 'manual',
        signal: deadline,
        headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'TrainingAI-RecipeReader/1.0' },
      }, { hostname: checked.url.hostname, addresses: checked.addresses })
    } catch (err) {
      return { ok: false, reason: deadline.aborted || (err as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!location) return { ok: false, reason: 'http_error', status: res.status }
      // A Location the URL parser refuses (`https://`, `http://[`) is the remote's fault, not ours: it
      // used to throw out of this function and surface as a 502 from the caller.
      try {
        current = new URL(location, checked.url).toString()
      } catch {
        return { ok: false, reason: 'bad_url' }
      }
      continue
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      return { ok: false, reason: 'http_error', status: res.status }
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!allowed.some((t) => contentType.startsWith(t))) {
      await res.body?.cancel().catch(() => {})
      return { ok: false, reason: 'bad_content_type' }
    }

    const declared = res.headers.get('content-length')
    if (declared && Number(declared) > maxBytes) {
      await res.body?.cancel().catch(() => {})
      return { ok: false, reason: 'too_large' }
    }

    const reader = res.body?.getReader()
    if (!reader) return { ok: false, reason: 'unreachable' }
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          return { ok: false, reason: 'too_large' }
        }
        chunks.push(value)
      }
    } catch {
      return { ok: false, reason: deadline.aborted ? 'timeout' : 'unreachable' }
    }

    return {
      ok: true,
      text: Buffer.concat(chunks).toString('utf8'),
      finalUrl: checked.url.toString(),
      contentType,
    }
  }

  return { ok: false, reason: 'too_many_redirects' }
}
