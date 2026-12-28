import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { tooManyRequests, refusalResponse } from '@/lib/api/route-errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { ASSISTANT_AREAS, ASSISTANT_TOTALS_AREA, MAX_ASSISTANT_KEY_NAME_LENGTH, MAX_LIVE_ASSISTANT_KEYS } from '@trainingai/shared/assistant/key'
import { hashAssistantKey, newAssistantKey } from '@/lib/auth/assistant-key-hash'
import { assistantKeyView } from '@/lib/assistant/key-view'
import { logError } from '@/lib/observability/log-error'

// #5019. A person's own keys for their AI assistant. These need the app's sign-in: `auth()` does
// not accept an assistant key, so a key can never make, list or revoke keys.

const MAX_BODY_BYTES = 4 * 1024
const MAX_LIFETIME_MS = 10 * 365 * 86_400_000

const CreateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_ASSISTANT_KEY_NAME_LENGTH).regex(/^[^\p{Cc}]*$/u),
  // #5287. Some of the areas, or the totals area alone, once: a totals-only key is never anything more.
  areas: z.union([
    z.array(z.enum(ASSISTANT_AREAS)).min(1).max(ASSISTANT_AREAS.length),
    z.tuple([z.literal(ASSISTANT_TOTALS_AREA)]),
  ]),
  expiresAt: z.iso.datetime({ offset: true })
    .refine(v => Date.parse(v) > Date.now() + 60_000 && Date.parse(v) < Date.now() + MAX_LIFETIME_MS)
    .nullish(),
}).strict()

async function getHandler(_req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const repo = await getRepository()
  const keys = await repo.listAssistantKeys(session.user.id)
  return NextResponse.json({ keys: keys.map(k => assistantKeyView(k)), limit: MAX_LIVE_ASSISTANT_KEYS })
}

export const GET = withNoStore(getHandler)

async function postHandler(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!rateLimit(`assistant-key-create:${session.user.id}`, 10, 60 * 60 * 1000)) return tooManyRequests()

  const read = await readJsonLimited(req, MAX_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }
  const parsed = CreateSchema.safeParse(read.body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const key = newAssistantKey()
  try {
    const repo = await getRepository()
    const row = await repo.createAssistantKey({
      userId: session.user.id,
      name: parsed.data.name,
      areas: parsed.data.areas,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
      keyHash: hashAssistantKey(key)!,
      last4: key.slice(-4),
      signedInAt: session.signedInAt,
    })
    // The only time the key leaves the server: it is stored as a hash and cannot be shown again.
    return NextResponse.json({ key, ...assistantKeyView(row) }, { status: 201 })
  } catch (err) {
    logError('[assistant-keys] create failed', err)
    return refusalResponse(err, 'Could not make the key')
  }
}

export const POST = withNoStore(postHandler)
