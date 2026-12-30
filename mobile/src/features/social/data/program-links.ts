import { z } from 'zod';
import { PROGRAM_LINKS_QUERY } from '@trainingai/shared/validation/trainer';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';

/**
 * Sending a program to a friend (#4877). The routes are the trainer ones with `?include=programs`; an
 * older server answers them without `programLinks` / `fromFriends`, and then none of this is shown.
 * These are their own views, so the Trial that reads the trainer ones keeps and forgets them alone.
 */
export const INCLUDE_PROGRAMS = Object.fromEntries(new URLSearchParams(PROGRAM_LINKS_QUERY)) as Record<string, string>;

const counterparty = z.object({
  id: z.string().nullable(),
  displayName: z.string().nullable(),
  name: z.string().nullable(),
  avatar: z.string().nullable(),
});

export const programLinkSchema = z.object({
  id: z.uuid(),
  kind: z.literal('programs'),
  senderId: z.string(),
  receiverId: z.string(),
  status: z.enum(['pending', 'accepted', 'revoked']),
  createdAt: z.string(),
  updatedAt: z.string(),
  otherUser: counterparty,
});
export type ProgramLink = z.infer<typeof programLinkSchema>;

// Only what says who may send to whom: no name or picture of a trainer or trainee is kept by these views,
// which the Trial's switch-off does not reach.
const trainerStanding = z.object({ id: z.string(), trainerId: z.string(), traineeId: z.string().nullable(), status: z.string() });

export const programLinksSpec = {
  path: '/api/trainer/relationships',
  query: INCLUDE_PROGRAMS,
  ttl: 60_000,
  schema: z.object({
    // A trainer may send too, through the link they already have.
    asTrainer: z.array(trainerStanding).default([]),
    asTrainee: z.array(trainerStanding).default([]),
    programLinks: z.object({ sending: z.array(programLinkSchema), receiving: z.array(programLinkSchema) }).optional(),
  }),
};
export type ProgramLinksData = z.infer<typeof programLinksSpec.schema>;

export const friendProgramSchema = z.object({
  assignmentId: z.string(),
  programId: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  assignedAt: z.string(),
  sender: counterparty,
});
export type FriendProgram = z.infer<typeof friendProgramSchema>;

export const friendProgramsSpec = {
  path: '/api/trainer/assigned-to-me',
  query: INCLUDE_PROGRAMS,
  ttl: 60_000,
  schema: z.object({
    assignments: z.array(z.object({ programId: z.string() })).default([]),
    fromFriends: z.array(friendProgramSchema).optional(),
  }),
};

/** Every program in this account that someone else built: a trainer's or a friend's. None is yours to send on. */
export const receivedProgramIds = (data: z.infer<typeof friendProgramsSpec.schema>, resolve: (id: string) => string = (id) => id) =>
  [...data.assignments, ...(data.fromFriends ?? [])].flatMap((row) => [row.programId, resolve(row.programId)]);

/** `none`: not asked (or it ended). `trainer`: already allowed by a link that is not this one. */
export type SendStanding =
  | { state: 'none' | 'asked' }
  | { state: 'trainer'; relationship: { id: string; traineeId: string } }
  | { state: 'accepted'; link: ProgramLink };

/** Where you stand with sending this friend a program, or null when the server has no such thing. */
export function sendStanding(data: ProgramLinksData | null, me: string | null, friendId: string): SendStanding | null {
  if (!data?.programLinks || !me) return null;
  const training = data.asTrainer.find((row) => row.trainerId === me && row.traineeId === friendId && row.status === 'accepted');
  if (training) return { state: 'trainer', relationship: { id: training.id, traineeId: friendId } };
  const link = data.programLinks.sending.find((row) => row.senderId === me && row.receiverId === friendId && row.status !== 'revoked');
  if (!link) return { state: 'none' };
  return link.status === 'accepted' ? { state: 'accepted', link } : { state: 'asked' };
}

/** The link that lets this friend send to you, while stopping it would stop their sends. */
export function stoppableFrom(data: ProgramLinksData | null, me: string | null, friendId: string): ProgramLink | null {
  if (!data?.programLinks || !me) return null;
  if (data.asTrainee.some((row) => row.traineeId === me && row.trainerId === friendId && row.status === 'accepted')) return null;
  return data.programLinks.receiving.find((row) => row.receiverId === me && row.senderId === friendId && row.status === 'accepted') ?? null;
}

/** The requests to send you programs that wait on your answer. */
export const waitingProgramLinks = (data: ProgramLinksData | null, me: string | null) =>
  (data?.programLinks?.receiving ?? []).filter((row) => row.receiverId === me && row.status === 'pending');

/**
 * A friendship that ended on this phone: the request and permission rows go from the saved views, and a
 * received program keeps its row but no longer names who sent it. Offline too, so it reads the saved copies.
 */
export async function forgetFriendPrograms(resources: WorkoutResources, friendId: string) {
  await Promise.all([resources.load(programLinksSpec, false, true), resources.load(friendProgramsSpec, false, true)]);
  const links = resources.state(programLinksSpec).data;
  const received = resources.state(friendProgramsSpec).data;
  if (links?.programLinks) {
    const others = (rows: ProgramLink[]) => rows.filter((row) => row.senderId !== friendId && row.receiverId !== friendId);
    await resources.replace(programLinksSpec, {
      ...links,
      programLinks: { sending: others(links.programLinks.sending), receiving: others(links.programLinks.receiving) },
    });
  }
  if (received?.fromFriends) {
    await resources.replace(friendProgramsSpec, {
      ...received,
      fromFriends: received.fromFriends.map((row) =>
        row.sender.id === friendId ? { ...row, sender: { id: null, displayName: null, name: null, avatar: null } } : row,
      ),
    });
  }
}

