import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { plural } from '@trainingai/shared/format/plural';
import { formatCount, formatVolumeKg } from '@trainingai/shared/format/number';
import { daysBetweenDateStrs, formatDateDisplay } from '@trainingai/shared/date-utils';
import {
  CHALLENGE_MAX_MEMBERS,
  CHALLENGE_METRICS,
  CHALLENGE_MODES,
  CreateChallengeBodySchema,
  TEAM_TARGET_MAX,
  TEAM_WEEK_MAX_INVITEES,
  type ChallengeMetric,
  type ChallengeMode,
} from '@trainingai/shared/validation/friend-challenges';
import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { ApiError } from '../../account/api/client.ts';
import { TrainerRefusal, unconfirmed } from './trainer-actions.ts';
import { keptWhileOn } from './kept-while-on.ts';

/**
 * The Friends' challenges trial (#4694): seven days between friends on one metric. The server decides who
 * may see what and works out every figure from finished workouts; the phone holds only these two read
 * views, which turning the trial off, or unfriending someone, removes.
 */
export const challengeSummarySchema = z.object({
  id: z.uuid(),
  metric: z.enum(CHALLENGE_METRICS),
  // An older server sends neither: that is a compete challenge.
  mode: z.enum(CHALLENGE_MODES).default('compete'),
  target: z.number().int().positive().nullable().default(null),
  startsOn: z.string(),
  endsOn: z.string(),
  myState: z.enum(['invited', 'accepted']),
  finished: z.boolean(),
  creatorId: z.string().nullable(),
  creatorName: z.string(),
  isCreator: z.boolean(),
  memberCount: z.number().int().nonnegative(),
});
export type ChallengeSummary = z.infer<typeof challengeSummarySchema>;

export const challengeRowSchema = z.object({
  userId: z.string(),
  name: z.string(),
  isMe: z.boolean(),
  state: z.enum(['invited', 'accepted']),
  score: z.number().nullable(),
  rank: z.number().int().nullable(),
});
export type ChallengeRow = z.infer<typeof challengeRowSchema>;

/** Both reads share one path, so a single path forgets every saved copy of either (`?id=` is the scoreboard). */
export const CHALLENGES_PATH = '/api/friends/challenges';

/** More reads the list for its count whatever is on; only these two Trials keep a copy of it. */
const keep = keptWhileOn('challenges', 'friends-weekly');

export const challengesSpec = {
  path: CHALLENGES_PATH,
  ttl: 30000,
  keep,
  schema: z.object({ challenges: z.array(challengeSummarySchema), asOf: z.string() }),
};

/** A team week's answer (#4718): the group total against the target, and no row for any one person. */
export const teamWeekSchema = z.object({
  challenge: challengeSummarySchema,
  total: z.number().nonnegative(),
  target: z.number().int().positive(),
  reached: z.boolean(),
  daysLeft: z.number().int().nonnegative(),
  memberCount: z.number().int().nonnegative(),
  asOf: z.string(),
});
export type TeamWeek = z.infer<typeof teamWeekSchema>;

const competeBoardSchema = z.object({ challenge: challengeSummarySchema, rows: z.array(challengeRowSchema), asOf: z.string() });

/** One path and query, two answers: a compete challenge's rows, or a team week's total. */
export const scoreboardSpec = (id: string) => ({
  path: CHALLENGES_PATH,
  query: { id },
  ttl: 30000,
  keep,
  schema: z.union([competeBoardSchema, teamWeekSchema]),
});

/** Every saved copy of the list and of every scoreboard: what turning the trial off or unfriending forgets. */
export const challengeViews = () => [{ path: CHALLENGES_PATH, queryMatches: () => true, matchName: 'any' }];

export const METRIC_LABEL: Record<ChallengeMetric, string> = { sessions: 'Workout sessions', volume: 'Lifting volume' };
const METRIC_SENTENCE: Record<ChallengeMetric, string> = {
  sessions: 'Most finished workouts in 7 days',
  volume: 'Most weight lifted in 7 days',
};
export const metricSentence = (metric: ChallengeMetric) => METRIC_SENTENCE[metric];

/** The one figure a row shows: a count of workouts, or the weight lifted. */
export function scoreText(metric: ChallengeMetric, score: number | null): string {
  if (score === null) return 'Not joined yet';
  return metric === 'sessions' ? plural(score, 'workout', 'workouts') : formatVolumeKg(score);
}

