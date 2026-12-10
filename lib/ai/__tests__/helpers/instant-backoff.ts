// #4500 — make the retry's wait instant in a test, without changing what it does.
//
// `withAiRetry` sleeps 1 to 1.5 seconds before its one retry. In the hostile tables every 429, 5xx and
// refused reply goes through that wait, which added about a minute and a half of idle test time. The
// wait is already an option of `withAiRetry` (`sleep`, which `lib/__tests__/ai-retry.test.ts` uses), so
// this passes a `sleep` that resolves at once. The retry itself (which errors it retries, the deadline
// check, the report) is the real code, and the request count a test asserts is unchanged. Production
// cannot reach this: it is wired only by a test file's `vi.mock`, and no environment variable is read.
//
//   vi.mock('@/lib/ai/retry', async importOriginal =>
//     (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
import type * as Retry from '@/lib/ai/retry'

export function withInstantBackoff(actual: typeof Retry): typeof Retry {
  return {
    ...actual,
    withAiRetry: (fn, opts = {}) => actual.withAiRetry(fn, { sleep: async () => {}, ...opts }),
  }
}
