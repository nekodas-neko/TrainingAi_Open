import { useEffect, useRef } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { feedSpec, friendsSpec } from '../../social/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { challengesSpec } from '../data/friend-challenges';
import { reactionsSpec, unseenSpec } from '../data/friend-reactions';
import {
  SINCE_KEY,
  acceptedFriendIds,
  seenKeys,
  SINCE_NOTE,
  friendEventCounts,
  inviteCount,
  readStamp,
  saveStamp,
  sinceInstant,
  sinceItems,
  sinceLine,
  sincePrefix,
  type SinceStamp,
} from '../data/since-you-looked';
import { trialView, type TrialGate } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { StoredFailedCard } from '../components/StoredFailedCard';
import { TrialOff } from '../components/TrialOff';
import { useTrialLinks } from '../components/TrialLinks';

const emptyStamp = (): SinceStamp => ({ at: null, seen: null });
const readOk = (read: { data: unknown; loading: boolean; refreshing: boolean; saved: boolean; error: string | null }) =>
  !!read.data && !read.loading && !read.refreshing && !read.saved && !read.error;

/**
 * Trial: one line on what arrived since the page was last opened: friends' new records and sessions, cheers
 * on you and challenge invites. It reads the friends feed, the new-reaction count, the reactions list (for the
 * server's own `asOf`) and the challenge list, and keeps what it last saw on this phone alone: the server's
 * `asOf` (from the same read as the cheer count) and the ids of the feed events seen. Never the phone's clock. Both move forward only after every read
 * succeeds, so a failed read never hides what is new.
 */
export function SinceYouLookedTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const switchGate = useTrialGate('since-you-looked', today);
  const links = useTrialLinks();
  const selfId = useAccountContext().dataReader?.userId ?? null;
  const stamp = useTrialStored<SinceStamp>(SINCE_KEY, readStamp, saveStamp, emptyStamp);
  // What the counts start from: fixed for as long as the page is open.
  const baseline = useRef<SinceStamp | null>(null);
  if (baseline.current === null && stamp.loaded) baseline.current = stamp.value;
  const sinceRef = useRef<string | null>(null);
  if (sinceRef.current === null && baseline.current) sinceRef.current = sinceInstant(baseline.current, timezone);
  const since = sinceRef.current;
  // Nothing is asked for until the stamp is read: the counts start from it.
  const gate: TrialGate = since ? switchGate : switchGate === 'off' ? 'off' : 'loading';
  const feed = useTrialResource(feedSpec, gate);
  const unseen = useTrialResource(unseenSpec(since), gate);
  const challenges = useTrialResource(challengesSpec, gate);
  const reactions = useTrialResource(reactionsSpec, gate);
  // Only used to forget the seen ids of people no longer friends when the stamp is saved; the line never waits on it.
  const friends = useTrialResource(friendsSpec, gate);
  const reads = [feed, unseen, challenges, reactions];
  const have = !!(feed.data && unseen.data && challenges.data && reactions.data);
  const counts =
    since && have
      ? {
          ...friendEventCounts(feed.data!.events, since, selfId, baseline.current?.seen ?? null),
          cheers: unseen.data!.count,
          invites: inviteCount(challenges.data!.challenges),
        }
      : null;
  const advanced = useRef(false);
  useEffect(() => {
    if (gate !== 'on' || advanced.current || !stamp.loaded || !reads.every(readOk)) return;
    // Wait for the friends list to settle, so the saved set is pruned against it when it can be read.
    if (friends.loading || friends.refreshing) return;
    advanced.current = true;
    // The server's own time from the same read as the cheer count (#4851), so a cheer made between two reads is never
    // behind the cursor; the reactions read's time only for a server that does not send one. The feed events now
    // seen are kept too, only current accepted friends' (#4854); a friends list that could not be read prunes
    // nothing. No phone clock.
    const friendIds = friends.data && !friends.error ? acceptedFriendIds(friends.data.friendships) : null;
    stamp.change({ at: unseen.data!.asOf ?? reactions.data!.asOf, seen: seenKeys(feed.data!.events, friendIds) });
    // `stamp.change` is stable for the account; the reads are what is waited on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, stamp.loaded, feed, unseen, challenges, reactions, friends]);
  const refresh = () => reads.forEach((read) => read.refresh());
  const failed = !have && reads.some((read) => !!read.error);
  const shown = trialView({ gate, hasData: have, loading: reads.some((read) => read.loading) || !since, empty: false });
  const items = counts ? sinceItems(counts) : [];
  const line = counts && baseline.current ? sinceLine(counts, sincePrefix(baseline.current, today, timezone)) : '';
  return (
    <PageLayout
      title="Since you last looked"
      subtitle="Trial · friends"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator
            label="Since you last looked"
            busy={reads.some((read) => read.loading)}
            error={have ? (reads.find((read) => read.error)?.error ?? null) : null}
            onRetry={refresh}
          />
        ) : undefined
      }
    >
      <TabPanel refreshing={reads.some((read) => read.refreshing)} onRefresh={gate === 'on' ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : stamp.failed ? (
            <StoredFailedCard onRetry={stamp.retry} onStartAgain={stamp.startAgain} />
          ) : failed || shown === 'failed' ? (
            <StateCard
              error
              title="Couldn’t load what’s new"
              message="Check your connection and try again."
              action="Retry"
              loading={reads.some((read) => read.refreshing)}
              onAction={refresh}
            />
          ) : shown === 'loading' || !counts ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              <Card accessible accessibilityLabel={line}>
                <AppText variant="heading">{line}</AppText>
              </Card>
              {items.map((item) => (
                <AppButton
                  key={item.key}
                  title={item.text}
                  variant="surface"
                  accessibilityLabel={item.spoken}
                  disabled={!links}
                  onPress={() => links?.[item.opens]()}
                />
              ))}
              <AppText variant="caption" tone="muted">
                {SINCE_NOTE}
              </AppText>
            </>
          )}
          {gate === 'on' && stamp.saveFailed ? <SaveFailedNote /> : null}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
