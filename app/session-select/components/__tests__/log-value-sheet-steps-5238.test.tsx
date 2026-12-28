// @vitest-environment jsdom
/**
 * #5238 — Home's Log steps sheet compares a save with what it opened on. The row behind it can be
 * refreshed while it is open, and the count it was filled with must not then be stored as typed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/shell/user-timezone-provider', () => ({ useUserTimezone: () => 'Europe/London' }))
vi.mock('@/lib/cache-groups', () => ({
  invalidateBodyMetricWrite: vi.fn(async () => {}), invalidateReadinessInputs: vi.fn(async () => {}),
}))
vi.mock('@/lib/local-store', () => ({ getLocalStore: () => null }))
vi.mock('@/components/ui/sheet', () => {
  const pass = ({ children }: { children?: ReactNode }) => children
  return { Sheet: pass, SheetContent: pass, SheetHeader: pass, SheetTitle: pass }
})

import { LogValueSheet } from '../log-value-sheet'
import type { BodyMetaRow } from '@/app/api/body-metadata/route'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const widget = { key: 'steps', label: 'Steps', unit: 'steps' } as never
const row = (steps: number) => ({ date: '2026-03-10', steps, stepsSource: 'health_connect' }) as unknown as BodyMetaRow
const onClose = vi.fn()

let container: HTMLDivElement
let root: Root
let fetchMock: ReturnType<typeof vi.fn>

async function draw(steps: number) {
  await act(async () => {
    root.render(createElement(LogValueSheet, {
      widget, onClose, userId: undefined, metaToday: row(steps), metaRecent: [],
      setMetaToday: () => {}, fetchMeta: () => {},
    }))
  })
}

async function type(value: string) {
  const input = container.querySelector('input')!
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function save() {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === 'Save')!
  await act(async () => { button.click() })
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  onClose.mockClear()
  fetchMock = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('Log steps sheet, refreshed while open (#5238)', () => {
  it('stores nothing when the filled count is saved unchanged', async () => {
    await draw(5000)
    await draw(6000)
    await save()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('sends a typed number with the devices\' count the sheet opened on', async () => {
    await draw(5000)
    await draw(6000)
    await type('5500')
    await save()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({ steps: 5500, stepsDevice: 5000 })
  })
})
