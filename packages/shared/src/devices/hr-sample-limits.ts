/**
 * The most RR intervals one uploaded heart-rate sample may carry. `/api/hr-ingest` rejects a
 * longer array, and the phone's strap outbox refuses to save one, so the two cannot drift apart.
 * Keep it in step with `PolarAmbientThinner.MAX_RR_PER_SAMPLE` (Kotlin), which splits a longer
 * window into several samples rather than truncating it.
 *
 * It is a structural cap, not the DoS bound: the route rejects a body over 512 KB before parsing.
 * TN-51 raised it from 16, because a 30-second ambient sample legitimately holds ~30 beats at rest
 * and ~100 at 200 bpm.
 */
export const MAX_RR_PER_SAMPLE = 100

/**
 * How many days the server keeps the raw heart-rate series (`oura_heartrate`) and the beat
 * intervals (`rr_intervals`). The clean-ups delete by these, and `/api/hr-ingest` works out how old a
 * sample it accepts from them, so it never takes in a row the next clean-up would delete.
 */
export const HR_RETENTION_DAYS = 180
export const RR_RETENTION_DAYS = 90
