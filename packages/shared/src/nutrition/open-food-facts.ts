import type { NutritionScanResult } from '../types/nutrition'
import { hasVisibleCharacter } from '../validation/visible-name'
import { promptSafeLine } from '../ai/untrusted-text'
import { KJ_PER_KCAL } from '../health/hr-energy'

// Mapping an Open Food Facts product to this app's nutrition shape.
//
// Extracted from the barcode route so barcode lookup and text search cannot drift: they read the
// same fields, apply the same per-serving preference, and produce the same units. OFF's numbers are
// per 100 g except for the `_serving` variants, and its `serving_size` is free text ("40g",
// "1 bar (40g)", "250 ml"), so both of those quirks are handled once, here.

/** The longest product name or brand kept. A name goes on to the food log and into the Coach's tool results. */
export const OFF_TEXT_MAX_CHARS = 120

/**
 * #4630: `product_name` and `brands` are typed by whoever edits Open Food Facts, and used to be stored
 * as sent. One line (`promptSafeLine`: no control characters, no newline), at most `OFF_TEXT_MAX_CHARS`
 * characters, and `undefined` when nothing is left so a caller falls back to its own default.
 */
export function cleanOffText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const line = Array.from(promptSafeLine(value)).slice(0, OFF_TEXT_MAX_CHARS).join('').trim()
  return line === '' || !hasVisibleCharacter(line) ? undefined : line
}

export interface OffProduct {
  product_name?: string
  brands?: string
  serving_size?: string
  /** The serving in g or ml as a number; OFF sends it as a number or a numeric string. */
  serving_quantity?: number | string
  nutriments?: Record<string, number | undefined>
  code?: string
  /**
   * BF-35. The ~100px front-of-pack thumbnail, on the same product object the barcode and search
   * calls already fetch — so asking for it costs a field in a query string, not a request.
   *
   * It is a URL, and this app cannot store a URL: `food_items` is read local-first and mirrored into
   * on-device SQLite, where a URL renders nothing in airplane mode. The bytes are fetched once, at
   * item creation, by `fetchOffThumbDataUri` below. Absent on plenty of products; that is normal and
   * BF-32's placeholder tile is the answer.
   */
  image_front_thumb_url?: string
  /** Issue 2219. Any selected image's thumbnail: the fallback for a product with no front image chosen. */
  image_thumb_url?: string
}

/** The thumbnail URL to fetch: the front of pack first, then whatever image the product has. */
export function offThumbUrl(p: OffProduct): string | undefined {
  return p.image_front_thumb_url || p.image_thumb_url || undefined
}

const NUM = String.raw`(\d+(?:[.,]\d+)?)`
// The unit has to be followed by a non-letter, or "1 glass (200 ml)" reads the "g" of "glass" and
// declares the serving to be one gram — which then divides every macro by a hundred. Text search
// made that visible: a list of oat drinks came back as "1 g, 44 kcal".
const GRAMS = new RegExp(`${NUM}\\s*(?:g|gr|gram|grams|gramme|grammes|gramos)(?![a-z])`, 'i')
const MILLILITRES = new RegExp(`${NUM}\\s*(?:ml|millilitres?|milliliters?)(?![a-z])`, 'i')

const num = (s: string) => parseFloat(s.replace(',', '.'))

/**
 * One basis' energy in kcal ('serving' or '100g'): OFF's kcal field, else its kJ one (#5266).
 * `energy_*` is OFF's normalised energy, always in kJ.
 */
function offKcal(n: NonNullable<OffProduct['nutriments']>, basis: 'serving' | '100g'): number | undefined {
  const kcal = n[`energy-kcal_${basis}`]
  if (kcal != null) return kcal
  const kj = n[`energy-kj_${basis}`] ?? n[`energy_${basis}`]
  return kj != null ? kj / KJ_PER_KCAL : undefined
}

/**
 * The serving's grams when they are actually known: the amount in `serving_size` text, else OFF's
 * own `serving_quantity`. Null when neither says, which callers paper over
 * with 100 — and the case where the `*_serving` values must not be trusted, because they are per
 * "1 slice" or "1 cup", not per the 100 that default stands for.
 */
export function knownServingGrams(p: Pick<OffProduct, 'serving_size' | 'serving_quantity'>): number | null {
  const s = p.serving_size ?? ''
  const grams = GRAMS.exec(s)
  if (grams) return num(grams[1])
  const ml = MILLILITRES.exec(s)
  if (ml) return num(ml[1])
  const q = typeof p.serving_quantity === 'string' ? parseFloat(p.serving_quantity) : p.serving_quantity
  return q != null && Number.isFinite(q) && q > 0 ? q : null
}

