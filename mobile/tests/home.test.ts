import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HomeStore,
  HOME_ROW_KEYS,
  operationSchema,
  sharesKey,
  type HomeChange,
} from '../src/features/home/data/HomeStore.ts';
import {
  homeCardsPatch,
  homeSections,
  homeStreak,
  moveHomeSection,
  restorableHiddenSections,
  trainingDays,
  trainingWeek,
  visibleSectionIndex,
} from '../src/features/home/data/models.ts';
import {
  adminPendingTotal,
  adminSignupCount,
  adminFeedbackCount,
  adminPendingSubtitle,
  profileDestination,
} from '../src/features/home/data/admin-pending-counts.ts';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { setAsideShown, storeHeaderMessages } from '../src/features/home/data/set-aside-seen.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { homeGreeting, profileDisplayName } from '@trainingai/shared/greeting';
import { bannerTone } from '../src/features/home/data/banner-data.ts';
import {
  goalsReviewDue,
  localHour,
  recapHasData,
  shouldOfferMorning,
} from '../src/features/home/data/banner-data.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { localTimeline } from '../src/features/home/data/timeline.ts';
import {
  timelineDestinationDate,
  timelineMetrics,
  timelineCardContent,
  timelineTimeLabel,
  timelineTitle,
} from '../src/features/home/data/timeline-presentation.ts';
import { timelineEventSchema } from '../src/features/home/data/timeline.ts';
import { sleepSchema } from '../src/features/health/data/models.ts';
import { loggingFixture } from './logging-fixture.ts';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';

const day = '2026-10-12';
/** The server's own validation answer: a 400 with its JSON `{ error }` body. */
const validation400 = () => new ApiError(400, undefined, undefined, undefined, true);
/** Syncs `times` over, each past the last refusal's back-off, as the phone does across an hour. */
async function syncThroughBackoff(
  f: { advance: (ms: number) => void },
  store: { sync: () => Promise<void> },
  times = 5,
) {
  for (let attempt = 0; attempt < times; attempt++) {
    f.advance(2 * 3_600_000);
    await store.sync();
  }
}
const cardTexts = (event: Parameters<typeof timelineCardContent>[0]) =>
  timelineCardContent(event).metrics.map((metric) => metric.text);

test('timeline keeps zero measurements and leaves absent values unknown', () => {
  const event = timelineEventSchema.parse({
    type: 'meal',
    title: '🍳 Breakfast',
    time: '8:00 am',
    timeMs: 0,
    day: 'today',
    calories: 0,
  });
  assert.equal(timelineTitle(event), 'Breakfast');
  assert.equal(event.title, '🍳 Breakfast');
  assert.deepEqual(cardTexts(event), ['0 kcal']);
  assert.deepEqual(cardTexts({ ...event, calories: undefined }), []);
  assert.equal(timelineTitle({ ...event, type: 'workout' }), '🍳 Breakfast');
});

test('the timeline summary does not repeat the start time the row already shows', () => {
  const event = timelineEventSchema.parse({
    type: 'workout',
    title: 'Push',
    time: '6:30 am',
    endTime: '7:25 am',
    timeMs: 0,
    day: 'today',
  });
  assert.deepEqual(cardTexts(event), []);
  assert.deepEqual(cardTexts({ ...event, endTime: undefined }), []);
});

test('a timeline row prints its span above the title, and a wake-up its start only', () => {
  const event = timelineEventSchema.parse({
    type: 'workout',
    title: 'Push',
    time: '6:30 am',
    endTime: '7:25 am',
    timeMs: Date.parse('2026-10-18T20:30:00Z'),
    day: 'today',
  });
  assert.equal(timelineTimeLabel(event, 'Australia/Brisbane'), '6:30 am – 7:25 am');
  assert.equal(timelineTimeLabel({ ...event, endTime: undefined }, 'Australia/Brisbane'), '6:30 am');
  assert.equal(timelineTimeLabel({ ...event, type: 'wakeup' }, 'Australia/Brisbane'), '6:30 am');
});

test('each updates-strip icon is tinted by its type, not its position', () => {
  assert.deepEqual(bannerTone, {
    walk: 'brand',
    goals: 'activity',
    day: 'checkin',
    week: 'sleep',
  });
  assert.equal(new Set(Object.values(bannerTone)).size, 4);
});

test('a whitespace-only display name falls back to the sign-in name', () => {
  assert.equal(profileDisplayName({ displayName: '   ', name: ' Dasa ' }), 'Dasa');
  assert.equal(profileDisplayName({ displayName: '  Dee ', name: 'Dasa' }), 'Dee');
  assert.equal(profileDisplayName({ displayName: ' ', name: ' ' }), null);
  assert.equal(profileDisplayName(null), null);
});

test('sleep duration appears once on the timeline but remains available in bedtime details', () => {
  const event = timelineEventSchema.parse({
    type: 'sleep',
    title: 'Fell asleep',
    time: '11:02 pm',
    timeMs: 0,
    day: 'yesterday',
    sleepDurationH: 7 + 1 / 6,
    subtitle: 'Apple Health',
  });
  assert.deepEqual(cardTexts(event), ['Apple Health']);
  assert.deepEqual(cardTexts({ ...event, durationMin: 435 }), ['Apple Health']);
  assert.deepEqual(cardTexts({ ...event, type: 'wakeup' }), ['7h 10m']);
  assert.equal(
    timelineMetrics(event).find((row) => row.label === 'Time asleep')?.value,
    '7h 10m',
  );
});

