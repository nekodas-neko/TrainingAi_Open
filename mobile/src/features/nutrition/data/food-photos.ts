import { z } from 'zod';
import {
  FOOD_PHOTOS_PATH,
  foodPhotoVersion,
} from '@trainingai/shared/nutrition/food-photo';
import type { Food, FoodLog, SavedMeal } from './models.ts';
import type { NutritionState } from './NutritionStore.ts';

// #4429. The day, food list and saved meal reads are asked to leave out the pictures, and this puts
// them back before anything is saved: from the copy the phone holds when the versions match, else
// from one read of just those foods. A row is never saved without its picture, so a read that cannot
// fill one fails whole and leaves what the phone had. A server that does not know the option sends
// the pictures as before, and then there is nothing here to do.

export type PhotoKind = 'logs' | 'foods' | 'meals';
export const carriesFoods = (kind: string): kind is PhotoKind =>
  kind === 'logs' || kind === 'foods' || kind === 'meals';

const photosSchema = z.object({
  photos: z.array(z.object({ id: z.string(), imageDataUri: z.string().nullable() })),
});

type Held = Pick<NutritionState, 'data' | 'operations'>;
type Copy = { id?: unknown; imageDataUri?: unknown };

/**
 * Each food row the phone holds, the library first: it has one row per food, so most searches end
 * there. The saved days hold a copy of the picture's text in every row, so nothing here may gather
 * or hash them all (both happen on the thread that draws).
 */
function* copies({ data, operations }: Held): Generator<Copy> {
  yield* data.foods;
  for (const meal of data.meals) {
    for (const item of meal.items) yield item.foodItem;
  }
  for (const op of operations) {
    if (op.domain === 'food_items') yield op.payload as Copy;
  }
  for (const date in data.days) {
    for (const log of data.days[date]!) yield log.foodItem;
  }
}

/** Whether the phone holds any picture at all, so a read may leave them out. */
export function holdsAPhoto(state: Held) {
  for (const { imageDataUri } of copies(state)) {
    if (typeof imageDataUri === 'string' && imageDataUri) return true;
  }
  return false;
}

const foodsOf = (kind: PhotoKind, answer: unknown): Food[] =>
  kind === 'foods'
    ? (answer as Food[])
    : kind === 'logs'
      ? (answer as FoodLog[]).map((log) => log.foodItem)
      : (answer as SavedMeal[]).flatMap((meal) => meal.items.map((item) => item.foodItem));

/** The answer with every left-out picture put back. */
export async function fillPhotos(
  kind: PhotoKind,
  answer: unknown,
  state: Held,
  /** Versions already worked out, by row, so the picture's text is never kept as a key. */
  versions: WeakMap<object, string>,
  post: (path: string, body: unknown) => Promise<unknown>,
): Promise<unknown> {
  const versionOf = (row: object, uri: string) => {
    let version = versions.get(row);
    if (!version) versions.set(row, (version = foodPhotoVersion(uri)));
    return version;
  };
  const left = foodsOf(kind, answer).filter((food) => typeof food.photoVersion === 'string');
  if (!left.length) return answer;
  const found = new Map<string, string | null>();
  const matched = new Set<string>();
  /** The version still being looked for, by food. */
  const wanted = new Map(left.map((food) => [food.id, food.photoVersion as string]));
  for (const row of copies(state)) {
    const { id, imageDataUri: uri } = row;
    if (typeof id !== 'string' || typeof uri !== 'string') continue;
    const version = wanted.get(id);
    // A version starts with its picture's length, so another length is not worth hashing.
    if (version?.startsWith(`${uri.length}-`) && versionOf(row, uri) === version) {
      found.set(id, uri);
      matched.add(id);
      wanted.delete(id);
      // Before the next copy is touched.
      if (!wanted.size) break;
    }
  }
  if (wanted.size) {
    const { photos } = photosSchema.parse(await post(FOOD_PHOTOS_PATH, { ids: [...wanted.keys()] }));
    for (const photo of photos) found.set(photo.id, photo.imageDataUri);
  }
  const fill = (food: Food): Food => {
    if (typeof food.photoVersion !== 'string') return food;
    const picture = found.get(food.id);
    if (picture === undefined) {
      throw new Error('A food picture could not be read.');
    }
    const { photoVersion, ...rest } = food;
    const filled = { ...rest, imageDataUri: picture } as Food;
    // A picture matched on the phone has the version the server named, so the next read need not
    // work it out again from this row.
    if (matched.has(food.id)) versions.set(filled, photoVersion as string);
    return filled;
  };
  if (kind === 'foods') return (answer as Food[]).map(fill);
  if (kind === 'logs') {
    return (answer as FoodLog[]).map((log) => ({ ...log, foodItem: fill(log.foodItem) }));
  }
  return (answer as SavedMeal[]).map((meal) => ({
    ...meal,
    items: meal.items.map((item) => ({ ...item, foodItem: fill(item.foodItem) })),
  }));
}
