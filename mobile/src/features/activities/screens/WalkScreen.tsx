import { useEffect, useRef, type ComponentProps } from 'react';
import { z } from 'zod';
import { recommendWalkPattern } from '@trainingai/shared/walking/recommend-walk-pattern';
import {
  AppButton,
  AppText,
  Card,
  ChipPicker,
  Grid,
  KeyValueGrid,
  NumericStepper,
  PageLayout,
  StableContent,
  Stack,
  StatusIndicator,
  SwitchRow,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useHealthClock } from '../../health/data/HealthDataProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutDraft } from '../../workouts/data/useWorkoutDraft';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useActivities } from '../data/ActivityProvider';
import { defaultWalk, walkConfigSchema, walkPlan } from '../data/guidance';
import { cardioWeekSpec, walkSegmentStatsSpec } from '../data/models';
import { checked, type FormWords } from '../../../core/validation/refused.ts';
import { formatSessionLength, spokenDurations } from '@trainingai/shared/format/units';
const schema = z.object({
  config: walkConfigSchema,
  custom: walkConfigSchema.nullable(),
  selected: z.string(),
});
const initial = { config: defaultWalk, custom: null, selected: 'Long' };
const WALK_WORDS: FormWords = {
  '': { label: 'the blocks', sentence: 'Add a fast or slow block.' },
  sets: { label: 'the sets' },
  fastCadenceSpm: { label: 'the fast step rate' },
  slowCadenceSpm: { label: 'the slow step rate' },
};

