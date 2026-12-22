import { z } from 'zod';
import type { RepAnalysis, RepCheckResult } from '@trainingai/shared/workout/rep-check/analyse';
import { deepestKneeDeg } from '@trainingai/shared/workout/rep-check/angles';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';

/**
 * What "Keep the numbers" keeps (#4906): the figures of one result, on this phone under the account's key, for 14
 * days. Numbers only: no video, frame, path picture, lift name or file address. Nobody typed them, so what cannot
 * be read back is dropped rather than protected.
 */
export const KEPT_KEY = 'trials.rep-check.v1';
export const KEEP_MS = 14 * 86_400_000;
const MAX_KEPT = 50;

const figure = z.number().finite().optional();
const repSchema = z.object({
  number: z.number().finite(),
  score: figure,
  range: figure,
  dipMs: figure,
  driveMs: figure,
  lockoutMs: figure,
  loweringMs: figure,
  upMs: figure,
  downMs: figure,
  speedMps: figure,
  speedToBest: figure,
  kneeDeg: figure,
  driftM: figure,
});
const keptSchema = z.object({ keptAt: z.number().finite(), clipMs: z.number().finite(), reps: z.array(repSchema) });
export type KeptRep = z.infer<typeof repSchema>;
export type KeptResult = z.infer<typeof keptSchema>;

function keptRep(rep: RepAnalysis): KeptRep {
  const kept: Record<string, number | null | undefined> = {
    number: rep.number,
    score: rep.score?.overall,
    range: rep.score?.range,
    speedMps: rep.speed?.peakUp.metersPerS,
    speedToBest: rep.speed?.peakUp.relativeToBest,
    kneeDeg: rep.joints ? deepestKneeDeg(rep.joints) : null,
    driftM: rep.driftM,
  };
  for (const phase of rep.phases ?? []) if (phase.measured) kept[`${phase.name}Ms`] = phase.durationMs;
  return Object.fromEntries(Object.entries(kept).filter(([, value]) => typeof value === 'number')) as KeptRep;
}

export const keptResult = (result: RepCheckResult, clipMs: number, keptAt: number): KeptResult => ({
  keptAt,
  clipMs,
  reps: result.reps.map(keptRep),
});

/** The entries still inside their 14 days, newest first; anything unreadable counts as nothing. */
export function liveKept(raw: string | null, now: number): KeptResult[] {
  let saved: unknown;
  try {
    saved = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((entry) => {
    const parsed = keptSchema.safeParse(entry);
    return parsed.success && now - parsed.data.keptAt < KEEP_MS ? [parsed.data] : [];
  });
}

// One write at a time, so a prune never overwrites a result being kept.
let queue: Promise<unknown> = Promise.resolve();
function inTurn(work: () => Promise<void>): Promise<void> {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run;
}

export function keepResult(storage: ScopedStorage, entry: KeptResult): Promise<void> {
  return inTurn(async () => {
    const kept = [entry, ...liveKept(await storage.get(KEPT_KEY), entry.keptAt)].slice(0, MAX_KEPT);
    await storage.set(KEPT_KEY, JSON.stringify(kept));
  });
}

/** Takes what has passed its 14 days off the phone. */
export function pruneKept(storage: ScopedStorage, now: number): Promise<void> {
  return inTurn(async () => {
    const raw = await storage.get(KEPT_KEY);
    if (raw === null) return;
    const live = liveKept(raw, now);
    if (live.length === 0) await storage.remove(KEPT_KEY);
    else if (JSON.stringify(live) !== raw) await storage.set(KEPT_KEY, JSON.stringify(live));
  });
}
