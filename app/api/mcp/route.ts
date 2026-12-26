import { NextRequest, NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { withNoStore } from '@/lib/api/no-store'
import { tooManyRequests } from '@/lib/api/route-errors'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { clientIp } from '@trainingai/shared/http/client-ip'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { hashAssistantKey } from '@/lib/auth/assistant-key-hash'
import { buildAssistantServer } from '@/lib/assistant/server'
import { logError } from '@/lib/observability/log-error'
import { reportServerError } from '@/lib/observability'

/**
 * #5019. A person's own AI assistant reads their history here, over MCP (Streamable HTTP,
 * stateless). The only credential is `Authorization: Bearer <assistant key>`: a signed-in session
 * does nothing here, and the key does nothing anywhere else. Only POST exists (GET and DELETE
 * answer 405), and there are no CORS headers, so a web page cannot call it.
 */

const MAX_BODY_BYTES = 32 * 1024
// Both counted in this process only: a shared row per request would be a database write per read.
const PER_ADDRESS_PER_MINUTE = 120
const PER_KEY_PER_MINUTE = 60
const MEMORY_ONLY = { memoryOnly: true }

/**
 * The fault for `error_events`: its class and database code alone. Its message is left behind because
 * it can quote what was sent, and neither the key nor the question asked is ever recorded (#5019).
 */
function mcpFault(err: unknown): Error {
  const thrown = err instanceof Error ? err : null
  const code = (thrown as { code?: unknown } | null)?.code ?? (thrown?.cause as { code?: unknown } | undefined)?.code
  const known = typeof code === 'string' && /^[A-Z0-9_]{1,30}$/.test(code) ? ` ${code}` : ''
  return new Error(`mcp request failed: ${thrown?.constructor.name ?? 'non-error'}${known}`)
}

/** One answer for every key that does not work, whatever is wrong with it. */
function refused(): NextResponse {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })
}

async function postHandler(req: NextRequest): Promise<Response> {
  if (!rateLimit(`mcp-address:${clientIp(req)}`, PER_ADDRESS_PER_MINUTE, 60_000, MEMORY_ONLY)) return tooManyRequests()

  const presented = /^Bearer ([^\s]+)$/.exec(req.headers.get('authorization') ?? '')?.[1]
  const keyHash = presented ? hashAssistantKey(presented) : null
  if (!keyHash) return refused()

  // Known only once the key has been looked up; a fault before that is nobody's.
  let userId: string | undefined
  try {
    const repo = await getRepository()
    const key = await repo.findLiveAssistantKeyByHash(keyHash)
    if (!key) return refused()
    userId = key.userId
    if (!rateLimit(`mcp-key:${key.id}`, PER_KEY_PER_MINUTE, 60_000, MEMORY_ONLY)) return tooManyRequests()

    const read = await readJsonLimited(req, MAX_BODY_BYTES)
    if (!read.ok) {
      return read.reason === 'too_large'
        ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
        : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
    // A batch would carry many calls past the per-key limit as one request.
    if (Array.isArray(read.body)) return NextResponse.json({ error: 'Send one message at a time' }, { status: 400 })

    const user = await repo.getUserById(key.userId)
    if (!user?.isActive) return refused()
    await repo.touchAssistantKeyLastUsed(key.userId, key.id)

    const tz = user.timezone ?? DEFAULT_TZ
    const server = buildAssistantServer(
      { repo, userId: key.userId, user, tz, today: todayInTz(tz), areas: new Set(key.areas) },
      key.id,
    )
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      return await transport.handleRequest(req, { parsedBody: read.body })
    } finally {
      await server.close()
    }
  } catch (err) {
    // Not a 401: a lookup that failed says nothing about the key.
    logError('[mcp] request failed', err)
    reportServerError(mcpFault(err), { userId: userId, url: '/api/mcp' })
    return NextResponse.json({ error: 'Unavailable, try again' }, { status: 503 })
  }
}

export const POST = withNoStore(postHandler)
