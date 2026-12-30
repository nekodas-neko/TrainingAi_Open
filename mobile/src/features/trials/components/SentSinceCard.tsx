import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { AppText, Card, Skeleton, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { SavedProgram } from '../../workouts/data/models';
import { NOTHING_KEPT_NOTE, SENT_LOCAL_NOTE, SENT_RECORD_NOTE, changeLine, compareBodies, type SentEntry } from '../data/sent-record';
import { assignBodyFor } from '../../programs/send/assign-program';
import { assignedDay } from '../data/trainer-view';
import { InlineRetry } from './InlineRetry';
import type { TraineeAnswer } from './TraineeReader';

/**
 * What changed since you sent it (#4876): each kept send, what differs in your version now, and whether it is still
 * listed in their account. It says what you sent, never what they have now.
 */
export function SentSinceCard({
  name,
  entries,
  programs,
  theirs,
  timezone,
  onRetryPrograms,
  programsFailure,
}: {
  name: string;
  entries: readonly SentEntry[];
  /** Your own programs as read now; undefined while they have not been read. */
  programs: readonly SavedProgram[] | undefined;
  theirs: TraineeAnswer | null;
  timezone: string | undefined;
  /** Given when your programs could not be read: the card says so and reads them again. */
  onRetryPrograms: (() => void) | null;
  programsFailure: unknown;
}) {
  const { theme } = useTheme();
  const listing = theirs?.programs ?? null;
  return (
    <Card>
      <Stack gap="xs">
        <AppText variant="label">Changed since you sent it</AppText>
        {onRetryPrograms ? (
          <InlineRetry failure={programsFailure} message="Your programs could not be loaded, so nothing can be compared yet." onRetry={onRetryPrograms} what="your programs" />
        ) : null}
        {entries.length === 0 ? (
          <AppText variant="caption" tone="muted">
            {NOTHING_KEPT_NOTE}
          </AppText>
        ) : null}
        {entries.map((entry, index) => {
          const sentName = entry.body.program.name;
          const current = programs?.find((program) => program.id === entry.programId) ?? null;
          const change = !programs
            ? null
            : current
              ? changeLine(compareBodies(entry.body, assignBodyFor(current)))
              : 'That program is not in your programs any more, so there is nothing to compare.';
          const listed = listing?.find((program) => program.name === sentName);
          const still = !listing ? null : listed ? `Still listed in ${name}’s account, switched ${listed.isActive ? 'on' : 'off'}.` : `No longer listed in ${name}’s account.`;
          const lines = [`You sent ${name} ${sentName} on ${formatDateDisplay(assignedDay(entry.at, timezone), 'short')}.`, ...(change ? [change] : []), ...(still ? [still] : [])];
          return (
            <Stack key={`${entry.at}:${index}`} gap="xxs" accessible accessibilityLabel={lines.join(' ')} style={{ paddingVertical: theme.spacing.xs }}>
              {lines.map((line) => (
                <AppText key={line} variant={line === lines[0] ? 'label' : 'caption'} tone={line === lines[0] ? undefined : 'muted'}>
                  {line}
                </AppText>
              ))}
            </Stack>
          );
        })}
        {entries.length > 0 && theirs?.read === 'reading' ? <Skeleton style={{ height: theme.sizes.touchTarget }} /> : null}
        <AppText variant="caption" tone="muted">
          {SENT_RECORD_NOTE}
        </AppText>
        <AppText variant="caption" tone="muted">
          {SENT_LOCAL_NOTE}
        </AppText>
      </Stack>
    </Card>
  );
}
