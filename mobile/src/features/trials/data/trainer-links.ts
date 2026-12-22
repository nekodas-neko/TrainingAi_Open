import { z } from 'zod';
import type { HeldRelationshipState } from '@trainingai/shared/types/trainer';
import type { TrainerRelationshipRow } from './trainer-models.ts';

/**
 * What the phone remembers about each relationship it has seen accepted (#4943), beside the notes and kept sends and
 * never shown: the trainee's account id, which is how the server can say a deleted account ended it, and when it was
 * accepted, which is how a re-accept under the same id is told apart from the one the notes were written in.
 */
export const TRAINER_LINKS_KEY = 'trials.trainer-links.v1';
export type Link = { otherUserId: string; since: string };
export type LinksState = Record<string, Link>;

const linkSchema = z.object({ otherUserId: z.uuid(), since: z.string().refine((text) => !Number.isNaN(Date.parse(text))) });

/** Nothing here was typed by anyone, so what does not parse is dropped and learnt again. */
export function parseLinks(raw: string | null): LinksState {
  const out: LinksState = {};
  try {
    for (const [id, value] of Object.entries(JSON.parse(raw ?? '{}') as object)) {
      const link = linkSchema.safeParse(value);
      if (link.success && z.uuid().safeParse(id).success) out[id] = link.data;
    }
  } catch {
    // damaged: as if empty
  }
  return out;
}

export const isLater = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/**
 * The links with every accepted trainee in a relationships answer taken in. A list only ever adds: where the phone
 * holds something for an id (`holding`), only the server's answer about that id may move its accepted time on, because
 * moving it is what deletes. A link for nothing held and not listed goes.
 */
export function learnLinks(links: LinksState, trainees: readonly TrainerRelationshipRow[], holding: ReadonlySet<string>): LinksState {
  const next: LinksState = {};
  for (const [id, link] of Object.entries(links)) if (holding.has(id)) next[id] = link;
  for (const row of trainees) {
    if (row.status !== 'accepted') continue;
    const link = links[row.id];
    if (link && (holding.has(row.id) || !isLater(row.updatedAt, link.since))) next[row.id] = link;
    else {
      const learnt = linkSchema.safeParse({ otherUserId: row.traineeId, since: row.updatedAt });
      if (learnt.success) next[row.id] = learnt.data;
    }
  }
  return next;
}

const answerSchema = z.object({
  userId: z.string(),
  relationships: z.array(z.object({ id: z.string(), state: z.enum(['active', 'ended']), since: z.string().nullable() })),
});

/** The answer's rows, or a throw: it must be this account's and cover every id asked, or nothing is taken from it. */
export function readHeldAnswer(answer: unknown, userId: string, asked: readonly string[]): HeldRelationshipState[] {
  const parsed = answerSchema.parse(answer);
  const answered = new Set(parsed.relationships.map((row) => row.id));
  if (parsed.userId !== userId || answered.size !== asked.length || !asked.every((id) => answered.has(id))) {
    throw new Error('The answer was not about what was asked.');
  }
  return parsed.relationships;
}
