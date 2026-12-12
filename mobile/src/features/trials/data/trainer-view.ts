import type { ReceivedAssignment, TrainerRelationshipRow } from './trainer-models.ts';

type Relationships = { asTrainer: TrainerRelationshipRow[]; asTrainee: TrainerRelationshipRow[] };
type Person = TrainerRelationshipRow['otherUser'];

/** A person's name as the screens show it. For a pending request you sent, it is what you typed. */
export const personName = (person: Person) => person.displayName ?? person.name ?? 'Someone';

export type PeopleGroups = {
  /** Requests waiting on you: someone asks to be your trainer. */
  incoming: TrainerRelationshipRow[];
  /** Requests you sent that nobody has answered. */
  sent: TrainerRelationshipRow[];
  /** People you train. */
  trainees: TrainerRelationshipRow[];
  /** People who train you. */
  trainers: TrainerRelationshipRow[];
};

/**
 * The four lists the People section shows. A revoked row is gone from the lists, and a row that does
 * not name the signed-in account on its own side is ignored: it is never shown as yours.
 */
export function peopleGroups(data: Relationships | null, userId: string | null): PeopleGroups {
  const mine = (rows: TrainerRelationshipRow[], side: 'trainerId' | 'traineeId') =>
    rows.filter((row) => row.status !== 'revoked' && !!userId && row[side] === userId);
  const asTrainer = mine(data?.asTrainer ?? [], 'trainerId');
  const asTrainee = mine(data?.asTrainee ?? [], 'traineeId');
  return {
    incoming: asTrainee.filter((row) => row.status === 'pending'),
    sent: asTrainer.filter((row) => row.status === 'pending'),
    trainees: asTrainer.filter((row) => row.status === 'accepted'),
    trainers: asTrainee.filter((row) => row.status === 'accepted'),
  };
}

export const noPeople = (groups: PeopleGroups) =>
  groups.incoming.length + groups.sent.length + groups.trainees.length + groups.trainers.length === 0;

export type RevokeKind = 'cancel' | 'decline' | 'stop-training' | 'stop-being-trained';

/** Which words a revoke carries, by whose row it is and where it stands. */
export function revokeKind(row: TrainerRelationshipRow, userId: string): RevokeKind {
  if (row.status === 'pending') return row.trainerId === userId ? 'cancel' : 'decline';
  return row.trainerId === userId ? 'stop-training' : 'stop-being-trained';
}

/** The confirm shown before any revoke: what it ends, and what it leaves. */
export function revokeConfirm(kind: RevokeKind, name: string) {
  switch (kind) {
    case 'cancel':
      return {
        title: 'Cancel this request?',
        message: `${name} will not be asked any more. You can ask again later.`,
        confirm: 'Cancel request',
      };
    case 'decline':
      return {
        title: `Decline ${name}?`,
        message: `${name} will not be your trainer. They can ask again later.`,
        confirm: 'Decline',
      };
    case 'stop-training':
      return {
        title: `Stop training ${name}?`,
        message: `You will no longer be able to send ${name} programs. Programs you already sent stay in their account.`,
        confirm: 'Stop training',
      };
    case 'stop-being-trained':
    default:
      return {
        title: `End ${name} as your trainer?`,
        message: `${name} will no longer be able to send you programs. Programs already sent stay yours.`,
        confirm: 'End',
      };
  }
}

/** The line under a received program: who sent it. */
export const receivedFrom = (assignment: ReceivedAssignment) => personName(assignment.trainer);
