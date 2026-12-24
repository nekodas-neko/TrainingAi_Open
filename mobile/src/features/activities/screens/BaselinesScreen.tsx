import { formatDateDisplay } from '@trainingai/shared/date-utils';
import {
  FITNESS_TEST_PROTOCOLS,
  type FitnessTestProtocol,
} from '@trainingai/shared/fitness-tests/protocols';
import { useEffect, useRef, useState } from 'react';
import {
  AppButton,
  AppText,
  BulletRow,
  Card,
  Disclosure,
  KeyValueGrid,
  ListRow,
  PageLayout,
  Sheet,
  Stack,
  StableContent,
  StatusIndicator,
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { useActivities } from '../data/ActivityProvider';
import { baselinesSpec } from '../data/models';
import { HRR_UNIT, VO2_UNIT, baselineResultRows } from '../data/figure-labels';
import { openAfterClose, type AfterClose } from '../data/open-after-close';
import { TEST_INTRO, lastResultRows } from '../data/test-intro';
import { randomUUID } from 'expo-crypto';
export function BaselinesScreen({
  onBack,
  openActivity,
}: {
  onBack: () => void;
  openActivity: () => void;
}) {
  const state = useWorkoutResource(baselinesSpec),
    activity = useActivities(),
    action = useWorkoutAction();
  const entries = new Map((state.data?.fitnessTests ?? []).map((row) => [row.id, row]));
  for (const row of activity.tests) {
    if (row.pending || !entries.has(row.payload.id)) {
      entries.set(row.payload.id, row.payload);
    }
  }
  const records = [...entries.values()].sort((a, b) => b.date.localeCompare(a.date));
  // The test whose sheet is open. It stays set while the sheet closes, so the words do not blank.
  const [chosen, setChosen] = useState<FitnessTestProtocol | null>(null);
  const [open, setOpen] = useState(false);
  // The sheet finishes closing before the live screen opens (#4099).
  const later = useRef<AfterClose | null>(null);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
      later.current?.cancel();
    };
  }, []);
  // Set from the press until a sheet is next opened, so a tap while this one closes starts nothing.
  const starting = useRef(false);
  const start = (protocol: FitnessTestProtocol) => {
    if (starting.current) return;
    starting.current = true;
    void action.run(async () => {
      try {
        await activity.store!.start(
          {
            id: protocol.activityType ?? 'other',
            label: protocol.name,
            icon: 'Activity',
            isDistanceBased: protocol.captureDistance,
          },
          {
            kind: 'test',
            protocol: protocol.id,
            activityId: randomUUID(),
            countdownUntil: Date.now() + 3000,
            restingHr: '',
            peakHr: '',
            recoveryHr: '',
            saved: false,
          },
        );
      } catch (error) {
        // Refused: the sheet stays, and Start test may be tried again.
        starting.current = false;
        throw error;
      }
      later.current?.cancel();
      later.current = openAfterClose(openActivity, undefined, undefined, undefined, () => shown.current);
      setOpen(false);
    });
  };
  const lastChosen = chosen && records.find((row) => row.testType === chosen.id);
  return (
    <PageLayout
      title="Fitness baselines"
      onBack={onBack}
      scroll
      actions={
        <StatusIndicator
          label="Fitness baselines"
          error={action.error ?? state.error ?? activity.error}
          busy={action.busy || activity.syncing}
          message={
            activity.tests.some((row) => row.pending)
              ? 'Test results saved on this phone.'
              : null
          }
          onRetry={() => {
            state.refresh();
            void activity.store?.sync();
          }}
        />
      }
    >
      <AppText tone="muted">Measure your cardio fitness. Repeat later to see progress.</AppText>
      <StableContent minHeight={340} releaseWhenLoaded loading={!state.data && state.loading}>
        {FITNESS_TEST_PROTOCOLS.map((protocol) => {
          const last = records.find((row) => row.testType === protocol.id),
            value = protocol.vo2Equation ? last?.vo2maxEst : last?.hrr1Bpm;
          return (
            <Card key={protocol.id}>
              <ListRow
                divider={false}
                title={protocol.name}
                subtitle={protocol.description}
                disabled={!activity.ready || action.busy}
                onPress={() => {
                  if (activity.session) {
                    openActivity();
                    return;
                  }
                  starting.current = false;
                  // A start that failed belongs to the sheet it was pressed on.
                  action.clear();
                  setChosen(protocol);
                  setOpen(true);
                }}
              />
              {value != null && (
                <AppText variant="caption" tone="brand">
                  Last: {value} {protocol.vo2Equation ? VO2_UNIT : HRR_UNIT} · {formatDateDisplay(last!.date, 'short')}
                </AppText>
              )}
              {records.some((row) => row.testType === protocol.id) && (
                <Disclosure title="Previous results">
                  {records
                    .filter((row) => row.testType === protocol.id)
                    .map((row) => (
                      <KeyValueGrid
                        key={row.id}
                        rows={baselineResultRows(row, !!protocol.vo2Equation)}
                      />
                    ))}
                </Disclosure>
              )}
            </Card>
          );
        })}
        {!state.connected && <AppText tone="muted">Sign in to save fitness tests.</AppText>}
      </StableContent>
      <Sheet
        visible={open}
        title={chosen?.name ?? ''}
        onClose={() => setOpen(false)}
        onDismiss={() => later.current?.closed()}
        footer={
          <AppButton
            title="Start test"
            busy={action.busy}
            disabled={!activity.ready}
            onPress={() => chosen && start(chosen)}
          />
        }
      >
        {chosen && (
          <Stack gap="md">
            <AppText>{TEST_INTRO[chosen.id].about}</AppText>
            <Stack gap="xs">
              {TEST_INTRO[chosen.id].ready.map((line) => (
                <BulletRow key={line} text={line} />
              ))}
            </Stack>
            {lastChosen ? (
              <Stack gap="xs">
                <AppText variant="label">
                  Last result · {formatDateDisplay(lastChosen.date, 'short')}
                </AppText>
                <KeyValueGrid rows={lastResultRows(lastChosen, !!chosen.vo2Equation)} />
              </Stack>
            ) : state.data ? (
              <AppText tone="muted">Not tested yet</AppText>
            ) : state.error ? (
              // No saved copy and the read failed: whether there is a result is not known.
              <AppText tone="muted">Couldn’t load your last result.</AppText>
            ) : null}
            {action.error && <AppText tone="danger">{action.error}</AppText>}
          </Stack>
        )}
      </Sheet>
    </PageLayout>
  );
}
