import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { z } from 'zod';
import { ApiError } from '../../account/api/client';
import {
  ingredientsToEntries,
  lookupHitSource,
  scanOriginToSource,
  scannedFoodSource,
  sourceAfterEdit,
  type NewFoodEntry,
} from '@trainingai/shared/nutrition/food-source';
import type { NutritionIngredient } from '@trainingai/shared/types/nutrition';
import { scanSchema, type Scan } from './models';

export class UnidentifiedFood extends Error {}

export function readFoodScan(value: unknown) {
  if (z.object({ error: z.string() }).safeParse(value).success) {
    throw new UnidentifiedFood();
  }
  const multiple = z.object({ candidates: z.array(scanSchema) }).safeParse(value);
  if (multiple.success && multiple.data.candidates.length > 0) {
    return multiple.data.candidates;
  }
  return [scanSchema.parse(value)];
}

/** A recipe answer: the first dish at the top level, more under `candidates`, and the stated yield. */
export function readRecipeScan(value: unknown) {
  if (z.object({ error: z.string() }).safeParse(value).success) {
    throw new UnidentifiedFood();
  }
  return scanSchema
    .extend({
      recipeYield: z.number().nullable().optional(),
      candidates: z.array(scanSchema).optional(),
    })
    .parse(value);
}

/** The photo import's failure line: the paused notice and the other photo failures as food scanning. */
export function recipePhotoError(error: unknown) {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof UnidentifiedFood) {
    return 'No recipe was found in this photo. Try a clearer photo of the whole recipe.';
  }
  return foodScanError(error);
}

export function foodScanError(error: unknown) {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof UnidentifiedFood) {
    return 'No food was identified. Try another photo or describe what you ate.';
  }
  if (error instanceof ApiError) {
    if (error.notice) return error.notice;
    if (error.status === 401 || error.status === 403) {
      return 'Your account could not authorise this analysis. Check your sign-in in Settings.';
    }
    if (error.status === 429) {
      return 'Too many analysis requests. Wait a minute before retrying.';
    }
    if (error.status === 413) {
      return 'The photo is too large to analyse. Try a smaller image.';
    }
    if (error.status === 502) {
      return 'The server’s food-analysis service failed (502). Retry the photo or enter the food by hand.';
    }
    return `Food analysis failed on the server (${error.status}). Your draft is still here.`;
  }
  if (error instanceof z.ZodError) {
    return 'The server returned an unreadable food estimate. Your draft is still here.';
  }
  if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) {
    return 'Food analysis timed out. Check your connection, then retry the photo or enter it by hand.';
  }
  return 'Could not reach food analysis. Check your connection and retry. Your draft is still here.';
}

/** The figures a scan returned, kept so a save can tell whether the person changed them (#2925). */
export type ScanBasis = Pick<
  Scan,
  'calories' | 'proteinG' | 'carbsG' | 'fatG' | 'servingSizeG'
>;

/**
 * The `source` a scanned food is stored under before any edit, as the current app stores it. A name
 * search hit is a database number, not a model's, so it takes `lookupHitSource`.
 */
export function scanSource(scan: Scan): NewFoodEntry['source'] {
  return scan.origin === 'search'
    ? lookupHitSource(scan)
    : scanOriginToSource(scan.origin);
}

export function scanBasis(scan: Scan): ScanBasis {
  const { calories, proteinG, carbsG, fatG, servingSizeG } = scan;
  return { calories, proteinG, carbsG, fatG, servingSizeG };
}

/**
 * A scanned food the person edited is hand-entered, so the scan repair leaves their numbers alone.
 * So is an untouched one with a drink in it that the repair would cut (#5267): a meal of food and drink
 * keeps its origin for its ingredients, and this is the answer for the meal saved as one food.
 */
export function savedSource(
  scanned: string | null,
  basis: ScanBasis | null,
  form: ScanBasis,
  fallback: string,
  ingredients?: NutritionIngredient[],
): string {
  if (!scanned) return fallback;
  const source = sourceAfterEdit(scanned as NewFoodEntry['source'], basis, form);
  return source === 'ai' ? scannedFoodSource(form, ingredients) : source;
}

/** One entry per ingredient, through the same shared split the current app logs. */
export function ingredientEntries(
  ingredients: NutritionIngredient[],
  quantity: number,
  source: string,
) {
  return ingredientsToEntries(ingredients, quantity, source as NewFoodEntry['source']);
}

/** A saved food with this barcode, so a re-scan needs no network (LB-158). */
export function savedBarcodeFood<T extends { barcode?: string | null }>(
  foods: T[],
  code: string,
): T | null {
  return foods.find((food) => !!food.barcode && food.barcode === code) ?? null;
}

/** The barcode route reads `code`; anything else is a 400 that reads as "not found". */
export async function lookupBarcodeScan(
  connection: { get: (path: string, query?: Record<string, string>) => Promise<unknown> },
  code: string,
): Promise<Scan> {
  return scanSchema.parse(await connection.get('/api/nutrition/barcode', { code }));
}

/** The current app's three barcode answers: not in the database, database down, or our failure. */
export function barcodeError(error: unknown): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof ApiError && error.status === 404) {
    return 'No match found. This product isn’t in the database. Try a photo, description or manual entry.';
  }
  if (error instanceof ApiError && error.unavailable) {
    return 'Food database unavailable. Open Food Facts is not responding right now. Scanning a photo still works, and so does entering it manually.';
  }
  if (error instanceof ApiError && error.status === 503) {
    return 'Barcode lookup failed. Try again, or enter the food by hand.';
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many barcode lookups. Wait a minute before retrying.';
  }
  return 'Network error looking up barcode. Check your connection, or enter the food by hand.';
}

/** Retrying cannot help while the AI is paused, so the photo retry is not offered then. */
export function photoRetryAllowed(error: unknown): boolean {
  return !(error instanceof ApiError && !!error.notice);
}

/**
 * The scans of a multi-result photo, for the draft. The draft's own `imageDataUri` already holds
 * the one thumbnail, and choosing a candidate falls back to it, so a candidate carries no copy
 * (one photo is stored once, not once per candidate). Without a thumbnail the scans are kept as
 * read, so a picture a scan came with is not lost.
 */
export function candidatesForDraft(scans: Scan[], thumbnail?: string | null): Scan[] {
  if (!thumbnail) return scans;
  return scans.map(({ imageDataUri: _own, ...rest }) => rest);
}