test('bedtime opens the overnight record while meal navigation retains its event day', () => {
  const event = timelineEventSchema.parse({
    type: 'sleep',
    title: 'Fell asleep',
    time: '11:02 pm',
    timeMs: Date.parse('2026-10-12T23:02:00+10:00'),
    day: 'yesterday',
    date: '2026-10-12',
  });
  const night = sleepSchema.parse({
    date: '2026-10-13',
    sleepStart: '2026-10-12T23:02:00+10:00',
    sleepEnd: '2026-10-13T06:17:00+10:00',
  });
  assert.equal(timelineDestinationDate(event, '2026-10-13', [night]), '2026-10-13');
  assert.equal(
    timelineDestinationDate({ ...event, type: 'meal' }, '2026-10-13', [night]),
    '2026-10-12',
  );
  assert.equal(timelineDestinationDate(event, '2026-10-13', []), '2026-10-12');
  assert.equal(
    timelineDestinationDate({ ...event, sleepDate: '2026-10-11' }, '2026-10-13', [night]),
    '2026-10-11',
  );
});
function fixture() {
  const disk = new Map<string, string>();
  let sequence = 0;
  let online = true;
  let failDisk = false;
  let lost = false;
  let refusing = false;
  let now = Date.parse(day + 'T02:00:00Z');
  const moods = new Map<string, Record<string, unknown>>();
  const rests = new Set<string>();
  const preferences: Record<string, unknown> = {};
  const sent: { id: string; domain: string; date: string; payload: Record<string, unknown> }[] =
    [];
  const reads: string[] = [];
  const changes: HomeChange[] = [];
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (failDisk) {
        throw new Error('disk full');
      }
      disk.set(key, value);
    },
    remove: async (key: string) => {
      disk.delete(key);
    },
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'account-a',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      reads.push(path);
      if (!online) {
        throw new TypeError('offline');
      }
      if (path === '/api/mood') {
        return moods.get(query!.date) ?? null;
      }
      if (path === '/api/log-rest-day') {
        return { dates: [...rests].filter((date) => date >= query!.from && date <= query!.to) };
      }
      return { ...preferences };
    },
    post: async (path: string, body: unknown) => {
      if (!online) {
        throw new TypeError('offline');
      }
      if (refusing) {
        throw validation400();
      }
      if (path === '/api/nutrition-goals/touch-review') {
        return { ok: true };
      }
      if (path === '/api/log-rest-day') {
        const value = body as { date: string; resting: boolean };
        if (value.resting) {
          rests.add(value.date);
        } else {
          rests.delete(value.date);
        }
        return { ok: true, ...value };
      }
      const value = (body as { mutations: typeof sent }).mutations[0];
      sent.push(value);
      moods.set(value.date, {
        ...value.payload,
        id: value.id,
        userId: 'account-a',
        logDate: value.date,
      });
      if (lost) {
        lost = false;
        throw new Error('reply lost');
      }
      return { processed: 1, errors: [] };
    },
    patch: async (_path: string, body: unknown) => {
      if (!online) {
        throw new TypeError('offline');
      }
      if (refusing) {
        throw validation400();
      }
      Object.assign(preferences, body);
      return { ...preferences };
    },
  };
  const make = (userId = 'account-a') =>
    new HomeStore(
      storage,
      { ...connection, userId },
      () => `10000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
      (kind) => changes.push(kind),
      () => now,
    );
  return {
    disk,
    storage,
    connection,
    moods,
    rests,
    preferences,
    sent,
    reads,
    changes,
    make,
    online: (value: boolean) => {
      online = value;
    },
    failDisk: () => {
      failDisk = true;
    },
    lost: () => {
      lost = true;
    },
    refuse: (value: boolean) => {
      refusing = value;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test('exercise readiness survives an offline reopen and syncs to its original day', async () => {
  const f = fixture();
  f.online(false);
  const store = f.make();
  await store.initialize();
  await store.saveMood(day, {
    energyLevel: 'good',
    soreMuscles: ['Quads'],
    bodyState: ['sore_muscles'],
    suggestedSoreMuscles: [],
  });
  await store.sync();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().moods[day]?.energyLevel, 'good');
  assert.equal(reopened.getSnapshot().moods['2026-10-13'], undefined);
  f.online(true);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0);
  assert.equal(f.sent[0].domain, 'mood_logs');
  assert.equal(f.sent[0].date, day);
});

test('readiness sends the suggested sore regions with the check-in (#3764)', async () => {
  // The engine tells an untouched suggestion from a lifter's tick only through this field.
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await store.saveMood(day, {
    energyLevel: 'good',
    soreMuscles: ['Quads', 'Chest'],
    bodyState: ['sore_muscles'],
    suggestedSoreMuscles: ['Quads'],
  });
  await store.sync();
  assert.equal(f.sent[0].domain, 'mood_logs');
  assert.deepEqual((f.sent[0].payload as { suggestedSoreMuscles?: string[] }).suggestedSoreMuscles, ['Quads']);
});

test('a lost readiness reply retries one mutation identity and retains the local answer', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  f.lost();
  await store.saveMood(day, { energyLevel: 'low', soreMuscles: [], bodyState: [] });
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 1);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(f.sent[0].id, f.sent[1].id);
  assert.equal(f.moods.size, 1);
});

test('readiness readback cannot accept a different account or an unconfirmed write', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  f.connection.get = async () => ({
    id: 'other',
    userId: 'account-b',
    logDate: day,
    energyLevel: 'good',
    soreMuscles: [],
    bodyState: [],
  });
  // The store captures a scoped connection at construction.
  const scoped = new HomeStore(
    f.storage,
    f.connection,
    () => '10000000-0000-4000-8000-000000000099',
  );
  await scoped.initialize();
  await scoped.saveMood(day, { energyLevel: 'good' });
  await scoped.sync();
  assert.equal(scoped.getSnapshot().operations.length, 1);
  assert.equal(scoped.getSnapshot().moods[day]?.userId, 'account-a');
});

test('Home preferences keep pending local choices through remote refresh and reopen', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  f.online(false);
  await store.savePreferences({
    homeWidgets: ['steps'],
    homeCards: ['nutritionDonut'],
    homeHiddenSections: ['streak'],
  });
  await store.sync();
  f.online(true);
  Object.assign(f.preferences, {
    homeWidgets: ['weightKg'],
    homeCards: [],
    brandTheme: 'other-device',
  });
  await store.refresh('preferences', day, true);
  assert.deepEqual(store.getSnapshot().preferences.homeWidgets, ['steps']);
  const reopened = f.make();
  await reopened.initialize();
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0);
  assert.deepEqual(f.preferences.homeCards, ['nutritionDonut']);
  assert.equal(f.preferences.brandTheme, 'other-device');
});

test('failed disk saves cannot claim that a check-in or preference was saved', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  f.failDisk();
  await assert.rejects(store.saveMood(day, { energyLevel: 'good' }));
  await assert.rejects(store.savePreferences({ homeWidgets: ['steps'] }));
  assert.equal(store.getSnapshot().moods[day], undefined);
  assert.deepEqual(store.getSnapshot().preferences, {});
  assert.equal(f.sent.length, 0);
});

test('choosing and undoing rest survives reopening and confirms the exact date', async () => {
  const f = fixture();
  f.online(false);
  const store = f.make();
  await store.initialize();
  await store.chooseRestDay(day, true);
  await store.sync();
  const reopened = f.make();
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().restDays[day], true);
  f.online(true);
  await reopened.sync();
  assert.equal(reopened.getSnapshot().operations.length, 0);
  assert.equal(f.rests.has(day), true);
  await reopened.chooseRestDay(day, false);
  await reopened.sync();
  assert.equal(f.rests.has(day), false);
  assert.equal(reopened.getSnapshot().restDays[day], false);
});

test('cached Home reads skip fresh checks, back off on failures, and allow a manual retry', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await store.refresh('mood', day);
  await Promise.all([store.refresh('mood', day), store.refresh('mood', day)]);
  assert.equal(f.reads.length, 1);
  f.advance(300001);
  f.online(false);
  await store.refresh('mood', day);
  await store.refresh('mood', day);
  assert.equal(f.reads.length, 2);
  f.online(true);
  await store.refresh('mood', day, true);
  assert.equal(f.reads.length, 3);
  assert.equal(store.getSnapshot().errors[`mood:${day}`], undefined);
});

test('authorization rejection prevents cached Home edits and preserves the disk for another account', async () => {
  const f = fixture();
  const store = new HomeStore(
    f.storage,
    {
      ...f.connection,
      get: async () => {
        throw new ApiError(403, undefined, undefined, undefined, true);
      },
    },
    () => '10000000-0000-4000-8000-000000000098',
  );
  await store.initialize();
  await store.refresh('mood', day);
  await assert.rejects(store.saveMood(day, { energyLevel: 'good' }));
  const wrong = f.make('account-b');
  await wrong.initialize();
  // An empty account has no cache to adopt; explicitly saved state must never cross scopes.
  const clean = f.make();
  await clean.initialize();
  await clean.savePreferences({ homeWidgets: ['steps'] });
  await clean.sync();
  const raw = f.disk.get('home.v1');
  const other = f.make('account-b');
  await other.initialize();
  assert.equal(other.getSnapshot().ready, false);
  assert.equal(f.disk.get('home.v1'), raw);
});

test("a proxy's HTML 403 does not deny Home or block edits", async () => {
  const f = fixture();
  const store = new HomeStore(
    f.storage,
    {
      ...f.connection,
      get: async () => {
        throw new ApiError(403);
      },
    },
    () => '10000000-0000-4000-8000-000000000098',
  );
  await store.initialize();
  await store.refresh('mood', day);
  assert.equal(store.getSnapshot().denied, false);
  await store.saveMood(day, { energyLevel: 'good' });
});

test('Home calendar normalizes separators and adds local completed workouts without duplicates', () => {
  const days = trainingDays(
    [{ '2026/10/12': ['Upper A'] }],
    [
      { id: 'one', date: day, sessionName: 'Upper A', status: 'completed' },
      { id: 'two', date: day, sessionName: 'Legs A', status: 'completed' },
      { id: 'three', date: day, sessionName: 'Active', status: 'active' },
    ],
  );
  assert.deepEqual(days[day], ['Upper A', 'Legs A']);
  const week = trainingWeek(days, '2026-11-01');
  assert.equal(week[0].date, '2026-10-26');
  assert.equal(week[6].date, '2026-11-01');
  assert.equal(week[6].isToday, true);
  assert.equal(week.filter((x) => x.future).length, 0);
  assert.ok(
    homeStreak({ '2026-10-09': ['Legs A'], [day]: ['Upper A'] }, day, {
      type: 'weekly',
      days: [
        { dayOfWeek: 1, sessionId: 'a' },
        { dayOfWeek: 5, sessionId: 'b' },
      ],
    }) > 0,
  );
});

test('Home streak counts past the two-month calendar window once the long window is merged in', () => {
  const today = '2026-10-17';
  const schedule = { type: 'weekly' as const, days: [{ dayOfWeek: 1, sessionId: 'a' }] };
  const long: Record<string, string[]> = {};
  for (let i = 0; i < 150; i++) long[shiftDateStr(today, -i)] = ['Upper A'];
  const twoMonths = Object.fromEntries(Object.entries(long).slice(0, 62));
  const before = trainingDays([twoMonths], []);
  const after = trainingDays([long, twoMonths], []);
  assert.equal(homeStreak(before, today, schedule), 62);
  assert.equal(homeStreak(after, today, schedule), 150);
  for (let i = 0; i < 10; i++) {
    const date = shiftDateStr(today, i - 9);
    assert.deepEqual(after[date], before[date]);
  }
});

test('layout moves stored keys across hidden slots, and greetings follow the account timezone', () => {
  const prefs = {
    homeCards: ['sleepWidget'],
    homeSectionOrder: [
      'streak',
      'recommendation',
      'weekStrip',
      'card_sleepWidget',
      'metricTiles',
    ],
  };
  const order = homeSections(prefs);
  assert.deepEqual(moveHomeSection(order, 'card_sleepWidget', -1), [
    'streak',
    'recommendation',
    'card_sleepWidget',
    'weekStrip',
    'metricTiles',
  ]);
  assert.equal(moveHomeSection(order, 'unknown', 1), order);
  assert.equal(
    homeGreeting({ name: 'Alex' }, 'Australia/Brisbane', new Date('2026-10-11T22:00:00Z')),
    'Good morning, Alex.',
  );
  assert.equal(
    homeGreeting({ name: 'Alex' }, 'America/Los_Angeles', new Date('2026-10-11T22:00:00Z')),
    'Good afternoon, Alex.',
  );
  assert.equal(
    homeGreeting(
      { displayName: '  Josh B  ', name: 'Joshua Boissevain-Giuliany' },
      'Australia/Brisbane',
      new Date('2026-10-12T04:00:00Z'),
    ),
    'Good afternoon, Josh B.',
  );
  assert.equal(
    homeGreeting({ displayName: '   ', name: 'Alex' }, 'Australia/Brisbane', new Date('2026-10-11T22:00:00Z')),
    'Good morning, Alex.',
  );
});
test('dismissals survive reopening per day/week and offline goal postponement retains its upload', async () => {
  const f = fixture();
  f.online(false);
  const store = f.make();
  await store.initialize();
  await store.mark(`morning:${day}`);
  await store.mark('week:2026-10-05');
  await store.postponeGoals(day);
  await store.sync();
  const next = f.make();
  await next.initialize();
  assert.equal(next.getSnapshot().markers[`morning:${day}`], true);
  assert.equal(next.getSnapshot().markers['morning:2026-10-13'], undefined);
  assert.equal(next.getSnapshot().operations[0].kind, 'goal-review');
  f.online(true);
  await next.sync();
  assert.equal(next.getSnapshot().operations.length, 0);
});
test('undoing an offline goals postpone drops its upload and brings the check-in back (#3669)', async () => {
  const f = fixture();
  f.online(false);
  const store = f.make();
  await store.initialize();
  await store.postponeGoals(day);
  await store.sync();
  assert.equal(store.getSnapshot().operations[0].kind, 'goal-review');
  await store.cancelGoalsPostpone(day);
  assert.equal(store.getSnapshot().markers[`goals:${day}`], false);
  assert.equal(store.getSnapshot().operations.length, 0);
  f.online(true);
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0);
});
test('Move earlier/later moves past hidden sections, and Show lists only sections in the layout (#3669)', () => {
  const prefs = {
    homeCards: ['sleepWidget'],
    homeSectionOrder: ['recommendation', 'streak', 'weekStrip', 'card_sleepWidget', 'metricTiles'],
    homeHiddenSections: ['streak'],
  };
  const order = homeSections(prefs);
  const visible = (o: string[]) => o.filter((key) => !prefs.homeHiddenSections.includes(key));
  const moved = moveHomeSection(order, 'weekStrip', -1, prefs.homeHiddenSections);
  // The swap is with Recommended Today, the neighbour on screen; Streak keeps its slot.
  assert.deepEqual(visible(moved), ['weekStrip', 'recommendation', 'card_sleepWidget', 'metricTiles']);
  assert.equal(moved[1], 'streak');
  assert.deepEqual(visibleSectionIndex(order, 'weekStrip', prefs.homeHiddenSections), {
    index: 1,
    count: 4,
  });
  assert.equal(visibleSectionIndex(order, 'recommendation', prefs.homeHiddenSections).index, 0);
  // Sleep hidden, then switched off under Cards: "Show Sleep" would bring nothing back.
  const off = { ...prefs, homeCards: [], homeHiddenSections: ['streak', 'card_sleepWidget'] };
  assert.deepEqual(restorableHiddenSections(off), ['streak']);
  assert.deepEqual(restorableHiddenSections({ ...off, homeCards: ['sleepWidget'] }), [
    'streak',
    'card_sleepWidget',
  ]);
});
test('a phone-only night on the timeline names the phone health store it came from (#3669)', () => {
  const night = sleepSchema.parse({
    date: '2026-10-17',
    localOnly: true,
    sleepStart: '2026-10-16T12:30:00.000Z',
    sleepEnd: '2026-10-16T20:00:00.000Z',
  });
  const events = localTimeline([], [], [night], '2026-10-17', 'Australia/Brisbane', 'Health Connect');
  const asleep = events.find((event) => event.type === 'sleep');
  assert.ok(asleep, 'the night produced a sleep row');
  assert.equal(asleep.subtitle, 'Health Connect');
});
test('banner eligibility uses the recap week and the profile review timestamp', () => {
  const now = Date.parse(day + 'T04:00:00Z');
  assert.equal(
    goalsReviewDue(
      {
        activityLevel: 'moderate',
        fitnessGoal: 'maintenance',
        lastGoalReviewAt: '2026-10-01T00:00:00Z',
      },
      now,
    ),
    false,
  );
  assert.equal(
    goalsReviewDue(
      { activityLevel: 'moderate', fitnessGoal: 'maintenance', lastGoalReviewAt: null },
      now,
    ),
    true,
  );
  assert.equal(
    goalsReviewDue(
      { activityLevel: null, fitnessGoal: 'maintenance', lastGoalReviewAt: null },
      now,
    ),
    false,
  );
  assert.equal(
    recapHasData({
      training: { sessions: 0 },
      prs: [],
      muscleSets: [],
      hrv: { week: null, priorWeek: 55 },
      weightChangeKg: 2,
    }),
    false,
  );
  assert.equal(recapHasData({ training: { sessions: 1 } }), true);
  assert.equal(localHour('Australia/Brisbane', new Date(day + 'T08:00:00Z')), 18);
});
test('morning prompts inspect the row after a successful read and respect pending local answers', async () => {
  const f = fixture();
  let reads = 0;
  const store = new HealthStore(
    f.storage,
    {
      ...f.connection,
      get: async () => {
        reads++;
        return null;
      },
    },
    () => '30000000-0000-4000-8000-000000000001',
  );
  await store.initialize();
  assert.equal(await shouldOfferMorning(store, day), true);
  assert.equal(store.getSnapshot().checkins[day], null);
  await store.saveCheckin(day, {
    phase: 'morning',
    vsNormal: 'same',
    vsNormalTouched: true,
    sleepQualityFeel: 3,
    sleepQualityFeelTouched: false,
    soreMuscles: [],
  });
  assert.equal(await shouldOfferMorning(store, day), false);
  assert.equal(reads, 1);
  const canceled = new HealthStore(
    f.storage,
    {
      ...f.connection,
      userId: 'new',
      get: async () => {
        canceled.cancel();
        return null;
      },
    },
    () => '30000000-0000-4000-8000-000000000002',
  );
  await canceled.initialize();
  assert.equal(await shouldOfferMorning(canceled, day), null);
});
test('a Home readiness answer is a row with no sleep feel, so the morning sheet still offers itself', async () => {
  const row = { phase: 'morning', vsNormal: 'same', vsNormalTouched: true, soreMuscles: [] };
  const stub = (checkin: Record<string, unknown> | null, pending?: Record<string, unknown>) => ({
    getSnapshot: () =>
      ({
        checkins: { [day]: checkin },
        operations: pending
          ? [{ domain: 'day_checkins', date: day, payload: pending }]
          : [],
      }) as unknown as ReturnType<HealthStore['getSnapshot']>,
    readCheckin: async () => true,
  });
  assert.equal(await shouldOfferMorning(stub(row), day), true);
  assert.equal(await shouldOfferMorning(stub(null, row), day), true);
  assert.equal(await shouldOfferMorning(stub({ ...row, sleepQualityFeel: 3 }), day), false);
  assert.equal(await shouldOfferMorning(stub(null, { ...row, sleepQualityFeel: 3 }), day), false);
});
test('an unsynced completed workout enters Home timeline and a lost-reply server event does not duplicate it', () => {
  const f = loggingFixture();
  let sequence = 0;
  const at = Date.parse(day + 'T00:00:00Z');
  const created = createWorkout(
    f.catalog.program!.sessions[0],
    f.catalog.program!.id,
    'Australia/Brisbane',
    false,
    at,
    () => `20000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`,
  );
  const pending = {
    ...created,
    status: 'completed' as const,
    completedAt: at + 30 * 60_000,
    pending: [{ id: 'pending', domain: 'complete_workout' as const }],
  };
  const events = localTimeline([], [pending], [], day, 'Australia/Brisbane', 'Health Connect');
  assert.equal(events.length, 1);
  assert.equal(events[0].durationMin, 30);
  const paused = localTimeline([], [{ ...pending, pausedMs: 10 * 60_000 }], [], day, 'Australia/Brisbane', 'Health Connect');
  assert.equal(paused[0].durationMin, 20, 'time spent paused is not part of the duration');
  assert.equal(localTimeline(events, [pending], [], day, 'Australia/Brisbane', 'Health Connect').length, 1);
});

test('dragging variable-height sections displaces neighbours and preserves hidden sections', async () => {
  const { dragOrder, displacedItems, preserveHiddenOrder } =
    await import('../src/shared/ui/reorder.ts');
  const order = ['recommendation', 'streak', 'metricTiles'];
  const bounds = new Map([
    ['recommendation', { y: 0, height: 220 }],
    ['streak', { y: 232, height: 100 }],
    ['metricTiles', { y: 344, height: 140 }],
  ]);
  assert.deepEqual(dragOrder(order, bounds, 'recommendation', 20), order);
  const next = dragOrder(order, bounds, 'recommendation', 310);
  assert.deepEqual(next, ['streak', 'metricTiles', 'recommendation']);
  const shifts = displacedItems(order, next, bounds, 12);
  assert.equal(shifts.get('streak'), -232);
  assert.equal(shifts.get('metricTiles'), -232);
  assert.deepEqual(
    preserveHiddenOrder(['recommendation', 'hidden', 'streak', 'metricTiles'], next),
    ['streak', 'hidden', 'metricTiles', 'recommendation'],
  );
  assert.deepEqual(dragOrder(order, new Map(), 'recommendation', 400), order);
  assert.deepEqual(dragOrder(order, bounds, 'metricTiles', -1000), [
    'metricTiles',
    'recommendation',
    'streak',
  ]);
});

test('layout sync reports a preference change while health writes retain data refresh notifications', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await store.savePreferences({
    homeSectionOrder: ['metricTiles', 'streak', 'recommendation', 'weekStrip'],
  });
  await store.sync();
  assert.deepEqual(f.changes, ['preferences']);
  assert.deepEqual(
    f.preferences.homeSectionOrder,
    store.getSnapshot().preferences.homeSectionOrder,
  );
  assert.equal(store.getSnapshot().operations.length, 0);
  await store.saveMood(day, {
    energyLevel: 'good',
    soreMuscles: [],
    bodyState: [],
    suggestedSoreMuscles: [],
  });
  await store.sync();
  assert.deepEqual(f.changes, ['preferences', 'mood', 'mood']);
  await store.chooseRestDay(day, true);
  await store.sync();
  assert.deepEqual(f.changes.slice(-2), ['rest', 'rest']);
});

test('wake-up rows carry both scores and activities carry their time range', () => {
  const wake = timelineEventSchema.parse({
    type: 'wakeup',
    title: 'Woke up',
    time: '6:30am',
    timeMs: 0,
    day: 'today',
    sleepDurationH: 7.5,
    readinessScore: 82,
    sleepScore: 77,
  });
  assert.deepEqual(cardTexts(wake), ['7h 30m', '82', '77']);
  const walk = timelineEventSchema.parse({
    type: 'walk',
    title: 'Walk',
    time: '12:27pm',
    endTime: '1:05pm',
    timeMs: 0,
    day: 'today',
    durationMin: 38,
  });
  assert.deepEqual(cardTexts(walk), ['38 min']);
});

test('the avatar badge counts signups only, the More-tab dot signups plus feedback', () => {
  const data = { count: 2, feedbackCount: 3 };
  assert.equal(adminSignupCount(data), 2);
  assert.equal(adminPendingTotal(data), 5);
  assert.equal(adminSignupCount({ feedbackCount: 4 }), 0);
  assert.equal(adminPendingTotal({ feedbackCount: 4 }), 4);
  assert.equal(adminSignupCount(null), 0);
  assert.equal(adminPendingTotal(undefined), 0);
});

test('a Home card turned on goes before Metric Tiles, with or without a saved order', () => {
  const none = { homeCards: ['sleepWidget'] };
  assert.deepEqual(homeSections({ ...none, homeCards: ['sleepWidget', 'stepsWidget'] }), [
    'recommendation',
    'streak',
    'weekStrip',
    'card_sleepWidget',
    'card_stepsWidget',
    'metricTiles',
  ]);
  const unsaved = homeCardsPatch(none, ['sleepWidget', 'stepsWidget']);
  assert.deepEqual(unsaved.homeSectionOrder, [
    'recommendation',
    'streak',
    'weekStrip',
    'card_sleepWidget',
    'card_stepsWidget',
    'metricTiles',
  ]);
  const saved = {
    homeCards: ['sleepWidget'],
    homeSectionOrder: ['streak', 'recommendation', 'metricTiles', 'weekStrip', 'card_sleepWidget'],
  };
  const patch = homeCardsPatch(saved, ['sleepWidget', 'stepsWidget']);
  assert.deepEqual(patch.homeSectionOrder, [
    'streak',
    'recommendation',
    'card_stepsWidget',
    'metricTiles',
    'weekStrip',
    'card_sleepWidget',
  ]);
  assert.deepEqual(homeSections({ ...patch }), patch.homeSectionOrder);
  // An order saved before the card existed still shows it above the tiles.
  assert.deepEqual(
    homeSections({ homeCards: ['stepsWidget'], homeSectionOrder: saved.homeSectionOrder }),
    ['streak', 'recommendation', 'card_stepsWidget', 'metricTiles', 'weekStrip'],
  );
  // Turning a card off keeps its slot in the saved order and only leaves it off Home, as the
  // current app does (#3705).
  const off = { ...patch, ...homeCardsPatch(patch, ['stepsWidget']) };
  assert.deepEqual(off.homeSectionOrder, patch.homeSectionOrder);
  assert.deepEqual(homeSections(off), [
    'streak',
    'recommendation',
    'card_stepsWidget',
    'metricTiles',
    'weekStrip',
  ]);
});

test('a Home card switched off and on again returns to the slot it had (#3705)', () => {
  const start = {
    homeCards: ['stepsWidget', 'sleepWidget', 'hrWidget'],
    homeSectionOrder: [
      'recommendation',
      'streak',
      'card_stepsWidget',
      'weekStrip',
      'card_sleepWidget',
      'card_hrWidget',
      'metricTiles',
    ],
  };
  const before = homeSections(start);
  assert.equal(before.indexOf('card_sleepWidget'), 4);
  const off = { ...start, ...homeCardsPatch(start, ['stepsWidget', 'hrWidget']) };
  assert.ok(!homeSections(off).includes('card_sleepWidget'));
  const on = { ...off, ...homeCardsPatch(off, ['stepsWidget', 'hrWidget', 'sleepWidget']) };
  assert.deepEqual(homeSections(on), before);
  // The saved order is the one the current app reads: it filters by the active cards on load.
  assert.deepEqual(on.homeSectionOrder, start.homeSectionOrder);
});

test('a preference the server rejects with a 400 is set aside and does not block later Home writes', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw validation400();
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await store.chooseRestDay(day, true);
  await syncThroughBackoff(f, store);
  const state = store.getSnapshot();
  // The refused preference stays queued, shown and listed in Sync health; the rest day went up.
  assert.deepEqual(
    state.operations.map((op) => op.kind),
    ['preferences'],
  );
  assert.equal(store.failed().length, 1);
  assert.equal(f.rests.has(day), true);
  assert.equal((state.preferences as Record<string, unknown>).energyHeroSize, 'large');
  assert.match(state.setAside.join(' '), /kept on this phone only/);
  // A refresh shows the server's accepted value, not the set-aside one (#4726).
  await store.refresh('preferences', day, true);
  assert.equal(
    (store.getSnapshot().preferences as Record<string, unknown>).energyHeroSize,
    undefined,
  );
  // Discarding is the person's call.
  await store.discardRejected(store.failed()[0].id);
  assert.equal(store.failed().length, 0);
  assert.equal(store.getSnapshot().operations.length, 0);
});

test('a 422 on a rest day is kept and listed, not dropped at once (#4720)', async () => {
  const f = fixture();
  const post = f.connection.post;
  let refusing = true;
  let restPosts = 0;
  f.connection.post = async (path: string, body: unknown) => {
    if (path === '/api/log-rest-day' && refusing) {
      restPosts++;
      throw new ApiError(422, undefined, undefined, undefined, true);
    }
    return post(path, body);
  };
  const store = f.make();
  await store.initialize();
  await store.chooseRestDay(day, true);
  await store.sync();
  // One refusal is counted; the choice stays queued and shown, waiting out a back-off.
  assert.equal(store.getSnapshot().operations.length, 1);
  assert.equal(store.getSnapshot().operations[0].rejected?.attempts, 1);
  assert.equal(store.getSnapshot().restDays[day], true);
  assert.equal(store.failed().length, 0);
  assert.equal(restPosts, 1);
  await store.sync();
  assert.equal(restPosts, 1, 'the back-off is honoured: nothing is sent yet');
  await syncThroughBackoff(f, store, 4);
  assert.equal(store.failed().length, 1);
  assert.equal(store.getSnapshot().restDays[day], true);
  assert.equal(store.retryState(store.failed()[0].id), 'failing');
  // Retry sends it again, and it succeeds once the server takes it.
  refusing = false;
  await store.retryRejected(store.failed()[0].id);
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(f.rests.has(day), true);
});

test('a 400 that is not the server\'s validation error holds the queue and is retried (#3392)', async () => {
  const f = fixture();
  let proxyPage = true;
  (f.connection as { patch: unknown }).patch = async (_path: string, body: unknown) => {
    if (proxyPage) {
      throw new ApiError(400);
    }
    return body;
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await store.sync();
  assert.deepEqual(
    store.getSnapshot().operations.map((op) => op.kind),
    ['preferences'],
  );
  assert.match(store.getSnapshot().error ?? '', /Could not sync/);
  assert.deepEqual(store.getSnapshot().setAside, []);
  proxyPage = false;
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 0);
  assert.equal(store.getSnapshot().error, null);
});

test('the set-aside notice survives a sync and a restart, and clears once shown (#3392)', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw validation400();
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await syncThroughBackoff(f, store);
  const notice = store.getSnapshot().setAside;
  assert.equal(store.getSnapshot().error, null); // a saved notice is not a live failure
  assert.match(notice.join(' '), /kept on this phone only/);
  await store.sync(); // nothing left to send: it used to clear the notice
  assert.deepEqual(store.getSnapshot().setAside, notice);
  assert.equal(store.getSnapshot().error, null);
  const reopened = f.make();
  await reopened.initialize();
  assert.deepEqual(reopened.getSnapshot().setAside, notice);
  assert.equal(reopened.getSnapshot().error, null);
  await reopened.sync();
  assert.deepEqual(reopened.getSnapshot().setAside, notice);
  assert.equal(reopened.getSnapshot().error, null);
  await reopened.acknowledgeSetAside();
  assert.deepEqual(reopened.getSnapshot().setAside, []);
  await reopened.sync();
  assert.deepEqual(reopened.getSnapshot().setAside, []);
  const again = f.make();
  await again.initialize();
  assert.deepEqual(again.getSnapshot().setAside, []);
  assert.equal(again.getSnapshot().error, null);
});

test('a Mood push answered 200 with a rejected item sets it aside and the rest go through (#3392)', async () => {
  const f = fixture();
  const post = f.connection.post;
  let pushes = 0;
  (f.connection as { post: unknown }).post = async (path: string, body: unknown) => {
    const m = (body as { mutations: { id: string; domain: string; date: string }[] }).mutations?.[0];
    if (path === '/api/sync/push' && m?.date === day) {
      pushes++;
      return {
        processed: 0,
        errors: [
          { id: m.id, domain: m.domain, date: m.date, error: 'Rejected by the sync schema at payload: invalid', retryable: false },
        ],
      };
    }
    return post(path, body);
  };
  const store = f.make();
  await store.initialize();
  f.online(false);
  await store.saveMood(day, { energyLevel: 'low', soreMuscles: [], bodyState: [] });
  await store.saveMood('2026-10-13', { energyLevel: 'good', soreMuscles: [], bodyState: [] });
  f.online(true);
  // Each refusal counts and the refused answer waits out its back-off; the other day goes up at
  // once and the refused one is set aside at the fifth, kept in the queue.
  await store.sync();
  assert.deepEqual(f.sent.map((m) => m.date), ['2026-10-13']);
  await syncThroughBackoff(f, store, 3);
  assert.deepEqual(store.getSnapshot().setAside, []);
  await syncThroughBackoff(f, store, 1);
  const state = store.getSnapshot();
  assert.equal(pushes, 5);
  assert.equal(state.operations.length, 1);
  assert.equal(store.failed().length, 1);
  assert.deepEqual(f.sent.map((m) => m.date), ['2026-10-13']);
  assert.equal(state.moods[day]?.energyLevel, 'low');
  assert.match(state.setAside.join(' '), /kept on this phone only/);
});

test('a rejected op followed by a transient failure keeps the notice through a reopen (#3392)', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw validation400();
  };
  const post = f.connection.post;
  f.connection.post = async (path: string, body: unknown) => {
    if (path === '/api/log-rest-day') {
      throw new ApiError(500);
    }
    return post(path, body);
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await store.chooseRestDay(day, true);
  await syncThroughBackoff(f, store);
  assert.deepEqual(
    store.getSnapshot().operations.map((op) => op.kind),
    ['preferences', 'rest'],
  );
  assert.match(store.getSnapshot().setAside.join(' '), /kept on this phone only/);
  const reopened = f.make();
  await reopened.initialize();
  assert.match(reopened.getSnapshot().setAside.join(' '), /kept on this phone only/);
  assert.equal(reopened.getSnapshot().error, null);
});

test('a cancel while the set-aside is being written leaves the disk alone afterwards (#3392)', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw validation400();
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await syncThroughBackoff(f, store, 4);
  let writes = 0;
  let canceledAt = -1;
  const set = f.storage.set;
  f.storage.set = async (key: string, value: string) => {
    await set(key, value);
    writes++;
    if (JSON.parse(value).operations[0]?.rejected?.attempts === 5 && canceledAt < 0) {
      canceledAt = writes;
      store.cancel(); // a sign-out lands while the op is being set aside
    }
  };
  await syncThroughBackoff(f, store, 1);
  assert.ok(canceledAt > 0);
  assert.equal(writes, canceledAt);
});

test('a Mood push answered 200 with a retryable error holds the queue (#3392)', async () => {
  const f = fixture();
  (f.connection as { post: unknown }).post = async (_path: string, body: unknown) => {
    const m = (body as { mutations: { id: string; domain: string; date: string }[] }).mutations[0];
    return {
      processed: 0,
      errors: [{ id: m.id, domain: m.domain, date: m.date, error: 'database down', retryable: true }],
    };
  };
  const store = f.make();
  await store.initialize();
  await store.saveMood(day, { energyLevel: 'low', soreMuscles: [], bodyState: [] });
  await store.sync();
  assert.equal(store.getSnapshot().operations.length, 1);
  assert.match(store.getSnapshot().error ?? '', /Could not sync/);
  assert.deepEqual(store.getSnapshot().setAside, []);
});

test('a 500 on a preference holds the queue so later writes wait behind it', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw new ApiError(500);
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await store.chooseRestDay(day, true);
  await store.sync();
  const state = store.getSnapshot();
  assert.deepEqual(
    state.operations.map((op) => op.kind),
    ['preferences', 'rest'],
  );
  assert.equal(f.rests.has(day), false);
  assert.match(state.error ?? '', /Could not sync/);
});

for (const status of [401, 403]) {
  test(`a ${status} on a preference keeps it queued, with the queue behind it, and marks Home denied (#3392)`, async () => {
    const f = fixture();
    f.connection.patch = async () => {
      throw new ApiError(status, undefined, undefined, undefined, true);
    };
    const store = f.make();
    await store.initialize();
    await store.savePreferences({ energyHeroSize: 'large' } as never);
    await store.chooseRestDay(day, true);
    await store.sync();
    const state = store.getSnapshot();
    assert.deepEqual(
      state.operations.map((op) => op.kind),
      ['preferences', 'rest'],
    );
    assert.equal(state.denied, true);
    assert.doesNotMatch(state.setAside.join(' '), /kept on this phone only/);
  });
}

