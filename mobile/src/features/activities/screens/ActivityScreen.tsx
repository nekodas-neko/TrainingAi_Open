import { hrProfileSpec, profileSpec } from '../../health/data/models';
import { activitySummary } from '../data/activity-summary';
import { activityCards, doneScreenInputs } from '../data/activity-cards';
import { runningPlanSpec } from '../data/models';
import { ActivityHeader, HeartRateCard, StepRateCard, StepsCard } from '../components/ActivityCompleteCards';
import { readDeviceStepsBetween } from '../../../integrations/device-health/readSteps';
import { treadmillSteps } from '../data/guidance';
import { GuidedActivityScreen } from './GuidedActivityScreen';
import { useEffect, useMemo, useState } from 'react';
import { formatPace, formatPaceValue } from '@trainingai/shared/health/vdot';
import { formatDistanceKm } from '@trainingai/shared/format/units';
import { formatDuration } from '../../../shared/hooks/useClock';
import { summariseRoute } from '@trainingai/shared/activity/route-summary';
import { decodeRoute } from '@trainingai/shared/activity/route-encoding';
import { View } from 'react-native';
import {
  AppButton,
  Card,
  AppText,
  ConfirmationCard,
  Grid,
  Icon,
  MetricTile,
  PageLayout,
  Sheet,
  Stack,
  StatusIndicator,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useActivities } from '../data/ActivityProvider';
