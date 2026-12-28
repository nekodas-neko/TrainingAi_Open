// Shared by the assistant connection's tests: an account, a key, and calls made through the real
// route with the official MCP client. Names and numbers are made up.
import { NextRequest } from 'next/server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ASSISTANT_AREAS, type AssistantKeyAreas } from '@trainingai/shared/assistant/key'
import { hashAssistantKey, newAssistantKey } from '@/lib/auth/assistant-key-hash'
import { getPool } from '@/lib/data/postgres/client'
import { getRepository } from '@/lib/data'
import { _resetRateLimitL1 } from '@/lib/rate-limit'

export const raw = (sql: string, params: unknown[] = []) => getPool().query(sql, params)

export async function makeAccount(id: string) {
  await getRepository()
  await raw(`DELETE FROM users WHERE id = $1`, [id])
  await raw(
    `INSERT INTO users (id, email, name, display_name, password_hash, timezone, is_active, sex, height_cm, date_of_birth)
     VALUES ($1, $2, 'Zelda Quixote', 'Zelda Q', 'x', 'Australia/Brisbane', true, 'female', 171, '1990-03-04')`,
    [id, `assistant-${id.slice(-6)}@example.com`],
  )
}

export async function makeKey(userId: string, areas: AssistantKeyAreas = [...ASSISTANT_AREAS]) {
  const repo = await getRepository()
  const key = newAssistantKey()
  const row = await repo.createAssistantKey({ userId, name: 'Test', areas, keyHash: hashAssistantKey(key)!, last4: key.slice(-4) })
  return { key, id: row.id }
}

export async function post(headers: Record<string, string>, body: unknown): Promise<Response> {
  const { POST } = await import('@/app/api/mcp/route')
  return POST(new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

/** An MCP client whose requests go straight into the route handler. */
export async function connect(key: string): Promise<Client> {
  const { POST } = await import('@/app/api/mcp/route')
  _resetRateLimitL1()
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/api/mcp'), {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
    fetch: async (url, init) => init?.method === 'POST'
      ? POST(new NextRequest(url, { method: 'POST', headers: init.headers, body: init.body as string }))
      : new Response(null, { status: 405 }),
  })
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(transport)
  return client
}

export async function toolNames(key: string): Promise<string[]> {
  const client = await connect(key)
  return (await client.listTools()).tools.map(t => t.name).sort()
}

export async function call(key: string, name: string, args: Record<string, unknown> = {}) {
  const client = await connect(key)
  const res = await client.callTool({ name, arguments: args })
  const text = (res.content as { type: string; text: string }[])[0].text
  return { isError: res.isError === true, text, data: res.isError ? undefined : JSON.parse(text) }
}
