import { segmentHeading, segmentKindLabel } from '../data/figure-labels';
import { useEffect, useMemo, useRef, useState } from 'react';
import { summariseRoute } from '@trainingai/shared/activity/route-summary';
import { toAestDay } from '@trainingai/shared/date-utils';
import { formatDistanceKm, formatMinutes } from '@trainingai/shared/format/units';
import { getProtocol } from '@trainingai/shared/fitness-tests/protocols';
import {
  AppButton,
  AppText,
  Card,
  Grid,
  MetricTile,
  PageLayout,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
  TimerRing,
} from '../../../shared/ui';
import { formatDuration as clock } from '../../../shared/hooks/useClock';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { attemptWrite } from '../../../shared/attempt-write';
import { saveGuidedChange } from '../data/guided-write';
import { useActivities } from '../data/ActivityProvider';
import { elapsedMs, finishedRoute } from '../data/ActivityStore';
import {
  fitnessResult,
  testDuration,
  testProfile,
  walkPlan,
  walkSegments,
  type Guidance,
} from '../data/guidance';
import { useHealthData } from '../../health/data/HealthDataProvider';
import { profileSpec, healthDaySpec, healthDaySchema, hrProfileSpec } from '../../health/data/models';
import { baselinesSpec } from '../data/models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { WalkPacingCard } from '../components/WalkPacingCard';
import { LiveStrapBpm } from '../components/LiveStrapBpm';
import { wantsLiveCadence } from '../data/live-cadence';
import { useRouteRecording } from '../data/useRouteRecording';
import { gpsProblemText, routeEligible } from '../data/route-recording';
import { hrSamples, hrWindowSpec } from '../data/hr-window';
type GuidedClockProps = {
  session: NonNullable<ReturnType<typeof useActivities>['session']>;
  guidance: Guidance;
  protocol: ReturnType<typeof getProtocol> | null;
  walk: ReturnType<typeof walkPlan> | null;
  total: number;
  action: ReturnType<typeof useWorkoutAction>;
  gps: ReturnType<typeof useRouteRecording>;
};
/**
 * The countdown and the live walk or test, with the clock that drives them (#4341). The 250 ms tick
 * lives here, so it re-renders this body and not the screen around it. The cadence, the whole-second
 * arithmetic and the moments the test begins and the walk ends are exactly what the screen had
 * before the clock moved: `tests/guided-clock-4341.test.ts` pins them. It is not `useClock`: that
 * ticks once a second and pauses in the background, which would move the second a block changes at
 * and the moment the end is noticed.
 */