test('the timeline Woke up event is the time you woke, not the recorded window end (#3426)', () => {
  const night = sleepSchema.parse({
    date: '2026-10-17',
    localOnly: true,
    sleepStart: '2026-10-16T12:00:00.000Z',
    sleepEnd: '2026-10-16T20:23:00.000Z',
    phaseWindowStart: '2026-10-16T12:00:00.000Z',
    phaseWindowEnd: '2026-10-16T20:23:00.000Z',
    sleepPhase5Min: '4' + '2'.repeat(96) + '4444',
  });
  const events = localTimeline([], [], [night], '2026-10-17', 'Australia/Brisbane', 'Health Connect');
  const woke = events.find((event) => event.type === 'wakeup');
  assert.equal(woke?.timeMs, Date.parse('2026-10-16T20:05:00.000Z'));
  assert.equal(woke?.time.replace(/\s/g, ' '), '6:05 am');
  // Still after falling asleep, so the day's order does not change.
  assert.deepEqual(events.map((event) => event.type), ['wakeup', 'sleep']);
});

test('a ring night\'s Woke up from the server also reads the time you woke (#3426)', () => {
  const night = sleepSchema.parse({
    date: '2026-10-17',
    sleepStart: '2026-10-16T12:00:00.000Z',
    sleepEnd: '2026-10-16T20:23:00.000Z',
    phaseWindowStart: '2026-10-16T12:00:00.000Z',
    phaseWindowEnd: '2026-10-16T20:23:00.000Z',
    sleepPhase5Min: '4' + '2'.repeat(96) + '4444',
  });
  const server = timelineEventSchema.parse({
    type: 'wakeup',
    time: '6:23 am',
    timeMs: Date.parse('2026-10-16T20:23:00.000Z'),
    title: 'Woke up',
    day: 'today',
    date: '2026-10-17',
  });
  const nap = sleepSchema.parse({
    date: '2026-10-17',
    sleepStart: '2026-10-17T04:00:00.000Z',
    sleepEnd: '2026-10-17T04:40:00.000Z',
  });
  const events = localTimeline([server], [], [nap, night], '2026-10-17', 'Australia/Brisbane', 'Health Connect');
  const woke = events.filter((event) => event.type === 'wakeup');
  assert.equal(woke.length, 1);
  assert.equal(woke[0].timeMs, Date.parse('2026-10-16T20:05:00.000Z'));
  assert.equal(woke[0].time.replace(/\s/g, ' '), '6:05 am');
  // A night that doesn't match the event's recorded end leaves it alone.
  const other = localTimeline([server], [], [nap], '2026-10-17', 'Australia/Brisbane', 'Health Connect');
  assert.equal(other[0].timeMs, server.timeMs);
});

