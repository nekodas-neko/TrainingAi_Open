import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import {
  CoachPatchSchema,
  fieldsMatchDomain,
  hasUniqueChangeIds,
  REP_RANGE_REQUESTS,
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
import { FIELD_LABEL } from './patch.ts';
import { ApiError } from '../../account/api/client.ts';

/** The patch cut to the rows left switched on: what Apply would write, so what to measure (#4404). */
export function acceptedPatch(patch: CoachPatch, acceptedChangeIds: string[]): CoachPatch {
  return { ...patch, changes: patch.changes.filter((c) => acceptedChangeIds.includes(c.id)) } as CoachPatch;
}

/** What the card says for an Apply the server may or may not have written (#4404). */
export const APPLIED_BY_CHECK = 'Change applied';
const UNKNOWN_TEXT =
  'We could not tell whether this change was applied. Check again before applying it.';
const NOT_APPLIED_TEXT = 'This change was not applied. Tap Apply to try again.';

/** The server may have written even though no clean answer came back: no response, a 5xx, a
 *  timeout, or a 200 the phone could not read. A 4xx is the server refusing before any write. */
function outcomeUnknown(failure: unknown) {
  if (!(failure instanceof ApiError)) return true;
  return failure.status === 0 || failure.status === 408 || failure.status >= 500;
}

export class CoachActions {
  private writing = false;
  constructor(
    readonly resources: WorkoutResources,
    private onChanged: () => void,
    private pending: (domain: CoachPatch['domain']) => boolean = () => false,
  ) {}
  async preview(patch: CoachPatch) {
    return previewSchema.parse(
      await this.resources.connection.post('/api/coach/preview', CoachPatchSchema.parse(patch)),
    );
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
    } catch {
      throw new CoachApplyOutcomeError('unknown', UNKNOWN_TEXT);
    }
    const accepted = patch.changes.filter((c) => acceptedChangeIds.includes(c.id));
    const holds = (c: PatchChange) =>
      preview.drift.some((d) => d.changeId === c.id && d.actual === String(c.to));
    const held = accepted.filter(holds);
    if (held.length === accepted.length) {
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
        accepted.filter((c) => !holds(c)),
      )}. Ask Coach for a fresh suggestion.`,
    );
  }
  async undo(id: string) {
    if (this.writing) return false;
    this.writing = true;
    try {
      await this.resources.connection.post(`/api/coach/apply/${z.uuid().parse(id)}/undo`, {});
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
