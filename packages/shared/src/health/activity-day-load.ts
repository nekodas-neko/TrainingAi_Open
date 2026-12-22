/**
 * Loads one local day's Activity-score inputs from the repository and scores it (#2435). Read-only.
 * The finalise (`lib/health/activity-finalise.ts`) stores what this returns, and the day audit reads
 * it for a previous day that has not been finalised, so the two cannot disagree.
 */
import type { WorkoutRepository } from '@/lib/data/repository'
import { READ } from './read-names'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '../date-utils'
import { resolveHrProfile, maxHrIsUnread, type HrProfile } from './hr-profile'
import { perMinuteMovementGrid } from './per-minute-movement'
import { scoreActivityForDay, type ActivityDay } from './activity-day'
import { restingHrOnDay } from './resting-hr-mean'
import { nightAlgorithmVersion } from './per-device-normal'
import { SWITCH_DAY_READ } from './switch-day-read'

/** The history a day's score reads: the 28-day resting-HR window and the ACWR chronic window. */
const HISTORY_DAYS = 28

type ActivityDayRepo = Pick<WorkoutRepository,
  'listBodyMetrics' | 'listSleepSessions' | 'getWorkoutSessionsFrom' | 'getHrForWindow' | 'getActiveProgram'
  | 'getUserById' | 'getUserGoals' | 'getPerMinuteMovementSeries' | 'listActivityLogs'>

export interface LoadActivityDayOptions {
  /** The HR profile's ceiling, when the caller has already resolved it (once, not per day). Null is a
   *  resolved "none"; leave the option out to resolve it here. */
  maxHr?: number | null
  /** The caller's resolved profile is a stand-in for a failed read (`maxHrIsUnread`). A finished day
   *  then refuses to score, so it is not stored final on an age-based ceiling. */
  maxHrUnread?: boolean
  /** The day's HR rows (`getHrForWindow` over the local day), or the pending read of them, when the
   *  caller has fetched them already: the day is then read once, not twice. Leave out to read here. */
  hrRows?: HrRows | Promise<HrRows>
  /** The day's activity logs (`listActivityLogs(date, date)`), or the pending read, when the caller
   *  reads them too (#3793 ⑧). Leave out to read here. */
  activityLogs?: ActivityLogs | Promise<ActivityLogs>
  /** The body metrics over `activityDayBodyMetricsWindow(date)`, or the pending read, when the caller
   *  reads that window too (#3793 ⑧). Leave out to read here. */
  bodyMetrics?: BodyMetricsRows | Promise<BodyMetricsRows>
  /**
   * #4548: told the name of each read of TODAY's live score that failed and was answered with its empty
   * value ('sleep', 'goals', 'movement', 'treadmill steps', 'heart rate profile'), so a caller that
   * serves the score can say the figure is lower than the day's. A finished day throws on these instead
   * (below), so it never calls this. Leave out to answer as before.
   */
  onDegraded?: (name: string) => void
  /**
   * #4548: a finished day whose switch-day lookup was lost is returned, flagged `switchDayLost`, instead
   * of thrown on. For a caller that SERVES the day's figure (the readiness payload's yesterday, a
   * display audit) and stores nothing from a flagged day. Leave out, as the finalise and the fill do,
   * to refuse such a day like the other lost reads of a finished day.
   */
  allowLostSwitchDay?: boolean
}

type HrRows = Awaited<ReturnType<WorkoutRepository['getHrForWindow']>>
type ActivityLogs = Awaited<ReturnType<WorkoutRepository['listActivityLogs']>>
type BodyMetricsRows = Awaited<ReturnType<WorkoutRepository['listBodyMetrics']>>

/** The `listBodyMetrics` window a day's score reads, `[from, to]`, for a caller passing `bodyMetrics`. */
export function activityDayBodyMetricsWindow(date: string): [string, string] {
  return [shiftDateStr(date, -HISTORY_DAYS), date]
}

