import type { AssistantKey } from '@/lib/data/postgres/slices/assistant-keys'

/** A key as its owner is shown it: never the hash, and never the account id. */
export function assistantKeyView(k: AssistantKey, now: Date = new Date()) {
  const status = k.revokedAt ? 'revoked' : k.expiresAt && k.expiresAt <= now ? 'expired' : 'active'
  return {
    id: k.id,
    name: k.name,
    last4: k.last4,
    areas: k.areas,
    status: status as 'active' | 'revoked' | 'expired',
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    expiresAt: k.expiresAt?.toISOString() ?? null,
    revokedAt: k.revokedAt?.toISOString() ?? null,
  }
}
