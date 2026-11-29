import { describe, it, expect, vi } from 'vitest'
import { Readable } from 'node:stream'
import { fetchPublicUrl, isPublicAddress, pinnedLookup } from '../safe-fetch'

// Nothing here touches the network: DNS and fetch are both injected. The five cases the
// backlog entry names as acceptance criteria are the five `describe`s below.

function page(body: string, headers: Record<string, string> = {}) {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html', ...headers } })
}

const publicDns = async () => ['93.184.216.34']

describe('isPublicAddress', () => {
  it('rejects every private, loopback and link-local IPv4 range', () => {
    for (const addr of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
                        '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '255.255.255.255']) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
  })

  it('accepts ordinary public IPv4', () => {
    for (const addr of ['93.184.216.34', '8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.255.255']) {
      expect(isPublicAddress(addr), addr).toBe(true)
    }
  })

  it('rejects loopback, unique-local and link-local IPv6, including IPv4-mapped forms', () => {
    for (const addr of ['::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1',
                        '::ffff:127.0.0.1', '::ffff:169.254.169.254']) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
    expect(isPublicAddress('2606:4700::1111')).toBe(true)
  })

  // #3673: the URL parser rewrites `[::ffff:127.0.0.1]` to `[::ffff:7f00:1]`, and a guard that
  // only recognised the dotted spelling let every hex spelling of a private IPv4 through.
  it('judges every spelling of an IPv6 address that carries an IPv4 destination by that destination', () => {
    for (const addr of [
      '::ffff:7f00:1', '::ffff:a00:1', '::ffff:a9fe:a9fe', '::ffff:c0a8:101', // mapped, hex
      '0:0:0:0:0:ffff:7f00:1', '0000:0000:0000:0000:0000:ffff:127.0.0.1', '::FFFF:7F00:1',
      '::7f00:1', '::127.0.0.1', '::a9fe:a9fe', '0:0:0:0:0:0:0:1', // compatible
      '::ffff:0:7f00:1', '::ffff:0:127.0.0.1', // SIIT
      '2002:7f00:1::', '2002:a9fe:a9fe::1', '2002:c0a8:101::', // 6to4
      '64:ff9b::7f00:1', '64:ff9b::8.8.8.8', '64:ff9b:1::1', '2001:0:4136:e378::1', // NAT64, Teredo
      '2001:db8::1', '100::1', 'fec0::1', '::2', '::1:0:0:0', // documentation, discard, site-local, rest of ::/64
    ]) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
  })

  it('still accepts a public IPv4 carried in a mapped or 6to4 address, and ordinary public IPv6', () => {
    for (const addr of ['::ffff:5db8:d822', '::ffff:93.184.216.34', '2002:5db8:d822::1',
                        '2606:4700:4700::1111', '2a00:1450:4001:82b::200e']) {
      expect(isPublicAddress(addr), addr).toBe(true)
    }
  })

  it('refuses anything that does not parse as an address', () => {
    for (const addr of ['::ffff:999.0.0.1', '1:2:3:4:5:6:7:8:9', '1::2::3', 'gggg::1', '::12345', '1:2:3:4:5:6:7']) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
  })
})

describe('scheme', () => {
  it('rejects http://', async () => {
    const r = await fetchPublicUrl('http://example.com/recipe', {
      resolve: publicDns,
      fetchImpl: async () => page('<html></html>'),
    })
    expect(r).toEqual({ ok: false, reason: 'bad_scheme' })
  })

  it('rejects file:, gopher: and data:', async () => {
    for (const url of ['file:///etc/passwd', 'gopher://example.com/', 'data:text/html,<b>x</b>']) {
      const r = await fetchPublicUrl(url, { resolve: publicDns, fetchImpl: async () => page('') })
      expect(r.ok, url).toBe(false)
      if (!r.ok) expect(['bad_scheme', 'bad_url']).toContain(r.reason)
    }
  })

  it('rejects a non-443 port and embedded credentials', async () => {
    const port = await fetchPublicUrl('https://example.com:8080/x', { resolve: publicDns })
    expect(port).toEqual({ ok: false, reason: 'bad_port' })
    const creds = await fetchPublicUrl('https://user:pw@example.com/x', { resolve: publicDns })
    expect(creds).toEqual({ ok: false, reason: 'has_credentials' })
  })
})

describe('private addresses', () => {
  it('rejects a literal private host without consulting DNS', async () => {
    let resolved = false
    const r = await fetchPublicUrl('https://127.0.0.1/recipe', {
      resolve: async () => { resolved = true; return ['93.184.216.34'] },
      fetchImpl: async () => page(''),
    })
    expect(r).toEqual({ ok: false, reason: 'private_address' })
    expect(resolved).toBe(false)
  })

  it('rejects an IPv4-mapped IPv6 literal after the URL parser has rewritten it to hex', async () => {
    for (const url of ['https://[::ffff:127.0.0.1]/', 'https://[::ffff:10.0.0.1]/x', 'https://[::ffff:169.254.169.254]/latest',
                       'https://[::127.0.0.1]/', 'https://[0:0:0:0:0:ffff:7f00:1]/', 'https://[2002:7f00:1::]/']) {
      let fetched = false
      const r = await fetchPublicUrl(url, {
        resolve: publicDns,
        fetchImpl: async () => { fetched = true; return page('') },
      })
      expect(r, url).toEqual({ ok: false, reason: 'private_address' })
      expect(fetched, url).toBe(false)
    }
  })

  it('rejects a public hostname that resolves to a private address', async () => {
    const r = await fetchPublicUrl('https://evil.example/recipe', {
      resolve: async () => ['169.254.169.254'],
      fetchImpl: async () => page(''),
    })
    expect(r).toEqual({ ok: false, reason: 'private_address' })
  })

  it('rejects when only one of several resolved addresses is private', async () => {
    const r = await fetchPublicUrl('https://evil.example/recipe', {
      resolve: async () => ['93.184.216.34', '10.0.0.5'],
      fetchImpl: async () => page(''),
    })
    expect(r).toEqual({ ok: false, reason: 'private_address' })
  })
})

describe('redirects', () => {
  it('re-validates each hop, so a redirect into the metadata service is rejected', async () => {
    const r = await fetchPublicUrl('https://recipes.example/r/1', {
      resolve: async (host) => (host === 'recipes.example' ? ['93.184.216.34'] : ['169.254.169.254']),
      fetchImpl: async (input) => {
        const url = String(input)
        if (url.includes('recipes.example')) {
          return new Response(null, { status: 302, headers: { location: 'https://metadata.example/latest' } })
        }
        return page('<html>secret</html>')
      },
    })
    expect(r).toEqual({ ok: false, reason: 'private_address' })
  })

  it('follows a permitted redirect and reports the final URL', async () => {
    const r = await fetchPublicUrl('https://recipes.example/r/1', {
      resolve: publicDns,
      fetchImpl: async (input) => String(input).endsWith('/r/1')
        ? new Response(null, { status: 301, headers: { location: '/r/1-final' } })
        : page('<html>ok</html>'),
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.finalUrl).toBe('https://recipes.example/r/1-final')
  })

  it('gives up rather than looping forever', async () => {
    const r = await fetchPublicUrl('https://recipes.example/a', {
      resolve: publicDns,
      maxRedirects: 2,
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://recipes.example/b' } }),
    })
    expect(r).toEqual({ ok: false, reason: 'too_many_redirects' })
  })
})

describe('response bounds', () => {
  it('rejects an oversized body even when content-length lies', async () => {
    const big = 'x'.repeat(4096)
    const r = await fetchPublicUrl('https://recipes.example/r', {
      resolve: publicDns,
      maxBytes: 1024,
      fetchImpl: async () => page(big),
    })
    expect(r).toEqual({ ok: false, reason: 'too_large' })
  })

  it('rejects an oversized declared content-length before reading', async () => {
    const r = await fetchPublicUrl('https://recipes.example/r', {
      resolve: publicDns,
      maxBytes: 1024,
      fetchImpl: async () => page('small', { 'content-length': '999999' }),
    })
    expect(r).toEqual({ ok: false, reason: 'too_large' })
  })

  it('rejects a non-HTML content type', async () => {
    const r = await fetchPublicUrl('https://recipes.example/r.pdf', {
      resolve: publicDns,
      fetchImpl: async () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }),
    })
    expect(r).toEqual({ ok: false, reason: 'bad_content_type' })
  })

  it('reports an HTTP error with its status rather than a body', async () => {
    const r = await fetchPublicUrl('https://recipes.example/gone', {
      resolve: publicDns,
      fetchImpl: async () => new Response('not found', { status: 404, headers: { 'content-type': 'text/html' } }),
    })
    expect(r).toEqual({ ok: false, reason: 'http_error', status: 404 })
  })

  it('returns the page on the happy path', async () => {
    const r = await fetchPublicUrl('https://recipes.example/r', {
      resolve: publicDns,
      fetchImpl: async () => page('<html><body>Recipe</body></html>'),
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.text).toContain('Recipe')
      expect(r.contentType).toBe('text/html')
    }
  })

  it('surfaces a DNS failure as its own reason, not as a crash', async () => {
    const r = await fetchPublicUrl('https://nope.example/r', {
      resolve: async () => { throw new Error('ENOTFOUND') },
    })
    expect(r).toEqual({ ok: false, reason: 'dns_failed' })
  })
})

