import { NextRequest, NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { withNoStore } from '@/lib/api/no-store'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'
import { isAssistantAreaList } from '@trainingai/shared/assistant/key'
import { buildAssistantServer } from '@/lib/assistant/server'
import { throughAssistantDoor } from '@/lib/api/assistant-door'

/**
 * #5019. A person's own AI assistant reads their history here, over MCP (Streamable HTTP,
 * stateless). The only credential is `Authorization: Bearer <assistant key>`: a signed-in session
 * does nothing here. The way in is `throughAssistantDoor`, and a totals-only key (#5287) is refused
 * like a bad one. Only POST exists (GET and DELETE answer 405), and there are no CORS headers, so a
 * web page cannot call it.
 */

const MAX_BODY_BYTES = 32 * 1024
const PER_ADDRESS_PER_MINUTE = 120
const PER_KEY_PER_MINUTE = 60

async function postHandler(req: NextRequest): Promise<Response> {
  let body: unknown
  return throughAssistantDoor(req, {
    url: '/api/mcp',
    bucket: 'mcp',
    logTag: '[mcp]',
    faultLabel: 'mcp request failed',
    perAddressPerMinute: PER_ADDRESS_PER_MINUTE,
    perKeyPerMinute: PER_KEY_PER_MINUTE,
    // Before any tool is listed: `profile` has no area, so it would otherwise be offered.
    admits: isAssistantAreaList,
    beforeAccount: async () => {
      const read = await readJsonLimited(req, MAX_BODY_BYTES)
      if (!read.ok) {
        return read.reason === 'too_large'
          ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
          : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
      }
      // A batch would carry many calls past the per-key limit as one request.
      if (Array.isArray(read.body)) return NextResponse.json({ error: 'Send one message at a time' }, { status: 400 })
      body = read.body
      return null
    },
  }, async ({ repo, key, user }) => {
    const tz = user.timezone ?? DEFAULT_TZ
    const areas = isAssistantAreaList(key.areas) ? key.areas : []
    const server = buildAssistantServer(
      { repo, userId: key.userId, user, tz, today: todayInTz(tz), areas: new Set(areas) },
      key.id,
    )
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await server.connect(transport)
      return await transport.handleRequest(req, { parsedBody: body })
    } finally {
      await server.close()
    }
  })
}

export const POST = withNoStore(postHandler)
