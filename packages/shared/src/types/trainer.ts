// #2300. The trainer role is a relationship between two users (`trainer_relationships`), never a
// flag on `users` and never `isAdmin`.

export type TrainerRelationshipStatus = 'pending' | 'accepted' | 'revoked'

/**
 * #4877. What a link allows, fixed when it is asked for. `programs` gives one right only: the sender
 * may send the receiver a program. It makes nobody a trainer or a trainee.
 */
export type LinkKind = 'trainer' | 'programs'

/**
 * The other party as the viewer may see them. Until a request is accepted, the person who SENT it
 * learns nothing about the target beyond what they typed (RV-195's rule for friend requests, kept
 * here): `id` and every field are null for a pending outgoing request.
 */
export interface TrainerCounterparty {
  id: string | null
  displayName: string | null
  name: string | null
  avatar: string | null
}

export interface TrainerRelationship {
  id: string
  trainerId: string
  /** Null for the trainer on a request the trainee has not accepted: an id is a probe result too. */
  traineeId: string | null
  status: TrainerRelationshipStatus
  createdAt: string
  updatedAt: string
  otherUser: TrainerCounterparty
}

export interface TrainerRelationships {
  /** People the viewer trains, or has asked to. */
  asTrainer: TrainerRelationship[]
  /** People who train the viewer, or have asked to. */
  asTrainee: TrainerRelationship[]
}

/** A program a trainer built for a trainee, as the trainer sees it: a summary, not the trainee's data. */
export interface AssignedProgramSummary {
  assignmentId: string
  programId: string
  name: string
  isActive: boolean
  sessionCount: number
  assignedAt: string
}

/** The same assignment from the trainee's side: who it came from. */
export interface ReceivedProgramAssignment {
  assignmentId: string
  programId: string
  name: string
  isActive: boolean
  assignedAt: string
  trainer: TrainerCounterparty
}

/**
 * The server's word on one relationship id a phone holds notes for (#4943). `ended` is the only
 * answer that lets the phone delete anything; an id that is not the viewer's and cannot be proven
 * ended reads `active`, with no `since`.
 */
export interface HeldRelationshipState {
  id: string
  state: 'active' | 'ended'
  /** When the accepted relationship was accepted: a later value than the phone saw is a new one. */
  since: string | null
}

/**
 * #4877. A programs-only link. The field names differ from `TrainerRelationship`'s on purpose, so a
 * screen or a check written for trainers cannot take one of these by mistake. The other account is a
 * friend the sender picked, so it is not masked while pending.
 */
export interface ProgramLink {
  id: string
  kind: 'programs'
  senderId: string
  receiverId: string
  status: TrainerRelationshipStatus
  createdAt: string
  updatedAt: string
  otherUser: TrainerCounterparty
}

export interface ProgramLinks {
  /** Friends the viewer may send programs to, or has asked to. */
  sending: ProgramLink[]
  /** Friends who may send the viewer programs, or have asked to. */
  receiving: ProgramLink[]
}

/** A program a friend sent through a programs-only link, as the receiver sees it. */
export interface FriendProgramAssignment {
  assignmentId: string
  programId: string
  name: string
  isActive: boolean
  assignedAt: string
  sender: TrainerCounterparty
}
