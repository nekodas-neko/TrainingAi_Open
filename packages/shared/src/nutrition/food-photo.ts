// A food's photo travels on every food row, so a read of one day repeats pictures the phone already
// holds (#4429). A read asked with `?photos=versions` sends each picture as a version instead. A food
// has no updated_at, so the version is worked out from the picture itself: the phone gets the same
// answer from the copy it keeps, with nothing stored on either side.
export const PHOTO_VERSIONS_QUERY = { photos: 'versions' } as const
export const FOOD_PHOTOS_PATH = '/api/nutrition/food-items/photos'
/** The most foods one photo request names. */
export const FOOD_PHOTOS_MAX_IDS = 5000

/** Length and FNV-1a. It tells two pictures of one food apart; it is not a security check. */
export function foodPhotoVersion(dataUri: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < dataUri.length; i++) {
    hash = Math.imul(hash ^ dataUri.charCodeAt(i), 0x01000193)
  }
  return `${dataUri.length}-${(hash >>> 0).toString(16)}`
}

/** Whether the request asked for pictures as versions. */
export const wantsPhotoVersions = (request: Request) =>
  new URL(request.url).searchParams.get('photos') === PHOTO_VERSIONS_QUERY.photos

/**
 * The food with its picture replaced by the picture's version. A food with no picture keeps its
 * `imageDataUri: null`, so "there is none" and "it is not here" never read the same.
 */
export function withPhotoVersion<T extends { imageDataUri?: string | null }>(
  food: T,
): T | (Omit<T, 'imageDataUri'> & { photoVersion: string }) {
  if (!food.imageDataUri) return food
  const { imageDataUri, ...rest } = food
  return { ...rest, photoVersion: foodPhotoVersion(imageDataUri) }
}
