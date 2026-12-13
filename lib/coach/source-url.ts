/**
 * #4630: a Coach message's "sources" row links to an address a web search returned. Only an `https:`
 * address is linked; anything else (`http:`, `javascript:`, `data:`, a relative path, text that is not
 * an address) is not shown as a link at all.
 */
export function httpsSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    // `https:example.com` parses to a host in the WHATWG URL parser but is not an address anyone typed
    // on purpose; only `https://` is linked, and a username or password in it is dropped.
    if (!/^\s*https:\/\//i.test(url)) return null
    const u = new URL(url)
    if (u.protocol !== 'https:') return null
    u.username = ''
    u.password = ''
    return u.href
  } catch {
    return null
  }
}
