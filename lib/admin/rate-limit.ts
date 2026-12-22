import type { NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { noStoreJson } from '@/lib/api/no-store'

/** Admin screens read and edit by hand; 60 a minute is the rate `admin/exercise-media-review` already uses. */
export const ADMIN_RATE_PER_MINUTE = 60

/**
 * #4932. One per-user limit for an admin route family, taken AFTER the admin check so a caller who is
 * not an admin gets the same refusal as before and cannot fill the limiter's table with keys. Returns
 * the 429 to send, or null when the call may go on.
 */
export function adminRateLimited(userId: string, family: string): NextResponse | null {
  if (rateLimit(`admin-${family}:${userId}`, ADMIN_RATE_PER_MINUTE, 60_000)) return null
  return noStoreJson({ error: 'Too many requests' }, { status: 429 })
}
