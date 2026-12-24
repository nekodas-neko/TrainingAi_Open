import { shiftDateStr } from '@trainingai/shared/date-utils';
import { homeRecommendationModel } from '../home/data/recommendation-model';
import { homeScoreChips } from '../home/data/score-chips';
import { programDays, trainingDays } from '../home/data/models';
import { widgetEnergyModels } from './energy-hold';
import { hasContent, snapshotIdentity, widgetSnapshot } from './snapshot';

type Chips = Parameters<typeof homeScoreChips>;
type Recommendation = Parameters<typeof homeRecommendationModel>[0];
type Energy = Parameters<typeof widgetEnergyModels>[0];
type Snapshot = Parameters<typeof widgetSnapshot>[0];

/** Everything the snapshot is made from, as the stores and caches hold it: nothing derived yet. */
export type WidgetInputs = {
  userId: string;
  today: string;
  timezone: string;
  readiness: Chips[0] | null | undefined;
  nights: Chips[1];
  battery: Snapshot['battery'];
  catalog: Recommendation['catalog'];
  catalogLoading: boolean;
  trainedDays: Parameters<typeof trainingDays>[0];
  journalWorkouts: Parameters<typeof trainingDays>[1];
  restChoice: Recommendation['restChoice'];
  mood: Recommendation['mood'];
  moodFailed: boolean;
  energyInputs: Energy;
  waterMl: number | null;
  goalMl: number;
  collections: Snapshot['collections'];
};

/**
 * The widget's snapshot as JSON and its identity, or null while there is nothing to draw. The
 * Home maths (score chips, the next-session recommendation, the energy models) runs here, once per
 * debounced write, not on every render of the sync component. `now` is read at the write.
 */
export function buildWidgetSnapshot(
  input: WidgetInputs,
  now: Date = new Date(),
): { json: string; identity: string } | null {
  const { today } = input;
  const nights = input.nights.filter(
    (row) => row.date === today || row.date === shiftDateStr(today, -1),
  );
  const scores = input.readiness ? homeScoreChips(input.readiness, nights, today) : null;
  const recommendation = homeRecommendationModel({
    catalog: input.catalog,
    catalogLoading: input.catalogLoading,
    trained:
      programDays(trainingDays(input.trainedDays, input.journalWorkouts), input.journalWorkouts)[today] ?? [],
    active: input.journalWorkouts.find((value) => value.status === 'active'),
    restChoice: input.restChoice,
    mood: input.mood,
    moodFailed: input.moodFailed,
    today,
  });
  const { budget, energy } = widgetEnergyModels(input.energyInputs);
  const built = widgetSnapshot({
    user: input.userId,
    date: today,
    now,
    timezone: input.timezone,
    scores,
    battery: input.battery,
    recommendation,
    energy,
    budget,
    water: { ml: input.waterMl, goalMl: input.goalMl },
    collections: input.collections,
  });
  return hasContent(built)
    ? { json: JSON.stringify(built), identity: snapshotIdentity(built) }
    : null;
}
