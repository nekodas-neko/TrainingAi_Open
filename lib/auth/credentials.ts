import Credentials from 'next-auth/providers/credentials'
import { verifyPassword } from './password'
import { normalizeEmail } from '@trainingai/shared/validation/email'
import { clientIp } from '@trainingai/shared/http/client-ip'
import { getRepositoryAsync } from '@/lib/data'
import { rateLimit } from '@/lib/rate-limit'
import { userClaims } from './user'

const LOGIN_WINDOW_MS = 15 * 60 * 1000
// #4603: attempts are counted per email AND network address together, so a stranger who knows an email spends only
// their own bucket and cannot lock the owner out. The per-email ceiling is a backstop against slow guessing spread
// over many addresses; it sits at five full pair buckets, so no single address (also capped by `login-ip`) can reach it.
export const LOGIN_PAIR_LIMIT = 20
export const LOGIN_EMAIL_CEILING = 100

export const credentialsProvider = Credentials({
  credentials: {
    email: { label: 'Email', type: 'email' },
    password: { label: 'Password', type: 'password' },
    mobileState: { type: 'hidden' },
  },
  async authorize(credentials, request) {
    const { email: submitted, password, mobileState } = credentials
    if (typeof submitted !== 'string' || !submitted || submitted.length > 320
      || typeof password !== 'string' || !password || password.length > 4096) {
      return null
    }

    const email = normalizeEmail(submitted)
    const ip = clientIp(request)
    if (!rateLimit(`login-ip:${ip}`, 50, LOGIN_WINDOW_MS)) {
      return null
    }
    // The pair is checked first: an address that has used up its own bucket stops here and never spends the shared
    // per-email count, which is what keeps one stranger from filling it.
    if (!rateLimit(`login-pair:${email}:${ip}`, LOGIN_PAIR_LIMIT, LOGIN_WINDOW_MS)) {
      return null
    }
    if (!rateLimit(`login:${email}`, LOGIN_EMAIL_CEILING, LOGIN_WINDOW_MS)) {
      return null
    }

    const repository = await getRepositoryAsync()
    const user = await repository.getUserByEmail(email)
    if (!user?.passwordHash || !await verifyPassword(password, user.passwordHash)) {
      return null
    }

    return {
      ...userClaims(user),
      email: user.email,
      name: user.name ?? null,
      mobileState: typeof mobileState === 'string' ? mobileState : undefined,
    }
  },
})