function GuidedClock({ session, guidance, protocol, walk, total, action, gps }: GuidedClockProps) {
  const { theme } = useTheme();
  const activity = useActivities();
  const [now, setNow] = useState(Date.now);
  const finishing = useRef(false);
  const seconds = Math.floor(elapsedMs(session, now) / 1000);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const segment = walk?.segments.find(
    (block) => seconds >= block.startSec && seconds < block.endSec,
  );
  const phase = useMemo(
    () =>
      protocol?.phases?.find((phase, index, all) => {
        const start = all.slice(0, index).reduce((sum, item) => sum + item.durationSec, 0);
        return seconds >= start && seconds < start + phase.durationSec;
      }),
    [protocol, seconds],
  );
  // What the effect acts on is read from the latest render, so none of it is stale.
  const latest = useRef({ session, guidance, seconds, total, action, store: activity.store });
  latest.current = { session, guidance, seconds, total, action, store: activity.store };
  useEffect(() => {
    const { session, guidance, seconds, total, action, store } = latest.current;
    if (
      session.mode === 'pre' &&
      guidance.kind === 'test' &&
      now >= guidance.countdownUntil &&
      !finishing.current
    ) {
      finishing.current = true;
      void action
        .run(() => store!.begin())
        .finally(() => {
          finishing.current = false;
        });
    }
    if (session.mode === 'active' && seconds >= total && total > 0 && !finishing.current) {
      finishing.current = true;
      void action
        .run(() => store!.finishGuided())
        .finally(() => {
          finishing.current = false;
        });
    }
  }, [now, session.mode, total]);
  return session.mode === 'pre' && guidance.kind === 'test' ? (
      <Stack style={{ flex: 1 }} align="center" justify="center">
        <AppText variant="display">
          {Math.max(1, Math.ceil((guidance.countdownUntil - now) / 1000))}
        </AppText>
        <AppText tone="muted">Get ready</AppText>
      </Stack>
  ) : (
      <Stack
        style={{ flex: 1, paddingHorizontal: theme.spacing.lg }}
        align="center"
        justify="center"
        gap="lg"
      >
        <AppText variant="eyebrow" tone="brand">
          {segment
            ? segmentHeading(segment, guidance.kind === 'walk' ? guidance.config.sets : 0)
            : (phase?.label ?? protocol?.shortName)}
        </AppText>
        <TimerRing
          value={clock(segment ? segment.endSec - seconds : total - seconds)}
          caption={segment ? 'This block' : 'Remaining'}
          progress={seconds / total}
        />
        <AppText variant="caption" tone="muted">
          {phase?.instruction ??
            (segment?.kind === 'fast'
              ? 'Walk briskly for this block.'
              : 'Walk at an easy, comfortable pace.')}
        </AppText>
        <AppText variant="caption">
          {clock(seconds)} elapsed · {clock(total)} total
        </AppText>
        <LiveStrapBpm cadence={!!session && wantsLiveCadence(session)} />
        {guidance.kind === 'walk' && segment && (segment.kind === 'fast' || segment.kind === 'slow') && (
          <WalkPacingCard
            kind={segment.kind}
            target={
              segment.kind === 'fast'
                ? guidance.config.fastCadenceSpm
                : guidance.config.slowCadenceSpm
            }
            pace={activity.store?.pace ?? null}
            now={now}
            segment={segment}
            route={activity.route}
            treadmill={guidance.config.treadmill}
            lastUsableMs={activity.store?.lastUsableMs ?? null}
          />
        )}
        {gps.notice && (
          <AppText variant="micro" tone="muted">
            {gps.notice}
          </AppText>
        )}
        {gps.eligible &&
          (gps.distanceKm != null && gps.distanceKm > 0 ? (
            <AppText variant="caption" tone="muted">
              {formatDistanceKm(gps.distanceKm)}
              {gps.status === 'lost' || gps.status === 'weak' ? ` · ${gpsProblemText[gps.status]}` : ''}
            </AppText>
          ) : (
            gps.status !== 'tracking' &&
            gps.status !== 'paused' && (
              <AppText variant="micro" tone="muted">
                {gpsProblemText[gps.status]}
              </AppText>
            )
          ))}
      </Stack>
  );
}
export function GuidedActivityScreen({
  onBack,
  onSaved,
}: {
  onBack: () => void;
  onSaved: () => void;
}) {
  const activity = useActivities(),
    session = activity.session,
    guidance = session?.guidance;
  const health = useHealthData(),
    profile = useWorkoutResource(profileSpec),
    action = useWorkoutAction(),
    [saveError, setSaveError] = useState<string | null>(null);
  const baseline = useWorkoutResource(baselinesSpec);
  const hrProfile = useWorkoutResource(hrProfileSpec, guidance?.kind === 'test');
  const gps = useRouteRecording();
  const day = useWorkoutResource(
    healthDaySpec(
      session?.startMs == null
        ? health.today
        : toAestDay(new Date(session.startMs), health.timezone),
    ),
    session?.mode === 'done',
  );
  // The strap's or ring's heart rate over the walk or test, the read a free activity saves from
  // (#3641). Refetched as the strap's samples upload, which invalidates this path.
  const hr = useWorkoutResource(
    hrWindowSpec(session?.startMs, session?.endMs),
    session?.mode === 'done' && session.startMs !== null && session.endMs !== null,
  );
  const hrCount = hrSamples(hr.data).length;
  const parsedDay=healthDaySchema.safeParse(day.data);
  const recorded=parsedDay.success?parsedDay.data.activityLogs.find(row=>row.id===session?.id):undefined;
  const [exit, setExit] = useState<number | null>(null);
  const saving = useRef(false);
  // The clock child owns the 250 ms interval (#4341), so this screen does not re-render as time
  // passes: anything here that needs the elapsed time reads it when it is used, never from a value
  // computed during an earlier render. (On the done screen `endMs` is set, so the read is steady.)
  const [exitSeconds, setExitSeconds] = useState(0);
  const secondsNow = () => (session ? Math.floor(elapsedMs(session, Date.now()) / 1000) : 0);
  const openExit = () => {
    const walked = secondsNow();
    setExitSeconds(walked);
    setExit(walked);
  };
  // The walk's distance as it saves: pace over the walk's elapsed time (`walk-summary.tsx`).
  // Only built on the done screen, where the session changes only in its saved and heart-rate fields, so recomputing on it is cheap; elsewhere it is null at once.
  const route = useMemo(
    () => {
      const current = session;
      return current?.mode === 'done' && current.endMs !== null && routeEligible(current)
        ? summariseRoute(finishedRoute(current, activity.route), elapsedMs(current, current.endMs) / 1000, {
            activityTypeId: current.type.id,
            pausedRanges: current.pausedRanges,
          })
        : null;
    },
    [session, activity.route],
  );
  // The plan or protocol only changes with the guidance, so the clock child and this screen share
  // one lookup instead of redoing it on every render.
  const walk = useMemo(
    () => (guidance?.kind === 'walk' ? walkPlan(guidance.config) : null),
    [guidance],
  );
  const protocol = guidance?.kind === 'test' ? getProtocol(guidance.protocol) : null;
  const total = walk?.totalSec ?? (protocol ? testDuration(protocol.id) : 0);
  // The effects below fire on narrow triggers (a mode or kind change); what they act on is read from
  // here, the latest render, so none of it is stale.
  const latest = useRef({ session, guidance, action, store: activity.store, timezone: health.timezone, hrData: hr.data });
  latest.current = { session, guidance, action, store: activity.store, timezone: health.timezone, hrData: hr.data };
  useEffect(() => {
    const { session, guidance, action, store, timezone, hrData } = latest.current;
    if (
      session?.mode === 'done' &&
      guidance?.kind === 'walk' &&
      !guidance.saved &&
      !saving.current
    ) {
      saving.current = true;
      void action
        .run(() => store!.saveWalk(timezone, hrData ?? null))
        .finally(() => {
          saving.current = false;
        });
    }
  }, [session?.mode, guidance?.kind]);
  // The saved walk again once more of its heart rate has reached the server (#3641).
  const savedReadings = guidance?.kind === 'walk' ? (guidance.hrReadings ?? 0) : 0;
  useEffect(() => {
    const { session, guidance, store, timezone, hrData } = latest.current;
    if (
      session?.mode === 'done' &&
      guidance?.kind === 'walk' &&
      guidance.saved &&
      hrCount > savedReadings &&
      !saving.current
    ) {
      saving.current = true;
      void attemptWrite(
        () => store!.saveWalk(timezone, hrData ?? null),
        'Could not save your heart-rate readings on this phone.',
      )
        .then(setSaveError)
        .finally(() => {
          saving.current = false;
        });
    }
  }, [session?.mode, guidance?.kind, guidance?.saved, hrCount, savedReadings]);
  // #4341: the test profile and the past-test lookup are built when what they read changes, not on
  // every render.
  const user = profile.data?.user;
  const dateOfBirth = typeof user?.dateOfBirth === 'string' ? user.dateOfBirth : null;
  const sex = user?.sex;
  const measured = useMemo(
    () =>
      testProfile({
        today: health.today,
        now: new Date(),
        dateOfBirth,
        sex,
        body: health.body,
        hrProfile: hrProfile.data,
      }),
    // `health.body` is rebuilt on every render, so key on the three figures the profile reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      health.today,
      dateOfBirth,
      sex,
      health.body?.today?.weightKg,
      health.body?.latestWeightKg,
      health.body?.latestWeightDate,
      hrProfile.data?.restingHr,
    ],
  );
  const previous = useMemo(
    () =>
      [...(baseline.data?.fitnessTests ?? [])]
        .filter((row) => row.testType === protocol?.id && row.id !== session?.id)
        .sort((a, b) => b.date.localeCompare(a.date))[0],
    [baseline.data, protocol?.id, session?.id],
  );
  if (!session || !guidance) {
    return <PageLayout title="Activity" onBack={onBack} />;
  }
  // Only the done screen and the walk's per-interval list show this; neither is under the clock.
  const seconds = secondsNow();
  let result: ReturnType<typeof fitnessResult> | null = null;
  try {
    if (session.mode === 'done' && guidance.kind === 'test') {
      result = fitnessResult(session, health.timezone, measured, {
        hr: hr.data,
        route: activity.route,
      });
    }
  } catch {}
  const previousValue = protocol?.captureHrr ? previous?.hrr1Bpm : previous?.vo2maxEst;
  const resultValue = protocol?.captureHrr
    ? result?.payload.hrr1Bpm
    : result?.payload.vo2maxEst;
  const delta =
    previousValue != null && resultValue != null
      ? Math.round((resultValue - previousValue) * 10) / 10
      : null;
  // Typed distance, heart rate and notes save per keystroke. A refusal is reported and shown, and the
  // next write that stores clears it.
  const update = (patch: Parameters<NonNullable<typeof activity.store>['update']>[0]) =>
    void saveGuidedChange(activity.store, patch, setSaveError);
  async function finish() {
    if (await action.run(() => activity.store!.finishGuided())) {
      setExit(null);
    }
  }
  const saved = guidance.kind === 'walk' && guidance.saved;
  return (
    <PageLayout
      title={
        session.mode === 'done'
          ? protocol
            ? 'Test result'
            : 'Walk complete'
          : (protocol?.name ?? 'Interval walk')
      }
      scroll={session.mode === 'done'}
      onBack={() =>
        session.mode === 'done' && saved
          ? void action.run(async () => {
              await activity.store!.discard();
              onSaved();
            })
          : openExit()
      }
      actions={
        <StatusIndicator
          label="Guided activity"
          busy={action.busy || activity.syncing}
          error={action.error ?? activity.error ?? saveError}
          onRetry={() => void activity.store?.sync()}
        />
      }
      footer={
        session.mode === 'done' ? (
          <AppButton
            title={guidance.kind === 'test' ? 'Save test result' : 'Done'}
            busy={action.busy}
            disabled={guidance.kind === 'test' && !result}
            onPress={() =>
              void action.run(async () => {
                if (guidance.kind === 'test') {
                  await activity.store!.saveFitness(health.timezone, measured, hr.data ?? null);
                } else {
                  await activity.store!.saveWalk(health.timezone, hr.data ?? null);
                  await activity.store!.discard();
                }
                onSaved();
              })
            }
          />
        ) : (
          <AppButton
            title={protocol ? 'Finish test' : 'Exit walk'}
            variant="surface"
            onPress={() => openExit()}
          />
        )
      }
    >
      {(session.mode === 'pre' && guidance.kind === 'test') || session.mode === 'active' ? (
        // Keyed on the mode so the interval restarts when the test begins, as it did when it lived in the
        // screen: its phase then follows the moment `startMs` was taken, not the countdown's.
        <GuidedClock
          key={session.mode}
          session={session}
          guidance={guidance}
          protocol={protocol}
          walk={walk}
          total={total}
          action={action}
          gps={gps}
        />
      ) : (
        <>
          <AppText variant="heading">{protocol?.name ?? 'Interval walk'}</AppText>
          <Grid>
            <MetricTile label="Duration" value={formatMinutes(seconds / 60, { unit: false })} unit="min" />
            <MetricTile
              label={
                guidance.kind === 'walk'
                  ? 'Distance'
                  : protocol?.captureHrr
                    ? '1-min HR recovery'
                    : 'Est. VO₂max'
              }
              value={
                guidance.kind === 'test'
                  ? ((protocol?.captureHrr
                      ? result?.payload.hrr1Bpm
                      : result?.payload.vo2maxEst
                    )?.toString() ?? null)
                  : route
                    ? formatDistanceKm(route.distanceKm, { unit: false })
                    : null
              }
              unit={protocol?.captureHrr ? 'bpm drop' : protocol ? 'mL/kg/min' : 'km'}
            />
          </Grid>
          {guidance.kind === 'test' && (
            <>
              {delta != null && (
                <AppText variant="caption" tone="brand">
                  {delta > 0 ? '+' : ''}
                  {delta} since your previous test
                </AppText>
              )}
              {protocol?.captureDistance && (
                <TextField
                  label="Distance covered (km)"
                  value={session.distance}
                  keyboardType="decimal-pad"
                  placeholder={
                    result?.gpsDistanceM != null
                      ? `${(result.gpsDistanceM / 1000).toFixed(2)} from GPS`
                      : 'Optional'
                  }
                  onChangeText={(distance) => update({ distance })}
                />
              )}
              {protocol?.captureHrr && (
                <>
                  <AppText variant="caption" tone="muted">
                    Read from your strap or ring. Enter a reading only to replace it.
                  </AppText>
                  <TextField
                    label="Resting heart rate (bpm)"
                    value={guidance.restingHr}
                    keyboardType="number-pad"
                    onChangeText={(restingHr) =>
                      update({ guidance: { ...guidance, restingHr } })
                    }
                  />
                  <TextField
                    label="Peak heart rate (bpm)"
                    value={guidance.peakHr}
                    keyboardType="number-pad"
                    onChangeText={(peakHr) => update({ guidance: { ...guidance, peakHr } })}
                  />
                  <TextField
                    label="Heart rate after 1 minute recovery (bpm)"
                    value={guidance.recoveryHr}
                    keyboardType="number-pad"
                    onChangeText={(recoveryHr) =>
                      update({ guidance: { ...guidance, recoveryHr } })
                    }
                  />
                </>
              )}
              {result?.early && (
                <AppText variant="caption" tone="muted">
                  This test ended early. Its effort can be saved; no fitness score is
                  calculated.
                </AppText>
              )}
              {protocol?.captureDistance && !result?.scoreable && !result?.early && (
                <AppText variant="caption" tone="muted">
                  Add a valid measured distance to calculate a score. Missing distance stays
                  unscored.
                </AppText>
              )}
              <TextField
                label="Notes (optional)"
                value={session.notes}
                maxLength={1000}
                onChangeText={(notes) => update({ notes })}
              />
            </>
          )}
          {guidance.kind === 'walk' && (
            <>
              <Grid>
                <MetricTile
                  label="Average HR"
                  value={
                    (hr.data?.avgHr != null ? Math.round(hr.data.avgHr) : recorded?.avgHr)?.toString() ??
                    null
                  }
                  unit="bpm"
                />
                <MetricTile
                  label="Calories (est.)"
                  value={recorded?.caloriesBurned?.toString() ?? null}
                  unit="kcal"
                />
              </Grid>
              <Card>
                <AppText variant="eyebrow" tone="muted">
                  Per interval
                </AppText>
                {walkSegments(guidance.config, seconds).map((block) => (
                  <Stack key={block.index} direction="row" justify="space-between">
                    <AppText variant="caption">
                      {block.setNumber ? `Set ${block.setNumber} · ` : ''}
                      {segmentKindLabel(block.kind)}
                    </AppText>
                    <AppText variant="caption">
                      {clock(Math.round(block.endSec - block.startSec))}
                    </AppText>
                  </Stack>
                ))}
              </Card>
              <AppText variant="micro" tone="muted">
                {saved ? 'Saved to your activity history.' : 'Saving on this phone…'}
              </AppText>
            </>
          )}
        </>
      )}
      <Sheet
        visible={exit !== null}
        title={
          protocol
            ? 'Finish test?'
            : exitSeconds < 60
              ? 'Discard this walk?'
              : 'Exit this walk?'
        }
        onClose={() => setExit(null)}
      >
        <AppText variant="caption" tone="muted">
          {protocol
            ? 'Ending early preserves the effort but may leave the fitness score unavailable.'
            : `You have walked ${clock(exitSeconds)}. ${exitSeconds < 60 ? 'This is too short to record.' : 'Save it to your history, or discard it.'}`}
        </AppText>
        {(protocol || exitSeconds >= 60) && (
          <AppButton
            title={protocol ? 'Finish test' : 'Save walk'}
            busy={action.busy}
            onPress={() => void finish()}
          />
        )}
        <AppButton
          title="Discard"
          variant="danger"
          disabled={action.busy}
          onPress={() =>
            void action.run(async () => {
              await activity.store!.discard();
              onSaved();
            })
          }
        />
        <AppButton
          title={protocol ? 'Keep going' : 'Keep walking'}
          variant="surface"
          onPress={() => setExit(null)}
        />
      </Sheet>
    </PageLayout>
  );
}
