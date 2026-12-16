import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { friendsSpec } from '../../social/data/models';
import { isSharing, mealSharingSpec } from '../../nutrition/data/meal-sharing';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { relationshipsSpec } from '../data/trainer-models';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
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
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';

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
function MissingRow({ loading, message, what, onRetry, last }: { loading: boolean; message: string; what: string; onRetry: () => void; last: boolean }) {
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
      {loading ? <Skeleton style={{ height: theme.sizes.touchTarget }} /> : <InlineRetry message={message} onRetry={onRetry} what={what} />}
    </Stack>
  );
}

/**
 * Trial: counts of who sees which figures of yours (friends, saved meals, your trainers, the people you train), each with
 * a button to the screen where it is managed. It only reads, and what each kind of person sees comes from the one shared
 * description of what the routes return. Counts only: no name and no id is shown.
 */
export function WhoSeesWhatTrialScreen({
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
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('who-sees-what', todayInTz(timezone));
  const friends = useTrialResource(friendsSpec, gate);
  const relationships = useTrialResource(relationshipsSpec, gate);
  const sharing = useTrialResource(mealSharingSpec, gate);
  const userId = relationships.resources?.connection.userId ?? null;
  const open: Record<ManageScreen, () => void> = { friends: openFriends, nutrition: openNutrition, training: openTraining };
  const refresh = () => {
    friends.refresh();
    relationships.refresh();
    sharing.refresh();
  };
  const reads = [friends, relationships, sharing];
  const shown = trialView({
    gate,
    hasData: reads.some((read) => !!read.data),
    loading: reads.some((read) => read.loading),
    empty: false,
  });
  const friendCount = friends.data ? acceptedFriends(friends.data.friendships) : null;
  const counts = relationships.data && userId ? trainerCounts(relationships.data, userId) : null;
  const rows: { key: string; statement: Statement | null; missing: { loading: boolean; message: string; what: string; retry: () => void } }[] = [
    {
      key: 'friends',
      statement: friendCount === null ? null : friendsStatement(friendCount),
      missing: { loading: friends.loading, message: 'Couldn’t load your friends, so the count is not known.', what: 'your friends', retry: friends.refresh },
    },
    {
      key: 'meals',
      statement: friendCount === null || !sharing.data ? null : mealsStatement(friendCount, isSharing(sharing.data)),
      missing: {
        loading: friends.loading || sharing.loading,
        message: friendCount === null ? 'Couldn’t load your friends, so who can see your saved meals is not known.' : 'Couldn’t load your meal-sharing setting.',
        what: friendCount === null ? 'your friends' : 'your meal-sharing setting',
        retry: friendCount === null ? friends.refresh : sharing.refresh,
      },
    },
    {
      key: 'trainers',
      statement: counts ? trainersStatement(counts.trainers) : null,
      missing: { loading: relationships.loading || (!userId && !relationships.error), message: 'Couldn’t load your trainers.', what: 'your trainers', retry: relationships.refresh },
    },
    {
      key: 'trainees',
      statement: counts ? traineesStatement(counts.trainees) : null,
      missing: { loading: relationships.loading || (!userId && !relationships.error), message: 'Couldn’t load the people you train.', what: 'the people you train', retry: relationships.refresh },
    },
  ];
  return (
    <PageLayout
      title="Who sees what"
      subtitle="Trial · friends and trainers"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Who sees what"
            busy={reads.some((read) => read.loading)}
            error={reads.every((read) => !!read.data) ? (reads.find((read) => read.error)?.error ?? null) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={reads.some((read) => read.refreshing)} onRefresh={gate === 'on' ? refresh : undefined}>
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
              title="Couldn’t load who sees what"
              message="Check your connection and try again."
              action="Retry"
              loading={reads.some((read) => read.refreshing)}
              onAction={refresh}
            />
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