// #3673 item 3, the hostile spellings the first fix did not pin down. None of these needs a network:
// the URL parser turns the numeric forms into a dotted quad before the guard sees them, and a name
// goes to the injected resolver.
describe('hostile spellings of a private destination (#3673)', () => {
  const never = async () => { throw new Error('the fetch must not be reached') }

  it('refuses a zone id and upper case on a literal the parser lets through', () => {
    for (const addr of ['::ffff:7f00:1%eth0', '::FFFF:A9FE:A9FE%25eth0', 'FE80::1%en0']) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
  })

  it('refuses decimal, octal, hex and short IPv4 forms, with and without a trailing dot', async () => {
    for (const url of ['https://2130706433/', 'https://0x7f.1/', 'https://017700000001/', 'https://127.1/', 'https://0/',
                       'https://127.0.0.1./', 'https://0xa9fea9fe/', 'https://[::ffff:127.0.0.1]:443/']) {
      const r = await fetchPublicUrl(url, { resolve: publicDns, fetchImpl: never })
      expect(r, url).toEqual({ ok: false, reason: 'private_address' })
    }
  })

  it('refuses a name that resolves to an IPv6 spelling of a private IPv4, in either form', async () => {
    for (const address of ['::ffff:7f00:1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', '64:ff9b::7f00:1', '::1']) {
      const r = await fetchPublicUrl('https://evil.example/', { resolve: async () => [address], fetchImpl: never })
      expect(r, address).toEqual({ ok: false, reason: 'private_address' })
    }
  })

  it('refuses a redirect to a mapped literal, whichever way it is spelled', async () => {
    for (const location of ['https://[::ffff:169.254.169.254]/', 'https://[::ffff:a9fe:a9fe]/', 'https://2130706433/']) {
      let hops = 0
      const r = await fetchPublicUrl('https://ok.example/', {
        resolve: publicDns,
        fetchImpl: async () => { hops++; return new Response(null, { status: 302, headers: { location } }) },
      })
      expect(r, location).toEqual({ ok: false, reason: 'private_address' })
      expect(hops, location).toBe(1)
    }
  })

  it('resolves a trailing-dot name and an IDN host by their ASCII form, and refuses them if they resolve privately', async () => {
    const seen: string[] = []
    for (const url of ['https://localhost./', 'https://münchen.example/']) {
      const r = await fetchPublicUrl(url, { resolve: async (h) => { seen.push(h); return ['127.0.0.1'] }, fetchImpl: never })
      expect(r, url).toEqual({ ok: false, reason: 'private_address' })
    }
    expect(seen).toEqual(['localhost.', 'xn--mnchen-3ya.example'])
  })

  it('refuses userinfo and any port but 443 before it resolves anything', async () => {
    let resolved = false
    const resolve = async () => { resolved = true; return ['93.184.216.34'] }
    expect(await fetchPublicUrl('https://user:pw@example.com/', { resolve, fetchImpl: never })).toEqual({ ok: false, reason: 'has_credentials' })
    expect(await fetchPublicUrl('https://example.com:8443/', { resolve, fetchImpl: never })).toEqual({ ok: false, reason: 'bad_port' })
    expect(resolved).toBe(false)
  })
})