/** Scores one local day from its own inputs. Read-only. */
export async function loadActivityDay(
  repo: ActivityDayRepo, userId: string, tz: string, date: string, options: LoadActivityDayOptions = {},
): Promise<ActivityDay> {
  const dayMid = dateStrMidnightInTz(date, tz)
  const nextMid = dateStrMidnightInTz(shiftDateStr(date, 1), tz)
  const fromIso = shiftDateStr(date, -HISTORY_DAYS)
  // A finished day is stored as final, so a read that fails must fail the load rather than become a
  // default (#3347 review): the day stays un-finalised and the next pass retries. Today only loses
  // the input for this read.
  const finished = date < todayInTz(tz)
  const lostToday = (name: string) => () => { options.onDegraded?.(name); return null }
  // #4548: the sleep read names each night's device through the switch-day lookup. A lost lookup keys
  // the resting-HR version differently, so a finished day refuses (below) like its other lost reads.
  let switchDayLost = false
  const onSwitchDayUnread = () => { switchDayLost = true }
  const [bodyMetrics, sleepSessions, sessions, hrRows, program, user, userGoals, movementSeries, activityLogs, hrProfile] = await Promise.all([
    options.bodyMetrics ?? repo.listBodyMetrics(userId, ...activityDayBodyMetricsWindow(date)),
    // #3612: the same window's sleep, for each resting-HR reading's algorithm version. Thrown for a
    // finished day like the reads below, so a day is never stored final on a mean keyed differently from
    // the HR zones'; today only loses the version keying (per source, as before).
    finished ? repo.listSleepSessions(userId, fromIso, date, { onSwitchDayUnread }) : repo.listSleepSessions(userId, fromIso, date, { onSwitchDayUnread }).catch(() => { options.onDegraded?.(READ.sleep); return [] }),
    repo.getWorkoutSessionsFrom(userId, dateStrMidnightInTz(fromIso, tz)),
    options.hrRows ?? repo.getHrForWindow(userId, dayMid, nextMid),
    repo.getActiveProgram(userId),
    repo.getUserById(userId),
    // A swallowed goals read would score the day against the default step goal.
    finished ? repo.getUserGoals(userId) : repo.getUserGoals(userId).catch(lostToday(READ.goals)),
    // #3114: the per-minute movement series decides the move lane; a source's day may start before
    // local midnight (Oura's at 4 a.m.), hence the day before. Not caught for a finished day: a
    // swallowed failure would be stored as the final value (the 24 h grace then makes it permanent),
    // so a failure leaves the day un-finalised for the next pass. Today (the day log scores today
    // through here) only loses its move lane, as the readiness payload's live read does.
    repo.getPerMinuteMovementSeries(userId, shiftDateStr(date, -1), date).catch((cause: unknown) => {
      if (finished) throw cause
      options.onDegraded?.(READ.movement)
      return []
    }),
    // The day's treadmill steps join its step count (#3134). Thrown for a finished day like the reads
    // above; today only loses the treadmill part.
    (async () => {
      // From the day before as well (#3775): an activity that started before midnight still covers
      // this day's first minutes, as the live score reads it. Steps count only this date's logs.
      const logs = options.activityLogs ?? repo.listActivityLogs(userId, shiftDateStr(date, -1), date)
      return finished ? logs : Promise.resolve(logs).catch(() => { options.onDegraded?.(READ.treadmillSteps); return [] })
    })(),
    // #2182: the same zone ceiling the live score uses.
    options.maxHr !== undefined
      ? Promise.resolve({ maxHr: options.maxHr })
      : resolveHrProfile(repo as WorkoutRepository, userId, tz).catch(lostToday(READ.heartRateProfile)),
  ])
  if (switchDayLost) {
    if (finished && !options.allowLostSwitchDay) throw new Error(`[activity-day-load] the switch-day lookup for ${date} could not be read; not scoring a finished day on nights credited to the wrong device`)
    if (!finished) options.onDegraded?.(SWITCH_DAY_READ)
  }
  const hrUnread = options.maxHr !== undefined ? options.maxHrUnread === true : maxHrIsUnread(hrProfile as HrProfile | null)
  if (finished && hrUnread) {
    throw new Error(`[activity-day-load] max heart rate for ${date} could not be read; not scoring a finished day on a stand-in ceiling`)
  }
  const scored = scoreActivityForDay({
    date,
    tz,
    bodyMetrics,
    // The one resting-HR rule the HR zones and Body Battery read (#3388), as of this day, keyed by
    // (source, algorithm version) as theirs is (#3612).
    restingHr: restingHrOnDay(bodyMetrics, date, nightAlgorithmVersion(sleepSessions)),
    hrRows,
    metGrid: perMinuteMovementGrid(movementSeries, dayMid.getTime(), nextMid.getTime()),
    maxHr: hrProfile?.maxHr ?? null,
    sessions,
    program,
    user,
    stepsGoal: userGoals?.stepsGoal ?? null,
    activityLogs,
  })
  return switchDayLost ? { ...scored, switchDayLost: true } : scored
}
