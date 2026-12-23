// @vitest-environment jsdom
/** #5029: the web card's injury lines. Made-up names and notes; the preview is a stub. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ChangePreview } from '../change-preview'
import type { ChangePreviewArgs } from '@/lib/coach/widgets'

const args = {
  title: 'Injury', patch: {
    domain: 'injury', targetId: null,
    changes: [
      { id: 'c1', field: 'muscleName', from: null, to: 'shoulders' },
      { id: 'c2', field: 'notes', from: 'Right', to: 'Left', correction: true },
    ],
  },
} as ChangePreviewArgs

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let box: HTMLDivElement
async function show(body: object) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })))
  box = document.body.appendChild(document.createElement('div'))
  root = createRoot(box)
  await act(async () => { root.render(createElement(ChangePreview, { args, onApplied: () => {} })) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}
afterEach(async () => { await act(async () => { root.unmount() }); box.remove(); vi.unstubAllGlobals() })

describe('the injury change card', () => {
  it('says the note is replaced only while the Note row is on', async () => {
    await show({ consequences: [{ kind: 'info', text: 'This replaces the note. Note will read: Left' }], drift: [] })
    expect(box.textContent).toContain('This replaces the note. Note will read: Left')
    await act(async () => { box.querySelector<HTMLButtonElement>('[aria-label="Accept Note change"]')!.click() })
    expect(box.textContent).not.toContain('This replaces the note')
  })

  it('says a gone injury is no longer active, not that its area is a dash', async () => {
    await show({ consequences: [], drift: [{ changeId: 'c1', field: 'muscleName', expected: 'shoulders', actual: '—' }] })
    expect(box.textContent).toContain('the injury is no longer active')
    expect(box.textContent).not.toContain('is now')
  })
})