export const MODE_LABEL: Record<ChallengeMode, string> = { compete: 'Compete', team: 'Team' };
/** A team week is a shared bar, so its words never say "most" or "win". */
export const TEAM_METRIC_SENTENCE: Record<ChallengeMetric, string> = {
  sessions: 'Finished workouts between you, against one shared target',
  volume: 'Weight lifted between you, against one shared target',
};
/** Said where people join (the invite) and where one is made (the start sheet), because the total
 *  is the one figure everyone in the week sees (#4744). With two people it shows each the other's.
 *  The issue's line said "minutes"; a team week counts workouts or kilograms, so this says "total". */
export const TEAM_TOTAL_VISIBILITY_NOTE =
  'Everyone in the week sees the team total. In a team of two, that shows each of you the other’s total.';
/** The start sheet's first target for each measure, and how far one tap on the stepper moves it. */
export const TEAM_TARGET_START: Record<ChallengeMetric, number> = { sessions: 10, volume: 20000 };
export const TEAM_TARGET_STEP: Record<ChallengeMetric, number> = { sessions: 1, volume: 1000 };
export { TEAM_TARGET_MAX, TEAM_WEEK_MAX_INVITEES };

/** The target alone: `12 sessions`, `4,000 kg`. */
export function teamTargetText(metric: ChallengeMetric, target: number): string {
  return metric === 'sessions' ? plural(target, 'session', 'sessions') : formatVolumeKg(target);
}

/** How far the group is: `3 of 12 sessions`, `800 of 4,000 kg`. */
export function teamProgressText(metric: ChallengeMetric, total: number, target: number): string {
  return `${formatCount(total)} of ${teamTargetText(metric, target)}`;
}

/** The days a running team week has left, and `Reached` once the target is met. */
export function teamNote(week: Pick<TeamWeek, 'reached' | 'daysLeft'>, finished: boolean): string {
  if (week.reached) return 'Reached';
  if (finished) return 'Finished';
  return week.daysLeft <= 1 ? 'Last day' : `${plural(week.daysLeft, 'day', 'days')} left`;
}

/** Shown on the card, not only in the start sheet, when a week is down to two counted people: with
 *  only two, one can subtract their own figure and read the other's. Null with three or more. */
export function teamTwoNote(week: Pick<TeamWeek, 'memberCount'>): string | null {
  return week.memberCount <= 2 ? 'With two of you, each can work out the other’s total.' : null;
}

/** What a screen reader says for the card: the group, never a person. */
export function teamSpoken(metric: ChallengeMetric, week: TeamWeek, finished: boolean): string {
  const state = week.reached
    ? 'Target reached.'
    : finished
      ? 'Ended without reaching the target.'
      : `${week.daysLeft <= 1 ? 'Last day' : `${plural(week.daysLeft, 'day', 'days')} left`}.`;
  return `Team week, ${plural(week.memberCount, 'person', 'people')}. ${teamProgressText(metric, week.total, week.target)}. ${state}`;
}

/** `Sat, 12 Dec – Fri, 18 Dec`-style, from `formatDateDisplay`, without a year, from the two local dates the server gave. */
export function windowText(startsOn: string, endsOn: string): string {
  return `${formatDateDisplay(startsOn, 'weekday-date')} – ${formatDateDisplay(endsOn, 'weekday-date')}`;
}

