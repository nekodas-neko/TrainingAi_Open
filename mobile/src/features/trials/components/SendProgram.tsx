import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Stack, SwitchRow } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { SavedProgram } from '../../workouts/data/models';
import { assignable } from '../../programs/send/assign-program';
import { ProgramChanges, WhatIsSent } from '../../programs/send/SendParts';
import { CHECK_NOTE } from '../../programs/send/send-check';
import { SEND_MAX_PEOPLE, locksPerson, type SendResult } from '../data/send-several';
import type { TrainerRelationshipRow } from '../data/trainer-models';
import { personName } from '../data/trainer-view';

export const SEVERAL_NOTE =
  'Each person gets exactly what a single send gives, and is not told who else got it. One at a time, in the order shown. A person who refuses never stops the others. A send that gets no answer is not repeated: check with them before sending it again.';
export const SENT_OFF_LINE = 'A program you sent is in their account, switched off. Their current program keeps running until they choose to start it.';
export const NOBODY_TO_SEND_LINE = 'You are not training anyone yet, so there is nobody to send it to.';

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
  const body = ready.ok ? ready.body : null;
  const pick = trainees.filter((row) => ticked.includes(row.traineeId!) && !locksPerson(results[row.traineeId!]));
  const failed = trainees.filter((row) => results[row.traineeId!]?.outcome === 'refused');
  const tooMany = pick.length > SEND_MAX_PEOPLE;
  const anySent = Object.values(results).some((result) => result.outcome === 'sent');
  return (
    <>
      <ProgramChanges program={program} />
      {!body ? (
        <AppText tone="muted">{ready.ok ? '' : ready.reason}</AppText>
      ) : (
        <>
          <WhatIsSent body={body} into="each person" />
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
