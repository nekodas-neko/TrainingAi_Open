/**
 * #4630: a Coach message's "sources" row links to an address a web search returned. Only an `https:`
 * address is linked; anything else (`http:`, `javascript:`, `data:`, a relative path, text that is not
 * an address) is not shown as a link at all.
 */
export function httpsSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}
