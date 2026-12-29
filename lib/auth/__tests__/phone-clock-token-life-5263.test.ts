// #5263: the phone holds a renewal from the point where a new access token already counts as due.
// It cannot import the server's constant, so this ties its copy to it.
import { describe, expect, it } from 'vitest'
import { NATIVE_ACCESS_TOKEN_MAX_AGE_SECONDS } from '../session'
import { ACCESS_TOKEN_LIFE_SECONDS, RENEWAL_LIMITS, RENEW_BEFORE_SECONDS } from '../../../mobile/src/core/sync/clock'

describe("the phone's clock limit", () => {
  it('is measured against the access token the server issues', () => {
    expect(ACCESS_TOKEN_LIFE_SECONDS).toBe(NATIVE_ACCESS_TOKEN_MAX_AGE_SECONDS)
    expect(RENEWAL_LIMITS.ahead).toBe((NATIVE_ACCESS_TOKEN_MAX_AGE_SECONDS - RENEW_BEFORE_SECONDS) * 1000)
  })
})
