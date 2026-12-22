import type { RepAnalysis, RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { deepestKneeDeg, type WristPath } from '@trainingai/shared/workout/rep-check/angles';
import type { PhaseName } from '@trainingai/shared/workout/rep-check/phases';
import { plural } from '@trainingai/shared/format/plural';
import { clipSeconds } from './rep-check-flow';

/**
 * The words of the Rep check result (#4906, layout B). Every number is the rep maths' own; this only rounds and
 * words it. A figure the maths could not give for this clip is left out, never shown as 0 or a dash. A rep is only
 * ever set against the person's own best rep in the clip.
 */

export const SCORES_NOTE = 'Scores compare each rep with your best rep in this clip, never with a standard.';
export const PLATE_NOTE = 'Plate seen face-on, so speeds are in m/s.';
export const CHART_LABEL = 'Bar height';
export const UNREADABLE_LINE = 'This rep could not be read.';
export const PLAY_LABEL = 'Play the path';
export const HIDE_LABEL = 'Hide the path';
export const PATH_CHART_LABEL = 'Bar path';
export const BEST_LINE = 'Your best rep in this clip';

const PHASE_LABEL: Record<PhaseName, string> = { dip: 'Dip', drive: 'Drive', lockout: 'Lockout', lowering: 'Lower', up: 'Up', down: 'Down' };

export type Figure = { label: string; value: string };
export type RepDetail = { title: string; vsBest: string | null; phases: Figure[]; figures: Figure[] };

export function resultSubtitle(lift: string, reps: number, clipMs: number | null): string {
  const parts = [lift, plural(reps, 'rep', 'reps')];
  if (clipMs !== null) parts.push(`clip of ${clipSeconds(clipMs)}`);
  return parts.join(' · ');
}

/** The rep shown first: the best one; with nothing to compare, the first that could be read. */
export function firstRepIndex(result: RepCheckResult): number {
  return result.bestRepIndex ?? Math.max(0, result.reps.findIndex((rep) => rep.readable));
}

function againstBest(rep: RepAnalysis): string | null {
  if (!rep.score) return null;
  if (rep.score.isBest) return BEST_LINE;
  const short = 100 - rep.score.overall;
  return short > 0 ? `${short}% short of your best` : 'Level with your best rep';
}

function speedFigure(rep: RepAnalysis): string | null {
  const peak = rep.speed?.peakUp;
  if (!peak) return null;
  if (peak.metersPerS !== null) return `${peak.metersPerS.toFixed(2)} m/s`;
  if (peak.relativeToBest === null) return null;
  const slower = Math.round((1 - peak.relativeToBest) * 100);
  if (slower === 0) return 'Same as your best rep';
  return slower > 0 ? `${slower}% slower than your best rep` : `${-slower}% faster than your best rep`;
}

/** Centimetres with a plate to measure by; otherwise the maths' own words against the best rep. */
function pathFigure(rep: RepAnalysis): string | null {
  if (rep.driftM !== null) {
    const cm = Math.round(rep.driftM * 100);
    return cm < 1 ? 'Under 1 cm' : `${cm} cm`;
  }
  return rep.score?.labels.path ?? null;
}

export function repDetail(rep: RepAnalysis): RepDetail {
  const title = `Rep ${rep.number}`;
  if (!rep.readable) return { title, vsBest: null, phases: [], figures: [] };
  const knee = rep.joints ? deepestKneeDeg(rep.joints) : null;
  const figures: [string, string | null][] = [
    ['Fastest bar speed', speedFigure(rep)],
    ['Dip depth, knee angle', knee === null ? null : `${Math.round(knee)}°`],
    ['Bar path off the line', pathFigure(rep)],
    ['Range against your best', rep.score ? `${rep.score.range}%` : null],
  ];
  return {
    title,
    vsBest: againstBest(rep),
    phases: (rep.phases ?? [])
      .filter((phase) => phase.measured)
      .map((phase) => ({ label: PHASE_LABEL[phase.name], value: `${(phase.durationMs / 1000).toFixed(2)} s` })),
    figures: figures.flatMap(([label, value]) => (value === null ? [] : [{ label, value }])),
  };
}

/** The wrists' path through one rep: one for a bar, one per hand for dumbbells, none when it was not seen. */
export function repPathsDrawn(rep: RepAnalysis | undefined): WristPath[] {
  const paths = rep?.paths;
  return paths ? [paths.midpoint, paths.left, paths.right].filter((path): path is WristPath => path !== null) : [];
}

export function chartSpokenLabel(result: RepCheckResult, selected: number, tracing: boolean): string {
  const rep = result.reps[selected];
  if (tracing && rep) return `Bar path of rep ${rep.number}, side to side and up and down`;
  return `Bar height over the clip, ${plural(result.reps.length, 'rep', 'reps')}${rep ? `, rep ${rep.number} highlighted` : ''}`;
}
