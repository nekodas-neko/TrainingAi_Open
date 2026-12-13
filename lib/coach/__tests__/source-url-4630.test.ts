import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { httpsSourceUrl } from '../source-url'

describe('httpsSourceUrl (#4630)', () => {
  it('keeps an https address', () => {
    expect(httpsSourceUrl('https://example.test/a?b=1')).toBe('https://example.test/a?b=1')
  })
  it.each(['http://example.test/', 'javascript:alert(1)', 'data:text/html,hi', '/relative', 'not a url', '', null, undefined])('refuses %s', v => {
    expect(httpsSourceUrl(v)).toBeNull()
  })
  it('drops a username and password, and refuses https: with no //', () => {
    expect(httpsSourceUrl('https://user:pw@example.test/a')).toBe('https://example.test/a')
    expect(httpsSourceUrl('https:example.test')).toBeNull()
  })
  it('is what the Coach message links through', () => {
    const src = readFileSync('components/coach/coach-message.tsx', 'utf8')
    expect(src).toContain('httpsSourceUrl(')
    expect(src).not.toMatch(/href=\{s\.url\}/)
  })
})