import { elapsedMs } from '../data/ActivityStore';
import { activityIcon } from '../data/models';
import { useHealthData } from '../../health/data/HealthDataProvider';
import { usePassiveResource, useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { z } from 'zod';
import { useTrainingKeepAwake } from '../../platform/useTrainingKeepAwake';
import { failureNotice } from '../../../core/reporting/index.ts';
import { useStrap } from '../../devices/strap/StrapProvider';
import { noStrapHint } from '../../devices/strap/labels';
import { LiveStrapBpm } from '../components/LiveStrapBpm';
import { wantsLiveCadence } from '../data/live-cadence';
import { useRouteRecording } from '../data/useRouteRecording';
import { gpsStatusText, routeEligible } from '../data/route-recording';
import { RouteMap } from '../components/RouteMap';
import { hrWindowSpec } from '../data/hr-window';

function ManualActivityScreen({
  onBack,
  onSaved,
}: {
  onBack: () => void;
  onSaved: () => void;
}) {
  const activity = useActivities(),
    session = activity.session;
  const { timezone, today, body } = useHealthData();
  const profile = useWorkoutResource(profileSpec);
  const steps =
    session?.type.id === 'treadmill'
      ? treadmillSteps(
          session.distance.trim() ? Number(session.distance.replace(',', '.')) : undefined,
          profile.data?.user.heightCm,
        )
      : null;
  const { theme } = useTheme();
  const strapHint = noStrapHint(useStrap().state);
  const gps = useRouteRecording();
  // The done screen shows what will be saved: the same builder the save uses. Only built there;
  // while recording, the live readout comes from `useRouteRecording`.
  const done = session?.mode === 'done';
  // Only built on the done screen, where the session changes only in its saved and heart-rate fields, so recomputing on it is cheap; elsewhere it is null at once.
  const route = useMemo(
    () => {
      const current = session;
      return done && current && routeEligible(current) && current.endMs !== null
        ? summariseRoute(activity.route, elapsedMs(current, current.endMs) / 1000, {
            activityTypeId: current.type.id,
            pausedRanges: current.pausedRanges,
          })
        : null;
    },
    [done, session, activity.route],
  );
  // The route as it will be saved: the simplified polyline, drawn as the current app's done screen
  // draws it (#2845).
  const routePoints = useMemo(
    () => (route?.routePolyline ? decodeRoute(route.routePolyline) : []),
    [route?.routePolyline],
  );
  const [now, setNow] = useState(Date.now),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null),
    [discard, setDiscard] = useState(false);
  useEffect(() => {
    setNow(Date.now());
    if (session?.mode !== 'active' || session.pauseStartMs !== null) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [session?.mode, session?.pauseStartMs]);
  const hr = useWorkoutResource(hrWindowSpec(session?.startMs, session?.endMs), session?.mode === 'done');
  const hrProfile = useWorkoutResource(hrProfileSpec, done);
  // Today's walking step target, from what the Cardio Hub plan has already cached: the done screen
  // makes no request of its own, and without a cached plan there is no target line.
  const plan = usePassiveResource(runningPlanSpec(today));
  const inputs = useMemo(
    () => doneScreenInputs({ profile: profile.data, latestWeightKg: body?.latestWeightKg, plan: plan.data, now: new Date() }),
    [profile.data, body?.latestWeightKg, plan.data],
  );
  const stepTargetPerDay = inputs.stepTargetPerDay;
  // Health Connect's steps for the window; only read on the done screen, and null when it cannot say.
  const [deviceSteps, setDeviceSteps] = useState<number | null>(null);
  useEffect(() => {
    if (!done || session?.startMs == null || session.endMs === null) return;
    let live = true;
    void readDeviceStepsBetween(session.startMs, session.endMs).then((value) => {
      if (live) setDeviceSteps(value);
    });
    return () => {
      live = false;
    };
  }, [done, session?.startMs, session?.endMs]);
  // Everything the done screen can say about the session, built once (#4201).
  const typedKm = session?.distance.trim() ? Number(session.distance.replace(',', '.')) : null;
  const summary = useMemo(
    () =>
      done && session && session.startMs !== null && session.endMs !== null
        ? activitySummary({
            session: {
              startMs: session.startMs,
              endMs: session.endMs,
              activeSec: elapsedMs(session, session.endMs) / 1000,
              pausedRanges: session.pausedRanges,
            },
            hr: hr.data,
            cadence: activity.store?.cadenceFor(session) ?? null,
            healthConnectSteps: deviceSteps,
            profile: {
              ...inputs.profile,
              maxHr: hrProfile.data?.maxHr,
              restingHr: hrProfile.data?.restingHr,
            },
            typedDistanceKm: route ? null : typedKm,
          })
        : null,
    [done, session, hr.data, deviceSteps, hrProfile.data, inputs, typedKm, route, activity.store],
  );
  const cards = useMemo(
    () =>
      summary && session && session.startMs !== null && session.endMs !== null
        ? activityCards({
            typeLabel: session.title || session.type.label,
            timezone,
            summary,
            session: { startMs: session.startMs, endMs: session.endMs, activeSec: elapsedMs(session, session.endMs) / 1000 },
            savedSteps: steps,
            route: route ? { distanceKm: route.distanceKm, avgPaceSecPerKm: route.avgPaceSecPerKm } : null,
            stepTargetPerDay,
          })
        : null,
    [summary, session, timezone, steps, route, stepTargetPerDay],
  );
  async function run(operation: () => Promise<void>, after?: () => void) {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await operation();
      after?.();
    } catch (cause) {
      setError(
        cause instanceof z.ZodError
          ? 'Check the title and distance. Distance must be positive and fit the recorded duration.'
          : cause instanceof Error
            ? cause.message
            : 'Could not save this activity.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (!session) {
    return (
      <PageLayout title="Activity" onBack={onBack}>
        <AppText>No activity in progress.</AppText>
      </PageLayout>
    );
  }
  const seconds = Math.floor(elapsedMs(session, now) / 1000);
  const clock = formatDuration(seconds);
  const update = (patch: Parameters<NonNullable<typeof activity.store>['update']>[0]) => {
    void activity.store
      ?.update(patch)
      .catch((failure) => setError(failureNotice(
        'Could not save your draft. Please retry.',
        failure,
      )));
  };
  return (
    <PageLayout
      title={session.mode === 'done' ? 'Activity complete' : session.type.label}
      onBack={() =>
        session.mode === 'pre'
          ? void run(() => activity.store!.discard(), onBack)
          : setDiscard(true)
      }
      actions={<StatusIndicator label="Activity" busy={busy} error={error ?? activity.error} />}
      scroll={session.mode === 'done'}
      footer={
        session.mode === 'pre' ? undefined : (
          <Stack direction="row">
            <AppButton
              style={{ flex: 1 }}
              variant="surface"
              disabled={busy}
              title={
                session.mode === 'done'
                  ? 'Discard'
                  : session.pauseStartMs === null
                    ? 'Pause'
                    : 'Resume'
              }
              onPress={() =>
                session.mode === 'done'
                  ? setDiscard(true)
                  : void run(() => activity.store!.pause())
              }
            />
            <AppButton
              style={{ flex: 1 }}
              busy={busy}
              title={session.mode === 'done' ? 'Save' : 'Finish'}
              onPress={() =>
                void run(
                  () =>
                    session.mode === 'done'
                      ? activity.store!.save(timezone, {
                          avgHr: hr.data?.avgHr,
                          maxHr: hr.data?.maxHr,
                          steps,
                        })
                      : activity.store!.finish(),
                  session.mode === 'done' ? onSaved : undefined,
                )
              }
            />
          </Stack>
        )
      }
    >
      {session.mode === 'pre' ? (
        <Stack
          align="center"
          justify="center"
          gap="xl"
          style={{ flex: 1, paddingHorizontal: theme.spacing.xl }}
        >
          <Icon
            name={activityIcon(session.type.icon)}
            size={theme.sizes.icon * 2}
            tone="brand"
          />
          <AppText variant="eyebrow" tone="muted">
            {session.type.label}
          </AppText>
          <View style={{ width: '100%' }}>
            <TextField
              label="Title"
              value={session.title}
              maxLength={120}
              onChangeText={(title) => update({ title })}
            />
          </View>
          {session.type.isDistanceBased && (
            <AppText variant="caption" tone="muted">
              Your route, distance and pace will be tracked using GPS while the app is open.
            </AppText>
          )}
          <AppButton
            title="Start"
            busy={busy}
            style={{ width: '100%' }}
            onPress={() => void run(() => activity.store!.begin())}
          />
        </Stack>
      ) : session.mode === 'active' ? (
        <Stack style={{ flex: 1 }} justify="center" align="center" gap="xl">
          <AppText variant="eyebrow" tone="muted">
            {session.title || session.type.label}
          </AppText>
          <AppText variant="score" accessibilityLabel={`Elapsed time ${clock}`}>
            {clock}
          </AppText>
          <AppText tone="muted">
            {gps.eligible
              ? gpsStatusText[gps.status]
              : session.pauseStartMs === null
                ? 'Recording'
                : 'Paused'}
          </AppText>
          <LiveStrapBpm cadence={wantsLiveCadence(session)} />
          {gps.notice && (
            <AppText variant="micro" tone="muted">
              {gps.notice}
            </AppText>
          )}
          {gps.eligible && (
            <Stack gap="sm" style={{ width: '100%' }}>
              <Stack direction="row">
                <MetricTile
                  figure
                  label="km"
                  value={gps.distanceKm == null ? null : formatDistanceKm(gps.distanceKm, { unit: false })}
                />
                <MetricTile
                  figure
                  label="pace"
                  value={gps.paceSecPerKm == null ? null : formatPace(gps.paceSecPerKm)}
                />
              </Stack>
              {session.type.id === 'run' && gps.splits.length > 0 && (
                <AppText variant="micro" tone="muted" style={{ textAlign: 'center' }}>
                  {gps.splits
                    .map((split) => `km ${split.km}: ${formatPaceValue(split.paceSec)}`)
                    .join('  ')}
                </AppText>
              )}
              {session.type.id === 'run'
                ? (gps.gainM ?? 0) + (gps.lossM ?? 0) > 0 && (
                    <AppText variant="micro" tone="muted" style={{ textAlign: 'center' }}>
                      ↑ {gps.gainM}m · ↓ {gps.lossM}m
                    </AppText>
                  )
                : gps.gainM != null &&
                  gps.gainM >= 1 && (
                    <AppText variant="micro" tone="muted" style={{ textAlign: 'center' }}>
                      {gps.gainM} m up
                    </AppText>
                  )}
            </Stack>
          )}
          {session.target && (
            <Card>
              <AppText variant="heading">{session.target.label}</AppText>
              <AppText variant="caption">
                {session.target.minutes == null ? '' : `${session.target.minutes} min · `}
                {session.target.hrLow}–{session.target.hrHigh} bpm target
              </AppText>
              {strapHint && (
                <AppText variant="micro" tone="muted">
                  {strapHint}
                </AppText>
              )}
            </Card>
          )}
        </Stack>
      ) : (
        <>
          {cards && <ActivityHeader title={cards.title} when={cards.when} />}
          {cards && <StepsCard cards={cards} />}
          {cards?.heartRate && <HeartRateCard heartRate={cards.heartRate} />}
          {cards?.stepRate && <StepRateCard stepRate={cards.stepRate} />}
          {route && (
            <Grid>
              <MetricTile label="Elevation gain" value={String(route.elevationGainM)} unit="m" />
              <MetricTile label="Elevation loss" value={String(route.elevationLossM)} unit="m" />
            </Grid>
          )}
          {routePoints.length > 1 && (
            <Card>
              <AppText variant="eyebrow" tone="muted">
                Route
              </AppText>
              <RouteMap points={routePoints} />
            </Card>
          )}
          {route && route.splits.length > 0 && (
            <Card>
              <AppText variant="eyebrow" tone="muted">
                Splits
              </AppText>
              {route.splits.map((split) => (
                <Stack key={split.km} direction="row" justify="space-between">
                  <AppText variant="caption">Km {split.km}</AppText>
                  <AppText variant="caption">{formatPace(split.paceSec)}</AppText>
                </Stack>
              ))}
            </Card>
          )}
          {!route && (session.type.isDistanceBased || session.type.id === 'treadmill') && (
            <TextField
              label={session.type.id === 'treadmill' ? 'Treadmill says a different distance?' : 'Distance covered (km)'}
              value={session.distance}
              onChangeText={(distance) => update({ distance })}
              keyboardType="decimal-pad"
              placeholder="Distance in km (optional)"
            />
          )}
          {!route && session.type.id === 'treadmill' && (
            <AppText variant="caption" tone="muted">
              Replaces the estimate.
            </AppText>
          )}
          <TextField
            label="Notes (optional)"
            value={session.notes}
            onChangeText={(notes) => update({ notes })}
            maxLength={1000}
            multiline
          />
        </>
      )}
      <Sheet visible={discard} title="Discard activity" onClose={() => setDiscard(false)}>
        <ConfirmationCard
          title={session.mode === 'active' ? 'Leave activity?' : 'Discard this activity?'}
          message="This activity has not been saved. Leaving now will discard it."
          danger
          confirmLabel="Discard"
          cancelLabel={session.mode === 'active' ? 'Keep recording' : 'Keep activity'}
          busy={busy}
          onConfirm={() => void run(() => activity.store!.discard(), onSaved)}
          onCancel={() => setDiscard(false)}
        />
      </Sheet>
    </PageLayout>
  );
}

export function ActivityScreen(props: { onBack: () => void; onSaved: () => void }) {
  const { session } = useActivities();
  useTrainingKeepAwake(session?.mode === 'active' && session.pauseStartMs === null);
  return session?.guidance ? (
    <GuidedActivityScreen {...props} />
  ) : (
    <ManualActivityScreen {...props} />
  );
}