export function WalkScreen({
  onBack,
  openActivity,
}: {
  onBack: () => void;
  openActivity: () => void;
}) {
  const { today } = useHealthClock();
  const week = useWorkoutResource(cardioWeekSpec(today));
  const stats = useWorkoutResource(walkSegmentStatsSpec);
  const draft = useWorkoutDraft('walk-config', schema, initial),
    action = useWorkoutAction(),
    activity = useActivities();
  const touched = useRef(false),
    applied = useRef(false);
  const config = draft.value.config,
    plan = walkPlan(config);
  const rec = week.data
    ? recommendWalkPattern({
        ...week.data.quota,
        zones: week.data.quota.zones.map((row) => ({
          ...row,
          zoneId: row.zoneId as 1 | 2 | 3 | 4 | 5,
        })),
      })
    : null;
  // `chosen` is false for the week's recommendation, which the screen picks itself and does not keep.
  function select(id: string, chosen = true) {
    touched.current ||= chosen;
    draft.setValue((value) => {
      let next = value.config;
      if (id === 'Long') {
        next = { ...next, sets: 5, fastSec: 180, slowSec: 180 };
      }
      if (id === 'Short') {
        next = { ...next, sets: 3, fastSec: 180, slowSec: 180 };
      }
      if (id === 'Custom') {
        next = value.custom ?? defaultWalk;
      }
      if (id === 'Today' && rec) {
        const p = rec.pattern,
          cycle = p.fastMin + p.slowMin;
        next = {
          ...next,
          sets: cycle > 0 ? Math.max(1, Math.round(30 / cycle)) : 1,
          fastSec: cycle > 0 ? p.fastMin * 60 : p.id === 'easy_steps' ? 0 : 1800,
          slowSec: cycle > 0 ? p.slowMin * 60 : p.id === 'easy_steps' ? 1800 : 0,
        };
      }
      return { ...value, config: next, selected: id };
    }, chosen);
  }
  // The effect fires when the draft loads or the week's plan arrives; it reads the latest `rec`
  // and `select` through this ref.
  const latest = useRef({ rec, select });
  latest.current = { rec, select };
  useEffect(() => {
    // A draft read again (the screen hidden and shown) comes back without the pick, which is not kept.
    if (!draft.ready) applied.current = false;
    if (draft.ready && latest.current.rec && !applied.current && !touched.current) {
      applied.current = true;
      latest.current.select('Today', false);
    }
  }, [draft.ready, week.data]);
  function edit(key: keyof typeof config, value: number | boolean) {
    touched.current = true;
    draft.setValue((old) => {
      const next = { ...old.config, [key]: value };
      return { config: next, custom: next, selected: 'Custom' };
    });
  }
  const length = formatSessionLength(plan.totalSec / 60);
  const summary = `${config.sets} × ${config.fastSec / 60} min fast / ${config.slowSec / 60} min slow · about ${length}`;
  const startTitle = activity.session ? 'Resume activity' : `Start walk · about ${length}`;
  const selected = draft.value.selected;
  const pattern = selected === 'Today' ? (rec?.pattern.label ?? 'Today') : selected;
  const why =
    selected === 'Today'
      ? (rec?.reason ?? 'Choose a preset while your week loads.')
      : selected === 'Custom'
        ? 'Your saved setup'
        : selected === 'Long'
          ? 'The classic method, repeated'
          : 'Shorter session, same rhythm';
  const footer = (
    <AppButton
      title={startTitle}
      accessibilityLabel={spokenDurations(startTitle)}
      disabled={!draft.ready || !activity.ready}
      busy={action.busy}
      onPress={() =>
        activity.session
          ? openActivity()
          : void action.run(async () => {
              const valid = checked(walkConfigSchema, config, WALK_WORDS);
              await activity.store!.start(
                {
                  id: valid.treadmill ? 'treadmill' : 'walk',
                  label: 'Interval walk',
                  icon: 'PersonSimpleWalk',
                  isDistanceBased: !valid.treadmill,
                },
                { kind: 'walk', config: valid, saved: false },
              );
              await activity.store!.begin();
              openActivity();
            })
      }
    />
  );
  return (
    <PageLayout
      footer={footer}
      title="Interval walk"
      onBack={onBack}
      scroll
      actions={
        <StatusIndicator
          label="Walk setup"
          error={action.error ?? draft.error ?? week.error}
          busy={action.busy}
          onRetry={week.refresh}
        />
      }
    >
      <AppText variant="caption" tone="muted">
        Alternate fast and slow blocks. The classic method is 3 min fast / 3 min slow, repeated.
      </AppText>
      <StableContent minHeight={400} loading={!draft.ready}>
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Today’s walk
          </AppText>
          <Stack gap="xxs">
            <AppText variant="heading">{pattern}</AppText>
            <AppText variant="caption" accessibilityLabel={spokenDurations(summary)}>
              {summary}
            </AppText>
            <AppText variant="caption" tone="muted">
              {why}
            </AppText>
          </Stack>
          <ChipPicker
            label="Ready-made walks"
            showLabel={false}
            solid
            value={selected}
            options={['Today', 'Long', 'Short', 'Custom'].map((id) => ({ label: id, value: id }))}
            // A second tap on the chosen chip changes nothing: one walk is always chosen.
            onChange={(id) => id && select(id)}
          />
          {(
            [
              ['sets', 'Sets', 1, 12, 1],
              ['fastSec', 'Fast (min)', 0, 30, 60],
              ['slowSec', 'Slow (min)', 0, 30, 60],
              ['warmupSec', 'Warm-up (min)', 0, 10, 60],
              ['cooldownSec', 'Cool-down (min)', 0, 10, 60],
            ] as const
          ).map(([key, label, min, max, divisor]) => (
            <NumberRow
              key={key}
              label={label}
              value={String(Number(config[key]) / divisor)}
              min={min}
              max={max}
              disabled={!draft.ready || action.busy}
              onChange={(value) => {
                const n = Number(value);
                if (Number.isFinite(n) && n >= min && n <= max) {
                  edit(key, n * divisor);
                }
              }}
            />
          ))}
        </Card>
      </StableContent>
      <Card>
        <AppText variant="eyebrow" tone="muted">
          Step-rate targets
        </AppText>
        <NumberRow
          label="Fast spm ≥"
          value={String(config.fastCadenceSpm)}
          min={60}
          max={200}
          step={5}
          onChange={(value) => edit('fastCadenceSpm', Number(value))}
        />
        <NumberRow
          label="Slow spm ≤"
          value={String(config.slowCadenceSpm)}
          min={40}
          max={160}
          step={5}
          onChange={(value) => edit('slowCadenceSpm', Number(value))}
        />
        <AppText variant="finePrint" tone="muted">
          Targets guide the intervals. Pacing by live step rate, speed or heart rate is not
          available yet.
        </AppText>
      </Card>
      <SwitchRow
        label="Treadmill · no GPS distance or pace"
        value={config.treadmill}
        onValueChange={(value) => edit('treadmill', value)}
      />
      {stats.data && (
        <Card>
          <AppText variant="heading">Your interval history</AppText>
          <Grid>
            {(['fast', 'slow'] as const).map((kind) => (
              <Card key={kind}>
                <AppText variant="label">{kind === 'fast' ? 'Fast avg' : 'Slow avg'}</AppText>
                <KeyValueGrid
                  rows={[
                    { label: 'Blocks', value: String(stats.data![kind].count) },
                    {
                      label: 'HR',
                      value:
                        stats.data![kind].avgHr == null
                          ? '—'
                          : `${stats.data![kind].avgHr} bpm`,
                    },
                    {
                      label: 'Cadence',
                      value:
                        stats.data![kind].avgCadenceSpm == null
                          ? '—'
                          : `${stats.data![kind].avgCadenceSpm} spm`,
                    },
                  ]}
                />
              </Card>
            ))}
          </Grid>
        </Card>
      )}
    </PageLayout>
  );
}

/** The name, then minus, the number and plus on one line: the program editor's stepper. */
function NumberRow(props: Omit<ComponentProps<typeof NumericStepper>, 'inline' | 'hideLabel'>) {
  const { theme } = useTheme();
  return (
    <Stack direction="row" align="center" justify="space-between" gap="sm">
      <AppText style={{ flex: 1, minWidth: 0 }}>{props.label}</AppText>
      <NumericStepper
        {...props}
        inline
        hideLabel
        style={{ flex: 0, width: theme.sizes.touchTarget * 3.5 }}
      />
    </Stack>
  );
}