test('the set-aside notice counts as seen for each store that holds one while the header is up (#3392)', () => {
  const notice = 'One change was kept on this phone only; the server did not accept it.';
  const none = { setAside: [] };
  const shown = { setAside: [notice] };
  assert.deepEqual(setAsideShown(true, shown, none), { home: true, health: false });
  assert.deepEqual(setAsideShown(true, none, shown), { home: false, health: true });
  assert.deepEqual(setAsideShown(true, shown, shown), { home: true, health: true });
  assert.deepEqual(setAsideShown(true, none, none), { home: false, health: false });
  // A live failure beside the notice does not hide it any more, so it still counts as seen.
  assert.deepEqual(
    setAsideShown(true, { setAside: [notice], error: 'Could not sync.' } as never, none),
    { home: true, health: false },
  );
  // No header, no acknowledgement.
  assert.deepEqual(setAsideShown(false, shown, shown), { home: false, health: false });
});

test('the header lists a saved set-aside notice beside live errors, and a listed notice is the one counted as seen (#3477)', () => {
  const notice = 'One change was kept on this phone only; the server did not accept it.';
  const home = { error: null, setAside: [notice], errors: {} };
  const health = { error: 'Could not sync.', setAside: [] };
  const listed = storeHeaderMessages(home, health);
  assert.ok(listed.includes(notice));
  assert.ok(listed.includes('Could not sync.'));
  // A live failure beside the notice leaves it listed, so it is still acknowledged once shown.
  assert.deepEqual(setAsideShown(true, home, health), { home: true, health: false });
  // Nothing saved, nothing listed.
  assert.deepEqual(
    storeHeaderMessages({ error: null, setAside: [], errors: {} }, { error: null, setAside: [] }).filter(Boolean),
    [],
  );
});

