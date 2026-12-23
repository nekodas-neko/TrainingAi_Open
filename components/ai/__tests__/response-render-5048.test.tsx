// @vitest-environment jsdom
/** #5048: Coach's answers go through two HTML parsers (raw HTML and formulas). They still draw. */
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
// The test runner has no PostCSS plugin for the stylesheet.
vi.mock('katex/dist/katex.min.css', () => ({}))
import { Response } from '../response'

const ANSWER = [
  '## Week',
  '',
  'Text with **bold**, *italic*, `code` and a [link](https://example.com/a).',
  '',
  '| Lift | Sets |',
  '|---|---|',
  '| Squat | 3 |',
  '',
  '1. One',
  '2. Two',
  '',
  'Inline $a^2$ and a block:',
  '',
  '$$',
  '\\frac{1}{2} + \\sqrt{x}',
  '$$',
  '',
  'Raw <b>html</b><br/>and a stray &amp; <script>alert(1)</script>',
].join('\n')

const page = () => {
  const host = document.createElement('div')
  host.innerHTML = renderToStaticMarkup(<Response>{ANSWER}</Response>)
  return host
}

describe('Coach answers', () => {
  it('draws headings, tables, lists, links and inline styles', () => {
    const host = page()
    expect(host.querySelector('h2')?.textContent).toBe('Week')
    expect([...host.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['Squat', '3'])
    expect(host.querySelectorAll('ol li')).toHaveLength(2)
    expect(host.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a')
    expect(host.textContent).toContain('bold')
  })

  it('draws both formulas', () => {
    const host = page()
    expect(host.querySelectorAll('.katex')).toHaveLength(2)
    expect(host.querySelectorAll('.katex-display')).toHaveLength(1)
    expect(host.querySelectorAll('.katex-error')).toHaveLength(0)
    expect(host.querySelector('.katex-display .mfrac')).not.toBeNull()
  })

  it('never draws a script', () => {
    expect(page().querySelector('script')).toBeNull()
  })
})
