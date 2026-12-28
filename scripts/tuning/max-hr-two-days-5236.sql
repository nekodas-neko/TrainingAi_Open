-- #5236: the export `max-hr-two-days-5236.cjs` counts from. READ-ONLY. It returns one JSON value:
-- readings and seconds per local day and bpm over the profile's window (today and the 90 days
-- before). The result is private health data: keep it off GitHub, paste only what the script prints.
--
--   psql "$DATABASE_URL" -At -f scripts/tuning/max-hr-two-days-5236.sql > export.json
--   the same text through /api/admin/db-query                            (production, the Orchestrator)
--
-- Set all four values in `params` first: the time zone, then from /api/hr-profile `estimatedMax`,
-- `restingHr` and the Cooper peak if a test sets the ceiling (0 if none does). Left NULL, the script
-- refuses the export. The views are row-scoped to the owner.
-- Heart rate is merged as `mergeHrSources` does. A reading's seconds are the gap to the next one, at
-- most 120. The longer gap allowed inside a workout and the sparse-source filter are not applied, so
-- the minutes are close, not exact.
WITH params AS (
  SELECT NULL::text AS tz, NULL::int AS expected_max, NULL::int AS resting_hr, NULL::int AS cooper_peak
),
bounds AS (
  SELECT ((now() AT TIME ZONE tz)::date - 90)::timestamp AT TIME ZONE tz AS from_at FROM params
),
rows_in AS (
  SELECT h.timestamp AS at, h.bpm, COALESCE(h.source, '') AS source
  FROM claude_ro.oura_heartrate h, bounds
  WHERE h.timestamp >= bounds.from_at AND h.timestamp <= now()
),
strap AS (
  SELECT DISTINCT date_bin('10 seconds', at, timestamptz '1970-01-01 00:00:00+00') AS bucket
  FROM rows_in WHERE source = 'chest_strap'
),
merged AS (
  SELECT r.at, r.bpm FROM rows_in r
  WHERE (r.source NOT IN ('health_connect', 'apple_health') OR NOT EXISTS (
          SELECT 1 FROM claude_ro.oura_heartrate d
          WHERE d.source IS DISTINCT FROM 'health_connect' AND d.source IS DISTINCT FROM 'apple_health'
            AND d.timestamp >= r.at - interval '5 minutes' AND d.timestamp <= r.at + interval '5 minutes'))
    AND (r.source = 'chest_strap' OR NOT EXISTS (
          SELECT 1 FROM strap s
          WHERE s.bucket = date_bin('10 seconds', r.at, timestamptz '1970-01-01 00:00:00+00')))
),
timed AS (
  SELECT at, bpm,
         COALESCE(LEAST(extract(epoch FROM lead(at) OVER (ORDER BY at) - at), 120), 0) AS sec
  FROM merged
),
grouped AS (
  SELECT to_char(t.at AT TIME ZONE p.tz, 'YYYY-MM-DD') AS day, t.bpm,
         count(*)::int AS n, round(sum(t.sec))::int AS sec
  FROM timed t CROSS JOIN params p
  GROUP BY 1, 2
)
SELECT json_build_object(
  'expectedMax', p.expected_max, 'restingHr', p.resting_hr, 'cooperPeak', p.cooper_peak,
  'rows', (SELECT COALESCE(json_agg(json_build_array(day, bpm, n, sec)), '[]'::json) FROM grouped)
) AS export
FROM params p;
