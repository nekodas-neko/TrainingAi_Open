// @vitest-environment jsdom
/** #5156: a web History row with `undoGone` shows the reason and no Undo, and the rows are read again after an
 *  Undo, so a change whose target that brought back offers its own. Made-up values; the cache is a stub. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

const rows = vi.hoisted(() => ({ current: [] as Record<string, unknown>[] }))
vi.mock('@/lib/sqlite/cache', () => ({
  readCacheSync: () => null,
  cachedFetch: async (_k: string, _u: string, _t: number, onData: (d: unknown) => void) => {
    onData({ threads: [], changes: rows.current })
    return true
  },
}))
vi.mock('@/lib/cache-groups', () => ({ invalidateCoachChange: async () => {} }))
const { CoachHistory } = await import('../coach-history')

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let box: HTMLDivElement
const row = (id: string, extra = {}) => ({ id, summary: `Made-up ${id}`, appliedAt: '2030-01-01T00:00:00.000Z', undoneAt: null, ...extra })
const undoOf = (id: string) => box.querySelector<HTMLButtonElement>(`[aria-label="Undo: Made-up ${id}"]`)
async function show() {
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  await act(async () => { root.render(createElement(CoachHistory, { onOpenThread: () => {}, onNewConversation: () => {}, tz: 'Australia/Brisbane' })) })
}
afterEach(async () => { await act(async () => { root.unmount() }); box.remove(); vi.unstubAllGlobals() })

describe('Coach history on a deleted target', () => {
  it('shows why and offers no Undo, until an Undo brings the target back', async () => {
    rows.current = [row('removal'), row('edit', { undoGone: 'Not found' })]
    await show()
    expect(undoOf('edit')).toBeNull()
    expect(box.textContent).toContain('Not found')
    vi.stubGlobal('fetch', vi.fn(async () => {
      rows.current = [row('removal', { undoneAt: '2030-01-02T00:00:00.000Z' }), row('edit')]
      return { ok: true, json: async () => ({}) }
    }))
    await act(async () => { undoOf('removal')!.click() })
    expect(undoOf('edit')).not.toBeNull()
    expect(box.textContent).not.toContain('Not found')
  })
})