/** Grams per serving from OFF's free-text `serving_size`, defaulting to 100 g. */
export function servingSizeGrams(servingSize: string | undefined): number {
  return knownServingGrams({ serving_size: servingSize }) ?? 100
}

/**
 * One OFF product as a nutrition result.
 *
 * Returns null when the product carries **no energy field at all** — OFF has many entries that are a
 * name and nothing else, and `null` is how the caller learns the barcode did not resolve. Energy
 * given only in kJ counts (`offKcal`).
 *
 * **Absent and zero are different, and conflating them was LB-15.** The guard used to be
 * `if (!(calories > 0)) return null`, and `perServing` returns `0` for a missing field — so a
 * genuinely calorie-free product (sparkling water, Coke Zero, sugar-free gum, most supplements)
 * came back indistinguishable from an unknown barcode, and the scanner reported the user's real,
 * scannable product as "not found". The question this guard needs to ask is whether the product
 * *carried* an energy value, not what that value was.
 *
 * A negative energy is still rejected. That is corrupt data rather than a calorie-free food, and the
 * old `> 0` test excluded it as a side effect — kept deliberately rather than lost in the fix.
 */
export function offProductToNutrition(p: OffProduct): NutritionScanResult | null {
  const n = p.nutriments ?? {}
  // The `*_serving` values are per the serving, so they only belong with a serving whose grams are
  // known. Without them ("1 slice") the item is stored as 100 g, and every macro has to be per 100 g
  // to match — mixing the two saved "100 g = 80 kcal" for a product that is 250 kcal per 100 g.
  const known = knownServingGrams(p)
  const servingSizeG = known ?? 100
  const scale = servingSizeG / 100
  const useServing = known != null

  const perServing = (servingVal: number | undefined, per100g: number | undefined): number => {
    if (useServing && servingVal != null && servingVal > 0) return servingVal
    if (per100g != null) return per100g * scale
    return 0
  }

  // A kcal figure for 100 g outranks the serving's kJ, which is only for a product with no kcal.
  const servingCounts = useServing && (n['energy-kcal_serving'] != null || n['energy-kcal_100g'] == null)
  const kcalServing = servingCounts ? offKcal(n, 'serving') : undefined
  const kcal100g = offKcal(n, '100g')
  if (kcalServing == null && kcal100g == null) return null

  const calories = Math.round(perServing(kcalServing, kcal100g))
  if (calories < 0) return null

  return {
    name: cleanOffText(p.product_name) ?? 'Unknown product',
    brand: cleanOffText(p.brands),
    servingSizeG,
    calories,
    proteinG: perServing(n['proteins_serving'], n['proteins_100g']),
    carbsG: perServing(n['carbohydrates_serving'], n['carbohydrates_100g']),
    fatG: perServing(n['fat_serving'], n['fat_100g']),
    fiberG: perServing(n['fiber_serving'], n['fiber_100g']) || undefined,
    sugarG: perServing(n['sugars_serving'], n['sugars_100g']) || undefined,
    sodiumMg: useServing && n['sodium_serving'] != null && n['sodium_serving'] > 0
      ? n['sodium_serving'] * 1000
      : n['sodium_100g'] != null ? n['sodium_100g'] * scale * 1000 : undefined,
    satFatG: perServing(n['saturated-fat_serving'], n['saturated-fat_100g']) || undefined,
    confidence: 'high',
    notes: 'From Open Food Facts',
    // Shared by both OFF routes; the barcode route narrows it to 'barcode' after this returns.
    origin: 'search',
  }
}

/** The fields both the barcode and search calls ask OFF for. */
export const OFF_FIELDS = 'code,product_name,brands,serving_size,serving_quantity,nutriments,image_front_thumb_url,image_thumb_url'
export const OFF_USER_AGENT = 'TrainingAI/1.0'

/**
 * Issue 2219. The credit Open Food Facts asks for: its product photos are CC BY-SA 3.0 and its
 * database is ODbL, and both require attribution wherever the data or the pictures are used. A
 * barcode scan now stores the photo on the food item, so the app owes the line. It lives in the
 * About screen (components/more/about-panel.tsx), which every installed build can reach; the
 * diary row stays as it was, because a credit per row would be a layout change to a daily screen.
 */
export const OFF_ATTRIBUTION =
  'Product data and pictures for scanned foods come from Open Food Facts (openfoodfacts.org). ' +
  'The data is under the Open Database Licence and the pictures are CC BY-SA 3.0, contributed by the Open Food Facts community.'

