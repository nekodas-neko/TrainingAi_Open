import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { z } from 'zod';
import type { feedSpec, friendsSpec } from '../../social/data/models';
import type { TrialGate } from './trial-state';
import type { reactionsSpec } from './friend-reactions';
import type { useTrialResource } from './useTrialResource';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { CheerAll, cheerAllSummary, cheerQueue, type QueueItem } from './cheer-queue';
import { FriendReactionActions, reactionRefusalText } from './friend-reactions';

/**
 * "Cheer all", one cheer at a time. The screen holds it, not the tab that starts it, so it keeps going while you look at
 * another tab and says how far it got when you come back. Leaving the screen or switching the Trial off stops it.
 */
export function useCheerBatch(gate: TrialGate) {
  const resources = useWorkoutResources();
  const actions = useMemo(() => (resources ? new FriendReactionActions(resources) : null), [resources]);
  const [batch, setBatch] = useState<{ running: boolean; summary: string | null }>({ running: false, summary: null });
  // What this screen's batches have dealt with, so the tab's count falls while another tab is open (#5083).
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const all = useRef<CheerAll | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    const done = (key: string) => {
      if (mounted.current) setSent((held) => new Set(held).add(key));
    };
    const run = actions
      ? new CheerAll(async (kind, id) => {
          try {
            await actions.add(kind, id);
          } catch (error) {
            // Gone from the friend's activity: the batch skips it, and it is no longer waiting.
            if ((error as { status?: number } | null)?.status === 404) done(`${kind}:${id}`);
            throw error;
          }
          done(`${kind}:${id}`);
        })
      : null;
    all.current = run;
    mounted.current = true;
    // Leaving the screen stops a running batch before its next cheer, and nothing is set after (#4798).
    return () => {
      mounted.current = false;
      run?.cancel();
    };
  }, [actions]);
  // Off, nothing about it stays on screen, and a running batch stops.
  useEffect(() => {
    if (gate !== 'on') {
      all.current?.cancel();
      setBatch({ running: false, summary: null });
      setSent(new Set());
    }
  }, [gate]);
  const send = useCallback(async (items: readonly QueueItem[]) => {
    const run = all.current;
    if (!run || run.busy) return;
    setBatch({ running: true, summary: null });
    const result = await run.run(items);
    if (!mounted.current) return;
    setBatch({ running: false, summary: result && !result.stopped ? cheerAllSummary(result) : null });
  }, []);
  return useMemo(() => ({ batch, send, sent }), [batch, send, sent]);
}
export type CheerBatch = ReturnType<typeof useCheerBatch>;

/**
 * The Cheer queue's list and its one write path. The screen reads the feed, your given cheers and the
 * friends list through the trial's gate (`useTrialResource`) and hands them here; the write is
 * `FriendReactionActions.add`, the same call the Friends activity uses. Off, it reads nothing, shows
 * nothing and keeps nothing: what it holds is state of this screen only.
 */
type Read<T> = ReturnType<typeof useTrialResource<T>>;
export type CheerQueueReads = {
  feed: Read<z.infer<typeof feedSpec.schema>>;
  list: Read<z.infer<typeof reactionsSpec.schema>>;
  friends: Read<z.infer<typeof friendsSpec.schema>>;
};

export function useCheerQueue(gate: TrialGate, today: string, timezone: string | null | undefined, reads: CheerQueueReads, sending: CheerBatch) {
  const { feed, list, friends } = reads;
  const resources = useWorkoutResources();
  const selfId = useAccountContext().dataReader?.userId ?? null;
  const actions = useMemo(() => (resources ? new FriendReactionActions(resources) : null), [resources]);
  const friendIds = useMemo(
    () =>
      friends.data
        ? new Set(friends.data.friendships.filter((f) => f.status === 'accepted').map((f) => f.otherUser.id))
        : null,
    [friends.data],
  );
  const items = useMemo(
    () =>
      feed.data && list.data
        ? cheerQueue(feed.data.events, list.data.reactions, today, timezone, {
            friendIds,
            selfId,
            // The feed names each friend once in `users`; an event's own name is the fallback.
            names: Object.fromEntries(Object.entries(feed.data.users).map(([id, u]) => [id, u.displayName])),
          })
        : null,
    [feed.data, list.data, today, timezone, friendIds, selfId],
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ eventId: string; text: string } | null>(null);
  const { batch } = sending;
  useEffect(() => {
    if (gate !== 'on') setProblem(null);
  }, [gate]);
  const cheer = useCallback(
    async (item: QueueItem) => {
      if (!actions || batch.running) return;
      setProblem(null);
      setBusyId(item.eventId);
      try {
        await actions.add(item.eventKind, item.eventId);
      } catch (error) {
        setProblem({ eventId: item.eventId, text: reactionRefusalText(error, 'add') });
      } finally {
        setBusyId(null);
      }
    },
    [actions, batch.running],
  );
  const cheerAll = useCallback(async () => {
    if (!items) return;
    setProblem(null);
    await sending.send(items);
  }, [items, sending]);
  const refresh = useCallback(() => {
    feed.refresh();
    list.refresh();
    friends.refresh();
  }, [feed, list, friends]);
  return { items, busyId, problem, batch, cheer, cheerAll, refresh };
}
