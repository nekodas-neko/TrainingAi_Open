import { createHash, randomBytes } from 'crypto'
import { ASSISTANT_KEY_PREFIX, ASSISTANT_KEY_RE } from '@trainingai/shared/assistant/key'

// #5019. The one way an assistant key becomes the value stored in `assistant_keys.key_hash`. The
// key itself is never stored. Plain SHA-256 with no pepper, for the reason set out in
// `refresh-token-hash.ts`: the key is 256 random bits, so its hash cannot be guessed. That only
// holds for a key of the full shape, so anything else is refused rather than hashed.

/** A lowercase hex SHA-256 of an assistant key. Only `hashAssistantKey` makes one, so the data
 *  layer cannot be handed the raw key by mistake. */
export type AssistantKeyHash = string & { readonly __brand: 'AssistantKeyHash' }

/** The stored form of a presented key, or `null` when the input is not shaped like one. */
export function hashAssistantKey(raw: string): AssistantKeyHash | null {
  if (typeof raw !== 'string' || !ASSISTANT_KEY_RE.test(raw)) return null
  return createHash('sha256').update(raw, 'ascii').digest('hex') as AssistantKeyHash
}

/** A new key: the prefix, then 32 bytes from the system's cryptographic source. */
export function newAssistantKey(): string {
  return ASSISTANT_KEY_PREFIX + randomBytes(32).toString('base64url')
}
