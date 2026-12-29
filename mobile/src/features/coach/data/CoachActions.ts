import { failureLine, isClockFailure } from '../../../core/sync/clock.ts';
import { COACH_TARGET_GONE_TEXT } from '@trainingai/shared/coach/patch';
import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import {
  CoachPatchSchema,
  fieldsMatchDomain,
  hasUniqueChangeIds,
  FIELD_LABEL,
  REP_RANGE_REQUESTS,
  WHOLE_GOAL_FIELDS,
  type CoachPatch,
  type PatchChange,
} from './patch.ts';
import {
  applySchema,
  CoachApplyOutcomeError,
  coachPaths,
  historySpec,
  previewSchema,
} from './models.ts';
import { ApiError } from '../../account/api/client.ts';
import { alreadyUndone } from './appliedUndo.ts';

/** The patch cut to the rows left switched on: what Apply would write, so what to measure (#4404). */
export function acceptedPatch(patch: CoachPatch, acceptedChangeIds: string[]): CoachPatch {
  return { ...patch, changes: patch.changes.filter((c) => acceptedChangeIds.includes(c.id)) } as CoachPatch;
}

/** What the card says for an Apply the server may or may not have written (#4404). */
export const APPLIED_BY_CHECK =
  'Change applied. We confirmed it by checking, so there is no Undo for it here.';
const UNKNOWN_TEXT =
  'We could not tell whether this change was applied. Check again before applying it.';
const MAYBE_APPLIED_TEXT =
  'This change may have been applied, but we cannot confirm it from here. Check your goals, program or injury list before doing anything else, or ask Coach for a fresh suggestion.';
const NOT_APPLIED_TEXT = 'This change was not applied. Tap Apply to try again.';

/** The server may have written even though no clean answer came back: no response, a 5xx, a
 *  timeout, or a 200 the phone could not read. A 4xx is the server refusing before any write. */
function outcomeUnknown(failure: unknown) {
  if (isClockFailure(failure)) return false;
  if (!(failure instanceof ApiError)) return true;
  return failure.status === 0 || failure.status === 408 || failure.status >= 500;
}

/**
 * Fields only a server from #4415 on compares: an injury's area and recovered flag, a removed
 * exercise. An older server is silent about them, so "no drift entry" there says nothing; a newer one
 * is silent when the stored value is still `from`, and its resolve never reports the area. Silence
 * looks the same in all three cases, so each of these rows is read only from its own entry (#4414);
 * with no entry of its own, "cannot tell".
 */
const NEWLY_COMPARED: Partial<Record<CoachPatch['domain'], readonly string[]>> = {
  injury: ['muscleName', 'resolved'],
  session_exercise: ['removed'],
};
/**
 * A new lift's muscles and equipment are advisory (#4414). The server compares those lists exactly, in
 * order, against the library entry, so an entry edited after the swap landed reads "not holding" for a
 * swap that did land. They therefore never decide the verdict: the swap itself (`exerciseName`) does,
 * and the library entry is written before the swap, so a landed swap means the entry exists. That cannot
 * give a false "not applied". If only
 * advisory rows are accepted, nothing decides and the answer is "cannot tell".
 */
const ADVISORY: Partial<Record<CoachPatch['domain'], readonly string[]>> = {
  session_exercise: ['newExerciseMuscles', 'newExerciseEquipment'],
};
type RowVerdict = 'holds' | 'not' | 'unknown';
/** A value as the server compares it: nothing is nothing, and a whole-number field is the rounded value. */
function sameAsServer(field: string, value: unknown) {
  if (value === null || value === undefined || value === '' || value === '—') return '';
  return WHOLE_GOAL_FIELDS.has(field) && Number.isFinite(Number(value))
    ? String(Math.round(Number(value)))
    : String(value);
}
const isNewlyCompared = (patch: CoachPatch, field: string) => !!NEWLY_COMPARED[patch.domain]?.includes(field);
function rowVerdict(
  patch: CoachPatch,
  change: PatchChange,
  preview: z.infer<typeof previewSchema>,
): RowVerdict {
  const want = sameAsServer(change.field, change.to);
  const entry = preview.drift.find((d) => d.changeId === change.id);
  if (entry) return sameAsServer(change.field, entry.actual) === want ? 'holds' : 'not';
  // For these fields only the field's own entry is an answer. An entry for a sibling proves nothing:
  // a resolve reports `resolved` and never the area it was named by, so "no area entry" beside it is
  // silence, not "the area did not change".
  if (isNewlyCompared(patch, change.field)) return 'unknown';
  // No entry: the stored value equals `from`, which says "not applied" unless `from` is the proposal.
  return sameAsServer(change.field, change.from) === want ? 'unknown' : 'not';
}

