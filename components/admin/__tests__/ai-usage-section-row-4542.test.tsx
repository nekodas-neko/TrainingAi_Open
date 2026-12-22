import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiUsageSectionRow } from '../ai-usage-tab'

const row = (s: Parameters<typeof AiUsageSectionRow>[0]['s']) =>
  renderToStaticMarkup(createElement('table', null, createElement('tbody', null, createElement(AiUsageSectionRow, { s }))))
const base = { section: 'sample', calls: 0, errors: 0, stoppedCalls: 0, stoppedTotalTokens: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, avgLatencyMs: 0 }

describe('a section row (#4542)', () => {
  it('a section whose calls were all stopped shows its stopped count and no invented average', () => {
    const html = row({ ...base, stoppedCalls: 3 })
    expect(html).toContain('3 stopped')
    expect(html).toContain('–')
    expect(html).not.toMatch(/NaN|Infinity/)
  })
  it('a section with calls shows its average and no stopped tag when none stopped', () => {
    const html = row({ ...base, calls: 4, totalTokens: 1200, avgLatencyMs: 850 })
    expect(html).toContain('850')
    expect(html).not.toContain('stopped')
  })
})