// #3673 review round. No host is contacted: DNS and fetch are injected.
describe('a malformed redirect and a resolver that never answers (#3673 review)', () => {
  it('a Location the URL parser refuses is bad_url, not a throw', async () => {
    for (const location of ['https://', 'http://[', 'https://exa mple.com/', 'https://[::1', 'https://:443/']) {
      let hops = 0
      const r = await fetchPublicUrl('https://ok.example/', {
        resolve: publicDns,
        fetchImpl: async () => { hops++; return new Response(null, { status: 302, headers: { location } }) },
      })
      expect(r, location).toEqual({ ok: false, reason: 'bad_url' })
      expect(hops, location).toBe(1)
    }
  })

  it('a resolver that never answers ends in a refusal within the limit, and the fetch is never made', async () => {
    let fetched = false
    const started = Date.now()
    const r = await fetchPublicUrl('https://silent.example/', {
      timeoutMs: 80,
      resolve: () => new Promise<string[]>(() => {}),
      fetchImpl: async () => { fetched = true; return page('') },
    })
    expect(r).toEqual({ ok: false, reason: 'timeout' })
    expect(fetched).toBe(false)
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('a resolver that answers late, on a redirect hop, uses what is left of the same limit', async () => {
    const started = Date.now()
    const r = await fetchPublicUrl('https://ok.example/', {
      timeoutMs: 120,
      resolve: (host) => host === 'ok.example' ? Promise.resolve(['93.184.216.34']) : new Promise<string[]>(() => {}),
      fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://slow.example/' } }),
    })
    expect(r).toEqual({ ok: false, reason: 'timeout' })
    expect(Date.now() - started).toBeLessThan(1500)
  })

  it('a resolver that fails is still dns_failed, and one that rejects after the limit is not an unhandled rejection', async () => {
    expect(await fetchPublicUrl('https://x.example/', { resolve: async () => { throw new Error('nx') }, fetchImpl: async () => page('') }))
      .toEqual({ ok: false, reason: 'dns_failed' })
    const r = await fetchPublicUrl('https://x.example/', {
      timeoutMs: 40,
      resolve: () => new Promise<string[]>((_res, rej) => setTimeout(() => rej(new Error('late')), 120)),
      fetchImpl: async () => page(''),
    })
    expect(r).toEqual({ ok: false, reason: 'timeout' })
    await new Promise(res => setTimeout(res, 200))
  })
})

// #4149 — the address that was checked is the address that is connected to.
describe('pinning the checked address (DNS rebinding)', () => {
  // Answers with a public address the first time and a metadata address after that.
  function rebindingResolver() {
    const calls: string[] = []
    const resolve = async (host: string) => {
      calls.push(host)
      return calls.length === 1 ? ['93.184.216.34'] : ['169.254.169.254']
    }
    return { resolve, calls }
  }

  it('hands the transport the first, checked address, and resolves the name once per hop', async () => {
    const { resolve, calls } = rebindingResolver()
    const seen: { url: string; addresses: readonly string[]; hostname: string }[] = []
    const r = await fetchPublicUrl('https://recipes.example.com/pancakes', {
      resolve,
      fetchImpl: async (url, _init, target) => { seen.push({ url, ...target }); return page('<html>ok</html>') },
    })
    expect(r.ok).toBe(true)
    expect(calls).toEqual(['recipes.example.com'])
    expect(seen).toEqual([{ url: 'https://recipes.example.com/pancakes', hostname: 'recipes.example.com', addresses: ['93.184.216.34'] }])
  })

  it('pins each redirect hop to its own checked address, and refuses a hop whose answer is private', async () => {
    const answers: Record<string, string[][]> = {
      'a.example.com': [['93.184.216.34']],
      'b.example.com': [['169.254.169.254']],
    }
    const resolve = async (h: string) => answers[h].shift() ?? ['10.0.0.1']
    const targets: string[] = []
    const r = await fetchPublicUrl('https://a.example.com/', {
      resolve,
      fetchImpl: async (url, _i, target) => {
        targets.push(`${target.hostname}@${target.addresses.join(',')}`)
        return new Response(null, { status: 302, headers: { location: 'https://b.example.com/x' } })
      },
    })
    expect(r).toEqual({ ok: false, reason: 'private_address' })
    expect(targets).toEqual(['a.example.com@93.184.216.34'])
  })

  it('pins a redirect to a public hop to that hop\'s checked address, not the first hop\'s', async () => {
    const resolve = async (h: string) => (h === 'a.example.com' ? ['93.184.216.34'] : ['8.8.8.8'])
    const targets: string[] = []
    const r = await fetchPublicUrl('https://a.example.com/', {
      resolve,
      fetchImpl: async (url, _i, target) => {
        targets.push(`${target.hostname}@${target.addresses.join(',')}`)
        return targets.length === 1
          ? new Response(null, { status: 301, headers: { location: 'https://b.example.com/y' } })
          : page('<html>done</html>')
      },
    })
    expect(r.ok).toBe(true)
    expect(targets).toEqual(['a.example.com@93.184.216.34', 'b.example.com@8.8.8.8'])
  })

  it('pins a literal address to itself', async () => {
    const seen: (readonly string[])[] = []
    await fetchPublicUrl('https://[2606:4700:4700::1111]/', {
      resolve: async () => { throw new Error('must not resolve a literal') },
      fetchImpl: async (_u, _i, t) => { seen.push(t.addresses); return page('<html></html>') },
    })
    expect(seen).toEqual([['2606:4700:4700::1111']])
  })

  it('the default lookup answers with the checked addresses for any name, in both callback shapes', () => {
    const lookup = pinnedLookup(['93.184.216.34', '2606:4700:4700::1111'])
    let single: unknown[] = []
    lookup('rebound.example.com', {}, (...a) => { single = a })
    expect(single).toEqual([null, '93.184.216.34', 4])
    let all: unknown[] = []
    lookup('rebound.example.com', { all: true }, (...a) => { all = a })
    expect(all).toEqual([null, [{ address: '93.184.216.34', family: 4 }, { address: '2606:4700:4700::1111', family: 6 }]])
    let none: unknown[] = []
    pinnedLookup([])('x', { all: true }, (...a) => { none = a })
    expect(none[0]).toBeInstanceOf(Error)
  })
})

describe('the default transport connects through the pinned lookup', () => {
  it('passes a lookup that returns the checked address, with the URL host as Host and TLS server name', async () => {
    vi.resetModules()
    const captured: Record<string, unknown>[] = []
    vi.doMock('node:https', () => ({
      request: (opts: Record<string, unknown>) => {
        captured.push(opts)
        const handlers: Record<string, (...a: unknown[]) => void> = {}
        const req = {
          on(ev: string, fn: (...a: unknown[]) => void) { handlers[ev] = fn; return req },
          end() {
            const res = Readable.from([Buffer.from('<html>hi</html>')]) as Readable & { statusCode: number; headers: Record<string, string> }
            res.statusCode = 200
            res.headers = { 'content-type': 'text/html' }
            handlers.response(res)
          },
        }
        return req
      },
    }))
    const mod = await import('../safe-fetch')
    const rebinding = vi.fn()
      .mockResolvedValueOnce(['93.184.216.34'])
      .mockResolvedValue(['169.254.169.254'])
    const r = await mod.fetchPublicUrl('https://recipes.example.com/a?b=1', { resolve: rebinding })
    vi.doUnmock('node:https')
    expect(r.ok && r.text).toBe('<html>hi</html>')
    expect(rebinding).toHaveBeenCalledTimes(1)
    expect(captured).toHaveLength(1)
    const o = captured[0]
    expect(o.hostname).toBe('recipes.example.com')
    expect(o.servername).toBe('recipes.example.com')
    expect(o.port).toBe(443)
    expect(o.path).toBe('/a?b=1')
    let got: unknown[] = []
    ;(o.lookup as (h: string, opt: object, cb: (...a: unknown[]) => void) => void)('recipes.example.com', {}, (...a) => { got = a })
    expect(got).toEqual([null, '93.184.216.34', 4])
  })
  it('never shares a socket between two hops to different checked addresses (agent: false)', async () => {
    vi.resetModules()
    const captured: Record<string, unknown>[] = []
    vi.doMock('node:https', () => ({
      request: (opts: Record<string, unknown>) => {
        captured.push(opts)
        const first = captured.length === 1
        const handlers: Record<string, (...a: unknown[]) => void> = {}
        const req = {
          on(ev: string, fn: (...a: unknown[]) => void) { handlers[ev] = fn; return req },
          end() {
            const res = Readable.from([Buffer.from('<html>ok</html>')]) as Readable & { statusCode: number; headers: Record<string, string> }
            res.statusCode = first ? 302 : 200
            res.headers = first ? { location: 'https://other.example.org/b' } : { 'content-type': 'text/html' }
            handlers.response(res)
          },
        }
        return req
      },
    }))
    const mod = await import('../safe-fetch')
    const answers: Record<string, string[]> = { 'recipes.example.com': ['93.184.216.34'], 'other.example.org': ['151.101.1.1'] }
    const r = await mod.fetchPublicUrl('https://recipes.example.com/a', { resolve: async (h: string) => answers[h] })
    vi.doUnmock('node:https')
    expect(r.ok && r.text).toBe('<html>ok</html>')
    expect(captured).toHaveLength(2)
    // The default global agent pools sockets by host:port, not by the pinned address.
    for (const o of captured) expect(o.agent).toBe(false)
    const addr = (o: Record<string, unknown>) => {
      let got: unknown[] = []
      ;(o.lookup as (h: string, opt: object, cb: (...a: unknown[]) => void) => void)(String(o.hostname), {}, (...a) => { got = a })
      return got[1]
    }
    expect([addr(captured[0]), addr(captured[1])]).toEqual(['93.184.216.34', '151.101.1.1'])
  })
})

describe('reserved IPv6 ranges that are not public (#4149)', () => {
  it('refuses the rest of ::/8, 2001:2::/48 and 3fff::/20', () => {
    for (const addr of ['1::', '0:1::1', '2::1', 'ff::1', '0:ffff::1', '2001:2::1', '2001:2:0:ffff::1',
                        '3fff::', '3fff:fff::1', '3fff:0fff:ffff:ffff:ffff:ffff:ffff:ffff']) {
      expect(isPublicAddress(addr), addr).toBe(false)
    }
  })

  it('keeps the edges of those ranges public', () => {
    for (const addr of ['2001:3::1', '2001:2:1::1', '2001:1::1', '3fff:1000::1', '3ffe::1', '2606:4700::1']) {
      expect(isPublicAddress(addr), addr).toBe(true)
    }
  })
})
