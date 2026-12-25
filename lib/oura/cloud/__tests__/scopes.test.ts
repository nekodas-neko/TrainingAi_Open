// The scopes we ask Oura for, how a stored grant reads, and which scope each collection needs
// (#3026). The names come from the pinned spec, `openapi-v1.42.json`.
import { describe, expect, it } from 'vitest'
import { buildAuthorizeUrl, grantedOuraScopes, HEALTH_CONNECT_TYPES_OURA_CLOUD_DOES_NOT_SEND, OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE, OURA_SCOPES, ouraCloudDeliveredTypes } from '../config'
import { isOuraTypeShared, OURA_SCOPE_FOR } from '../documents'
import { healthConnectTypes } from '@trainingai/shared/validation/health-connect-import'
import { FirstHandFilter, OURA_APP_PACKAGE } from '@trainingai/shared/health/health-connect-origin'

describe('Oura scopes (#3026)', () => {
  it('asks for v1.42\'s names: spo2, not spo2Daily, and heart_health', () => {
    expect(OURA_SCOPES).toEqual(['email', 'personal', 'daily', 'heartrate', 'workout', 'tag', 'session', 'spo2', 'heart_health', 'ring_configuration', 'stress'])
  })

  it('asks for stress at connect, which Oura\'s 401 named for resilience (#3873)', () => {
    const url = new URL(buildAuthorizeUrl({ clientId: 'cid', clientSecret: 'cs', redirectUri: 'https://app.example/api/oura/callback' }, 'state'))
    expect(url.searchParams.get('scope')!.split(' ')).toContain('stress')
    expect(OURA_SCOPE_FOR.daily_resilience).toBe('stress')
  })

  it('asks for ring_configuration at connect, which Oura\'s 401 named for the ring battery (#3578)', () => {
    const url = new URL(buildAuthorizeUrl({ clientId: 'cid', clientSecret: 'cs', redirectUri: 'https://app.example/api/oura/callback' }, 'state'))
    expect(url.searchParams.get('scope')!.split(' ')).toContain('ring_configuration')
    expect(OURA_SCOPE_FOR.ring_battery).toBe('ring_configuration')
  })

  it('only maps collections to scopes we ask for', () => {
    for (const scope of Object.values(OURA_SCOPE_FOR)) expect(OURA_SCOPES).toContain(scope)
  })

  it('files SpO2 under spo2, the heart-health scores under heart_health and resilience under stress', () => {
    expect(OURA_SCOPE_FOR.daily_spo2).toBe('spo2')
    expect(OURA_SCOPE_FOR.daily_cardiovascular_age).toBe('heart_health')
    expect(OURA_SCOPE_FOR.vo2_max).toBe('heart_health')
    expect(OURA_SCOPE_FOR.daily_resilience).toBe('stress')
    expect(OURA_SCOPE_FOR.daily_stress).toBe('daily')
  })
})

describe('grantedOuraScopes', () => {
  it('strips Oura\'s extapi: prefix', () => {
    expect(grantedOuraScopes('extapi:personal extapi:daily extapi:spo2 extapi:heart_health'))
      .toEqual(new Set(['personal', 'daily', 'spo2', 'heart_health']))
  })

  it('reads a grant without the prefix the same way', () => {
    expect(grantedOuraScopes('  personal\tdaily  spo2 ')).toEqual(new Set(['personal', 'daily', 'spo2']))
  })

  it('reads an old grant\'s spo2Daily as spo2, prefixed or not', () => {
    expect(grantedOuraScopes('extapi:daily extapi:spo2Daily')).toEqual(new Set(['daily', 'spo2']))
    expect(grantedOuraScopes('spo2Daily')).toEqual(new Set(['spo2']))
  })

  it('is null when the grant carries no scope string', () => {
    expect(grantedOuraScopes(null)).toBeNull()
    expect(grantedOuraScopes(undefined)).toBeNull()
    expect(grantedOuraScopes('   ')).toBeNull()
  })

  it('covers SpO2 under either spelling, the heart-health scores only with heart_health, resilience only with stress', () => {
    for (const grant of ['extapi:daily extapi:spo2', 'extapi:daily extapi:spo2Daily']) {
      const granted = grantedOuraScopes(grant)
      expect(isOuraTypeShared(granted, 'daily_spo2')).toBe(true)
      expect(isOuraTypeShared(granted, 'daily_stress')).toBe(true)
      expect(isOuraTypeShared(granted, 'vo2_max')).toBe(false)
      expect(isOuraTypeShared(granted, 'daily_resilience')).toBe(false)
      expect(isOuraTypeShared(granted, 'daily_cardiovascular_age')).toBe(false)
    }
    const withHeart = grantedOuraScopes('extapi:heart_health')
    expect(isOuraTypeShared(withHeart, 'vo2_max')).toBe(true)
    // #3873: heart_health never brought resilience; only stress does.
    expect(isOuraTypeShared(withHeart, 'daily_resilience')).toBe(false)
    expect(isOuraTypeShared(grantedOuraScopes('extapi:heart_health extapi:stress'), 'daily_resilience')).toBe(true)
    expect(isOuraTypeShared(withHeart, 'daily_cardiovascular_age')).toBe(true)
    expect(isOuraTypeShared(withHeart, 'daily_spo2')).toBe(false)
  })
})

