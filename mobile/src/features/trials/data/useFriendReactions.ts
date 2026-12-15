import { useCallback, useEffect, useMemo, useState } from 'react';
import { registerAccountCache } from '../../../core/account-caches';
import { useLocalStorage } from '../../../core/storage/StorageProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { useWorkoutResources } from '../../workouts/data/WorkoutDataProvider';
import { FriendReactionActions, myCheer, reactionRefusalText, reactionsSpec, unseenSpec, type FriendReaction } from './friend-reactions';
import { trialMayRead, trialsAccountKey, type TrialGate } from './trial-state';
import { useTrialGateQuiet } from './useTrials';
import { useTrialResource } from './useTrialResource';
import type { ReactionEventKind } from '@trainingai/shared/validation/friend-reactions';

/** Where this phone remembers how far the person has looked: the server's own `asOf` of the last list shown. */
export const REACTIONS_SEEN_KEY = 'trials.friend-reactions-seen.v1';

// The cursor last read or saved per account in this run, so a repeat visit paints the count at once.
const held = new Map<string, string | null>();

/** The point in time after which a reaction on your own events counts as new; `undefined` until it is read. */
export function useReactionsSeen() {
  const storage = useLocalStorage();
  const connection = useAccountContext().dataReader;
  const accountKey = connection ? trialsAccountKey(connection.origin, connection.userId) : null;
  const scoped = useMemo(() => (connection ? storage.account(connection.origin, connection.userId) : null), [storage, connection]);
  const [read, setRead] = useState<{ key: string | null; seenAt: string | null } | null>(null);
  const seenAt = read && read.key === accountKey ? read.seenAt : accountKey && held.has(accountKey) ? held.get(accountKey)! : undefined;
  useEffect(() => {
    let live = true;
    if (scoped) {
      void scoped.get(REACTIONS_SEEN_KEY).then(
        (value) => {
          if (!live) return;
          const parsed = value && !Number.isNaN(Date.parse(value)) ? value : null;
          if (accountKey) held.set(accountKey, parsed);
          setRead({ key: accountKey, seenAt: parsed });
        },
        () => live && setRead({ key: accountKey, seenAt: null }),
      );
    }
    return () => {
      live = false;
    };
  }, [scoped, accountKey]);
  const markSeen = useCallback(
    (asOf: string) => {
      if (!scoped || Number.isNaN(Date.parse(asOf))) return;
      if (accountKey) held.set(accountKey, asOf);
      setRead({ key: accountKey, seenAt: asOf });
      void scoped.set(REACTIONS_SEEN_KEY, asOf).catch(() => undefined);
    },
    [scoped, accountKey],
  );
  return { seenAt, markSeen };
}

/** Forgets the held cursors; also cleared with the account's scope (#4803). */
export const clearHeldReactionsSeen = registerAccountCache(() => held.clear());

/** The number on the Friends entry. Off, or while the cursor is unread, it asks for nothing and counts none. */
export function useUnseenReactions(gate: TrialGate): number {
  const { seenAt } = useReactionsSeen();
  const readable: TrialGate = seenAt === undefined ? 'loading' : gate;
  const unseen = useTrialResource(unseenSpec(seenAt ?? null), readable);
  return trialMayRead(readable) ? (unseen.data?.count ?? 0) : 0;
}

/**
 * The cheer control's state for the Friends activity: the list read behind the trial's gate, whether an
 * event already has your cheer, and the one write at a time. Off, it reads nothing and offers nothing.
 */
export function useFriendReactionControls() {
  const gate = useTrialGateQuiet('friends-reactions');
  const resources = useWorkoutResources();
  const list = useTrialResource(reactionsSpec, gate);
  const actions = useMemo(() => (resources ? new FriendReactionActions(resources) : null), [resources]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ eventId: string; text: string } | null>(null);
  const reactions: readonly FriendReaction[] = useMemo(() => list.data?.reactions ?? [], [list.data]);
  const on = gate === 'on';
  const toggle = useCallback(
    async (eventKind: ReactionEventKind, eventId: string) => {
      if (!actions) return;
      setProblem(null);
      setBusyId(eventId);
      const mine = myCheer(reactions, eventKind, eventId);
      try {
        if (mine) await actions.remove(mine.id);
        else await actions.add(eventKind, eventId);
      } catch (error) {
        setProblem({ eventId, text: reactionRefusalText(error, mine ? 'remove' : 'add') });
      } finally {
        setBusyId(null);
      }
    },
    [actions, reactions],
  );
  useEffect(() => {
    if (!on) setProblem(null);
  }, [on]);
  return { on, reactions, busyId, problem, toggle };
}
