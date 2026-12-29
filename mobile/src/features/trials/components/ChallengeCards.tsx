import { useEffect, useState } from 'react';
import { Share } from 'react-native';
import { AppButton, AppText, Badge, Card, ConfirmationCard, ProgressBar, Sheet, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { InlineRetry } from './InlineRetry';
import { catchUpLine, resultText, weekDates } from '../data/team-week-lines';
import type { TrialGate } from '../data/trial-state';
import { useTrialResource } from '../data/useTrialResource';
import {
  METRIC_LABEL,
  daysLeftText,
  rematchInvitees,
  resultHeadline,
  scoreText,
  scoreboardSpec,
  teamNote,
  teamTwoNote,
  TEAM_TOTAL_VISIBILITY_NOTE,
  teamProgressText,
  teamTargetText,
  teamSpoken,
  type TeamWeek,
  windowText,
  type ChallengeRow,
  type ChallengeSummary,
} from '../data/friend-challenges';

type Controls = {
  busyKey: string | null;
  problem: { key: string; text: string } | null;
  onAccept: (id: string) => void;
  onDecline: (id: string) => void;
  onLeave: (id: string) => void;
  onCancel: (id: string) => void;
  onRematch: (metric: ChallengeSummary['metric'], inviteeIds: string[]) => void;
};

function Problem({ controls, id }: { controls: Controls; id: string }) {
  return controls.problem?.key === id ? (
    <AppText variant="finePrint" tone="danger" accessibilityRole="alert">
      {controls.problem.text}
    </AppText>
  ) : null;
}

/** The confirm sheet every challenge action that can't be taken back (or sends invites) goes through. */
function ConfirmSheet({
  visible,
  sheetTitle,
  title,
  message,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
  onDismiss,
}: {
  visible: boolean;
  sheetTitle: string;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  onDismiss?: () => void;
}) {
  return (
    <Sheet visible={visible} title={sheetTitle} onClose={onClose} onDismiss={onDismiss}>
      <ConfirmationCard
        title={title}
        message={message}
        confirmLabel={confirmLabel}
        cancelLabel="Keep it"
        danger={danger}
        busy={busy}
        onConfirm={() => {
          onClose();
          onConfirm();
        }}
        onCancel={onClose}
      />
    </Sheet>
  );
}

function Header({ challenge, note }: { challenge: ChallengeSummary; note: string }) {
  return (
    <Stack gap="xxs">
      <Stack direction="row" justify="space-between" align="center">
        <AppText variant="label">{METRIC_LABEL[challenge.metric]}</AppText>
        <Badge label={note} tone={challenge.finished ? 'neutral' : 'brand'} />
      </Stack>
      <AppText variant="caption" tone="muted">
        {windowText(challenge.startsOn, challenge.endsOn)} · started by {challenge.isCreator ? 'you' : challenge.creatorName}
      </AppText>
    </Stack>
  );
}

/** An invite: who asked, what it measures, and Accept or Decline. */
export function InviteCard({
  challenge,
  controls,
  closing = false,
  onDeclineSheet,
}: {
  challenge: ChallengeSummary;
  controls: Controls;
  /** For a card shown in a sheet: the invite has gone, so its decline sheet closes first. */
  closing?: boolean;
  /** Told when the decline sheet opens, and again once it has gone, so that sheet closes after it. */
  onDeclineSheet?: (open: boolean) => void;
}) {
  const busy = controls.busyKey === challenge.id;
  const [declining, setDeclining] = useState(false);
  if (closing && declining) setDeclining(false);
  useEffect(() => {
    if (declining) onDeclineSheet?.(true);
  }, [declining, onDeclineSheet]);
  return (
    <Card>
      <Stack gap="md">
        <Header challenge={challenge} note="Invite" />
        <AppText variant="caption">
          {challenge.mode === 'team' && challenge.target !== null
            ? `${challenge.creatorName} asked you to a team week: ${teamTargetText(challenge.metric, challenge.target)} between you in 7 days, counted from finished workouts.`
            : `${challenge.creatorName} asked you to a 7-day challenge: ${METRIC_LABEL[challenge.metric].toLowerCase()}, counted from finished workouts.`}
        </AppText>
        {challenge.mode === 'team' && <AppText variant="caption" tone="muted">{TEAM_TOTAL_VISIBILITY_NOTE}</AppText>}
        <Stack direction="row" gap="sm">
          <Stack style={{ flex: 1 }}>
            <AppButton title="Accept" busy={busy} disabled={controls.busyKey !== null} onPress={() => controls.onAccept(challenge.id)} />
          </Stack>
          <Stack style={{ flex: 1 }}>
            <AppButton title="Decline" variant="surface" disabled={controls.busyKey !== null} onPress={() => setDeclining(true)} />
          </Stack>
        </Stack>
        <Problem controls={controls} id={challenge.id} />
        <ConfirmSheet
          visible={declining}
          sheetTitle="Decline challenge"
          title="Decline this challenge?"
          message="The invite goes away. You can still be invited to another one."
          confirmLabel="Decline"
          danger
          busy={busy}
          onConfirm={() => controls.onDecline(challenge.id)}
          onClose={() => setDeclining(false)}
          onDismiss={() => onDeclineSheet?.(false)}
        />
      </Stack>
    </Card>
  );
}

function Rows({ rows, metric }: { rows: readonly ChallengeRow[]; metric: ChallengeSummary['metric'] }) {
  const { theme } = useTheme();
  return (
    <Stack gap="xs">
      {rows.map((row) => (
        <Stack
          key={row.userId}
          direction="row"
          align="center"
          accessible
          accessibilityLabel={`${row.rank ? `${row.rank}. ` : ''}${row.isMe ? 'You' : row.name}, ${scoreText(metric, row.score)}`}
          style={{ minHeight: theme.sizes.touchTarget }}
        >
          <AppText variant="label" tone="muted" style={{ width: theme.spacing.xl }}>
            {row.rank ?? '–'}
          </AppText>
          <AppText variant="label" style={{ flex: 1 }}>
            {row.isMe ? 'You' : row.name}
          </AppText>
          <AppText variant="caption" tone={row.score === null ? 'muted' : undefined}>
            {scoreText(metric, row.score)}
          </AppText>
        </Stack>
      ))}
    </Stack>
  );
}

/** A challenge you are in: its scoreboard while it runs, and the result with a Rematch once it is over. */
export function ChallengeCard({
  challenge,
  gate,
  today,
  controls,
}: {
  challenge: ChallengeSummary;
  gate: TrialGate;
  today: string;
  controls: Controls;
}) {
  const { theme } = useTheme();
  const board = useTrialResource(scoreboardSpec(challenge.id), gate);
  const week: TeamWeek | null = board.data && 'total' in board.data ? board.data : null;
  const rows = board.data && 'rows' in board.data ? board.data.rows : [];
  const busy = controls.busyKey === challenge.id;
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [rematching, setRematching] = useState(false);
  return (
    <Card>
      <Stack gap="md">
        <Header
          challenge={challenge}
          note={week ? teamNote(week, challenge.finished) : challenge.finished ? 'Finished' : daysLeftText(challenge.endsOn, today)}
        />
        {challenge.finished && rows.length > 0 && (
          <AppText variant="title">{resultHeadline(rows)}</AppText>
        )}
        {week ? (
          <Stack gap="xs" accessible accessibilityLabel={teamSpoken(challenge.metric, week, challenge.finished)}>
            <AppText variant="title">{teamProgressText(challenge.metric, week.total, week.target)}</AppText>
            <ProgressBar value={week.total / week.target} complete={week.reached} />
            {teamTwoNote(week) && <AppText variant="caption" tone="muted">{teamTwoNote(week)}</AppText>}
          </Stack>
        ) : board.data ? (
          <Rows rows={rows} metric={challenge.metric} />
        ) : board.error ? (
          <InlineRetry failure={board.error} message="Couldn’t load the scoreboard." onRetry={board.refresh} what="the scoreboard" />
        ) : (
          <Skeleton style={{ height: theme.sizes.touchTarget * 2 }} />
        )}
        {/* What is left while it runs; once over, the sentence Share sends. */}
        {week && <AppText>{challenge.finished ? resultText(challenge, week) : catchUpLine(challenge.metric, week)}</AppText>}
        {week && challenge.finished && (
          <AppButton
            title="Share this result"
            variant="surface"
            accessibilityLabel={`Share the team week result for ${weekDates(challenge.startsOn, challenge.endsOn)}`}
            onPress={() => void Share.share({ message: resultText(challenge, week) }).catch(() => undefined)}
          />
        )}
        {challenge.finished ? (
          // A team week has no rows to rematch from, so it ends without the button.
          challenge.mode === 'team' ? null : (
            <AppButton
              title="Rematch"
              variant="surface"
              icon="refresh"
              disabled={controls.busyKey !== null || rematchInvitees(rows).length === 0}
              busy={busy}
              onPress={() => setRematching(true)}
            />
          )
        ) : challenge.isCreator ? (
          // The creator's own challenge is ended, not left: the button keeps Leave's place.
          <AppButton title="Cancel challenge" variant="ghost" disabled={controls.busyKey !== null} busy={busy} onPress={() => setConfirming(true)} />
        ) : (
          <AppButton title="Leave challenge" variant="ghost" disabled={controls.busyKey !== null} busy={busy} onPress={() => setLeaving(true)} />
        )}
        <Problem controls={controls} id={challenge.id} />
        <Sheet visible={confirming} title="Cancel challenge" onClose={() => setConfirming(false)}>
          <ConfirmationCard
            title="Cancel this challenge?"
            message="It ends now and disappears for everyone in it. This can’t be undone."
            confirmLabel="Cancel challenge"
            cancelLabel="Keep it"
            danger
            busy={busy}
            onConfirm={() => {
              setConfirming(false);
              controls.onCancel(challenge.id);
            }}
            onCancel={() => setConfirming(false)}
          />
        </Sheet>
        <ConfirmSheet
          visible={leaving}
          sheetTitle="Leave challenge"
          title="Leave this challenge?"
          message="Your score stops counting."
          confirmLabel="Leave challenge"
          danger
          busy={busy}
          onConfirm={() => controls.onLeave(challenge.id)}
          onClose={() => setLeaving(false)}
        />
        <ConfirmSheet
          visible={rematching}
          sheetTitle="Rematch"
          title="Start a rematch with the same friends?"
          message="They’ll get an invite."
          confirmLabel="Start rematch"
          busy={busy}
          onConfirm={() => controls.onRematch(challenge.metric, rematchInvitees(rows))}
          onClose={() => setRematching(false)}
        />
      </Stack>
    </Card>
  );
}

export type { Controls as ChallengeControls };
