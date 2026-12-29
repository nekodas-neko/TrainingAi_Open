import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { isSharing, mealSharingSpec } from '../../nutrition/data/meal-sharing';
import { InlineRetry } from '../../trials/components/InlineRetry';
import { ReadFailedCard } from '../../trials/components/ReadFailedCard';
import { stillReading } from '../../trials/data/read-finished';
import { relationshipsSpec } from '../../trials/data/trainer-models';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { friendsSpec } from '../data/models';
import {
  WHO_SEES_NOTE,
  acceptedFriends,
  friendsStatement,
  manageHint,
  manageLabel,
  mealsStatement,
  traineesStatement,
  trainerCounts,
  trainersStatement,
  type ManageScreen,
  type Statement,
} from '../data/who-sees-what';

/** One statement: one TalkBack stop for the sentence, and the button to the screen where it is managed. */
function StatementRow({ statement, last, open }: { statement: Statement; last: boolean; open: Record<ManageScreen, () => void> }) {
  const { theme } = useTheme();
  return (
    <Stack
      gap="sm"
      style={{
        padding: theme.spacing.md,
        minHeight: theme.sizes.touchTarget,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      <Stack accessible accessibilityLabel={statement.text}>
        <AppText>{statement.text}</AppText>
      </Stack>
      <AppButton
        title={manageLabel[statement.manage]}
        accessibilityLabel={`${manageLabel[statement.manage]}. ${manageHint[statement.manage]}`}
        variant="surface"
        onPress={open[statement.manage]}
      />
    </Stack>
  );
}

/** A statement whose read has not arrived or failed: what is missing, never a count that is not known. */
function MissingRow({ loading, message, failure, what, onRetry, last }: { loading: boolean; message: string; failure: unknown; what: string; onRetry: () => void; last: boolean }) {
  const { theme } = useTheme();
  return (
    <Stack
      gap="sm"
      style={{
        padding: theme.spacing.md,
        minHeight: theme.sizes.touchTarget,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      {loading ? <Skeleton style={{ height: theme.sizes.touchTarget }} /> : <InlineRetry failure={failure} message={message} onRetry={onRetry} what={what} />}
    </Stack>
  );
}

/**
 * Who sees what, opened from the bottom of Friends (#4612): counts of who sees which figures of yours (friends, saved
 * meals, your trainers, the people you train), each with a button to the screen where it is managed. It only reads, and
 * what each kind of person sees comes from the one shared description of what the routes return. Counts only: no name
 * and no id is shown.
 */
export function WhoSeesWhatScreen({
  onBack,
  openFriends,
  openNutrition,
  openTraining,
}: {
  onBack: () => void;
  /** The Friends list on the More tab. */
  openFriends: () => void;
  /** The Nutrition tab, where meal sharing is switched. */
  openNutrition: () => void;
  /** Training others, where a trainer or trainee relationship is ended. */
  openTraining: () => void;
}) {
  const { theme } = useTheme();
  const friends = useWorkoutResource(friendsSpec);
  const relationships = useWorkoutResource(relationshipsSpec);
  const sharing = useWorkoutResource(mealSharingSpec);
  const userId = relationships.resources?.connection.userId ?? null;
  const open: Record<ManageScreen, () => void> = { friends: openFriends, nutrition: openNutrition, training: openTraining };
  const reads = [friends, relationships, sharing];
  const refresh = () => reads.forEach((read) => read.refresh());
  // A count that has not been read is missing, never zero: the whole page fails only when nothing answered.
  const nothing = reads.every((read) => !read.data);
  const friendCount = friends.data ? acceptedFriends(friends.data.friendships) : null;
  const counts = relationships.data && userId ? trainerCounts(relationships.data, userId) : null;
  const trainerLoading = stillReading(relationships);
  const rows: { key: string; statement: Statement | null; missing: { loading: boolean; message: string; what: string; failure: unknown; retry: () => void } }[] = [
    {
      key: 'friends',
      statement: friendCount === null ? null : friendsStatement(friendCount),
      missing: { loading: stillReading(friends), message: 'Couldn’t load your friends, so the count is not known.', what: 'your friends', failure: friends.error, retry: friends.refresh },
    },
    {
      key: 'meals',
      statement: friendCount === null || !sharing.data ? null : mealsStatement(friendCount, isSharing(sharing.data)),
      missing: {
        loading: friendCount === null ? stillReading(friends) : stillReading(sharing),
        message: friendCount === null ? 'Couldn’t load your friends, so who can see your saved meals is not known.' : 'Couldn’t load your meal-sharing setting.',
        what: friendCount === null ? 'your friends' : 'your meal-sharing setting',
        failure: friendCount === null ? friends.error : sharing.error,
        retry: friendCount === null ? friends.refresh : sharing.refresh,
      },
    },
    {
      key: 'trainers',
      statement: counts ? trainersStatement(counts.trainers) : null,
      missing: { loading: trainerLoading, message: 'Couldn’t load your trainers.', what: 'your trainers', failure: relationships.error, retry: relationships.refresh },
    },
    {
      key: 'trainees',
      statement: counts ? traineesStatement(counts.trainees) : null,
      missing: { loading: trainerLoading, message: 'Couldn’t load the people you train.', what: 'the people you train', failure: relationships.error, retry: relationships.refresh },
    },
  ];
  return (
    <PageLayout
      title="Who sees what"
      subtitle="Friends and trainers"
      onBack={onBack}
      actions={
        <StatusIndicator
          label="Who sees what"
          busy={reads.some((read) => read.loading)}
          error={reads.find((read) => read.data && read.error)?.error ?? null}
          onRetry={refresh}
        />
      }
    >
      <TabPanel refreshing={reads.some((read) => read.refreshing)} onRefresh={refresh}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {nothing && reads.some(stillReading) ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : nothing ? (
            <ReadFailedCard failure={reads.map((read) => read.error)} title="Couldn’t load who sees what" loading={reads.some((read) => read.refreshing)} onRetry={refresh} />
          ) : (
            <>
              <Card padded={false}>
                {rows.map((row, index) =>
                  row.statement ? (
                    <StatementRow key={row.key} statement={row.statement} last={index === rows.length - 1} open={open} />
                  ) : (
                    <MissingRow key={row.key} {...row.missing} onRetry={row.missing.retry} last={index === rows.length - 1} />
                  ),
                )}
              </Card>
              <AppText variant="caption" tone="muted">
                {WHO_SEES_NOTE}
              </AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
