import type { AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { plural } from '@trainingai/shared/format/plural';
import { AppButton, AppText, Card, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import type { SavedProgram } from '../../workouts/data/models';
import { NOT_SENT, assignable, reviewLines, sessionLines } from './assign-program';
import { sendCheck } from './send-check';

// The steps of sending one of your own programs, drawn the same whoever it goes to.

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

/** The head of the review: the program, and what the send will change or drop. */
export function ProgramChanges({ program }: { program: SavedProgram }) {
  const check = sendCheck(program);
  const changes = [plural(check.sessions, 'session', 'sessions'), ...check.lines];
  return (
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
  );
}

/** Exactly what is in the body, and what is not. `into` names whose account the progression sets are copied into. */
export function WhatIsSent({ body, into }: { body: AssignProgramBody; into: string }) {
  const { theme } = useTheme();
  return (
    <>
      <Card>
        <AppText variant="eyebrow" tone="muted">
          What is sent
        </AppText>
        {reviewLines(body, into).map((line) => (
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
    </>
  );
}
