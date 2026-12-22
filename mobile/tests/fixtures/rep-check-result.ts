// A made-up engine result for the Rep check result screen (#4906): five reps over a 14 s clip, the second the best.
// Every number here is invented.
import type { RepAnalysis, RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import type { RepPhase } from '@trainingai/shared/workout/rep-check/phases';

const phase = (name: RepPhase['name'], fromMs: number, durationMs: number, measured = true): RepPhase => ({ name, fromMs, toMs: fromMs + durationMs, durationMs, measured });
const knee = (minDeg: number) => ({ minDeg, maxDeg: 175, atPeakDeg: 170, coverage: 1 });
const wristPath = (startMs: number) => ({
  points: [0, 300, 600, 900].map((after, i) => ({ tMs: startMs + after, x: 500 + [0, 12, 20, 4][i]!, y: [900, 700, 500, 900][i]! })),
  widthPx: 20,
  lengthPx: 800,
  coverage: 1,
});
const speed = (rel: number, metersPerS: number | null) => {
  const figure = { pxPerS: 900 * rel, relativeToBest: rel, metersPerS };
  return { meanUp: figure, peakUp: figure };
};

const SCORES = [88, 100, 94, 91, 79];
const SPEEDS = [0.92, 1, 0.96, 0.9, 0.82];

export function madeUpResult({ scale = false }: { scale?: boolean } = {}): RepCheckResult {
  const reps: RepAnalysis[] = SCORES.map((overall, i) => {
    const startMs = 1000 + i * 2500;
    return {
      number: i + 1,
      readable: true,
      startMs,
      endMs: startMs + 2000,
      durationMs: 2000,
      phases: [phase('dip', startMs - 300, 310 - i * 5), phase('drive', startMs, 240 + i * 10), phase('lockout', startMs + 300, 400), phase('lowering', startMs + 700, 820)],
      rangePx: 400,
      rangeM: scale ? 0.5 : null,
      joints: { left_elbow: null, right_elbow: null, left_hip: null, right_hip: null, left_knee: knee(118 + i), right_knee: null },
      paths: { mode: 'wrist_midpoint', midpoint: wristPath(startMs), left: null, right: null, driftPx: 20 },
      driftM: scale ? [0.03, 0.01, 0.02, 0.02, 0.05][i]! : null,
      speed: speed(SPEEDS[i]!, scale ? 1.4 * SPEEDS[i]! : null),
      score: {
        range: [96, 100, 99, 98, 93][i]!,
        tempo: overall,
        path: overall,
        overall,
        isBest: i === 1,
        labels: { range: '', tempo: '', path: i === 1 ? 'Same path as your best rep' : `Path ${10 + i}% wider than your best rep` },
      },
    };
  });
  return {
    profile: { equipmentClass: 'barbell', shape: 'overhead_press', path: 'wrist_midpoint' },
    frameCount: 210,
    durationMs: 14_000,
    reps,
    readableRepCount: 5,
    unreadableRepCount: 0,
    bestRepIndex: 1,
    compared: true,
    unread: [],
    skipped: [],
    heights: Array.from({ length: 141 }, (_, i) => ({ tMs: i * 100, heightPx: 600 + 200 * Math.sin(i / 4), segment: 0 })),
    incompleteTail: null,
    noClearReps: false,
    metersPerPixel: scale ? 0.0025 : null,
  };
}
