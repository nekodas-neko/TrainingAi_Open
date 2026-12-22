// @vitest-environment jsdom
/**
 * #4943: More shows the friend code on the profile row, which a new code changes at once, and not the
 * one in the session token, which can be a day old.
 */
import { it, expect, vi } from 'vitest'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

const shown = vi.hoisted(() => ({ friendCode: undefined as string | null | undefined }))
const through = vi.hoisted(() => ({ children }: { children?: ReactNode }) => children ?? null)

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/components/more/profile-tab', () => ({
  ProfileTab: (props: { friendCode?: string | null }) => { shown.friendCode = props.friendCode; return null },
}))
vi.mock('@/components/more/sync-health-card', () => ({ SyncHealthCard: () => null }))
vi.mock('@/components/more/friends-tab', () => ({ default: () => null }))
vi.mock('@/components/pull-to-sync', () => ({ PullToSync: through }))
vi.mock('@/components/ui/segmented-tabs', () => ({ SegmentedTabs: () => null }))
vi.mock('@/components/ui/tab-panels', () => ({ TabPanels: through }))
vi.mock('@/components/shell/screen-header', () => ({ ScreenHeader: () => null }))
vi.mock('@/components/shell/tab-visibility', () => ({ useRefreshOnTabShow: () => {} }))
vi.mock('@/lib/cache-groups', () => ({ invalidatePulledDomains: vi.fn() }))
vi.mock('@/lib/local-store/sync-engine', () => ({ pushMutations: vi.fn(), pullDelta: vi.fn() }))
vi.mock('@/lib/sqlite/cache', () => ({
  readCacheSync: (key: string) =>
    key === 'more-user-profile' ? { user: { id: 'u1', friendCode: 'TAI-NEWNEWNE' } } : null,
  cachedFetch: async () => true,
}))

import MoreContent from '@/app/more/more-content'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('shows the profile’s code, not one handed down from the session', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => { root.render(createElement(MoreContent, { friendCode: 'TAI-OLD1' } as object)) })
  expect(shown.friendCode).toBe('TAI-NEWNEWNE')
  act(() => root.unmount())
})