test('a saved set-aside notice is not a live error on a store that opens with it (#3477)', async () => {
  const f = fixture();
  f.connection.patch = async () => {
    throw validation400();
  };
  const store = f.make();
  await store.initialize();
  await store.savePreferences({ energyHeroSize: 'large' } as never);
  await syncThroughBackoff(f, store);
  const reopened = f.make();
  await reopened.initialize();
  const state = reopened.getSnapshot();
  assert.equal(state.ready, true);
  assert.match(state.setAside.join(' '), /kept on this phone only/);
  assert.equal(state.error, null);
});

test('the Admin Console row says what is waiting, and the profile badge opens the console (#4141)', () => {
  assert.equal(adminPendingSubtitle(2, 1), '2 accounts waiting · 1 new feedback');
  assert.equal(adminPendingSubtitle(1, 0), '1 account waiting');
  assert.equal(adminPendingSubtitle(0, 3), '3 new feedback');
  assert.equal(adminPendingSubtitle(0, 0), undefined);
  assert.equal(adminFeedbackCount({ count: 2, feedbackCount: 3 }), 3);
  assert.equal(adminFeedbackCount(null), 0);
  // With a count the avatar goes to the console; without one it is the plain More tab.
  assert.equal(profileDestination(2), 'admin');
  assert.equal(profileDestination(0), 'more');
});

