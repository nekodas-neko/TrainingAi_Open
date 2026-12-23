import { prefillEveningScales } from '@trainingai/shared/nutrition/day-checkin-prefill';
import { buildTodayInsight } from '@trainingai/shared/nutrition/day-insight';
import { EVENING_SCALES, type EveningScaleKey } from '@trainingai/shared/types/day-checkin';
import { reopenEveningScales } from '@trainingai/shared/health/self-report';
import { useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { z } from 'zod';
import { readDayDigest } from '../data/models';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  AppButton,
  AppText,
  Card,
  ChoiceScale,
  MarkdownText,
  MultiChoice,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
  SheetFooter,
} from '../../../shared/ui';
import { HealthViewReady } from '../../health/components/HealthViewReady';
import { useHealthData } from '../../health/data/HealthDataProvider';
import {
  batterySpec,
  energySpec,
  foodTimelineSpec,
  healthDaySpec,
  hrProfileSpec,
  stressSpec,
} from '../../health/data/models';
import { DayReadThrough } from '../../health/screens/HealthDayScreen';
import {
  useWorkoutResource,
  useWorkoutResources,
} from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { mergeDraft } from '../../workouts/data/draft-rules.ts';
import { useNutrition } from '../data/NutritionProvider';
import { STEP_TITLES, visibleReviewSteps } from '@trainingai/shared/nutrition/review-steps';
import { DayReviewTrends, MealBackfill } from './DayReviewDetails';
import { FoodLogger } from './FoodLogger';
import { DayTotals } from './DayTotals';
import { aiFailureText } from '../../account/api/client';
import { dayTotalsHeading, digestCardText } from '../data/day-digest';
import { eveningBatteryLabel } from '../data/evening-battery-label';
import { failureNotice } from '../../../core/reporting/index.ts';
const scalesSchema = z.object({
  physicalTiredness: z.number().min(1).max(5),
  mentalDrain: z.number().min(1).max(5),
  barelyMoved: z.number().min(1).max(5),
  hydration: z.number().min(1).max(5),
  lateHeavyMeal: z.number().min(1).max(5),
});
const draftSchema = z.object({
  seeded: z.boolean().default(false),
  scales: scalesSchema,
  // #5044. The scales the person tapped. Absent only on a draft kept by an earlier build.
  answered: z
    .array(z.enum(EVENING_SCALES.map((s) => s.key) as [EveningScaleKey, ...EveningScaleKey[]]))
    .optional(),
  soreMuscles: z.array(z.string()),
  journal: z.string().max(2000),
  edited: z.boolean(),
});
const initial = {
  seeded: false,
  scales: {
    physicalTiredness: 3,
    mentalDrain: 3,
    barelyMoved: 3,
    hydration: 3,
    lateHeavyMeal: 3,
  },
  answered: [] as EveningScaleKey[],
  soreMuscles: [],
  journal: '',
  edited: false,
};
// Over a saved day that has since loaded or changed, a tapped scale stays the person's, on the value
// already shown too, and every other one takes the saved day's (#5044, #5088). An earlier build's
// draft has no `answered` list: which scales it tapped cannot be known, so all five stand.
function keepTapped(
  seed: z.infer<typeof draftSchema>,
  mine: z.infer<typeof draftSchema>,
  saved: z.infer<typeof draftSchema>,
): z.infer<typeof draftSchema> {
  const merged = mergeDraft(seed, mine, saved);
  if (!mine.answered) return { ...merged, scales: mine.scales, answered: undefined };
  const tapped = mine.answered.filter(
    (key) => !seed.answered?.includes(key) || mine.scales[key] !== seed.scales[key],
  );
  const scales = { ...saved.scales };
  for (const key of tapped) scales[key] = mine.scales[key];
  return { ...merged, scales, answered: [...new Set([...(saved.answered ?? []), ...tapped])] };
}
export function EndOfDaySheet({ date, onClose }: { date: string; onClose: () => void }) {
  const n = useNutrition(date);
  const { theme } = useTheme();
  const health = useHealthData();
  const resources = useWorkoutResources();
  const battery = useWorkoutResource(batterySpec(date), date === n.today);
  // What the form starts from: the saved review, or the estimate from the day so far.
  const readyToSeed =
    (n.loaded.includes('checkin:' + date) || !!n.errors['checkin:' + date]) &&
    !(date === n.today && battery.loading && !battery.data && !battery.error) &&
    !(health.connected && !health.body && !health.bodyError && !health.error);
  const draft = useWorkoutDraft(
    `evening-checkin:${date}`,
    draftSchema,
    readyToSeed ? seededReview() : initial,
    {
      untouched: (value) => !value.edited,
      rebase: keepTapped,
      // The #5094 build stored a tap made before the saved day loaded as it stood, journal and sore
      // muscles still blank. An older build's draft has no `answered` list and is left as it is.
      unseededSeed: (old) => (!old.seeded && old.answered ? initial : undefined),
    },
  );
  function seededReview(): z.infer<typeof draftSchema> {
    const journal = z
      .object({
        journal: z.string().nullable().optional(),
        soreMuscles: z.array(z.string()).optional(),
      })
      .passthrough()
      .safeParse(n.view.checkin);
    const body = health.body?.recent.find((row) => row.date === date);
    const reopened = reopenEveningScales(
      n.view.checkin,
      prefillEveningScales({
        batteryLabel: eveningBatteryLabel(battery.data),
        steps: body?.steps,
        waterMl: body?.waterMl,
      }),
    );
    return {
      seeded: true,
      scales: reopened.scales,
      answered: reopened.answered,
      journal: journal.success ? (journal.data.journal ?? '') : '',
      soreMuscles: journal.success ? (journal.data.soreMuscles ?? []) : [],
      edited: false,
    };
  }
  const [index, setIndex] = useState(0);
  const [logger, setLogger] = useState<string | null>(null);
  const [digest, setDigest] = useState<string | null>(null);
  const [digestAnswered, setDigestAnswered] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const steps = visibleReviewSteps({
    mealTypes: n.view.mealTypes,
    loggedMealTypeIds: Object.entries(n.view.mealStatuses)
      .filter(([, status]) => status !== 'not_recorded')
      .map(([id]) => id),
  });
  const position = Math.min(index, steps.length - 1);
  const step = steps[position];
  useEffect(() => {
    void n.store?.refresh('checkin', date);
  }, [n.store, date]);
  // The digest is one request (no model call since #3286). `n.today` is a dependency so the effect notices midnight, but a
  // re-render with the same day must not call the route again: this holds the date last requested.
  const digestRequestedFor = useRef<string | null>(null);
  const mounted = useRef(true);
  const shownDate = useRef(date);
  shownDate.current = date;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!resources || date !== n.today || digestRequestedFor.current === date) {
      return;
    }
    digestRequestedFor.current = date;
    const active = () => mounted.current && shownDate.current === date;
    void (async () => {
      try {
        const shown = await readDayDigest(resources, date, Date.now, (cached) => {
          if (!active()) return;
          setDigest(cached.digest);
          // A cached summary is a real answer; a cached empty one may be stale (a meal logged
          // since), so only the server's reply may say there is nothing to summarise.
          if (cached.digest) setDigestAnswered(true);
        });
        // #4547. A marked answer quotes a lower step figure: it never replaces a good copy of this day
        // kept under half an hour, on screen or on disk.
        if (shown && active()) {
          setDigest(shown.digest);
          setDigestAnswered(true);
        }
      } catch (cause) {
        if (active()) {
          setDigestError(aiFailureText(cause, 'Could not load the day’s summary.'));
        }
      }
    })();
  }, [resources, date, n.today]);
  // #4431: a ref, because two taps in one frame both see `busy` as false.
  const saving = useRef(false);
  async function save() {
    if (!n.store || busy || saving.current) {
      return;
    }
    saving.current = true;
    setBusy(true);
    try {
      await n.store.enqueue([
        {
          domain: 'day_checkins',
          date,
          payload: {
            phase: 'evening',
            ...draft.value.scales,
            ...(draft.value.answered ? { eveningAnswered: draft.value.answered } : {}),
            soreMuscles: draft.value.soreMuscles,
            journal: draft.value.journal.trim() || null,
          },
        },
      ]);
      await resources?.clearDraft(`evening-checkin:${date}`);
      onClose();
    } catch (failure) {
      setError(failureNotice('Could not save the review. Your draft is still here.', failure));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const input = draft.value;
  const insight = buildTodayInsight({
    batteryCurrent: battery.data?.hasData ? battery.data.current : null,
    batteryDrained: battery.data?.hasData ? battery.data.drained : null,
    scales: input.scales,
    soreMuscles: input.soreMuscles,
  });
  const digestLine = digestCardText({
    isToday: date === n.today,
    answered: digestAnswered,
    digest,
    error: digestError,
  });
  return (
    <>
      <Sheet
        visible
        fullHeight
        title={`End of Day · ${STEP_TITLES[step]}`}
        onClose={onClose}
        actions={
          <StatusIndicator
            label="Day review"
            busy={busy || !draft.ready}
            error={error ?? draft.error ?? digestError}
          />
        }
        footer={
          <SheetFooter
            back={
              position > 0
                ? { title: 'Previous', onPress: () => setIndex((i) => Math.max(0, i - 1)) }
                : undefined
            }
          >
            <AppButton
              title={position === steps.length - 1 ? 'Save' : 'Next'}
              disabled={!draft.ready}
              busy={busy}
              onPress={() => {
                if (position === steps.length - 1) {
                  void save();
                } else {
                  setIndex((i) => i + 1);
                }
              }}
            />
          </SheetFooter>
        }
      >
        {step === 'day' ? (
          <>
            <Card style={{ height: theme.sizes.chartHeight * 2 }}>
              <AppText variant="eyebrow" tone="muted">
                Your day
              </AppText>
              <ScrollView nestedScrollEnabled style={{ flex: 1 }}>
                {digestLine === null ? (
                  <MarkdownText>{digest ?? ''}</MarkdownText>
                ) : (
                  <AppText tone="muted">{digestLine}</AppText>
                )}
              </ScrollView>
            </Card>
            <Card>
              <AppText variant="heading">{dayTotalsHeading(date, n.today)}</AppText>
              <DayTotals
                date={date}
                battery={
                  battery.data?.hasData
                    ? {
                        current: battery.data.current,
                        label: battery.data.label,
                        drained: battery.data.drained,
                      }
                    : null
                }
              />
            </Card>
            <DayReviewTrends date={date} />
            <HealthViewReady
              view="day"
              requests={[
                healthDaySpec(date),
                energySpec(date),
                stressSpec(date),
                foodTimelineSpec(date),
                hrProfileSpec,
              ]}
            >
              <DayReadThrough date={date} readOnly />
            </HealthViewReady>
          </>
        ) : step === 'meals' ? (
          <>
            <AppText tone="muted">Anything missed?</AppText>
            <MealBackfill date={date} onManual={setLogger} />
          </>
        ) : (
          <>
            {EVENING_SCALES.map((scale) => (
              <Stack key={scale.key}>
                <AppText variant="label">{scale.label}</AppText>
                <ChoiceScale
                  label={scale.label}
                  value={input.scales[scale.key]}
                  options={[1, 2, 3, 4, 5].map((value) => ({
                    value,
                    label: String(value),
                    description:
                      value === 1 ? scale.low : value === 5 ? scale.high : 'In between',
                  }))}
                  onChange={(value) =>
                    draft.setValue({
                      ...input,
                      edited: true,
                      scales: { ...input.scales, [scale.key]: value },
                      // A tap answers, even on the value already shown.
                      answered: input.answered && [...new Set([...input.answered, scale.key])],
                    })
                  }
                />
                <Stack direction="row" justify="space-between">
                  <AppText variant="micro" tone="muted">
                    {scale.low}
                  </AppText>
                  <AppText variant="micro" tone="muted">
                    {scale.high}
                  </AppText>
                </Stack>
              </Stack>
            ))}
            <MultiChoice
              label="Sore muscles"
              value={input.soreMuscles}
              options={[
                'Chest',
                'Back',
                'Shoulders',
                'Biceps',
                'Triceps',
                'Core',
                'Quads',
                'Hamstrings',
                'Glutes',
                'Calves',
              ].map((value) => ({ value, label: value }))}
              onChange={(soreMuscles) =>
                draft.setValue({ ...input, soreMuscles, edited: true })
              }
            />
            <TextField
              label="Journal (optional)"
              multiline
              value={input.journal}
              onChangeText={(journal) => draft.setValue({ ...input, journal, edited: true })}
            />
            <Card tone="recovery">
              <AppText variant="eyebrow">Connecting the dots</AppText>
              <AppText>{insight}</AppText>
            </Card>
          </>
        )}
      </Sheet>
      {logger && (
        <FoodLogger
          date={date}
          mealTypeId={logger}
          onClose={() => setLogger(null)}
          onRecipes={() => setLogger(null)}
        />
      )}
    </>
  );
}
