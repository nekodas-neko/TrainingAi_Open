import { MOVED_TRIALS, TRIALS, TRIAL_GROUPS, TRIAL_IDS, TRIAL_JOINS, type MovedTrial, type TrialGroupId } from '../registry.ts';
import type { TrialState } from './trial-state.ts';

/** What the hub lists and counts (#4925). Pure, so the header, the group rows and More cannot disagree. */

export const countOn = (state: TrialState) => TRIAL_IDS.filter((id) => state[id].on).length;

/** The hub's subtitle. Until the switches are read, only the number there is to try is known. */
export const hubSubtitle = (state: TrialState | null, fresh = 0) =>
  state ? `${countOn(state)} on of ${TRIAL_IDS.length} to try${fresh ? ` · ${fresh} new` : ''}` : `${TRIAL_IDS.length} to try`;

/** Whether two states give the same counts, so a screen that only counts need not draw again. */
export const sameOnCount = (shown: TrialState, next: TrialState) => countOn(shown) === countOn(next);

/** The line under Trials on More. */
export const moreTrialsLine = (state: TrialState | null) =>
  state ? `${countOn(state)} on · ${TRIAL_IDS.length} to try` : `${TRIAL_IDS.length} to try`;

/** Under a group's name; how many are on is drawn beside it, in `onLine`'s words. */
export const groupLine = (total: number, fresh: number) => `${total} Trials${fresh ? ` · ${fresh} new` : ''}`;

export const onLine = (on: number) => `${on} on`;

/** What TalkBack reads for a group row in one stop; the row's own state adds expanded or collapsed. */
export const groupSpoken = (name: string, total: number, on: number, fresh: number) =>
  `${name}, ${total} Trials, ${on} on${fresh ? `, ${fresh} new` : ''}`;

// A typed ' finds the ’ the names are written with.
const fold = (text: string) => text.replace(/’/g, "'").toLowerCase();

type Trial = (typeof TRIALS)[number];

/** What a search looks in: the name and sentence, and the names of the Trials a joined one replaced. */
const searched = (trial: Trial) => [
  trial.name,
  trial.sentence,
  ...TRIAL_JOINS.filter((join) => join.into === trial.id).flatMap((join) => join.from.map((old) => old.name)),
];

export type HubItem =
  | { kind: 'group'; key: string; group: TrialGroupId; name: string; total: number; on: number; fresh: number; open: boolean; toggles: boolean }
  | { kind: 'trial'; key: string; trial: Trial }
  /** A search hit on a Trial that moved out: it says where it went. */
  | { kind: 'moved'; key: string; moved: MovedTrial };

/**
 * The rows of the hub, in order. With no search and no filter: each group's row, and the Trials of the open
 * ones. While searching or filtering to On: the matching Trials under their group's row, whatever is open,
 * and a group with no match is left out. A search also finds a Trial that moved out, under the group it was in.
 */
export function hubItems({
  state,
  open,
  query,
  onOnly,
  isNew,
}: {
  state: TrialState;
  open: readonly TrialGroupId[];
  query: string;
  onOnly: boolean;
  isNew: (id: (typeof TRIALS)[number]['id']) => boolean;
}): HubItem[] {
  const needle = fold(query.trim());
  const filtering = needle !== '' || onOnly;
  return TRIAL_GROUPS.flatMap(({ id, name }): HubItem[] => {
    const trials = TRIALS.filter((trial) => trial.group === id);
    const shown = filtering
      ? trials.filter((trial) => (!onOnly || state[trial.id].on) && searched(trial).some((text) => fold(text).includes(needle)))
      : open.includes(id)
        ? trials
        : [];
    // A moved Trial has no switch, so it is never among the ones on.
    const moved = needle && !onOnly ? MOVED_TRIALS.filter((entry) => entry.group === id && fold(entry.name).includes(needle)) : [];
    if (filtering && shown.length === 0 && moved.length === 0) return [];
    const header: HubItem = {
      kind: 'group',
      key: `group:${id}`,
      group: id,
      name,
      total: trials.length,
      on: trials.filter((trial) => state[trial.id].on).length,
      fresh: trials.filter((trial) => isNew(trial.id)).length,
      open: filtering || open.includes(id),
      toggles: !filtering,
    };
    return [
      header,
      ...shown.map((trial): HubItem => ({ kind: 'trial', key: trial.id, trial })),
      ...moved.map((entry): HubItem => ({ kind: 'moved', key: `moved:${entry.id}`, moved: entry })),
    ];
  });
}
