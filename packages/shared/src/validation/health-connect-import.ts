import { z } from 'zod';
import { HEALTH_IMPORT_MAX_INTERVAL_MS } from '../health/import-limits';
import { validSpo2PctOrNull } from './body-metrics';
import { BREATH_RPM_MAX } from './oura-summary';
/** The types every server that takes native records knows. */
export const olderHealthConnectTypes = [
  'SleepSession',
  'HeartRate',
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'Steps',
  'ActiveCaloriesBurned',
  'Weight',
  // #3044, #2843: stored as activity logs keyed on the record id, not projected into the day.
  'ExerciseSession',
] as const;
/**
 * #4928: newer types. A server that does not know one refuses its records, so the phone reads and
 * sends them only after a sync answer has named them in `acceptedTypes`.
 */
export const askFirstHealthConnectTypes = ['OxygenSaturation', 'RespiratoryRate'] as const;
/** The types the phone asks permission for. */
export const healthConnectTypes = [...olderHealthConnectTypes, ...askFirstHealthConnectTypes] as const;
export type HealthConnectType = (typeof healthConnectTypes)[number];
export const isAskFirstHealthConnectType = (type: string) =>
  (askFirstHealthConnectTypes as readonly string[]).includes(type);
/** The types the server takes. */
export const acceptedHealthConnectTypes = healthConnectTypes;
const at = z.string().datetime({ offset: true });
const id = z.string().min(1).max(200);
const maxima = {
  Steps: 200000,
  ActiveCaloriesBurned: 20000,
  Weight: 500,
  RestingHeartRate: 300,
  HeartRateVariabilityRmssd: 1000,
  OxygenSaturation: 100,
  RespiratoryRate: BREATH_RPM_MAX,
} as const;
const MAX_RECORD_VALUE = Math.max(...Object.values(maxima));
const recordSchema = <const T extends readonly [string, ...string[]]>(types: T) => z
  .object({
    id,
    type: z.enum(types),
    sourcePackage: z.string().min(1).max(200),
    modifiedAt: at,
    start: at,
    end: at,
    recordingMethod: z.number().int().min(0).max(3),
    deviceModel: z.string().max(200).optional(),
    deviceManufacturer: z.string().max(200).optional(),
    value: z.number().finite().nonnegative().max(MAX_RECORD_VALUE).optional(),
    // ExerciseSession only: Health Connect's integer `ExerciseType`, and the writing app's title.
    exerciseType: z.number().int().min(0).max(1000).optional(),
    title: z.string().max(500).optional(),
    points: z
      .array(z.object({ at, bpm: z.number().finite().min(20).max(300) }).strict())
      .max(20000)
      .optional(),
    stages: z
      .array(
        z
          .object({
            start: at,
            end: at,
            kind: z.enum(['unknown', 'awake', 'asleep', 'out_of_bed', 'light', 'deep', 'rem']),
          })
          .strict(),
      )
      .max(10000)
      .optional(),
  })
  .strict()
  .superRefine((raw, ctx) => {
    // The checks are the same whichever list `type` was held to.
    const row = raw as typeof raw & { type: string };
    const start = Date.parse(row.start),
      end = Date.parse(row.end);
    const max = maxima[row.type as keyof typeof maxima];
    if (
      end < start || end - start > HEALTH_IMPORT_MAX_INTERVAL_MS ||
      (max !== undefined && (row.value === undefined || row.value > max)) ||
      (row.type === 'Weight' && (row.value ?? 0) <= 0) ||
      (row.type === 'RestingHeartRate' && (row.value ?? 0) < 20) ||
      (row.type === 'HeartRateVariabilityRmssd' && (row.value ?? 0) <= 0) ||
      (row.type === 'OxygenSaturation' && validSpo2PctOrNull(row.value ?? 0) === null) ||
      (row.type === 'RespiratoryRate' && (row.value ?? 0) <= 0) ||
      (row.type === 'Steps' && !Number.isInteger(row.value)) ||
      (row.type === 'HeartRate' && (!row.points || row.value !== undefined || row.stages)) ||
      (row.type === 'SleepSession' && (!row.stages || row.value !== undefined || row.points)) ||
      (row.type === 'ExerciseSession' &&
        (row.exerciseType === undefined || row.value !== undefined || row.points || row.stages)) ||
      (row.type !== 'ExerciseSession' && (row.exerciseType !== undefined || row.title !== undefined)) ||
      (max !== undefined && (row.points || row.stages)) ||
      row.points?.some((point) => Date.parse(point.at) < start || Date.parse(point.at) > end) ||
      row.stages?.some(
        (stage) =>
          Date.parse(stage.start) < start ||
          Date.parse(stage.end) > end ||
          Date.parse(stage.end) <= Date.parse(stage.start),
      )
    ) {
      ctx.addIssue({ code: 'custom', message: 'Invalid Health Connect measurement' });
    }
  });