// #4726 round 2: a set-aside older value never overwrites a newer accepted one, in Home too.
async function setAsideThen(f: ReturnType<typeof fixture>, store: HomeStore, queue: () => Promise<void>) {
  f.refuse(true);
  await queue();
  await syncThroughBackoff(f, store);
  assert.equal(store.failed().length, 1, 'the older change is set aside');
  f.refuse(false);
}

test('an older set-aside mood is dropped when a newer one for the day is accepted, and Retry finds nothing (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.saveMood(day, { energyLevel: 'low' } as never));
  const older = store.failed()[0].id;
  await store.saveMood(day, { energyLevel: 'good' } as never);
  await store.sync();
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(' '), /older mood entry was replaced/);
  assert.doesNotMatch(store.getSnapshot().setAside.join(' '), /low|good/, 'names the kind, not the value');
  await store.retryRejected(older);
  assert.equal(f.moods.get(day)?.energyLevel, 'good');
  assert.equal(store.getSnapshot().moods[day]?.energyLevel, 'good');
});

test('an older set-aside rest day is dropped when a newer choice for the day is accepted (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.chooseRestDay(day, true));
  const older = store.failed()[0].id;
  await store.chooseRestDay(day, false);
  await store.sync();
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(' '), /rest-day choice was replaced/);
  await store.retryRejected(older);
  assert.equal(f.rests.has(day), false, 'the server ends on the newer choice');
  assert.equal(store.getSnapshot().restDays[day], false);
});

