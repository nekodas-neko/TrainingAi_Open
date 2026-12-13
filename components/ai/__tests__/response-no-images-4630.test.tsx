// #4630 item 4 — Coach and digest markdown never loads an image, from any address.
import { describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
// The stylesheet is irrelevant to the markup and the test runner has no PostCSS plugin for it.
vi.mock('katex/dist/katex.min.css', () => ({}))
import { Response } from '../response'

const render = (md: string) => renderToStaticMarkup(createElement(Response, { parseIncompleteMarkdown: false, children: md }))

describe('Response renders no images by default (#4630)', () => {
  it.each([
    '![chart](https://img.example.test/a.png)',
    '![x](http://img.example.test/a.png)',
    '![x](/relative.png)',
    '![x](data:image/png;base64,AAAA)',
  ])('drops %s', md => {
    const html = render(`Before ${md} after`)
    expect(html).not.toMatch(/<img/i)
    expect(html).toContain('Before')
  })

  it('still renders ordinary text and a link', () => {
    const html = render('**bold** and [a link](https://example.test/page)')
    expect(html).toMatch(/>bold<\/span> and /)
    expect(html).toContain('href="https://example.test/page"')
  })
})