/** A record as the phone reads and queues it. */
export const healthConnectRecord = recordSchema(healthConnectTypes);
/** A record as the server takes it (`acceptedHealthConnectTypes`). */
export const acceptedHealthConnectRecord = recordSchema(acceptedHealthConnectTypes);
export const healthConnectBatch = z
  .object({
    records: z.array(healthConnectRecord).max(100),
    deleted: z.array(id).max(500),
  })
  .strict()
  .superRefine((batch, ctx) => {
    const records = new Set(batch.records.map((row) => row.id));
    if (
      records.size !== batch.records.length ||
      new Set(batch.deleted).size !== batch.deleted.length ||
      batch.deleted.some((key) => records.has(key))
    ) {
      ctx.addIssue({ code: 'custom', message: 'Duplicate health record identity' });
    }
  });
export type HealthConnectRecord = z.infer<typeof healthConnectRecord>;
export type HealthConnectBatch = z.infer<typeof healthConnectBatch>;
export type AcceptedHealthConnectRecord = z.infer<typeof acceptedHealthConnectRecord>;
export type AcceptedHealthConnectBatch = { records: AcceptedHealthConnectRecord[]; deleted: string[] };

/** The outer shape of a native batch, with each record left to be judged on its own. */
const healthConnectEnvelope = z
  .object({ records: z.array(z.unknown()).max(100), deleted: z.array(id).max(500) })
  .strict();
export type HealthConnectRejection = { id: string | null; reason: string };

/**
 * #2828 N3. Splits a `/api/health-connect/sync` body into the records that can be stored and the ones
 * that cannot, with a reason each. Judging the batch as a whole meant one record the server's schema
 * refused (a newer server than the phone's bundle, say) failed all of it with a 400, and the phone
 * retried that same head-of-queue batch forever. Only a body that is not a batch at all is `null`.
 * A duplicate id keeps its first copy, and a record also listed in `deleted` is refused, so what
 * comes back is a batch that can be stored. The server passes `acceptedHealthConnectRecord`; left out,
 * records are held to the phone's list.
 */
type HealthConnectSplit<R> = {
  batch: { records: R[]; deleted: string[] };
  rejected: HealthConnectRejection[];
} | null;
export function splitHealthConnectBatch(body: unknown): HealthConnectSplit<HealthConnectRecord>;
export function splitHealthConnectBatch<R extends { id: string }>(
  body: unknown,
  record: z.ZodType<R>,
): HealthConnectSplit<R>;
export function splitHealthConnectBatch(
  body: unknown,
  record: z.ZodType<{ id: string }> = healthConnectRecord,
): HealthConnectSplit<{ id: string }> {
  const envelope = healthConnectEnvelope.safeParse(body);
  if (!envelope.success || new Set(envelope.data.deleted).size !== envelope.data.deleted.length)
    return null;
  const deleted = new Set(envelope.data.deleted);
  const seen = new Set<string>();
  const records: { id: string }[] = [];
  const rejected: HealthConnectRejection[] = [];
  for (const raw of envelope.data.records) {
    const parsed = record.safeParse(raw);
    if (!parsed.success) {
      const rawId = (raw as { id?: unknown } | null)?.id;
      rejected.push({
        id: typeof rawId === 'string' && id.safeParse(rawId).success ? rawId : null,
        reason: parsed.error.issues[0]?.message ?? 'Invalid Health Connect measurement',
      });
    } else if (seen.has(parsed.data.id)) {
      rejected.push({ id: parsed.data.id, reason: 'Duplicate health record identity' });
    } else if (deleted.has(parsed.data.id)) {
      rejected.push({ id: parsed.data.id, reason: 'Record is also deleted in this batch' });
    } else {
      seen.add(parsed.data.id);
      records.push(parsed.data);
    }
  }
  return { batch: { records, deleted: envelope.data.deleted }, rejected };
}
