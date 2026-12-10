// #4546 fix round 1, item 5 — the heart-health card's own reads. A lost heart-rate read or evening-before
// read leaves a day measured short; the running-plan answer is told (so it can mark itself degraded) and
// every number is what it was. Without a callback nothing changes. Stub repository, made-up readings.
import { describe, it, expect, vi } from 'vitest'
import { heartHealthDays } from '../heart-health-service'

const TZ = 'Australia/Brisbane'
const DAY = '2026-09-03'
const profile = { maxHr: 190, restingHr: 60 }
const hcLog = { id: 'hc', date: DAY, title: 'Walking', activityType: 'walk', startTime: '07:00:00', endTime: '07:30:00', durationMin: 30, externalSource: 'health_connect' }
const plainLog = { ...hcLog, id: 'plain', externalSource: null }

function repo(opts: { logs: object[]; hrFails?: boolean; eveningFails?: boolean }) {
  let logReads = 0
  return {
    getPrescribedRuns: vi.fn(async () => [{ id: 'run-1', date: DAY, status: 'pending' as const, durationMin: 30, runType: 'easy' }]),
    listActivityLogs: vi.fn(async () => {
      logReads++
      if (logReads === 2 && opts.eveningFails) throw new Error('connection terminated unexpectedly')
      return opts.logs
    }),
    getHrForWindow: vi.fn(async () => { if (opts.hrFails) throw new Error('connection terminated unexpectedly'); return [] }),
  }
}

describe('heartHealthDays tells its caller about a lost read (#4546)', () => {
  it('the heart-rate read lost: reported, the day still answers with no minutes', async () => {
    const onDegraded = vi.fn()
    const [day] = await heartHealthDays(repo({ logs: [plainLog], hrFails: true }) as never, 'u', TZ, DAY, DAY, profile, onDegraded)
    expect(onDegraded).toHaveBeenCalledWith('activity heart rate', expect.any(Error))
    expect(day.countedMin).toBe(0)
  })

  it('the evening-before read lost: reported', async () => {
    const onDegraded = vi.fn()
    await heartHealthDays(repo({ logs: [hcLog], eveningFails: true }) as never, 'u', TZ, DAY, DAY, profile, onDegraded)
    expect(onDegraded).toHaveBeenCalledWith('evening before', expect.any(Error))
  })

  it('healthy, and a day with no heart rate recorded, report nothing', async () => {
    const onDegraded = vi.fn()
    await heartHealthDays(repo({ logs: [hcLog, plainLog] }) as never, 'u', TZ, DAY, DAY, profile, onDegraded)
    expect(onDegraded).not.toHaveBeenCalled()
  })

  it('with no callback the answer is the one it always was', async () => {
    const [day] = await heartHealthDays(repo({ logs: [plainLog], hrFails: true }) as never, 'u', TZ, DAY, DAY, profile)
    expect(day.countedMin).toBe(0)
    await expect(heartHealthDays(repo({ logs: [hcLog], eveningFails: true }) as never, 'u', TZ, DAY, DAY, profile)).resolves.toHaveLength(1)
  })
})
