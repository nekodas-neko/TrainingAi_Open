import { z } from 'zod';
import { keptWhileOn } from './kept-while-on.ts';

/**
 * What `/api/trainer/**` sends (#2300). The trainer role is a relationship between two accounts; the
 * phone shows what these views carry and keeps nothing else about the other person.
 */
const counterparty = z.object({
  id: z.string().nullable(),
  displayName: z.string().nullable(),
  name: z.string().nullable(),
  avatar: z.string().nullable(),
});

export const trainerRelationshipSchema = z.object({
  id: z.uuid(),
  trainerId: z.string(),
  traineeId: z.string().nullable(),
  status: z.enum(['pending', 'accepted', 'revoked']),
  createdAt: z.string(),
  updatedAt: z.string(),
  otherUser: counterparty,
});
export type TrainerRelationshipRow = z.infer<typeof trainerRelationshipSchema>;

export const relationshipsSpec = {
  path: '/api/trainer/relationships',
  ttl: 60_000,
  // Waiting for you and Who sees what read this with Training others off; only that Trial keeps a copy.
  keep: keptWhileOn('people-training'),
  schema: z.object({
    asTrainer: z.array(trainerRelationshipSchema),
    asTrainee: z.array(trainerRelationshipSchema),
  }),
};

export const receivedAssignmentSchema = z.object({
  assignmentId: z.string(),
  programId: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  assignedAt: z.string(),
  trainer: counterparty,
});
export type ReceivedAssignment = z.infer<typeof receivedAssignmentSchema>;

export const assignedToMeSpec = {
  path: '/api/trainer/assigned-to-me',
  ttl: 60_000,
  schema: z.object({ assignments: z.array(receivedAssignmentSchema) }),
};

/** What an assign answers; the program in the body is the trainee's data and is not read. */
export const assignedAnswerSchema = z.object({ ok: z.literal(true), assignmentId: z.string() }).passthrough();
