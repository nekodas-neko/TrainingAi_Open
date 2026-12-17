import { todayInTz } from '@trainingai/shared/date-utils';
import { spokenCard } from '../data/spoken';
import { standardsSex } from '@trainingai/shared/health/strength-standards';
import { formatKg } from '@trainingai/shared/format/units';
import {
  AppButton,
  AppText,
  Card,
  PageLayout,
  ProgressBar,
  Skeleton,
  Stack,
  StateCard,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bodyOverviewSpec, profileSpec } from '../../health/data/models';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { LEVELS_BASIS, levelText, liftRows, ratioText } from '../data/strength-trial';
import { trialView } from '../data/trial-state';
import { useStrengthSex } from '../data/useStrengthSex';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StartAgain } from '../components/StartAgain';
import { TrialOff } from '../components/TrialOff';

/**
 * Trial: each main lift's level, Beginner to Elite, from the best estimated one-rep max in the last 12
 * months against the latest body weight. A comparison only: nothing else in the app reads it.
 */
export function StrengthLevelsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('strength-levels', today);
  const records = useTrialResource(recordsSpec, gate);
  const body = useTrialResource(bodyOverviewSpec(today), gate);
  const profile = useTrialResource(profileSpec, gate);
  const phone = useStrengthSex();
  const unitOfLift = useWeightUnitsByName();
  const bodyweightKg = body.data?.latestWeightKg ?? null;
  const sex = standardsSex(profile.data?.user.sex, phone.sex);
  // The table came from the answer on this phone, not from the account: only that one can be changed here.
  const chosenOnPhone = !standardsSex(profile.data?.user.sex, null) && !!phone.sex;
  const rows =
    records.data && bodyweightKg !== null && bodyweightKg > 0 && sex
      ? liftRows(records.data.records, sex, bodyweightKg, today, timezone)
      : [];
  const shown = trialView({
    gate,
    hasData: !!records.data && !!body.data,
    loading: records.loading || body.loading,
    empty: false,
  });
  const askSex = shown === 'ready' && !sex && phone.loaded && !profile.loading && bodyweightKg !== null;
  const refresh = () => {
    records.refresh();
    body.refresh();
    profile.refresh();
  };
  return (
    <PageLayout
      title="Strength levels"
      subtitle="Trial · last 12 months"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Strength levels"
            busy={records.loading || body.loading}
            error={records.data && body.data ? (records.error ?? body.error) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing || body.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load your lifts"
              message="Check your connection and try again."
              action="Retry"
              loading={records.refreshing || body.refreshing}
              onAction={refresh}
            />
          ) : bodyweightKg === null || bodyweightKg <= 0 ? (
            <StateCard
              title="No body weight yet"
              message="Levels compare your lifts with your body weight. Log a weigh-in and they will show here."
            />
          ) : !sex && (phone.failed || (!!profile.error && !profile.data)) ? (
            <Stack gap="md">
              <StateCard
                error
                title="Couldn’t read which table to use"
                message="Your profile or your saved answer could not be read, so no table is picked for you. Try again."
                action="Retry"
                loading={profile.refreshing}
                onAction={() => {
                  profile.refresh();
                  phone.retry();
                }}
              />
              {phone.startAgain ? <StartAgain onConfirm={phone.startAgain} what="your saved answer" /> : null}
            </Stack>
          ) : askSex ? (
            <Card>
              <AppText variant="heading">Which table should compare you?</AppText>
              <AppText tone="muted">
                Your account does not record this, and the published standards differ for men and women. Your answer stays on this phone.
              </AppText>
              <AppButton title="Men’s standards" variant="surface" onPress={() => phone.answer('male')} />
              <AppButton title="Women’s standards" variant="surface" onPress={() => phone.answer('female')} />
              {phone.saveFailed ? <SaveFailedNote /> : null}
            </Card>
          ) : !sex ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : rows.length === 0 ? (
            <StateCard
              title="No lift with a best in the last 12 months"
              message="Log a squat, bench press, deadlift, overhead press or barbell row, and its level shows here once its best set is from the last 12 months."
            />
          ) : (
            <>
              <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                Compared with your latest weight, {formatKg(bodyweightKg, { trim: true })}.
              </AppText>
              {rows.map((row) => {
                const unit = unitOfLift(row.exerciseName);
                const next = row.result.next;
                const detail = `${oneRmTextIn(row.oneRmKg, 'weighted', unit)} estimated one-rep max · ${ratioText(row.result.ratio)}`;
                const progress = next
                  ? `${Math.round(next.progress * 100)}% of the way to ${next.level}, at ${oneRmTextIn(next.targetKg, 'weighted', unit)}`
                  : 'Top level reached';
                return (
                  <Card key={row.lift} accessible accessibilityLabel={spokenCard(`${row.label}: ${levelText(row.result)}`, detail, progress)}>
                    <Stack direction="row" justify="space-between" align="center">
                      <AppText variant="heading">{row.label}</AppText>
                      <AppText variant="label">{levelText(row.result)}</AppText>
                    </Stack>
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {detail}
                    </AppText>
                    <ProgressBar value={next ? next.progress : 1} />
                    <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                      {progress}
                    </AppText>
                  </Card>
                );
              })}
              <AppText variant="caption" tone="muted">
                {LEVELS_BASIS}
              </AppText>
              {chosenOnPhone && <AppButton title="Change table" variant="ghost" onPress={phone.clear} />}
              {phone.saveFailed ? <SaveFailedNote /> : null}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
