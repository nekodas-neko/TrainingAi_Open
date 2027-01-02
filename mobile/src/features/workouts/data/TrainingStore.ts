import { z } from 'zod';
import { ProgramWriteSchema } from '@trainingai/shared/validation/program-write';
import { InjuryCreateSchema } from '@trainingai/shared/validation/injury';
import { PhaseSetCloneBody } from '@trainingai/shared/validation/phase-set';
import { buildOwnedPhaseSetName } from '@trainingai/shared/phase-set-naming';
import { withBuilderLengths } from '@trainingai/shared/workout/builder-phases';
import { DEFAULT_TZ, toAestDay } from '@trainingai/shared/date-utils';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { AccountConnection } from '../../account/session.ts';
import { ApiError } from '../../account/api/client.ts';
import { programSpec, injurySpec, phaseSetsSpec, type SavedProgram } from './models.ts';
import { failureNotice } from '../../../core/reporting/index.ts';
import { readPushAnswer } from '../../../core/sync/push-answer.ts';
import { supersededOnRetry } from '../../../core/sync/retry-rule.ts';
import {
  addNotice,
  ChangeRefused,
  countRefusal,
  deadLettered,
  failedItem,
  noticesSchema,
  refusalOf,
  rejectionSchema,
  replacedNotice,
  type FailedItem,
  type RetryState,
} from '../../../core/sync/set-aside.ts';
import {
  holdsEdit,
  layProgramEdit,
  mergeProgramEdit,
  PROGRAM_CHANGED_ELSEWHERE,
  sameProgramContent,
} from './program-merge.ts';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';

const programBody = ProgramWriteSchema.extend({
  sessions: ProgramWriteSchema.shape.sessions.unwrap(),
});
type ProgramSave = Extract<TrainingCommand, { kind: 'program_save' }>;
/** The longest a program save waits to learn whether the server took it (#5099). */
const SAVE_ANSWER_WAIT_MS = 8_000;
const isProgramChanged = (failure: unknown) =>
  failure instanceof ApiError && failure.status === 409 && failure.code === 'program_changed';
/** A post the server may have applied: no answer at all, or its own fault. */
const unanswered = (failure: unknown) => !(failure instanceof ApiError) || failure.status >= 500;
/** A version no program has: the server refuses the save, and it is merged before it is sent. */
const MERGE_FIRST = new Date(0).toISOString();
class ProgramChanged extends Error {
  constructor(readonly current: SavedProgram) {
    super(PROGRAM_CHANGED_ELSEWHERE);
  }
}
const injuryBody = InjuryCreateSchema.required({ startedDate: true }).extend({
  notes: z.string().max(1000).nullable(),
});
// `rejected`: the server's refusals of this change (#3638); set aside at MAX_MUTATION_ATTEMPTS.
const identity = { id: z.uuid(), targetId: z.uuid(), rejected: rejectionSchema.optional() };
export const commandSchema = z.discriminatedUnion('kind', [
  z.object({
    ...identity,
    kind: z.literal('program_save'),
    program: programBody,
    linkPhaseSetOwnership: z.boolean().default(false),
    attempts: z.array(z.array(z.uuid())).default([]),
    clone: PhaseSetCloneBody.optional(),
    cloneBefore: z.array(z.string()).optional(),
    cloneId: z.uuid().optional(),
    // #4745: a refresh showed this set-aside save's program as not active because the server has
    // another active one. Retry then sends the save as asked (active) rather than as shown.
    activeHidden: z.boolean().optional(),
    // #5099: the server's version this save was edited from and the program as it was then, kept
    // until the server accepts it. Absent for a new program and on a save queued by an earlier build.
    editedFrom: z.string().optional(),
    base: programBody.optional(),
    // What was posted and never answered, and the edit it was made of.
    sent: z.array(z.object({ posted: programBody, from: programBody })).optional(),
    // The server's copy the editor showed the person after refusing this save: their next save is
    // edited from it.
    seen: z.object({ editedFrom: z.string(), base: programBody }).optional(),
  }),
  z.object({ ...identity, kind: z.literal('program_delete') }),
  // #4145: Undo of a program delete. The server keeps a deleted program (`deleted_at`) and this clears it.
  z.object({ ...identity, kind: z.literal('program_restore') }),
  z.object({ ...identity, kind: z.literal('injury_save'), body: injuryBody }),
  z.object({
    ...identity,
    kind: z.literal('injury_resolve'),
    date: InjuryCreateSchema.shape.startedDate.unwrap(),
  }),
  z.object({ ...identity, kind: z.literal('injury_delete') }),
]);
export type TrainingCommand = z.infer<typeof commandSchema>;
// What a program or injury change is about, one entry per kind, never inferred (#4736). A change
// carries a key when the server keeps one row for it; a newer change with the same key makes an
// older set-aside one obsolete, so Retry must not send the older one over it. The completeness
// test derives the kinds from `commandSchema`.
//
// Programs: `POST /api/workout-templates` upserts one `workout_templates` row by program id,
// `DELETE` tombstones it (`deleted_at`) and `/restore` clears the tombstone, all on that same id.
// The phone names a program by a local id until its first save is confirmed, so the key goes
// through `programIds` like every other lookup here. (A save that sets `isActive` also switches
// the other programs off on the server; that spill-over is another row's and is not keyed, so
// Retry sends an older active save with the flag as the program is now, see `retryRejected`.)
//
// Injuries: `/api/sync/push` `injuries` writes one `injuries` row by id: a save (`createInjury`,
// which also clears `resolvedDate`), a resolve (`updateInjury`) and a delete (`deleteInjury`,
// tombstone) are three writes to that row. They do not all replace each other, though: a save is a
// whole-row upsert and a resolve writes only `resolvedDate` (and is refused for a missing row), so
// a save is superseded by a newer save or delete, a resolve by a newer resolve or delete. A resolve
// never supersedes a save: the save may be the only copy of an edit, or the create itself.
export const ROW_KEYS: Record<
  TrainingCommand['kind'],
  (command: TrainingCommand, resolveId: (id: string) => string) => string | null