test('an older set-aside preference is dropped when a newer one for that field is accepted (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.savePreferences({ energyHeroSize: 'large' } as never));
  const older = store.failed()[0].id;
  await store.savePreferences({ energyHeroSize: 'small' } as never);
  await store.sync();
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(' '), /older preference change was replaced/);
  await store.retryRejected(older);
  assert.equal(f.preferences.energyHeroSize, 'small');
  assert.equal(store.getSnapshot().preferences.energyHeroSize, 'small');
});

// #4736: a newer preference that sets only some of an older set-aside one's fields leaves the rest
// of it listed under the same label, so the notice says "partly", not that the change was replaced.
test('a set-aside preference partly replaced keeps the rest, and the notice says so (#4736)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () =>
    store.savePreferences({ energyHeroSize: 'large', homeWidgets: ['steps'] } as never),
  );
  await store.savePreferences({ energyHeroSize: 'small' } as never);
  await store.sync();
  assert.equal(store.failed().length, 1, 'the field the newer one did not set is still set aside');
  const notice = store.getSnapshot().setAside.join(' ');
  assert.match(notice, /partly replaced/);
  assert.match(notice, /still kept/);
  assert.doesNotMatch(notice, /large|small|steps/, 'names the kind, not a value');
  assert.doesNotMatch(notice, /was replaced by a newer entry and not sent/);
  assert.equal(f.preferences.energyHeroSize, 'small');
});

