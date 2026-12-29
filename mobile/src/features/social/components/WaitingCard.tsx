import { useMemo, useState } from 'react';
import { AppButton, AppText, Avatar, Card, ConfirmationCard, Notice, Sheet, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources';
import { InviteCard } from '../../trials/components/ChallengeCards';
import { FriendChallengeActions, challengeRefusalText, challengesSpec } from '../../trials/data/friend-challenges';
import { TrainerActions, withRefusalText } from '../../trials/data/trainer-actions';
import { relationshipsSpec } from '../../trials/data/trainer-models';
import { revokeConfirm } from '../../trials/data/trainer-view';
import { friendsSpec } from '../data/models';
import { SocialActions } from '../data/SocialActions';
import { joinedChallenge, programsDecline, programsReview, trainerReview, type Waiting } from '../data/waiting';
import { ProgramLinkActions } from '../data/ProgramLinkActions';
import { programLinksSpec } from '../data/program-links';

type Answer = 'accept' | 'decline';
type Asking = { item: Waiting; answer: Answer } | null;
const nothing = () => {};

/** The one card at the top of Friends: everything waiting on this person, answered where it shows. */
export function WaitingCard({
  items,
  resources,
  incomplete = false,
}: {
  items: readonly Waiting[];
  resources: WorkoutResources | null;
  /** One of the lists could not be read, so these may not be everything waiting. */
  incomplete?: boolean;
}) {
  const { theme } = useTheme();
  const actions = useMemo(
    () =>
      resources && {
        friend: new SocialActions(resources),
        trainer: new TrainerActions(resources),
        challenge: new FriendChallengeActions(resources),
        programs: new ProgramLinkActions(resources),
      },
    [resources],
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What was last asked about stays drawn while its sheet closes, so the sheet does not empty first.
  const [asking, setAsking] = useState<Asking>(null);
  const [showing, setShowing] = useState(false);
  const [declineSheet, setDeclineSheet] = useState(false);
  const [joined, setJoined] = useState(false);
  // Looked up afresh: a request withdrawn while its sheet is open closes the sheet.
  const current = items.find((item) => item.key === asking?.item.key);
  const show = showing && current !== undefined;
  const open = current ?? asking?.item;

  async function send(item: Waiting, answer: Answer) {
    if (!actions || !resources) return;
    setShowing(false);
    setProblem(null);
    setJoined(false);
    setBusy(item.key);
    try {
      if (item.kind === 'friend') await actions.friend.change(answer, item.row.id, item.row);
      else if (item.kind === 'programs') await actions.programs.respond(answer, item.link, item.name);
      else if (item.kind === 'trainer') {
        await withRefusalText(answer, () => actions.trainer.respond(answer, item.row));
      } else {
        await actions.challenge[answer](item.challenge.id).catch((error: unknown) => {
          throw new Error(challengeRefusalText(error, answer));
        });
        setJoined(answer === 'accept');
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Couldn’t do that. Try again.');
      // Most often it was taken back: read again so the row goes.
      await Promise.all(
        [friendsSpec, relationshipsSpec, challengesSpec, programLinksSpec].map((spec) =>
          resources.load(spec as typeof friendsSpec, true).catch(() => undefined),
        ),
      );
    } finally {
      setBusy(null);
    }
  }

  /** A friend request is answered in one tap, as in Manage Friends. The rest ask first, as their Trials do. */
  const press = (item: Waiting, answer: Answer) => {
    if (item.kind === 'friend') void send(item, answer);
    else {
      setProblem(null);
      setAsking({ item, answer });
      setShowing(true);
    }
  };

  const confirm =
    open && asking
      ? asking.answer === 'accept'
        ? open.kind === 'trainer'
          ? { ...trainerReview(open.name), confirm: 'Accept', cancel: 'Not now', danger: false }
          : open.kind === 'programs'
            ? { ...programsReview(open.name), confirm: 'Accept', cancel: 'Not now', danger: false }
            : null
        : open.kind === 'programs'
          ? { ...programsDecline(open.name), cancel: 'Keep it', danger: true }
          : open.kind === 'trainer'
          ? { ...revokeConfirm('decline', open.name), cancel: 'Keep it', danger: true }
          : {
              title: 'Decline this challenge?',
              message: 'The invite goes away. You can still be invited to another one.',
              confirm: 'Decline',
              cancel: 'Keep it',
              danger: true,
            }
      : null;
  const review = asking?.answer === 'accept' && open?.kind === 'challenge' ? open : null;
  const close = () => setShowing(false);

  return (
    <>
      {(items.length > 0 || incomplete) && (
        <Card tone="brand">
          <Stack gap="md">
            <AppText variant="heading">Waiting for you</AppText>
            {incomplete && (
              <AppText variant="caption" tone="muted">
                Couldn’t check everything, so something may be missing. Pull down to try again.
              </AppText>
            )}
            {items.map((item, index) => (
              <Stack
                key={item.key}
                gap="sm"
                style={
                  index > 0
                    ? { borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: theme.spacing.md }
                    : undefined
                }
              >
                <Stack direction="row" align="center">
                  <Avatar name={item.name} uri={item.avatar} size={theme.sizes.touchTarget} />
                  <Stack style={{ flex: 1 }} gap="xxs">
                    <AppText variant="label">{item.name}</AppText>
                    <AppText variant="caption" tone="muted">
                      {item.line}
                    </AppText>
                  </Stack>
                </Stack>
                <Stack direction="row" gap="sm">
                  <Stack style={{ flex: 1 }}>
                    <AppButton
                      title="Decline"
                      variant="surface"
                      accessibilityLabel={`Decline ${item.name}: ${item.line}`}
                      disabled={busy !== null}
                      onPress={() => press(item, 'decline')}
                    />
                  </Stack>
                  <Stack style={{ flex: 1 }}>
                    <AppButton
                      title="Accept"
                      accessibilityLabel={`Accept ${item.name}: ${item.line}`}
                      busy={busy === item.key}
                      disabled={busy !== null}
                      onPress={() => press(item, 'accept')}
                    />
                  </Stack>
                </Stack>
              </Stack>
            ))}
          </Stack>
        </Card>
      )}
      {problem && <Notice title="Waiting for you" message={problem} />}
      {joined && <Notice title="Challenge joined" message={joinedChallenge} />}
      <Sheet visible={show && confirm !== null} title="Waiting for you" onClose={close}>
        {confirm && open && asking && (
          <ConfirmationCard
            title={confirm.title}
            message={confirm.message}
            confirmLabel={confirm.confirm}
            cancelLabel={confirm.cancel}
            danger={confirm.danger}
            onConfirm={() => {
              if (show) void send(open, asking.answer);
            }}
            onCancel={close}
          />
        )}
      </Sheet>
      {/* The Trial's own invite card: what is read before joining is the same in both places. */}
      <Sheet visible={review !== null && (show || declineSheet)} title="Challenge invite" onClose={close}>
        {review && (
          <InviteCard
            key={review.key}
            challenge={review.challenge}
            closing={!show}
            onDeclineSheet={setDeclineSheet}
            controls={{
              busyKey: busy,
              problem: null,
              onAccept: () => void send(review, 'accept'),
              onDecline: () => void send(review, 'decline'),
              onLeave: nothing,
              onCancel: nothing,
              onRematch: nothing,
            }}
          />
        )}
      </Sheet>
    </>
  );
}