> = {
  program_save: (command, resolveId) => `program:${resolveId(command.targetId)}`,
  program_delete: (command, resolveId) => `program:${resolveId(command.targetId)}`,
  program_restore: (command, resolveId) => `program:${resolveId(command.targetId)}`,
  injury_save: (command) => `injury:${command.targetId}`,
  injury_resolve: (command) => `injury-resolve:${command.targetId}`,
  injury_delete: (command) => `injury:${command.targetId}`,
};
export function rowKeyOf(command: TrainingCommand, programIds: Record<string, string | null> = {}) {
  return (
    ROW_KEYS[command.kind]?.(command, (id) => programIds[id] ?? id) ?? `command:${command.id}`
  );
}
const frameSchema = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  programs: programSpec.schema.shape.programs.nullable(),
  injuries: injurySpec.schema.nullable(),
  programIds: z.record(z.string(), z.string().nullable()),
  operations: z.array(commandSchema),
  // #4736: notices for set-aside changes a newer accepted one replaced, kept until seen. Absent
  // until there is one, so a queue with nothing to say is saved byte for byte as before.
  setAside: noticesSchema.optional(),
});
type Frame = z.infer<typeof frameSchema>;
export type TrainingState = Frame & { ready: boolean; syncing: boolean; error: string | null };
const key = 'training-changes.v1';
// #4098: a busy answer (409 `busy: true`) is "try again shortly". The queue retries it, but not
// forever at the head: after this many busy answers IN A ROW for one change, and at least this long
// after the first, it is treated as stalled. The provider retries every 60 s, so 8 answers is about
// 7 minutes, far beyond any real lock wait (a few seconds). The streak lives in memory only.
export const BUSY_CEILING = 8;
export const BUSY_CEILING_MS = 3 * 60_000;
const BUSY_NOTICE = 'The server is busy saving another change. This will upload shortly.';
const STALLED_NOTICE =
  'This change could not be uploaded yet: the server has stayed busy. It is saved on this phone. Tap Retry upload to try again.';
const familyOf = (operation: { kind: string }) =>
  operation.kind.startsWith('program_') ? 'program' : 'injury';