test('Retry of a partly replaced preference says so too (#4736)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () =>
    store.savePreferences({ energyHeroSize: 'large', homeWidgets: ['steps'] } as never),
  );
  const older = store.failed()[0].id;
  f.online(false);
  await store.savePreferences({ energyHeroSize: 'small' } as never);
  await store.retryRejected(older);
  assert.match(store.getSnapshot().setAside.join(' '), /partly replaced/);
  assert.equal(store.failed().length, 1, 'the field only the older change set is still kept');
  f.online(true);
  await store.sync();
  assert.equal(f.preferences.energyHeroSize, 'small', 'the server ends on the newer value');
  assert.equal(f.preferences.homeWidgets, undefined, 'the kept remainder is not sent until Retry');
});

test('a set-aside preference stays out of the refresh overlay, so the screen shows the accepted value (#4726)', async () => {
  const f = fixture();
  f.preferences.energyHeroSize = 'small';
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.savePreferences({ energyHeroSize: 'large' } as never));
  await store.refresh('preferences', day, true);
  assert.equal(store.getSnapshot().preferences.energyHeroSize, 'small');
});

test('Retry on a set-aside change drops it when a newer one for the same thing is queued (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.chooseRestDay(day, true));
  const older = store.failed()[0].id;
  f.online(false);
  await store.chooseRestDay(day, false);
  await store.retryRejected(older);
  assert.equal(store.failed().length, 0);
  assert.match(store.getSnapshot().setAside.join(' '), /rest-day choice was replaced/);
  f.online(true);
  await store.sync();
  assert.equal(f.rests.has(day), false);
});

test('two notices are both kept until the person has seen them (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.chooseRestDay(day, true));
  await store.chooseRestDay(day, false);
  await store.sync();
  await setAsideThen(f, store, () => store.saveMood(day, { energyLevel: 'low' } as never));
  await store.saveMood(day, { energyLevel: 'good' } as never);
  await store.sync();
  assert.equal(store.getSnapshot().setAside.length, 3, "one refusal notice and two replaced ones");
  await store.acknowledgeSetAside();
  assert.deepEqual(store.getSnapshot().setAside, []);
});

test('discarding the older set-aside rest day keeps the newer in-flight choice on screen (#4726)', async () => {
  const f = fixture();
  const store = f.make();
  await store.initialize();
  await setAsideThen(f, store, () => store.chooseRestDay(day, true));
  const older = store.failed()[0].id;
  f.online(false);
  await store.chooseRestDay(day, false);
  assert.equal(store.getSnapshot().restDays[day], false);
  await store.discardRejected(older);
  assert.equal(store.getSnapshot().restDays[day], false, 'the newer choice still shows');
  f.online(true);
  await store.sync();
  assert.equal(f.rests.has(day), false);
  // With nothing else queued for the date, Discard hands the screen back to the server's copy.
  await setAsideThen(f, store, () => store.chooseRestDay(day, true));
  await store.discardRejected(store.failed()[0].id);
  assert.equal(store.getSnapshot().restDays[day], undefined);
});

// #4726 round 5: every Home kind declares how it names its row.
// #4736: the kinds come from the operation schema, not from a list written in the test, and every
// entry has to name a real row for a sample change (a placeholder that names nothing would pass a
// key-count check and quietly stop an older value from being dropped).
type HomeOperation = Parameters<typeof sharesKey>[0];
const homeKinds = operationSchema.options.map((option) => option.shape.kind.value);
const homeSamples: Record<HomeOperation['kind'], HomeOperation> = {
  mood: { kind: 'mood', id: 'a', date: '2026-10-09', payload: {} } as unknown as HomeOperation,
  preferences: { kind: 'preferences', id: 'a', payload: { calorieTarget: 2000 } } as unknown as HomeOperation,
  rest: { kind: 'rest', id: 'a', date: '2026-10-09', resting: true } as unknown as HomeOperation,
  'goal-review': { kind: 'goal-review', id: 'a' } as unknown as HomeOperation,
};
test('every Home change kind has a row-key entry, and a sample change yields a real key (#4726, #4736)', () => {
  assert.ok(homeKinds.length >= 4);
  assert.deepEqual(Object.keys(HOME_ROW_KEYS).sort(), [...homeKinds].sort());
  assert.deepEqual(Object.keys(homeSamples).sort(), [...homeKinds].sort());
  for (const kind of homeKinds) {
    const sample = homeSamples[kind];
    const same = { ...sample, id: 'b' } as HomeOperation;
    // A change names no row only when it sets no value: a goal-review postpone.
    assert.equal(
      sharesKey(sample, same),
      HOME_ROW_KEYS[kind] !== 'none',
      `${kind}: a second change of the same row is recognised, or the kind is declared to name none`,
    );
  }
  assert.deepEqual(
    homeKinds.filter((kind) => HOME_ROW_KEYS[kind] === 'none'),
    ['goal-review'],
  );
  // Another day or another field is another row.
  assert.equal(sharesKey(homeSamples.rest, { ...homeSamples.rest, date: '2026-10-10' } as HomeOperation), false);
  assert.equal(
    sharesKey(homeSamples.preferences, { kind: 'preferences', id: 'b', payload: { weightUnit: 'kg' } } as unknown as HomeOperation),
    false,
  );
});