/**
 * Fetch an OFF thumbnail and return it as a capped base64 data URI, or `null`.
 *
 * **Why bytes rather than the URL** (BF-35): `food_items` is read local-first and mirrored into
 * on-device SQLite, so a URL renders nothing in airplane mode — the same reasoning
 * `meal-image.ts` records for `saved_meals.image_data_uri`. The URL is free; making it *renderable*
 * is what costs a request, and it is one request per NEW item, never per render.
 *
 * **Infallible on purpose.** A picture is decoration on a row whose nutrition is already correct, so
 * every failure path — unreachable, non-2xx, wrong content type, oversized, a body that is not an
 * image — returns `null` and leaves BF-32's placeholder in place. It must never be able to fail a
 * food save.
 *
 * The cap is checked against the DECODED size before encoding, so an oversized image is dropped
 * without ever being base64'd; `maxBytes` is the caller's (`FOOD_ITEM_IMAGE_MAX_BYTES`) so this
 * function does not import a nutrition constant it would otherwise have no reason to know.
 */
export async function fetchOffThumbDataUri(
  url: string | undefined,
  maxBytes: number,
  opts?: { signal?: AbortSignal },
): Promise<string | null> {
  if (!isOffImageUrl(url)) return null
  try {
    // Issue 2219. The URL is read out of an Open Food Facts product, and that database is edited by
    // anyone: an unchecked fetch of it is a server-side request to an address a stranger chose. So
    // https and an openfoodfacts.org host only, no redirect (a redirect is how an allowed host
    // hands the request to a disallowed one), and a deadline, because this was awaited inside the
    // scan with no timeout at all.
    const signal = opts?.signal
      ? AbortSignal.any([opts.signal, AbortSignal.timeout(OFF_TIMEOUT_MS)])
      : AbortSignal.timeout(OFF_TIMEOUT_MS)
    const res = await fetch(url, { headers: { 'User-Agent': OFF_USER_AGENT }, signal, redirect: 'error' })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!OFF_THUMB_MIME.includes(type)) return null
    const declared = Number(res.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) return null
    const bytes = await readCapped(res, maxBytes)
    // Checked before encoding: base64 is 4/3 the size, so encoding first to measure would allocate
    // a third more than the thing we are about to throw away.
    if (!bytes || bytes.byteLength === 0 || bytes.byteLength > maxBytes) return null
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return `data:${type};base64,${btoa(binary)}`
  } catch {
    return null
  }
}

/** Only https on openfoodfacts.org or one of its subdomains (images., static.) is ever fetched. */
export function isOffImageUrl(url: string | undefined | null): url is string {
  if (!url) return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !u.port
      && (u.hostname === 'openfoodfacts.org' || u.hostname.endsWith('.openfoodfacts.org'))
  } catch {
    return false
  }
}

/** Read a body but stop at the cap, so a response with no Content-Length cannot be buffered whole. */
async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!res.body?.getReader) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) { await reader.cancel(); return null }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.byteLength }
  return out
}

/** What OFF actually serves for a thumbnail, and what every target can render. */
const OFF_THUMB_MIME = ['image/jpeg', 'image/png', 'image/webp']


export const OFF_TIMEOUT_MS = 9000
export const OFF_RETRY_DELAY_MS = 400

/**
 * One OFF call, with the retry and the failure/absence distinction both callers need.
 *
 * `null` means **OFF itself failed** — unreachable, timed out, or answered 5xx. That is not the same
 * as OFF answering "no such product", and the two must not collapse into one response: rendering
 * "not in the database" during an outage tells the user something false about their food, and they
 * act on it by typing the item in by hand. Measured 2026-08-13, OFF served a 502 downtime page for
 * its whole API while the barcode route reported every scan as `notFound`.
 *
 * A 503 is usually our own rate limiting rather than an outage and clears in well under a second, so
 * it gets one short retry; any other non-2xx is reported as-is and not retried.
 */
export async function offFetchJson<T>(url: string, opts?: { signal?: AbortSignal; revalidateSec?: number; label?: string }): Promise<T | null> {
  const label = opts?.label ?? 'off'
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, OFF_RETRY_DELAY_MS))
    const res = await fetch(url, {
      headers: { 'User-Agent': OFF_USER_AGENT },
      signal: opts?.signal,
      ...(opts?.revalidateSec != null ? { next: { revalidate: opts.revalidateSec } } : {}),
    })
    if (res.ok) return await res.json() as T
    if (res.status !== 503) {
      console.error(`[${label}] Open Food Facts returned`, res.status)
      return null
    }
  }
  console.error(`[${label}] Open Food Facts rate-limited (503) twice`)
  return null
}
