import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { shownTrophyIds } from '@trainingai/shared/achievement-display';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { achievementsSpec } from '../../rewards/data/models';
import { trophyPinsSpec } from '../../rewards/data/trophy';
import { recordsSpec } from '../../workouts/data/models';
import { oneRmTextIn } from '../../workouts/logging/preferences';
import { useWeightUnitsByName } from '../../workouts/logging/WorkoutJournalProvider';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { COMPARE_FAILED, collectionCompare, friendLiftsSpec, liftPairs, type CollectionSide } from '../data/friend-compare';
import { useTrialGateQuiet } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

type Achievement = { id: string; name: string; category: string; unlocked: boolean; xpReward: number };

const line = (label: string, names: readonly string[]) =>
  names.length > 0 ? (
    <AppText variant="caption">
      <AppText variant="caption" tone="muted">
        {label}:{' '}
      </AppText>
      {names.join(', ')}
    </AppText>
  ) : null;

function CompareFailed() {
  return (
    <Card>
      <AppText variant="caption" tone="muted">
        {COMPARE_FAILED}
      </AppText>
    </Card>
  );
}

function Sides({ side, friend }: { side: CollectionSide; friend: string }) {
  return (
    <>
      {line('You both have', side.both)}
      {line('Only you', side.onlyMine)}
      {line(`Only ${friend}`, side.onlyTheirs)}
    </>
  );
}

/**
 * Collection side by side, on a friend's profile. Draws nothing unless the trial is on, and then reads
 * only your own achievements and trophy pins (views the app already reads) beside the friend's profile
 * already on screen.
 */
export function CollectionCompareSection(props: {
  friendName: string;
  achievements: readonly Achievement[];
  trophyCase: readonly string[];
}) {
  return useTrialGateQuiet('collection-compare') === 'on' ? <CollectionCompare {...props} /> : null;
}

function CollectionCompare({
  friendName,
  achievements,
  trophyCase,
}: {
  friendName: string;
  achievements: readonly Achievement[];
  trophyCase: readonly string[];
}) {
  const { theme } = useTheme();
  const mine = useTrialResource(achievementsSpec, 'on');
  const pins = useTrialResource(trophyPinsSpec, 'on');
  if (!mine.data || !pins.data) {
    return mine.error || pins.error ? (
      <CompareFailed />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const myTrophies = shownTrophyIds(
    mine.data.achievements.filter((row) => row.unlocked),
    pins.data.pins,
  );
  const result = collectionCompare(mine.data.achievements, achievements, myTrophies, trophyCase);
  const empty = result.groups.length === 0 && result.trophies.both.length + result.trophies.onlyMine.length + result.trophies.onlyTheirs.length === 0;
  return (
    <Card>
      <AppText variant="heading">Collection side by side</AppText>
      <AppText variant="micro" tone="muted">
        Trial · unlocked achievements, you and {friendName}
      </AppText>
      {empty ? (
        <AppText tone="muted">Neither of you has an achievement unlocked yet.</AppText>
      ) : (
        <Stack gap="md">
          {result.groups.map((group) => (
            <Stack key={group.category} gap="xs">
              <AppText variant="eyebrow" tone="muted">
                {group.category}
              </AppText>
              <Sides side={group} friend={friendName} />
            </Stack>
          ))}
          {result.trophies.both.length + result.trophies.onlyMine.length + result.trophies.onlyTheirs.length > 0 && (
            <Stack gap="xs">
              <AppText variant="eyebrow" tone="muted">
                Trophy case
              </AppText>
              <Sides side={result.trophies} friend={friendName} />
            </Stack>
          )}
        </Stack>
      )}
    </Card>
  );
}

/**
 * Lift compare, on a friend's profile. Draws nothing unless the trial is on. It asks the server for the
 * friend's best lifts (accepted friends only); a friend no longer in your list answers "not found" and the
 * section disappears with whatever it held.
 */
export function LiftCompareSection({ userId, friendName }: { userId: string; friendName: string }) {
  return useTrialGateQuiet('lift-compare') === 'on' ? <LiftCompare userId={userId} friendName={friendName} /> : null;
}

function LiftCompare({ userId, friendName }: { userId: string; friendName: string }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const unitOfLift = useWeightUnitsByName();
  const mine = useTrialResource(recordsSpec, 'on');
  const theirs = useTrialResource(friendLiftsSpec(userId), 'on');
  // A friend who has been removed (or never was) answers 404: nothing of theirs is shown, even from a held copy.
  if (theirs.notFound) return null;
  if (!mine.data || !theirs.data) {
    return mine.error || theirs.error ? (
      <CompareFailed />
    ) : (
      <Card>
        <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
      </Card>
    );
  }
  const rows = liftPairs(mine.data.records, theirs.data.lifts, timezone);
  const shown = (kg: number, day: string, name: string) =>
    `${oneRmTextIn(kg, 'weighted', unitOfLift(name))}${day ? ` · ${formatDateDisplay(day, 'short')}` : ''}`;
  return (
    <Card>
      <AppText variant="heading">Lift compare</AppText>
      <AppText variant="micro" tone="muted">
        Trial · best estimated one-rep max, you and {friendName}
      </AppText>
      {rows.length === 0 ? (
        <AppText tone="muted">You do not log any of the same exercises yet.</AppText>
      ) : (
        <Stack gap="md">
          {rows.map((row) => (
            <Stack key={row.key} gap="xs">
              <AppText variant="label">{row.exercise}</AppText>
              <Stack direction="row" justify="space-between">
                <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                  You: {shown(row.mineKg, row.mineDay, row.exercise)}
                </AppText>
              </Stack>
              <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                {friendName}: {shown(row.theirKg, row.theirDay, row.exercise)}
              </AppText>
            </Stack>
          ))}
        </Stack>
      )}
    </Card>
  );
}
