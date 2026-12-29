import { useEffect, useRef } from 'react';
import { AppButton, AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { feedSpec, friendsSpec } from '../../social/data/models';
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
import type { TrialGate } from '../data/trial-state';
import type { useTrialResource as TrialRead } from '../data/useTrialResource';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialStored } from '../data/useTrialStored';
import { ReadFailedCard } from './ReadFailedCard';
import { SaveFailedNote } from './SaveFailedNote';
import { StoredFailedCard } from './StoredFailedCard';
import { useTrialLinks } from './TrialLinks';
import { useRefreshOn } from './useRefreshOn';

const emptyStamp = (): SinceStamp => ({ at: null, seen: null });
const readOk = (read: { data: unknown; loading: boolean; refreshing: boolean; saved: boolean; error: string | null }) =>
  !!read.data && !read.loading && !read.refreshing && !read.saved && !read.error;

/**
 * One line on what arrived since the screen was last opened: friends' new records and sessions, cheers on you and
 * challenge invites. What it last saw is kept on this phone alone: the server's `asOf` (from the same read as the
 * cheer count) and the ids of the feed events seen. Never the phone's clock. Both move forward only after every read
 * succeeds, so a failed read never hides what is new. The feed is read by the screen, once for everything on it.
 */
export function SinceSection({
  switchGate,
  today,
  timezone,
  feed,
  refreshToken,
}: {
  switchGate: TrialGate;
  today: string;
  timezone: string | null | undefined;
  feed: ReturnType<typeof TrialRead<typeof feedSpec.schema._output>>;
  refreshToken: number;
}) {
  const { theme } = useTheme();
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
  // The screen pulls the feed itself; the rest of the line's reads are asked again here.
  useRefreshOn(refreshToken, () => [unseen, challenges, reactions, friends].forEach((read) => read.refresh()));
  const failed = !have && reads.some((read) => !!read.error);
  const items = counts ? sinceItems(counts) : [];
  const line = counts && baseline.current ? sinceLine(counts, sincePrefix(baseline.current, today, timezone)) : '';
  if (switchGate !== 'on') return null;
  return (
    <Stack gap="sm">
      {stamp.failed ? (
        <StoredFailedCard onRetry={stamp.retry} onStartAgain={stamp.startAgain} />
      ) : failed ? (
        <ReadFailedCard failure={reads.map((read) => read.error)} title="Couldn’t load what’s new" loading={reads.some((read) => read.refreshing)} onRetry={refresh} />
      ) : !counts ? (
        <Card>
          <Skeleton style={{ height: theme.sizes.touchTarget }} />
        </Card>
      ) : (
        <>
          <Card accessible accessibilityLabel={line}>
            <AppText tone="brand">{line}</AppText>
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
      {stamp.saveFailed ? <SaveFailedNote /> : null}
    </Stack>
  );
}
