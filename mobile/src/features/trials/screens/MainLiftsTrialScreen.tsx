import { useState } from 'react';
import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { formatKg } from '@trainingai/shared/format/units';
import { standardsSex, STRENGTH_LIFTS, STRENGTH_STANDARDS, type StrengthLift } from '@trainingai/shared/health/strength-standards';
import {
  AppButton,
  AppText,
  Card,
  ChipPicker,
  Disclosure,
  Grid,
  MetricTile,
  PageLayout,
  ProgressBar,
  Skeleton,
  Stack,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { bodyOverviewSpec, profileSpec } from '../../health/data/models';
import { recordsSpec } from '../../workouts/data/models';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { BigThree } from '../components/BigThree';
import { LiftHistory } from '../components/LiftHistory';
import { LiftTarget } from '../components/LiftTarget';
import { SexQuestion } from '../components/SexQuestion';
import { ReadFailedCard } from '../components/ReadFailedCard';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import { LIFT_TARGETS_KEY, emptyTargets, readTargets, saveTargets, withTarget, withoutTarget, type TargetsState } from '../data/lift-targets';
import { agoText, ageRows, liftBests } from '../data/record-age';
import { LEVELS_BASIS, levelText, liftRows, ratioText } from '../data/strength-trial';
import { E1RM_GLOSS } from '../data/terms';
import { useStrengthSex } from '../data/useStrengthSex';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';

/**
 * Trial: one main lift at a time. Its best estimated one-rep max, level and time since that best, a target, the
 * best at each rep count, more on the lift, and the big-three total. It reads the records, body weight, profile
 * and the chosen lift's history; a friend's figures only for a friend target, the year of body rows and the other
 * histories only once the big three is opened.
 */
export function MainLiftsTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const gate = useTrialGate('main-lifts', today);
  const records = useTrialResource(recordsSpec, gate);
  const body = useTrialResource(bodyOverviewSpec(today), gate);
  const profile = useTrialResource(profileSpec, gate);
  const phone = useStrengthSex();
  const stored = useTrialStored<TargetsState>(LIFT_TARGETS_KEY, readTargets, saveTargets, emptyTargets);
  const unitOfLift = useWeightUnitsByName();
  const [picked, setPicked] = useState<StrengthLift | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const bests = records.data ? liftBests(records.data.records, timezone) : [];
  const lift = picked ?? bests[0]?.lift ?? STRENGTH_LIFTS[0];
  const label = STRENGTH_STANDARDS[lift].label;
  const best = bests.find((b) => b.lift === lift) ?? null;
  const unit = unitOfLift(best?.exerciseName ?? label);
  const bodyweightKg = body.data?.latestWeightKg ?? null;
  const sex = standardsSex(profile.data?.user.sex, phone.sex);
  // The table came from the answer on this phone, not from the account: only that one can be changed here.
  const chosenOnPhone = !standardsSex(profile.data?.user.sex, null) && !!phone.sex;
  const level =
    records.data && bodyweightKg !== null && bodyweightKg > 0 && sex
      ? (liftRows(records.data.records, sex, bodyweightKg, today, timezone).find((row) => row.lift === lift) ?? null)
      : null;
  const bestText = best ? (oneRmTextIn(best.oneRmKg, 'weighted', unit) ?? null) : null;
  const since = best ? agoText(ageRows([best], today)[0].days) : null;
  const refresh = () => {
    records.refresh();
    body.refresh();
    profile.refresh();
    setRefreshToken((token) => token + 1);
  };
  const busy = records.loading || body.loading;
  const next = level?.result.next;
  const levelPart =
    level && bodyweightKg !== null ? (
      <Stack gap="xs">
        <Stack
          gap="xs"
          accessible
          accessibilityLabel={`Level: ${levelText(level.result)}. ${oneRmTextIn(level.oneRmKg, 'weighted', unit)} estimated one-rep max, ${ratioText(level.result.ratio)}. ${next ? `${Math.round(next.progress * 100)}% of the way to ${next.level}, at ${oneRmTextIn(next.targetKg, 'weighted', unit)}` : 'Top level reached'}.`}
        >
          <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {`${oneRmTextIn(level.oneRmKg, 'weighted', unit)} estimated one-rep max · ${ratioText(level.result.ratio)}`}
          </AppText>
          <ProgressBar value={next ? next.progress : 1} />
          <AppText variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            {next ? `${Math.round(next.progress * 100)}% of the way to ${next.level}, at ${oneRmTextIn(next.targetKg, 'weighted', unit)}` : 'Top level reached'}
          </AppText>
        </Stack>
        <AppText variant="caption" tone="muted">
          {`Compared with your latest weight, ${formatKg(bodyweightKg, { trim: true })}. ${LEVELS_BASIS}`}
        </AppText>
        {chosenOnPhone && <AppButton title="Change table" variant="ghost" onPress={phone.clear} />}
      </Stack>
    ) : null;
  // Why the Level tile has no level, said in one line under the tiles.
  const noLevel =
    !records.data || level || (!body.data && !body.error)
      ? null
      : !body.data
        ? 'Your body weight could not be read, so there is no level.'
        : bodyweightKg === null || bodyweightKg <= 0
          ? 'No body weight yet. Log a weigh-in and your level shows here.'
          : best && sex
            ? `No ${label.toLowerCase()} best in the last 12 months, so there is no level.`
            : null;
  return (
    <PageLayout
      title="Main lifts"
      subtitle="Trial · one lift at a time"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Main lifts" busy={busy} error={records.data ? (records.error ?? body.error) : null} onRetry={refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={records.refreshing || body.refreshing} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : gate !== 'on' && !records.data ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <ChipPicker
                label="Lift"
                value={lift}
                options={STRENGTH_LIFTS.map((value) => ({ label: STRENGTH_STANDARDS[value].label, value }))}
                onChange={(value) => value && setPicked(value)}
              />
              {records.data ? (
                <>
                  <Grid columns={3} gap="sm">
                    <MetricTile compact label="Best max" value={bestText} caption={best ? formatDateDisplay(best.day, 'short') : undefined} />
                    <MetricTile compact label="Level" value={level ? levelText(level.result) : null} caption="last 12 months" />
                    <MetricTile compact label="Since best" value={since} />
                  </Grid>
                  {noLevel ? <AppText variant="caption" tone="muted">{noLevel}</AppText> : null}
                  {/* With a level, this sits under it in "More on this lift". */}
                  {chosenOnPhone && !level && (profile.data || !profile.loading) ? (
                    <AppButton title="Change table" variant="ghost" onPress={phone.clear} />
                  ) : null}
                  {!best ? (
                    <AppText tone="muted">{`No ${label.toLowerCase()} logged yet. Its figures show here once it is.`}</AppText>
                  ) : null}
                  {!sex ? <SexQuestion phone={phone} profile={profile} /> : null}
                </>
              ) : records.error ? (
                <ReadFailedCard failure={records.error} title="Couldn’t load your lifts" loading={records.refreshing} onRetry={refresh} />
              ) : (
                <Card>
                  <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
                </Card>
              )}
              {stored.failed ? (
                <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
              ) : !records.data ? null : stored.loaded ? (
                // Only once the records are read: before that, "no record yet" would be a guess.
                <LiftTarget
                  key={`target:${lift}`}
                  lift={lift}
                  label={label}
                  best={best}
                  target={stored.value[lift] ?? null}
                  unit={unit}
                  today={today}
                  gate={gate}
                  refreshToken={refreshToken}
                  onSet={(target) => stored.change(withTarget(stored.value, lift, target))}
                  onClear={() => stored.change(withoutTarget(stored.value, lift))}
                />
              ) : (
                <Card>
                  <Skeleton style={{ height: theme.sizes.sparkline }} />
                </Card>
              )}
              {stored.saveFailed || phone.saveFailed ? <SaveFailedNote /> : null}
              {best ? (
                <LiftHistory key={`history:${best.lift}`} lift={best} unit={unit} today={today} gate={gate} refreshToken={refreshToken} level={levelPart} />
              ) : null}
              {records.data ? (
                <Disclosure compact title="Big three total">
                  <BigThree records={records.data.records} sex={sex} today={today} timezone={timezone} gate={gate} refreshToken={refreshToken} />
                </Disclosure>
              ) : null}
              <AppText variant="caption" tone="muted">{`Nothing in the app reads these figures. ${E1RM_GLOSS}`}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
