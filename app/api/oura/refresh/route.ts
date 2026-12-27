import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { withNoStore } from '@/lib/api/no-store'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { requestOuraRefresh } from '@/lib/oura/cloud/refresh'
import { OuraTokenKeyMissingError } from '@/lib/oura/cloud/token-cipher'

// The app asks the server to read the signed-in user's last few days from Oura (#5262). It takes no
// input, starts the read and answers at once; the night arrives through the usual sleep read.

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

async function handlePost() {
  const session = await auth()
  const userId = session?.user?.id
  if (!userId) return json({ error: 'Unauthorized' }, 401)
  // Calls, not reads: the read itself is limited to one a quarter hour in `requestOuraRefresh`.
  if (!rateLimit(`oura-refresh-call:${userId}`, 10, 60 * 1000)) return json({ error: 'Too many requests' }, 429)
  try {
    return json({ status: await requestOuraRefresh(await getRepositoryAsync(), userId) })
  } catch (err) {
    if (err instanceof OuraTokenKeyMissingError) return json({ error: 'Oura connection is not configured on this server.' }, 503)
    throw err
  }
}

export const POST = withNoStore(handlePost)
