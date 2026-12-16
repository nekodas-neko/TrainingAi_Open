import { z } from 'zod';
import { plural } from '@trainingai/shared/format/plural';
import { sentWhen } from './programme-follow.ts';
import { assignedDay, personName } from './trainer-view.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * Programs I have sent (#4829): for a trainer, one block per trainee listing each program sent, when, whether it
 * is switched on, and how long since the last one. It reads only the two trainer routes the Training others
 * Trial already uses: the relationships list and, per trainee, the programs this trainer assigned
 * (`GET /api/trainer/trainees/[traineeId]/programs`, summaries only). Nothing about the trainee's training is
 * read, and nothing is sent. The per-trainee answer is held in memory only.
 */
export const sentProgramsSchema = z.object({
  programs: z.array(
    z.object({
      assignmentId: z.string(),
      programId: z.string(),
      name: z.string(),
      isActive: z.boolean(),
      sessionCount: z.number().finite().nonnegative().optional(),
      assignedAt: z.string(),
    }),
  ),
});
export type SentProgram = z.infer<typeof sentProgramsSchema>['programs'][number];

export const sentProgramsSpec = (traineeId: string) => ({
  path: `/api/trainer/trainees/${z.uuid().parse(traineeId)}/programs`,
  ttl: 60_000,
  cache: () => false,
  schema: sentProgramsSchema,
});

/** The trainees whose id is a usable one: a row without it has no programs to ask for. */
export const askableTrainees = (rows: readonly TrainerRelationshipRow[]) =>
  rows.filter((row) => z.uuid().safeParse(row.traineeId).success);

export type SentBlock = {
  /** The trainee's name as the trainer's own list shows it. */
  name: string;
  /** One line per program, newest first: "Strength 4-day, 12 sessions, sent 41 days ago, on." */
  lines: string[];
  /** "Last sent 9 days ago", or that nothing was sent. */
  summary: string;
  spoken: string;
};

const dayOf = (program: SentProgram, timezone: string | undefined) => {
  const at = Date.parse(program.assignedAt);
  return Number.isNaN(at) ? null : assignedDay(program.assignedAt, timezone);
};

/** One trainee's block from the programs read. A program with an unreadable date is listed without a date. */
export function sentBlock(
  trainee: Pick<TrainerRelationshipRow, 'otherUser'>,
  programs: readonly SentProgram[],
  timezone: string | undefined,
  today: string,
): SentBlock {
  const name = personName(trainee.otherUser);
  const sorted = [...programs].sort((a, b) => (Date.parse(b.assignedAt) || 0) - (Date.parse(a.assignedAt) || 0));
  const lines = sorted.map((program) => {
    const day = dayOf(program, timezone);
    const parts = [
      program.name,
      ...(typeof program.sessionCount === 'number' ? [plural(program.sessionCount, 'session', 'sessions')] : []),
      day ? `sent ${sentWhen(day, today)}` : 'sent on a date that could not be read',
    ];
    return `${parts.join(', ')}, ${program.isActive ? 'on' : 'off'}.`;
  });
  const days = sorted.map((program) => dayOf(program, timezone)).filter((day): day is string => day !== null);
  const latest = days.length > 0 ? days.reduce((a, b) => (a > b ? a : b)) : null;
  const summary = sorted.length === 0 ? `Nothing sent to ${name} yet.` : latest ? `Last sent ${sentWhen(latest, today)}.` : 'Last sent date unknown.';
  return { name, lines, summary, spoken: [`${name}.`, summary, ...lines].join(' ') };
}

/** Said under the list when some trainees could not be asked about, so they are not dropped without a word. */
export const unreadableTraineesLine = (count: number) =>
  `${plural(count, 'trainee', 'trainees')} could not be listed because the trainer list had no usable id for them.`;

/** Said when the person trains nobody. */
export const NO_TRAINEES_LINE = 'You are not training anyone yet, so there are no programs sent.';

/** Said under the list: where the figures come from, and that the trainee's training is not read. */
export const SENT_NOTE =
  'Only the programs you sent, from your own trainer list. Nothing about how a trainee trains is read, and nothing here sends anything. "On" and "off" are whether the program is switched on in their account.';
