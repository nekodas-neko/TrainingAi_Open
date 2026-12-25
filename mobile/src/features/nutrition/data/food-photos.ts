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

/** Every picture the phone holds, by food: saved days, the library, saved meals and the queue. */
export function heldPhotos({ data, operations }: Pick<NutritionState, 'data' | 'operations'>) {
  const held = new Map<string, Set<string>>();
  const hold = (id: unknown, uri: unknown) => {
    if (typeof id !== 'string' || typeof uri !== 'string' || !uri) return;
    const pictures = held.get(id);
    if (pictures) pictures.add(uri);
    else held.set(id, new Set([uri]));
  };
  for (const logs of Object.values(data.days)) {
    for (const log of logs) hold(log.foodItem.id, log.foodItem.imageDataUri);
  }
  for (const food of data.foods) hold(food.id, food.imageDataUri);
  for (const meal of data.meals) {
    for (const item of meal.items) hold(item.foodItem.id, item.foodItem.imageDataUri);
  }
  for (const op of operations) {
    if (op.domain === 'food_items') hold(op.payload.id, op.payload.imageDataUri);
  }
  return held;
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
  held: Map<string, Set<string>>,
  /** Versions already worked out, by picture. */
  versions: Map<string, string>,
  post: (path: string, body: unknown) => Promise<unknown>,
): Promise<unknown> {
  const versionOf = (uri: string) => {
    let version = versions.get(uri);
    if (!version) versions.set(uri, (version = foodPhotoVersion(uri)));
    return version;
  };
  const left = foodsOf(kind, answer).filter((food) => typeof food.photoVersion === 'string');
  if (!left.length) return answer;
  const found = new Map<string, string | null>();
  const wanted = new Set<string>();
  for (const food of left) {
    const match = [...(held.get(food.id) ?? [])].find((uri) => versionOf(uri) === food.photoVersion);
    if (match) found.set(food.id, match);
    else wanted.add(food.id);
  }
  if (wanted.size) {
    const { photos } = photosSchema.parse(await post(FOOD_PHOTOS_PATH, { ids: [...wanted] }));
    for (const photo of photos) found.set(photo.id, photo.imageDataUri);
  }
  const fill = (food: Food): Food => {
    if (typeof food.photoVersion !== 'string') return food;
    const picture = found.get(food.id);
    if (picture === undefined) {
      throw new Error('A food picture could not be read.');
    }
    const { photoVersion: _, ...rest } = food;
    return { ...rest, imageDataUri: picture } as Food;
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