export class TrainingStore {
  private current: TrainingState;
  private listeners = new Set<() => void>();
  private writes: Promise<unknown> = Promise.resolve();
  private initializing: Promise<void> | null = null;
  // The server's program for each save this run refused as changed elsewhere (#5099).
  private changedPrograms = new Map<string, SavedProgram>();
  private flushing: Promise<void> | null = null;
  private generation = 0;
  private cancelled = false;
  private uploadingId: string | null = null;
  private busyStreaks = new Map<string, { count: number; since: number }>();
  private versions = { programs: 0, injuries: 0 };
  constructor(
    private storage: ScopedStorage,
    readonly connection: AccountConnection,
    private uuid: () => string,
    private changed: (confirmed: boolean, mutated?: boolean) => void,
    private now = Date.now,
  ) {
    this.current = {
      version: 1,
      origin: connection.origin,
      userId: connection.userId,
      programs: null,
      injuries: null,
      programIds: {},
      operations: [],
      ready: false,
      syncing: false,
      error: null,
    };
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.current;
  private active() {
    if (this.cancelled) {
      throw new Error('The account changed.');
    }
  }
  private publish(patch: Partial<TrainingState>) {
    this.current = { ...this.current, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  initialize = (): Promise<void> => {
    if (this.cancelled) {
      return Promise.reject(new Error('The account changed.'));
    }
    if (this.current.ready) {
      return Promise.resolve();
    }
    if (this.initializing) {
      return this.initializing;
    }
    const generation = this.generation;
    this.initializing = (async () => {
      try {
        const raw = await this.storage.get(key);
        const frame = raw ? frameSchema.parse(JSON.parse(raw)) : null;
        if (
          frame &&
          (frame.origin !== this.connection.origin || frame.userId !== this.connection.userId)
        ) {
          throw new Error('Wrong account.');
        }
        if (
          frame &&
          [...(frame.programs ?? []), ...(frame.injuries ?? [])].some(
            (row) => row.userId !== this.connection.userId,
          )
        ) {
          throw new Error('Wrong account data.');
        }
        if (generation !== this.generation) {
          return;
        }
        this.publish({ ...(frame ?? {}), ready: true, error: null });
        this.changed(false, false);
        void this.sync();
      } catch (error) {
        if (generation === this.generation) {
          this.publish({
            error: failureNotice(
              'Could not open saved program and injury changes. Existing changes have been preserved.',
              error,
            ),
          });
        }
        throw error;
      } finally {
        if (generation === this.generation) {
          this.initializing = null;
        }
      }
    })();
    return this.initializing;
  };
  private commit(update: (frame: Frame) => Frame) {
    const generation = this.generation;
    const result = this.writes.then(async () => {
      if (generation !== this.generation) {
        throw new Error('The account changed.');
      }
      this.active();
      const frame = frameSchema.parse(update(this.current));
      await this.storage.set(key, JSON.stringify(frame));
      if (generation !== this.generation) {
        throw new Error('The account changed.');
      }
      // `publish` merges, so a field the frame leaves out (the notices once seen) is cleared here.
      this.publish({ setAside: undefined, ...frame });
    });
    this.writes = result.catch(() => undefined);
    return result;
  }
  tracks(path: string) {
    return this.domain(path) !== null;
  }
  private domain(path: string) {
    return path === programSpec.path
      ? ('programs' as const)
      : path === injurySpec.path
        ? ('injuries' as const)
        : null;
  }
  data(path: string): unknown {
    if (path === programSpec.path && this.current.programs !== null) {
      return { programs: this.current.programs };
    }
    if (path === injurySpec.path && this.current.injuries !== null) {
      return this.current.injuries;
    }
    return undefined;
  }
  revision(path: string) {
    const domain = this.domain(path);
    return domain ? this.versions[domain] : 0;
  }
  async seed(path: string, data: unknown) {
    const domain = this.domain(path);
    if (!domain || this.current[domain] !== null) {
      return;
    }
    const rows =
      domain === 'programs'
        ? programSpec.schema.parse(data).programs
        : injurySpec.schema.parse(data);
    if (rows.some((row) => row.userId !== this.connection.userId)) {
      throw new Error('Wrong account data.');
    }
    await this.commit((frame) => (frame[domain] === null ? { ...frame, [domain]: rows } : frame));
  }
  async mergeRemote(path: string, data: unknown, revision: number) {
    const domain = this.domain(path);
    if (!domain) {
      return;
    }
    const rows =
      domain === 'programs'
        ? programSpec.schema.parse(data).programs
        : injurySpec.schema.parse(data);
    if (rows.some((row) => row.userId !== this.connection.userId)) {
      throw new Error('Wrong account data.');
    }
    await this.commit((frame) => {
      if (revision !== this.versions[domain]) {
        return frame;
      }
      const pending = frame.operations.filter((operation) =>
        operation.kind.startsWith(domain === 'programs' ? 'program_' : 'injury_'),
      );
      const touched = new Set(
        pending.flatMap((operation) => [
          operation.targetId,
          frame.programIds[operation.targetId] ?? operation.targetId,
        ]),
      );
      const deleted = new Set(
        pending
          .filter((operation) => operation.kind.endsWith('_delete'))
          .flatMap((operation) => [
            operation.targetId,
            frame.programIds[operation.targetId] ?? operation.targetId,
          ]),
      );
      const local = frame[domain] ?? [];
      const combined = rows
        .filter((row) => !deleted.has(row.id))
        .map((row) =>
          touched.has(row.id) ? (local.find((item) => item.id === row.id) ?? row) : row,
        );
      for (const row of local) {
        if (
          touched.has(row.id) &&
          !deleted.has(row.id) &&
          !combined.some((item) => item.id === row.id)
        ) {
          combined.push(row);
        }
      }
      if (domain === 'programs') {
        // Only changes still on their way: one that was set aside is not sent, so it cannot say
        // which program is active, and a newer accepted save has already settled it (#4748).
        const active = pending.findLast(
          (operation) =>
            operation.kind === 'program_save' &&
            operation.program.isActive &&
            !deadLettered(operation),
        );
        if (active) {
          const activeId = frame.programIds[active.targetId] ?? active.targetId;
          return {
            ...frame,
            programs: (combined as SavedProgram[]).map((program) => ({
              ...program,
              isActive: program.id === activeId,
            })),
          };
        }
      }
      if (domain === 'programs') {
        // A row that only a set-aside save marks as active is shown inactive: the server does not
        // have it active, and beside another active program two Active rows would stay until Retry
        // or Discard. Retry still sends the save as asked (#4745, #5083).
        const serverActive = new Set(
          (rows as SavedProgram[]).filter((row) => row.isActive).map((row) => row.id),
        );
        const hide = new Set<string>();
        for (const operation of pending) {
          if (operation.kind === 'program_save' && operation.program.isActive && deadLettered(operation)) {
            const id = frame.programIds[operation.targetId] ?? operation.targetId;
            if (
              !serverActive.has(id) &&
              (combined as SavedProgram[]).some((program) => program.id === id && program.isActive)
            ) {
              hide.add(id);
            }
          }
        }
        if (hide.size) {
          return {
            ...frame,
            programs: (combined as SavedProgram[]).map((program) =>
              hide.has(program.id) && program.isActive ? { ...program, isActive: false } : program,
            ),
            operations: frame.operations.map((operation) =>
              operation.kind === 'program_save' &&
              operation.program.isActive &&
              deadLettered(operation) &&
              hide.has(frame.programIds[operation.targetId] ?? operation.targetId)
                ? { ...operation, activeHidden: true }
                : operation,
            ),
          };
        }
      }
      return { ...frame, [domain]: combined };
    });
  }
  resolveProgramId = (id: string) => this.current.programIds[id] ?? id;
  pendingFor(path: string, id?: string) {
    const domain = this.domain(path);
    if (!domain) {
      return [];
    }
    return this.current.operations.filter(
      (operation) =>
        operation.kind.startsWith(domain === 'programs' ? 'program_' : 'injury_') &&
        (!id || operation.targetId === id || this.resolveProgramId(operation.targetId) === id),
    );
  }
  private append(operations: TrainingCommand[], change: TrainingCommand) {
    const index = operations.findLastIndex((operation) =>
      change.kind.startsWith('program_')
        ? this.resolveProgramId(operation.targetId) === this.resolveProgramId(change.targetId)
        : operation.targetId === change.targetId,
    );
    if (
      index >= 0 &&
      operations[index].id !== this.uploadingId &&
      change.kind === 'program_save' &&
      operations[index].kind === 'program_save'
    ) {
      const previous = operations[index];
      if (
        !change.clone &&
        previous.clone &&
        change.program.phaseSetId === previous.program.phaseSetId
      ) {
        change = { ...change, clone: previous.clone };
      }
      const sameClone = JSON.stringify(previous.clone) === JSON.stringify(change.clone);
      return operations.map((operation, at) =>
        at === index
          ? {
              ...change,
              id: previous.id,
              attempts: previous.attempts,
              sent: (previous as ProgramSave).sent,
              linkPhaseSetOwnership:
                (previous as ProgramSave).linkPhaseSetOwnership || (change as ProgramSave).linkPhaseSetOwnership,
              ...(sameClone
                ? { cloneBefore: previous.cloneBefore, cloneId: previous.cloneId }
                : {}),
            }
          : operation,
      );
    }
    if (
      index >= 0 &&
      operations[index].id !== this.uploadingId &&
      change.kind === 'injury_save' &&
      operations[index].kind === 'injury_save'
    ) {
      return operations.map((operation, at) =>
        at === index ? { ...change, id: operation.id } : operation,
      );
    }
    return [...operations, change];
  }
  async saveProgram(
    program: z.infer<typeof programBody>,
    options: {
      creating?: boolean;
      linkPhaseSetOwnership?: boolean;
      clone?: z.infer<typeof PhaseSetCloneBody>;
    } = {},
  ) {
    await this.initialize();
    const body = programBody.parse(program);
    const targetId = body.id || this.uuid();
    const change = commandSchema.parse({
      kind: 'program_save',
      id: this.uuid(),
      targetId,
      program: { ...body, id: targetId },
      linkPhaseSetOwnership: options.linkPhaseSetOwnership,
      clone: options.clone,
    });
    await this.commit((frame) => {
      const id = frame.programIds[targetId] ?? targetId;
      const previous = frame.programs?.find((program) => program.id === id);
      // A save the server has not accepted, queued or set aside, is what this one was edited over:
      // it goes from that one's base, so both are still in it. Otherwise the program on this phone
      // is the server's copy.
      const unaccepted = frame.operations.findLast(
        (operation): operation is ProgramSave =>
          operation.kind === 'program_save' &&
          this.resolveProgramId(operation.targetId) === this.resolveProgramId(targetId),
      );
      const version =
        typeof previous?.updatedAt === 'string' && !options.creating ? previous.updatedAt : undefined;
      const origin = unaccepted
        ? (unaccepted.seen ?? { editedFrom: unaccepted.editedFrom, base: unaccepted.base })
        : version
          ? { editedFrom: version, base: programBody.parse(previous) }
          : {};
      const stamp = new Date(this.now()).toISOString();
      const record = programSpec.schema.shape.programs.element.parse({
        ...body,
        id,
        userId: this.connection.userId,
        createdAt: previous?.createdAt ?? stamp,
        updatedAt: stamp,
      });
      return {
        ...frame,
        programIds:
          (!body.id || options.creating) && !Object.hasOwn(frame.programIds, targetId)
            ? { ...frame.programIds, [targetId]: null }
            : frame.programIds,
        programs: [
          ...(frame.programs ?? [])
            .filter((program) => program.id !== id)
            .map((program) => (record.isActive ? { ...program, isActive: false } : program)),
          record,
        ],
        operations: this.append(
          record.isActive
            ? frame.operations.map((operation) =>
                operation.kind === 'program_save' && operation.activeHidden
                  ? { ...operation, activeHidden: undefined }
                  : operation,
              )
            : frame.operations,
          { ...change, ...origin } as TrainingCommand,
        ),
      };
    });
    this.versions.programs++;
    this.changed(false, true);
    void this.sync();
    return targetId;
  }
  /**
   * #5099: after a save, waits a while for its upload. Returns the server's program when the save was
   * refused because both sides changed the same thing. The phone then shows the person's edits over
   * that program, and their next save is made from it. The refused save stays set aside, so nothing
   * is lost if they never save again. Null otherwise.
   */
  async changedElsewhere(targetId: string, waitMs = SAVE_ANSWER_WAIT_MS): Promise<SavedProgram | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.sync(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      }),
    ]);
    clearTimeout(timer);
    const refused = this.current.operations.findLast(
      (operation): operation is ProgramSave =>
        operation.kind === 'program_save' &&
        // A later save folded into a refused one keeps its id, and is only queued.
        deadLettered(operation) &&
        operation.targetId === targetId &&
        this.changedPrograms.has(operation.id),
    );
    if (!refused) {
      return null;
    }
    const current = this.changedPrograms.get(refused.id)!;
    this.changedPrograms.delete(refused.id);
    const seen = { editedFrom: current.updatedAt as string, base: programBody.parse(current) };
    await this.commit((frame) => ({
      ...frame,
      operations: frame.operations.map((operation) =>
        operation.id === refused.id ? { ...operation, seen } : operation,
      ),
      programs: (frame.programs ?? []).map((program) =>
        program.id === current.id
          ? programSpec.schema.shape.programs.element.parse({
              ...current,
              ...(refused.base
                ? layProgramEdit(refused.base, refused.program, current)
                : refused.program),
              id: current.id,
            })
          : program,
      ),
    }));
    this.versions.programs++;
    this.changed(false, true);
    return current;
  }
  async deleteProgram(targetId: string) {
    await this.initialize();
    const change = commandSchema.parse({ kind: 'program_delete', id: this.uuid(), targetId });
    await this.commit((frame) => ({
      ...frame,
      programs: (frame.programs ?? []).filter(
        (program) =>
          program.id !== targetId && program.id !== (frame.programIds[targetId] ?? targetId),
      ),
      operations: [...frame.operations, change],
    }));
    this.versions.programs++;
    this.changed(false, true);
    void this.sync();
  }
  /**
   * Undo of `deleteProgram` (#4145), given the program as it was shown. A delete that has not started
   * uploading is simply taken back out of the queue: the server never heard of it. One that was sent
   * (or is mid-upload) is followed by a restore, which the server answers by clearing the tombstone.
   * Either way the program is back on this phone at once.
   */
  async restoreProgram(program: SavedProgram) {
    await this.initialize();
    const targetId = program.id;
    const change = commandSchema.parse({ kind: 'program_restore', id: this.uuid(), targetId });
    await this.commit((frame) => {
      const same = (operation: TrainingCommand) =>
        this.resolveProgramId(operation.targetId) === this.resolveProgramId(targetId);
      const queued = frame.operations.find(
        (operation) =>
          operation.kind === 'program_delete' && same(operation) && operation.id !== this.uploadingId,
      );
      return {
        ...frame,
        programs: [...(frame.programs ?? []).filter((item) => item.id !== program.id), program],
        operations: queued
          ? frame.operations.filter((operation) => operation.id !== queued.id)
          : [...frame.operations, change],
      };
    });
    this.versions.programs++;
    this.changed(false, true);
    void this.sync();
  }
  async saveInjury(body: z.infer<typeof injuryBody>, id = this.uuid()) {
    await this.initialize();
    const parsed = injuryBody.parse(body);
    const change = commandSchema.parse({
      kind: 'injury_save',
      id: this.uuid(),
      targetId: id,
      body: parsed,
    });
    await this.commit((frame) => {
      const previous = frame.injuries?.find((injury) => injury.id === id);
      const stamp = new Date(this.now()).toISOString();
      const record = injurySpec.schema.element.parse({
        ...previous,
        ...parsed,
        id,
        userId: this.connection.userId,
        resolvedDate: null,
        createdAt: previous?.createdAt ?? stamp,
        updatedAt: stamp,
      });
      return {
        ...frame,
        injuries: [...(frame.injuries ?? []).filter((injury) => injury.id !== id), record],
        operations: this.append(frame.operations, change),
      };
    });
    this.versions.injuries++;
    this.changed(false, true);
    void this.sync();
    return id;
  }
  async changeInjury(targetId: string, date?: string) {
    await this.initialize();
    const change = commandSchema.parse({
      kind: date ? 'injury_resolve' : 'injury_delete',
      id: this.uuid(),
      targetId,
      date,
    });
    await this.commit((frame) => ({
      ...frame,
      injuries: date
        ? (frame.injuries ?? []).map((injury) =>
            injury.id === targetId
              ? { ...injury, resolvedDate: date, updatedAt: new Date(this.now()).toISOString() }
              : injury,
          )
        : (frame.injuries ?? []).filter((injury) => injury.id !== targetId),
      operations: [...frame.operations, change],
    }));
    this.versions.injuries++;
    this.changed(false, true);
    void this.sync();
  }
  private updateCommand(
    id: string,
    patch: Partial<
      Pick<
        Extract<TrainingCommand, { kind: 'program_save' }>,
        'attempts' | 'cloneId' | 'cloneBefore' | 'program' | 'sent'
      >
    >,
  ) {
    return this.commit((frame) => ({
      ...frame,
      operations: frame.operations.map((operation) =>
        operation.kind === 'program_save' && operation.id === id
          ? { ...operation, ...patch }
          : operation,
      ),
    }));
  }
  private async clonePhase(command: Extract<TrainingCommand, { kind: 'program_save' }>) {
    this.active();
    if (!command.clone || command.cloneId) {
      return command.cloneId;
    }
    const phaseSets = phaseSetsSpec.schema.parse(
      await this.connection.get(phaseSetsSpec.path),
    ).phaseSets;
    this.active();
    const source = phaseSets.find((set) => set.id === command.clone!.phaseSetId);
    if (!source) {
      throw new Error('The source phase set is no longer available.');
    }
    const name = buildOwnedPhaseSetName(
      typeof source.templateBaseName === 'string' ? source.templateBaseName : source.name,
      command.clone.programName,
    );
    const phases = withBuilderLengths(source.phases, command.clone.overrides).map((phase) => ({
      name: phase.name,
      phaseType: phase.phaseType,
      durationCycles: phase.durationCycles,
      primaryStyleId: phase.primaryStyleId ?? null,
    }));
    if (command.clone.includeBaseline) {
      phases.unshift({
        name: 'Baseline',
        phaseType: 'baseline',
        durationCycles: 1,
        primaryStyleId: null,
      });
    }
    const candidates = command.cloneBefore
      ? phaseSets.filter(
          (set) =>
            !command.cloneBefore!.includes(set.id) &&
            set.name === name &&
            JSON.stringify(
              set.phases.map((phase) => ({
                name: phase.name,
                phaseType: phase.phaseType,
                durationCycles: phase.durationCycles,
                primaryStyleId: phase.primaryStyleId ?? null,
              })),
            ) === JSON.stringify(phases),
        )
      : [];
    if (candidates.length > 1) {
      throw new Error('More than one phase clone matches this save.');
    }
    if (!command.cloneBefore) {
      await this.updateCommand(command.id, { cloneBefore: phaseSets.map((set) => set.id) });
    }
    const id =
      candidates[0]?.id ??
      z
        .object({ id: z.uuid() })
        .parse(await this.connection.post('/api/phase-sets/clone', command.clone)).id;
    this.active();
    await this.updateCommand(command.id, { cloneId: id });
    return id;
  }
  private async replay(command: TrainingCommand) {
    this.active();
    if (
      command.kind !== 'program_save' &&
      command.kind !== 'program_delete' &&
      command.kind !== 'program_restore'
    ) {
      const payload =
        command.kind === 'injury_save'
          ? { id: command.targetId, ...command.body }
          : command.kind === 'injury_resolve'
            ? { id: command.targetId, resolvedDate: command.date }
            : { id: command.targetId, deleted: true };
      const date =
        command.kind === 'injury_save'
          ? command.body.startedDate
          : command.kind === 'injury_resolve'
            ? command.date
            : toAestDay(new Date(this.now()), this.connection.timezone ?? DEFAULT_TZ);
      const mutation = { id: command.id, domain: 'injuries', date, payload };
      const response = z
        .object({ processed: z.number(), errors: z.array(z.unknown()) })
        .parse(await this.connection.post('/api/sync/push', { mutations: [mutation] }));
      const verdict = readPushAnswer(mutation, response);
      if (verdict.kind === 'refused') {
        throw new ChangeRefused(verdict.error);
      }
      if (verdict.kind === 'hold') {
        throw new Error(verdict.error);
      }
      return response;
    }
    const remoteId = this.current.programIds[command.targetId];
    if (command.kind === 'program_restore') {
      if (remoteId === null) {
        return {};
      }
      try {
        return await this.connection.post('/api/workout-templates/restore', {
          id: remoteId ?? command.targetId,
        });
      } catch (failure) {
        // 404: the program is not deleted any more (the restore already landed and its reply was lost,
        // or it came back another way), or it is not ours. Either way there is nothing left to undo.
        if (failure instanceof ApiError && failure.status === 404) {
          return {};
        }
        throw failure;
      }
    }
    if (command.kind === 'program_delete') {
      if (remoteId === null) {
        return {};
      }
      if (!this.connection.delete) {
        throw new Error('This connection cannot delete programs.');
      }
      return await this.connection.delete(programSpec.path, { id: remoteId ?? command.targetId });
    }
    const phaseSetId = await this.clonePhase(command);
    this.active();
    let id = remoteId === null ? undefined : (remoteId ?? command.targetId);
    if (remoteId === null) {
      const programs = programSpec.schema.parse(
        await this.connection.get(programSpec.path),
      ).programs;
      this.active();
      if (programs.some((program) => program.userId !== this.connection.userId)) {
        throw new Error('Wrong account data.');
      }
      const sessionIds = command.program.sessions.map((session) => session.id!);
      const attempted = command.attempts.some(
        (ids) => JSON.stringify(ids) === JSON.stringify(sessionIds),
      )
        ? command.attempts
        : [...command.attempts, sessionIds];
      const existing = programs.find((program) =>
        attempted.some(
          (ids) =>
            ids.length > 0 &&
            program.sessions.length === ids.length &&
            program.sessions.every((session, index) => session.id === ids[index]),
        ),
      );
      id = existing?.id;
      if (!id) {
        await this.updateCommand(command.id, { attempts: attempted });
      }
    }
    this.active();
    const send = async (program: ProgramSave['program'], editedFrom: string | undefined) => {
      const posted = { ...program, ...(phaseSetId ? { phaseSetId } : {}) };
      try {
        return await this.connection.post(programSpec.path, {
          program: { ...posted, id },
          linkPhaseSetOwnership: command.linkPhaseSetOwnership || !!phaseSetId,
          ...(editedFrom && id ? { editedFrom } : {}),
        });
      } catch (failure) {
        if (id && unanswered(failure)) {
          const sent = { posted: programBody.parse(posted), from: command.program };
          // Every different post is kept: any one of them may be the one the server took.
          const others = (command.sent ?? []).filter(
            (other) => JSON.stringify(other) !== JSON.stringify(sent),
          );
          await this.updateCommand(command.id, { sent: [...others, sent] });
        }
        throw failure;
      }
    };
    let answer: unknown;
    // Whether the server holds exactly what was queued, with nothing of anyone else's merged in.
    let asQueued = !phaseSetId;
    try {
      answer = await send(command.program, command.editedFrom);
    } catch (failure) {
      if (!isProgramChanged(failure) || !id) {
        throw failure;
      }
      asQueued = false;
      answer = await this.sendOverCurrent(command, id, send);
    }
    const result = z
      .object({
        ok: z.literal(true),
        program: programSpec.schema.shape.programs.element.extend({ id: z.uuid() }),
      })
      .parse(answer);
    if (result.program.userId !== this.connection.userId) {
      throw new Error('Wrong account data.');
    }
    return { ...result, asQueued };
  }
  // #5099: the server's program moved on. The edit is merged onto it and sent; where both changed the
  // same thing the save is refused and kept. Nothing here changes the queued save: its base stays the
  // one it was edited from until the server accepts it.
  private async sendOverCurrent(
    command: ProgramSave,
    id: string,
    send: (program: ProgramSave['program'], editedFrom: string) => Promise<unknown>,
  ) {
    const programs = programSpec.schema.parse(await this.connection.get(programSpec.path)).programs;
    this.active();
    const current = programs.find((program) => program.id === id);
    if (!current || typeof current.updatedAt !== 'string') {
      throw new Error('The program to save is no longer there.');
    }
    // A post whose answer was lost may be what moved it: the person's own change, not another's.
    const landed = command.base
      ? command.sent?.findLast((sent) => holdsEdit(command.base, sent.posted, current))
      : undefined;
    if (landed && sameProgramContent(landed.from, command.program)) {
      return { ok: true, program: current };
    }
    const base = landed?.from ?? command.base;
    const merged = base ? mergeProgramEdit(base, command.program, current) : null;
    if (!merged) {
      throw new ProgramChanged(current);
    }
    try {
      return await send(programBody.parse({ ...merged, id: command.program.id }), current.updatedAt);
    } catch (failure) {
      // It moved again in between: left in the queue for the next sync.
      if (isProgramChanged(failure)) {
        throw new Error('The program changed again while it was being saved.');
      }
      throw failure;
    }
  }
  sync = (): Promise<void> => {
    if (this.flushing) {
      return this.flushing;
    }
    if (
      this.cancelled ||
      !this.current.ready ||
      !this.current.operations.some((operation) => !deadLettered(operation))
    ) {
      return Promise.resolve();
    }
    const generation = this.generation;
    this.publish({ syncing: true, error: null });
    this.flushing = this.flush(generation).finally(() => {
      if (generation === this.generation) {
        this.flushing = null;
        this.uploadingId = null;
        this.publish({ syncing: false });
      }
    });
    return this.flushing;
  };
  private async flush(generation: number) {
    try {
      await this.writes;
      // A change set aside (#3638) is passed over; one short of that holds the queue (a program's
      // save before its delete), and the next sync tries it again.
      // A change stalled by a busy server (see BUSY_CEILING) is passed over for this run, and so is
      // any later change that must stay behind it: one of the same family (program saves and
      // deletes keep their order and the active flag) or for the same target. Nothing is reordered
      // within a family, dropped or marked refused.
      const stalled = new Set<string>();
      let restoreRefusal: string | null = null;
      const nextCommand = () => {
        const operations = this.current.operations;
        return operations.find((operation, index) => {
          if (deadLettered(operation) || stalled.has(operation.id)) {
            return false;
          }
          return !operations
            .slice(0, index)
            .some(
              (earlier) =>
                stalled.has(earlier.id) &&
                (familyOf(earlier) === familyOf(operation) ||
                  ('targetId' in earlier &&
                    'targetId' in operation &&
                    earlier.targetId === operation.targetId)),
            );
        });
      };
      while (generation === this.generation && nextCommand()) {
        const command = nextCommand()!;
        this.uploadingId = command.id;
        let response: unknown;
        try {
          response = await this.replay(command);
        } catch (failure) {
          if (generation !== this.generation) {
            throw failure;
          }
          if (failure instanceof ApiError && failure.busy) {
            const now = this.now();
            const streak = this.busyStreaks.get(command.id) ?? { count: 0, since: now };
            streak.count++;
            this.busyStreaks.set(command.id, streak);
            this.uploadingId = null;
            if (streak.count >= BUSY_CEILING && now - streak.since >= BUSY_CEILING_MS) {
              stalled.add(command.id);
              continue;
            }
            throw failure;
          }
          this.busyStreaks.delete(command.id);
          // #5099: the same save would be refused again however often it went, so it is set aside at
          // once, where Sync health lists it. Retry merges it afresh.
          if (failure instanceof ProgramChanged) {
            this.changedPrograms.set(command.id, failure.current);
            const rejected = {
              error: PROGRAM_CHANGED_ELSEWHERE,
              at: this.now(),
              attempts: MAX_MUTATION_ATTEMPTS,
            };
            await this.commit((frame) => ({
              ...frame,
              operations: frame.operations.map((operation) =>
                operation.id === command.id ? { ...operation, rejected } : operation,
              ),
            }));
            this.uploadingId = null;
            continue;
          }
          if (command.kind === 'program_restore' && failure instanceof ApiError && failure.status === 409) {
            // The undo cannot be applied (a same-named program was made since). The server still has the
            // program deleted, so take it off this phone again, drop the change, and say why.
            const gone = this.current.programIds[command.targetId] ?? command.targetId;
            await this.commit((frame) => ({
              ...frame,
              programs: (frame.programs ?? []).filter(
                (program) => program.id !== gone && program.id !== command.targetId,
              ),
              operations: frame.operations.filter((operation) => operation.id !== command.id),
            }));
            this.versions.programs++;
            this.changed(true, true);
            this.uploadingId = null;
            restoreRefusal =
              failure.serverMessage ?? 'The program could not be brought back, so it stays deleted.';
            continue;
          }
          const refusal = refusalOf(failure);
          if (refusal === null) {
            throw failure;
          }
          const rejected = countRefusal(command.rejected, refusal, this.now());
          await this.commit((frame) => ({
            ...frame,
            operations: frame.operations.map((operation) =>
              operation.id === command.id ? { ...operation, rejected } : operation,
            ),
          }));
          this.uploadingId = null;
          if (!deadLettered({ rejected })) {
            throw failure;
          }
          continue;
        }
        if (generation !== this.generation) {
          return;
        }
        this.busyStreaks.delete(command.id);
        const confirmed = (frame: Frame): Frame => {
          if (command.kind === 'program_save') {
            const saved = z
              .object({ program: programSpec.schema.shape.programs.element })
              .parse(response).program;
            const remoteId = frame.programIds[command.targetId] ?? command.targetId;
            const newer = frame.operations.some(
              (operation) =>
                operation.id !== command.id &&
                operation.kind === 'program_save' &&
                operation.targetId === command.targetId,
            );
            const nextActive = frame.operations.findLast(
              (operation) =>
                operation.id !== command.id &&
                operation.kind === 'program_save' &&
                operation.program.isActive,
            );
            const confirmed =
              nextActive &&
              (frame.programIds[nextActive.targetId] ?? nextActive.targetId) !== saved.id
                ? { ...saved, isActive: false }
                : saved;
            return {
              ...frame,
              programIds: { ...frame.programIds, [command.targetId]: saved.id },
              programs: (frame.programs ?? []).map((program) =>
                program.id === remoteId
                  ? newer
                    ? { ...program, id: saved.id }
                    : confirmed
                  : program,
              ),
              // #5099: a save queued behind this one was edited over what this one said, so that is
              // its base now. Where the server holds more than that, it is merged before it is sent.
              operations: frame.operations.flatMap((operation, at) => {
                if (operation.id === command.id) {
                  return [];
                }
                const behind =
                  operation.kind === 'program_save' &&
                  operation.targetId === command.targetId &&
                  at > frame.operations.findIndex((x) => x.id === command.id);
                const { asQueued } = response as { asQueued: boolean };
                return behind && typeof saved.updatedAt === 'string'
                  ? [
                      {
                        ...operation,
                        base: command.program,
                        editedFrom: asQueued ? saved.updatedAt : MERGE_FIRST,
                        seen: undefined,
                      },
                    ]
                  : [operation];
              }),
            };
          }
          if (command.kind === 'program_restore') {
            // The server decides which program is active after an undo; show its answer, not the flag
            // the program had when it was deleted.
            const answered = z
              .object({ program: programSpec.schema.shape.programs.element })
              .safeParse(response);
            const remoteId = frame.programIds[command.targetId] ?? command.targetId;
            return {
              ...frame,
              programs: answered.success
                ? (frame.programs ?? []).map((program) =>
                    program.id === remoteId || program.id === command.targetId
                      ? answered.data.program
                      : answered.data.program.isActive
                        ? { ...program, isActive: false }
                        : program,
                  )
                : frame.programs,
              operations: frame.operations.filter((operation) => operation.id !== command.id),
            };
          }
          return {
            ...frame,
            operations: frame.operations.filter((operation) => operation.id !== command.id),
          };
        };
        await this.commit((frame) => this.withoutReplaced(frame, command, confirmed(frame)));
        this.versions[command.kind.startsWith('program_') ? 'programs' : 'injuries']++;
        this.changed(true, true);
        this.uploadingId = null;
      }
      if (stalled.size && generation === this.generation) {
        this.publish({ error: STALLED_NOTICE });
      } else if (restoreRefusal && generation === this.generation) {
        this.publish({ error: restoreRefusal });
      }
    } catch (error) {
      if (generation === this.generation) {
        this.publish({
          error:
            error instanceof ApiError && [401, 403].includes(error.status)
              ? 'Sign in again to upload saved program and injury changes.'
              : error instanceof ApiError && error.busy
                ? BUSY_NOTICE
                : error instanceof ApiError && [400, 404, 409, 422].includes(error.status)
                ? failureNotice(
                    'The backend refused a saved change. Review the pending program or injury and save corrections before retrying.',
                    error,
                  )
                : failureNotice(
                    'Saved on this phone. Program and injury changes will upload when connected; retry if needed.',
                    error,
                  ),
        });
      }
    }
  }
  // Sync health: the changes set aside, and Retry / Discard for one of them.
  failed(): FailedItem[] {
    const today = toAestDay(new Date(this.now()), this.connection.timezone ?? DEFAULT_TZ);
    return this.current.operations
      .filter((operation) => deadLettered(operation))
      .map((operation) =>
        failedItem(
          'training',
          operation.id,
          operation.kind,
          operation.kind === 'injury_save'
            ? operation.body.startedDate
            : operation.kind === 'injury_resolve'
              ? operation.date
              : operation.kind === 'program_save'
                ? ''
                : today,
          operation.rejected!,
        ),
      );
  }
  retryState(id: string): RetryState {
    const operation = this.current.operations.find((x) => x.id === id);
    return !operation ? 'synced' : operation.rejected ? 'failing' : 'waiting';
  }
  // Whether two changes are about the same program or injury row (ROW_KEYS).
  private sameRow = (frame: Frame) => (older: TrainingCommand, newer: TrainingCommand) =>
    rowKeyOf(older, frame.programIds) === rowKeyOf(newer, frame.programIds) ||
    // A delete ends the injury, so it replaces an older resolve as well as an older save. A save
    // upserts the whole row with no resolved date (createInjury), so it replaces an older resolve
    // too. The reverse stays apart: a resolve writes only the date, never an older save's fields.
    (older.kind === 'injury_resolve' &&
      (newer.kind === 'injury_delete' || newer.kind === 'injury_save') &&
      older.targetId === newer.targetId);
  // `next`, with the set-aside changes the accepted `command` makes obsolete taken out and a
  // notice for them: Retry would put an older value over the one the server now holds.
  private withoutReplaced(frame: Frame, command: TrainingCommand, next: Frame): Frame {
    const upTo = frame.operations.slice(0, frame.operations.findIndex((x) => x.id === command.id) + 1);
    const same = this.sameRow(frame);
    const older = next.operations.filter(
      (operation) =>
        operation.id !== command.id && supersededOnRetry(upTo, operation.id, same) !== null,
    );
    if (!older.length) {
      return next;
    }
    return {
      ...next,
      operations: next.operations.filter((x) => !older.some((o) => o.id === x.id)),
      setAside: older.reduce(
        (all, operation) => addNotice(all, replacedNotice(`${familyOf(operation)} change`)),
        next.setAside ?? [],
      ),
    };
  }
  retryRejected = async (id: string) => {
    let dropped = false;
    await this.commit((frame) => {
      // A later live change is about the same row (queued, or going up now): sending this older
      // one after it would put the older value over the newer. Drop it and say so.
      const target = supersededOnRetry(frame.operations, id, this.sameRow(frame));
      if (target) {
        dropped = true;
        return {
          ...frame,
          operations: frame.operations.filter((operation) => operation.id !== id),
          setAside: addNotice(frame.setAside ?? [], replacedNotice(`${familyOf(target)} change`)),
        };
      }
      const at = frame.operations.findIndex((operation) => operation.id === id);
      const retried = frame.operations[at];
      // #4748: a program save that sets its program active also switches every other program off
      // on the server (`saveProgram`: `if (program.isActive) tx.update(programs).set({ isActive:
      // false }).where(userId, not deleted, id != programId)`). That spill-over is not part of the
      // row key, so Retry of an older active save would make its program active again over a newer
      // accepted choice. Send the rest of the save as it was, with the flag as the program is now
      // here: the local list already switched it off when the newer program was saved.
      const nowActive = (command: TrainingCommand) =>
        command.kind === 'program_save' &&
        (frame.programs ?? []).find(
          (program) => program.id === (frame.programIds[command.targetId] ?? command.targetId),
        )?.isActive;
      const operations = frame.operations.map((operation) =>
        operation.id === id && deadLettered(operation)
          ? {
              ...operation,
              rejected: undefined,
              ...(operation.kind === 'program_save' &&
              operation.program.isActive &&
              !operation.activeHidden &&
              nowActive(operation) === false
                ? { program: { ...operation.program, isActive: false } }
                : {}),
            }
          : operation,
      );
      // The server's save writes the whole row and reopens the injury. When this save was set aside
      // and the injury was resolved after it (the resolve was accepted, so it left the queue), send
      // the resolve again behind the save so the retry cannot reopen it.
      const resolved = frame.injuries?.find((x) => x.id === retried?.targetId)?.resolvedDate;
      if (
        retried?.kind === 'injury_save' &&
        deadLettered(retried) &&
        resolved &&
        !frame.operations.some(
          (x, i) => i > at && x.kind === 'injury_resolve' && x.targetId === retried.targetId,
        )
      ) {
        operations.push(
          commandSchema.parse({
            kind: 'injury_resolve',
            id: this.uuid(),
            targetId: retried.targetId,
            date: resolved,
          }),
        );
      }
      return { ...frame, operations };
    });
    if (dropped) {
      this.versions.programs++;
      this.versions.injuries++;
      this.changed(false, true);
    }
    await this.sync();
  };
  // The person has seen the notices.
  acknowledgeSetAside = async () => {
    if (!this.current.setAside?.length) {
      return;
    }
    await this.commit(({ setAside: _seen, ...frame }) => frame);
  };
  // Discard: that change leaves this phone's queue; the next read shows the server's copy again.
  discardRejected = async (id: string) => {
    const operation = this.current.operations.find((x) => x.id === id && deadLettered(x));
    if (!operation) {
      return;
    }
    await this.commit((frame) => {
      const operations = frame.operations.filter((x) => x.id !== id);
      // With no other change to this program waiting, the phone goes back to the server's copy.
      const alone =
        operation.kind === 'program_save' &&
        !operations.some((x) => x.targetId === operation.targetId);
      const back = alone ? (operation.seen ?? operation) : null;
      const programId = frame.programIds[operation.targetId] ?? operation.targetId;
      return {
        ...frame,
        operations,
        programs:
          back?.base && back.editedFrom && back.editedFrom !== MERGE_FIRST
            ? (frame.programs ?? []).map((program) =>
                program.id === programId
                  ? programSpec.schema.shape.programs.element.parse({
                      ...back.base,
                      id: programId,
                      userId: program.userId,
                      createdAt: program.createdAt,
                      updatedAt: back.editedFrom,
                    })
                  : program,
              )
            : frame.programs,
      };
    });
    this.versions[operation.kind.startsWith('program_') ? 'programs' : 'injuries']++;
    this.changed(false, true);
  };
  cancel() {
    this.cancelled = true;
    this.generation++;
  }
}