describe('ring battery scope (#3578)', () => {
  it('reads as not shared on a grant stored before ring_configuration, even one with daily', () => {
    const old = grantedOuraScopes('extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2 extapi:heart_health')
    expect(isOuraTypeShared(old, 'ring_battery')).toBe(false)
    expect(isOuraTypeShared(old, 'daily_stress')).toBe(true)
  })

  it('reads as shared on a new grant, and on a grant with no scope string', () => {
    expect(isOuraTypeShared(grantedOuraScopes('extapi:daily extapi:ring_configuration'), 'ring_battery')).toBe(true)
    expect(isOuraTypeShared(null, 'ring_battery')).toBe(true)
  })
})

// #3204: "connected" per Health Connect record type, for the phones' first-hand filter.
describe('ouraCloudDeliveredTypes', () => {
  const row = (scope: string | null, reauthRequiredAt: Date | null = null) => ({ accessToken: 'ciphertext', scope, reauthRequiredAt })

  it('takes each type\'s scope from the collection the server reads it from', () => {
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.SleepSession).toBe(OURA_SCOPE_FOR.sleep)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.RestingHeartRate).toBe(OURA_SCOPE_FOR.sleep)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.HeartRateVariabilityRmssd).toBe(OURA_SCOPE_FOR.sleep)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.Steps).toBe(OURA_SCOPE_FOR.daily_activity)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.ActiveCaloriesBurned).toBe(OURA_SCOPE_FOR.daily_activity)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.OxygenSaturation).toBe(OURA_SCOPE_FOR.daily_spo2)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.RespiratoryRate).toBe(OURA_SCOPE_FOR.sleep)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.HeartRate).toBe(OURA_SCOPE_FOR.heartrate)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.HeartRateSeries).toBe(OURA_SCOPE_FOR.heartrate)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.ActivitySession).toBe(OURA_SCOPE_FOR.workout)
    expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE.ExerciseSession).toBe(OURA_SCOPE_FOR.workout)
    for (const scope of Object.values(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE)) expect(OURA_SCOPES).toContain(scope)
  })

  it('is true for every type under a full grant', () => {
    const all = ouraCloudDeliveredTypes(row('extapi:personal extapi:daily extapi:heartrate extapi:workout extapi:session extapi:spo2 extapi:heart_health'))!
    expect(Object.keys(all).sort()).toEqual(Object.keys(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE).sort())
    expect(Object.values(all).every(Boolean)).toBe(true)
  })

  it('is false for a type whose scope the user unticked', () => {
    const partial = ouraCloudDeliveredTypes(row('extapi:personal extapi:daily extapi:workout'))!
    expect(partial).toMatchObject({ SleepSession: true, Steps: true, ActivitySession: true, OxygenSaturation: false, HeartRate: false, HeartRateSeries: false })
    // A legacy grant name still counts (#3026).
    expect(ouraCloudDeliveredTypes(row('extapi:personal extapi:spo2Daily'))!.OxygenSaturation).toBe(true)
  })

  it('covers every type for a grant with no scope string, as the reads do', () => {
    expect(Object.values(ouraCloudDeliveredTypes(row(null))!).every(Boolean)).toBe(true)
  })

  it('is null once Oura refused the grant, and without tokens', () => {
    expect(ouraCloudDeliveredTypes(row('extapi:daily', new Date('2026-10-21T00:00:00Z')))).toBeNull()
    expect(ouraCloudDeliveredTypes({ accessToken: null, scope: 'extapi:daily', reauthRequiredAt: null })).toBeNull()
    expect(ouraCloudDeliveredTypes(null)).toBeNull()
  })
})

// #3645: Preview added `ExerciseSession` and the map never got it, so Preview uploaded the Oura app's
// workouts that the current app skips. Every type Preview reads must be either mapped or declared as
// something Oura Cloud does not send.
describe('Preview\'s Health Connect types (#3645)', () => {
  it('maps every type Preview reads, except those Oura Cloud does not send', () => {
    const unaccounted = healthConnectTypes.filter(type =>
      !(type in OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE) && !HEALTH_CONNECT_TYPES_OURA_CLOUD_DOES_NOT_SEND.includes(type))
    expect(unaccounted).toEqual([])
  })

  it('lists only real Preview types as not sent, and none that is also mapped', () => {
    for (const type of HEALTH_CONNECT_TYPES_OURA_CLOUD_DOES_NOT_SEND) {
      expect(healthConnectTypes as readonly string[]).toContain(type)
      expect(OURA_SCOPE_FOR_HEALTH_CONNECT_TYPE).not.toHaveProperty(type)
    }
  })

  it('drops the Oura app\'s exercise session under a workout grant, through the JSON the phone reads', () => {
    const delivered = ouraCloudDeliveredTypes({ accessToken: 'ciphertext', scope: 'extapi:daily extapi:workout', reauthRequiredAt: null })!
    const sources = JSON.parse(JSON.stringify({ ouraCloud: true, ouraCloudTypes: delivered }))
    const filter = new FirstHandFilter<{ origin: string }>(sources, r => r.origin)
    expect(filter.admit('ExerciseSession', { origin: OURA_APP_PACKAGE })).toBe(false)
    expect(filter.admit('ActivitySession', { origin: OURA_APP_PACKAGE })).toBe(false)
    // Another app's session is always kept, and so is Oura's without the workout scope.
    expect(filter.admit('ExerciseSession', { origin: 'com.sec.android.app.shealth' })).toBe(true)
    const noWorkout = ouraCloudDeliveredTypes({ accessToken: 'ciphertext', scope: 'extapi:daily', reauthRequiredAt: null })!
    expect(new FirstHandFilter<{ origin: string }>({ ouraCloud: false, ouraCloudTypes: noWorkout }, r => r.origin)
      .admit('ExerciseSession', { origin: OURA_APP_PACKAGE })).toBe(true)
  })
})
