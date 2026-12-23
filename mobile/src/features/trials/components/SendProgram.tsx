import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Stack, SwitchRow } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { SavedProgram } from '../../workouts/data/models';
import { CHECK_NOTE, sendCheck } from '../data/before-you-send';
import { SEND_MAX_PEOPLE, locksPerson, type SendResult } from '../data/send-several';
import { NOT_SENT, assignable, reviewLines, sessionLines } from '../data/trainer-assign';
import type { TrainerRelationshipRow } from '../data/trainer-models';
import { personName } from '../data/trainer-view';

export const SEVERAL_NOTE =
  'Each person gets exactly what a single send gives, and is not told who else got it. One at a time, in the order shown. A person who refuses never stops the others. A send that gets no answer is not repeated: check with them before sending it again.';
export const SENT_OFF_LINE = 'A program you sent is in their account, switched off. Their current program keeps running until they choose to start it.';
export const NOBODY_TO_SEND_LINE = 'You are not training anyone yet, so there is nobody to send it to.';

/** The first step: your own programs, each with why it cannot be sent when it cannot. */
export function PickProgram({ programs, onPick, openPrograms }: { programs: readonly SavedProgram[]; onPick: (id: string) => void; openPrograms: () => void }) {
  return (
    <>
      <Card>
        <AppText variant="heading">Pick a program</AppText>
        <AppText tone="muted">One of your own programs. You read what will change or drop before anything goes.</AppText>
      </Card>
      {programs.length === 0 ? (
        <>
          <AppText tone="muted">You have no programs yet. Create one in Programs, then come back.</AppText>
          <AppButton title="Open Programs" variant="surface" onPress={openPrograms} />
        </>
      ) : null}
      {programs.map((program) => {
        const check = assignable(program);
        return (
          <Card key={program.id}>
            <AppText variant="heading">{program.name}</AppText>
            <AppText variant="caption" tone="muted">
              {plural(program.sessions.length, 'session', 'sessions')}
              {check.ok ? '' : ` · ${check.reason}`}
            </AppText>
            <AppButton title={`Choose ${program.name}`} variant="surface" onPress={() => onPick(program.id!)} />
          </Card>
        );
      })}
    </>
  );
}

/**
 * The second step: what will change or drop, what is sent, and who gets it. It only draws; the ticks, the results and
 * the send itself are the screen's, so leaving this and coming back sends nothing twice and forgets nothing.
 */
export function ReviewAndSend({
  program,
  trainees,
  ticked,
  results,
  sending,
  canSend,
  onTick,
  onSend,
  onBack,
}: {
  program: SavedProgram;
  trainees: readonly TrainerRelationshipRow[];
  ticked: readonly string[];
  results: Readonly<Record<string, SendResult>>;
  sending: boolean;
  canSend: boolean;
  onTick: (traineeId: string, on: boolean) => void;
  onSend: (recipients: readonly TrainerRelationshipRow[]) => void;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const ready = assignable(program);
  const check = sendCheck(program);
  const body = ready.ok ? ready.body : null;
  const pick = trainees.filter((row) => ticked.includes(row.traineeId!) && !locksPerson(results[row.traineeId!]));
  const failed = trainees.filter((row) => results[row.traineeId!]?.outcome === 'refused');
  const tooMany = pick.length > SEND_MAX_PEOPLE;
  const anySent = Object.values(results).some((result) => result.outcome === 'sent');
  const changes = [plural(check.sessions, 'session', 'sessions'), ...check.lines];
  return (
    <>
      <Card>
        <Stack gap="xs" accessible accessibilityLabel={`${program.name}. ${changes.join('. ')}`}>
          <AppText variant="heading">{program.name}</AppText>
          <AppText variant="caption" tone="muted">
            {changes[0]}
          </AppText>
          {check.lines.map((line) => (
            <AppText key={line}>{line}</AppText>
          ))}
        </Stack>
      </Card>
      {!body ? (
        <AppText tone="muted">{ready.ok ? '' : ready.reason}</AppText>
      ) : (
        <>
          <Card>
            <AppText variant="eyebrow" tone="muted">
              What is sent
            </AppText>
            {reviewLines(body, 'each person').map((line) => (
              <AppText key={line}>{line}</AppText>
            ))}
            {sessionLines(body).map((session, index) => (
              <Stack key={`${index}:${session.name}`} gap="xxs" style={{ paddingVertical: theme.spacing.xs }}>
                <AppText variant="label">{session.name}</AppText>
                <AppText variant="caption" tone="muted" numberOfLines={3}>
                  {session.exercises}
                </AppText>
              </Stack>
            ))}
          </Card>
          <AppText variant="caption" tone="muted">
            {NOT_SENT}
          </AppText>
          <Card>
            <AppText variant="heading">Who to send it to</AppText>
            {trainees.length === 0 ? <AppText tone="muted">{NOBODY_TO_SEND_LINE}</AppText> : null}
            {trainees.map((row) => {
              const id = row.traineeId!;
              const name = personName(row.otherUser);
              const result = results[id];
              return (
                <Stack key={row.id} gap="xxs" style={{ paddingVertical: theme.spacing.xs }}>
                  <SwitchRow label={name} value={ticked.includes(id)} disabled={sending || locksPerson(result)} onValueChange={(on) => onTick(id, on)} />
                  {result ? (
                    <Stack accessible accessibilityLabel={`${name}. ${result.text}`}>
                      <AppText variant="caption" tone={result.outcome === 'sent' ? undefined : 'muted'} accessibilityRole={result.outcome === 'no-answer' ? 'alert' : undefined}>
                        {result.text}
                      </AppText>
                    </Stack>
                  ) : null}
                </Stack>
              );
            })}
          </Card>
          {tooMany ? <AppText tone="muted">{`Tick up to ${SEND_MAX_PEOPLE} people at a time.`}</AppText> : null}
          {trainees.length > 0 ? (
            <AppButton
              title={pick.length === 0 ? 'Send' : `Send to ${plural(pick.length, 'person', 'people')}`}
              busy={sending}
              disabled={!canSend || pick.length === 0 || tooMany}
              onPress={() => onSend(pick)}
            />
          ) : null}
          {failed.length > 0 ? (
            <AppButton title={`Retry ${failed.length} that failed`} variant="surface" disabled={!canSend || sending} onPress={() => onSend(failed)} />
          ) : null}
          {anySent ? <AppText variant="caption">{SENT_OFF_LINE}</AppText> : null}
          <AppText variant="caption" tone="muted">
            {SEVERAL_NOTE}
          </AppText>
        </>
      )}
      <AppButton title="Back" accessibilityLabel="Back to your programs" variant="surface" onPress={onBack} />
      <AppText variant="caption" tone="muted">
        {CHECK_NOTE}
      </AppText>
    </>
  );
}
