import { NextRequest, NextResponse } from 'next/server'
import { hashPassword, validNewPassword, PASSWORD_ERROR } from '@/lib/auth/password'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import { getRepository } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { readJsonLimited } from '@trainingai/shared/http/request-guards'
import { clientIp } from '@trainingai/shared/http/client-ip'
import { promptSafeLine } from '@trainingai/shared/ai/untrusted-text'
import { hasVisibleCharacter } from '@trainingai/shared/validation/visible-name'
const MAX_REGISTER_BODY_BYTES = 8 * 1024
// #4943: the 409 below tells a caller an address is taken, so the check is rationed per client address and per
// email (the email count stops the check being spread across addresses).
const REGISTER_LIMIT = 3
const REGISTER_WINDOW_MS = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const ip = clientIp(req)
  if (!rateLimit(`register:${ip}`, REGISTER_LIMIT, REGISTER_WINDOW_MS)) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const read = await readJsonLimited(req, MAX_REGISTER_BODY_BYTES)
  if (!read.ok) {
    return read.reason === 'too_large'
      ? NextResponse.json({ error: 'Request too large' }, { status: 413 })
      : NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { email, password, name } = (read.body ?? {}) as { email?: unknown; password?: unknown; name?: unknown }

  if (!email || !password) {
    return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 })
  }
  if (typeof email !== 'string' || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Invalid email address.' }, { status: 400 })
  }
  if (!validNewPassword(password)) {
    return NextResponse.json({ error: PASSWORD_ERROR }, { status: 400 })
  }
  if (name != null && (typeof name !== 'string' || name.length > 100)) {
    return NextResponse.json({ error: 'Name too long.' }, { status: 400 })
  }
  // The name is cleaned like every other name before it can reach the Coach (#4943): control characters and
  // whitespace runs folded, and a name with nothing a person can see is refused. An empty field stays "no name".
  let cleanName: string | undefined = name === '' ? '' : undefined
  if (typeof name === 'string' && name !== '') {
    cleanName = promptSafeLine(name)
    if (!hasVisibleCharacter(cleanName)) {
      return NextResponse.json({ error: 'Enter a name with visible characters, or leave it blank.' }, { status: 400 })
    }
  }

  const normalizedEmail = normalizeEmail(email)
  if (!rateLimit(`register-email:${normalizedEmail}`, REGISTER_LIMIT, REGISTER_WINDOW_MS)) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 })
  }

  const repo = await getRepository()
  const existing = await repo.getUserByEmail(normalizedEmail)
  if (existing) {
    return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 })
  }

  const passwordHash = await hashPassword(password)
  await repo.createEmailUser(normalizedEmail, passwordHash, cleanName ?? undefined)

  return NextResponse.json({ ok: true })
}
