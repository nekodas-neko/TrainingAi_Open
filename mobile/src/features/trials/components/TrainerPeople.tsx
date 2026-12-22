import { useState } from 'react';
import { AppButton, AppText, Avatar, Card, ConfirmationCard, IconButton, Notice, Sheet, Stack, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useWorkoutAction } from '../../workouts/data/useWorkoutAction';
import { withRefusalText, type TrainerActions } from '../data/trainer-actions';
import type { TrainerRelationshipRow } from '../data/trainer-models';
import { REQUEST_BUTTON, REQUEST_FIELD_HINT, noPeople, personName, revokeConfirm, revokeKind, type PeopleGroups } from '../data/trainer-view';
import { FRIEND_REQUEST_ANSWER } from '@trainingai/shared/friend-request-answer';

/** People: ask someone to be your trainee, answer requests to you, and end any of it, from either side. */
export function TrainerPeople({
  groups,
  userId,
  actions,
  onBuild,
}: {
  groups: PeopleGroups;
  userId: string;
  actions: TrainerActions | null;
  onBuild: (row: TrainerRelationshipRow) => void;
}) {
  const { theme } = useTheme();
  const action = useWorkoutAction();
  const [typed, setTyped] = useState('');
  const [ending, setEnding] = useState<TrainerRelationshipRow | null>(null);
  const send = () => {
    if (!actions || !typed.trim()) return;
    let answer: string | null = null;
    void action
      .run(async () => {
        answer = await withRefusalText('request', () => actions.request(typed));
        setTyped('');
      }, () => answer ?? FRIEND_REQUEST_ANSWER);
  };
  const accept = (row: TrainerRelationshipRow) =>
    void action.run(() => withRefusalText('accept', () => actions!.respond('accept', row)), 'Accepted.');
  const end = () => {
    const row = ending;
    if (!row || !actions) return;
    const decline = revokeKind(row, userId) === 'decline';
    void action
      .run(
        () => withRefusalText(decline ? 'decline' : 'revoke', () => actions.respond(decline ? 'decline' : 'revoke', row)),
        'Done.',
      )
      .then((ok) => {
        if (ok) setEnding(null);
      });
  };
  const person = (row: TrainerRelationshipRow, trailing: React.ReactNode, caption?: string) => (
    <Stack key={row.id} direction="row" align="center">
      <Avatar name={personName(row.otherUser)} uri={row.otherUser.avatar} size={theme.sizes.touchTarget} />
      <Stack style={{ flex: 1 }} gap="xxs">
        <AppText variant="label">{personName(row.otherUser)}</AppText>
        {!!caption && (
          <AppText variant="micro" tone="muted">
            {caption}
          </AppText>
        )}
      </Stack>
      {trailing}
    </Stack>
  );
  const endButton = (row: TrainerRelationshipRow, label: string) => (
    <IconButton icon="close" label={label} disabled={action.busy} onPress={() => setEnding(row)} />
  );
  const confirm = ending ? revokeConfirm(revokeKind(ending, userId), personName(ending.otherUser)) : null;
  return (
    <>
      <Card>
        <AppText variant="heading">People</AppText>
        <AppText tone="muted">
          Ask a friend to be your trainee. They have to accept before you can send them a program, and either of you can end it at any time.
        </AppText>
        <TextField
          label="Email or friend code"
          value={typed}
          onChangeText={setTyped}
          maxLength={320}
          hint={REQUEST_FIELD_HINT}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!action.busy}
        />
        <AppButton title={REQUEST_BUTTON} disabled={!actions || !typed.trim()} busy={action.busy} onPress={send} />
        {action.error && <Notice title="Training others" message={action.error} />}
        {!action.error && action.message && (
          <AppText variant="caption" tone="muted" accessibilityLiveRegion="polite">
            {action.message}
          </AppText>
        )}
      </Card>
      {noPeople(groups) && (
        <AppText tone="muted">No one yet. Requests you send, and requests to you, show here.</AppText>
      )}
      {groups.incoming.length > 0 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Asking to be your trainer
          </AppText>
          {groups.incoming.map((row) =>
            person(
              row,
              <Stack direction="row" gap="sm">
                <IconButton icon="check" label={`Accept ${personName(row.otherUser)}`} disabled={action.busy} onPress={() => accept(row)} />
                <IconButton icon="close" label={`Decline ${personName(row.otherUser)}`} disabled={action.busy} onPress={() => setEnding(row)} />
              </Stack>,
              'Waiting for your answer',
            ),
          )}
        </Card>
      )}
      {groups.sent.length > 0 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Your requests
          </AppText>
          {groups.sent.map((row) => {
            // Until they accept, the server tells the asker nothing about the person beyond what was typed.
            const shown = row.otherUser.displayName ?? 'Someone you asked';
            return person(
              { ...row, otherUser: { ...row.otherUser, displayName: shown } },
              endButton(row, `Cancel request to ${shown}`),
              'Waiting for them to accept',
            );
          })}
        </Card>
      )}
      {groups.trainees.length > 0 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            People you train
          </AppText>
          {groups.trainees.map((row) => (
            <Stack key={row.id} gap="sm">
              {person(row, endButton(row, `Stop training ${personName(row.otherUser)}`))}
              <AppButton
                title={`Build a program for ${personName(row.otherUser)}`}
                variant="surface"
                disabled={action.busy}
                onPress={() => onBuild(row)}
              />
            </Stack>
          ))}
        </Card>
      )}
      {groups.trainers.length > 0 && (
        <Card>
          <AppText variant="eyebrow" tone="muted">
            Your trainers
          </AppText>
          {groups.trainers.map((row) =>
            person(row, endButton(row, `End ${personName(row.otherUser)} as your trainer`)),
          )}
        </Card>
      )}
      <Sheet visible={ending !== null} title="Training others" onClose={() => setEnding(null)}>
        {action.error && <Notice title="Training others" message={action.error} />}
        {confirm && (
          <ConfirmationCard
            title={confirm.title}
            message={confirm.message}
            confirmLabel={confirm.confirm}
            cancelLabel="Keep it"
            danger
            busy={action.busy}
            onConfirm={end}
            onCancel={() => setEnding(null)}
          />
        )}
      </Sheet>
    </>
  );
}