/** How long a running challenge has left, by the person's own calendar day. */
export function daysLeftText(endsOn: string, today: string): string {
  const left = daysBetweenDateStrs(today, endsOn);
  if (left < 0) return 'Ended';
  if (left === 0) return 'Last day';
  return `${plural(left, 'day', 'days')} left`;
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th'];

/** The result card's headline for the person looking, from the finished scoreboard. */
export function resultHeadline(rows: readonly ChallengeRow[]): string {
  const mine = rows.find((row) => row.isMe);
  if (!mine || mine.rank === null) return 'Challenge over';
  const scored = rows.filter((row) => row.rank !== null);
  const tied = scored.filter((row) => row.rank === mine.rank).length > 1;
  if (scored.length <= 1) return 'Challenge over';
  if (mine.rank === 1) return tied ? 'Tied for first' : 'You won';
  return `${tied ? 'Tied for ' : 'You came '}${ORDINAL[mine.rank - 1] ?? `${mine.rank}th`}`;
}

/** Who a rematch would invite: everyone on the board but you, up to the limit. */
export function rematchInvitees(rows: readonly ChallengeRow[]): string[] {
  return rows.filter((row) => !row.isMe).map((row) => row.userId).slice(0, CHALLENGE_MAX_MEMBERS - 1);
}

export type ChallengeAct = 'create' | 'accept' | 'decline' | 'leave' | 'cancel';

const NOT_SENT: Record<string, string> = {
  'Sign in before contacting TrainingAi.': 'You’re signed out. Sign in again, then try again. Nothing was changed.',
  'Expected a relative /api/ path.': 'That couldn’t be sent. Nothing was changed.',
  'This account connection does not support this action.': 'That couldn’t be sent. Nothing was changed.',
};

/**
 * What a refused or failed call says, in plain words. A refusal says nothing changed, because on a
 * refusal nothing did; a failure that cannot tell whether the server applied it says so instead.
 */
export function challengeRefusalText(error: unknown, act: ChallengeAct): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof TrainerRefusal) return error.message;
  if (unconfirmed(error)) {
    return act === 'create'
      ? 'Couldn’t confirm the challenge was started. It may have gone through: pull down to check the list before starting another.'
      : 'Couldn’t confirm that went through. Pull down to check before trying again.';
  }
  const { status, busy } = error as ApiError;
  if (busy) return 'The server was busy. Nothing was changed. Try again in a moment.';
  if (status === 401) return 'Your sign-in has run out. Sign in again, then try again. Nothing was changed.';
  if (status === 429) return 'Too many tries in a short time. Wait a minute, then try again. Nothing was changed.';
  // A full invitee is the only other 409 a create gets; the server's words name no one.
  if (status === 409 && act === 'create' && /take another challenge/.test((error as ApiError).serverMessage ?? '')) {
    return 'One of those friends can’t take another challenge right now. Try again later, or leave them out. Nothing was changed.';
  }
  if (status === 409) return 'You already have the most challenges running. Wait for one to end. Nothing was changed.';
  if (status === 404) {
    return act === 'create'
      ? 'One of those people is no longer a friend of yours. Nothing was changed.'
      : 'That challenge isn’t there any more, or you’re no longer in it. Nothing was changed.';
  }
  return 'Couldn’t do that. Nothing was changed.';
}

/**
 * The trial's writes. One at a time; a failure that cannot say whether the write happened reads the list
 * again, so what the screen shows is the server's. A body names a metric and friends and nothing else:
 * no score, no date, no timezone.
 */
export class FriendChallengeActions {
  private running = false;
  constructor(private resources: WorkoutResources) {}

  private async once<T>(act: () => Promise<T>): Promise<T> {
    if (this.running) throw new TrainerRefusal('Another change is still being sent. Wait a moment.');
    this.running = true;
    try {
      return await act();
    } catch (error) {
      if (unconfirmed(error)) await this.reread();
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async reread() {
    this.resources.invalidate([CHALLENGES_PATH]);
    await this.resources.load(challengesSpec, true).catch(() => undefined);
  }

  private async send(...args: Parameters<WorkoutResources['write']>): Promise<unknown> {
    try {
      return await this.resources.write(...args);
    } catch (error) {
      const said = error instanceof Error && !(error instanceof ApiError) ? NOT_SENT[error.message] : undefined;
      if (said) throw new TrainerRefusal(said);
      throw error;
    }
  }

  /** Start a challenge with these friends (ids the friends list gave). Also the rematch. */
  create(metric: ChallengeMetric, inviteeIds: readonly string[], team?: { target: number }) {
    return this.once(async () => {
      // A compete body is exactly what it always was; a team week adds its mode and target.
      const body = CreateChallengeBodySchema.safeParse(team ? { metric, mode: 'team', target: team.target, inviteeIds } : { metric, inviteeIds });
      if (!body.success) {
        throw new TrainerRefusal(
          team ? 'Pick a measure, a target and one to three friends. Nothing was sent.' : 'Pick a measure and one to four friends. Nothing was sent.',
        );
      }
      // A compete body stays without `mode`, so a server that has not updated still takes it.
      const sent = team ? body.data : { metric: body.data.metric, inviteeIds: body.data.inviteeIds };
      await this.send('POST', CHALLENGES_PATH, sent, [CHALLENGES_PATH]);
      await this.resources.load(challengesSpec, true);
    });
  }

  private answer(verb: 'accept' | 'decline' | 'leave' | 'cancel', id: string) {
    return this.once(async () => {
      const uuid = z.uuid().safeParse(id);
      if (!uuid.success) throw new TrainerRefusal('That challenge can’t be found. Nothing was changed.');
      await this.send('POST', `${CHALLENGES_PATH}/${uuid.data}/${verb}`, undefined, [CHALLENGES_PATH]);
      await this.resources.load(challengesSpec, true);
    });
  }
  accept(id: string) {
    return this.answer('accept', id);
  }
  decline(id: string) {
    return this.answer('decline', id);
  }
  leave(id: string) {
    return this.answer('leave', id);
  }
  /** The creator ends a challenge that has not finished; it leaves everyone's list. */
  cancel(id: string) {
    return this.answer('cancel', id);
  }
}