export class CoachActions {
  private writing = false;
  constructor(
    readonly resources: WorkoutResources,
    private onChanged: () => void,
    private pending: (domain: CoachPatch['domain']) => boolean = () => false,
  ) {}
  async preview(patch: CoachPatch) {
    let answer: unknown;
    try {
      answer = await this.resources.connection.post('/api/coach/preview', CoachPatchSchema.parse(patch));
    } catch (error) {
      // #5149: "not found" is a target that is not there at all: the card says so and offers no Apply.
      if ((error as { status?: number })?.status !== 404) throw error;
      answer = {
        consequences: [{ kind: 'warn', text: COACH_TARGET_GONE_TEXT }],
        drift: [], refusal: COACH_TARGET_GONE_TEXT, gone: true, target: null,
      };
    }
    return previewSchema.parse(answer);
  }
  async apply(patch: CoachPatch, acceptedChangeIds: string[]) {
    const valid = CoachPatchSchema.parse(patch);
    if (this.pending(valid.domain)) throw new ApiError(409, 'pending_local_changes');
    if (
      ['session_exercise', 'program_phase', 'early_deload', 'injury'].includes(valid.domain) &&
      (this.resources.changes.pendingFor('/api/workout-templates').length ||
        this.resources.changes.pendingFor('/api/injuries').length)
    ) {
      throw new ApiError(409, 'pending_local_changes');
    }
    if (
      !fieldsMatchDomain(valid) ||
      !hasUniqueChangeIds(valid) ||
      !acceptedChangeIds.length ||
      new Set(acceptedChangeIds).size !== acceptedChangeIds.length ||
      acceptedChangeIds.some((id) => !valid.changes.some((change) => change.id === id))
    ) {
      throw new Error('Ask Coach for a fresh suggestion.');
    }
    // A relative rep request is only ever applied as the range the preview worked out (#3896).
    if (
      valid.changes.some(
        (change) =>
          acceptedChangeIds.includes(change.id) &&
          change.field === 'repRange' &&
          (REP_RANGE_REQUESTS as readonly string[]).includes(change.to),
      )
    ) {
      throw new Error('Ask Coach for a fresh suggestion.');
    }
    if (this.writing) return null;
    this.writing = true;
    try {
      let result;
      try {
        result = applySchema.parse(
          await this.resources.connection.post('/api/coach/apply', {
            patch: valid,
            acceptedChangeIds,
          }),
        );
      } catch (failure) {
        if (!outcomeUnknown(failure)) throw failure;
        // The write may have landed. Ask the server what it holds before saying anything, and
        // never send the request again from here.
        return await this.settle(valid, acceptedChangeIds, failure);
      }
      this.changed();
      return result;
    } finally {
      this.writing = false;
    }
  }
  /** The check after an Apply of unknown outcome, run on its own. It never writes (#4404). */
  async check(patch: CoachPatch, acceptedChangeIds: string[]) {
    const valid = CoachPatchSchema.parse(patch);
    if (this.writing) return null;
    this.writing = true;
    try {
      return await this.settle(valid, acceptedChangeIds, null);
    } finally {
      this.writing = false;
    }
  }
  /**
   * Decide what happened from the server's own state: the preview's drift is measured against the
   * stored values, so a row whose stored value is the proposed one has been applied. `failure` is
   * the apply error to keep when nothing was written; null means the person asked for the check.
   */
  private async settle(patch: CoachPatch, acceptedChangeIds: string[], failure: unknown) {
    // Whatever the outcome, the caches the Coach reads may be behind the server.
    this.resources.invalidate(coachPaths);
    let preview;
    try {
      preview = await this.preview(patch);
    } catch (error) {
      throw new CoachApplyOutcomeError('unknown', failureLine(error, UNKNOWN_TEXT));
    }
    // #5149: a deleted target measures nothing, so it says nothing about whether the write landed.
    if (preview.gone) throw new CoachApplyOutcomeError('unknown', UNKNOWN_TEXT);
    const accepted = patch.changes.filter((c) => acceptedChangeIds.includes(c.id));
    const decisive = accepted.filter((c) => !ADVISORY[patch.domain]?.includes(c.field));
    const verdicts = decisive.map((c) => ({ c, v: rowVerdict(patch, c, preview) }));
    if (!verdicts.length) verdicts.push({ c: accepted[0], v: 'unknown' });
    // One row that cannot be told makes the whole answer "not known": never "not applied" about it.
    if (verdicts.some(({ v }) => v === 'unknown')) {
      this.changed();
      throw new CoachApplyOutcomeError('undetermined', MAYBE_APPLIED_TEXT);
    }
    const held = verdicts.filter(({ v }) => v === 'holds').map(({ c }) => c);
    if (held.length === verdicts.length) {
      this.changed();
      return { changeId: null, summary: APPLIED_BY_CHECK };
    }
    if (held.length === 0) {
      void this.resources.refreshVisible();
      throw failure ?? new CoachApplyOutcomeError('not_applied', NOT_APPLIED_TEXT);
    }
    this.changed();
    const names = (rows: PatchChange[]) => rows.map((c) => FIELD_LABEL[c.field]).join(', ');
    throw new CoachApplyOutcomeError(
      'partial',
      `Only part of this change went through. Changed: ${names(held)}. Not changed: ${names(
        verdicts.filter(({ v }) => v !== 'holds').map(({ c }) => c),
      )}. Ask Coach for a fresh suggestion.`,
    );
  }
  async undo(id: string) {
    if (this.writing) return false;
    this.writing = true;
    try {
      try {
        await this.resources.connection.post(`/api/coach/apply/${z.uuid().parse(id)}/undo`, {});
      } catch (error) {
        // #5123: undone elsewhere since the row was drawn. Refreshed and shown as undone, like a success.
        if (!alreadyUndone(error)) throw error;
      }
      const history = this.resources.state(historySpec).data;
      if (history)
        await this.resources
          .replace(historySpec, {
            ...history,
            changes: history.changes.map((change) =>
              change.id === id ? { ...change, undoneAt: new Date().toISOString() } : change,
            ),
          })
          .catch(() => {});
      this.changed();
      return true;
    } finally {
      this.writing = false;
    }
  }
  private changed() {
    this.resources.invalidate(coachPaths);
    this.onChanged();
    void this.resources.refreshVisible();
  }
}
