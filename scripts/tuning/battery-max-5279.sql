-- #5279: the export `battery-max-5279.cjs` counts from. READ-ONLY. It returns one JSON value: each
-- local day's stored Body Battery peak and resting heart rate, and each local day's peak from raw
-- heart rate, over the last 180 days (a day 90 days back has its own 90-day window). The result is
-- private health data: keep it off GitHub, paste only what the script prints.
--
--   psql "$DATABASE_URL" -At -f scripts/tuning/battery-max-5279.sql > export.json
--   the same text through /api/admin/db-query                        (production, the Orchestrator)
--
-- Set all three values in `params` first: the time zone, then from /api/hr-profile `estimatedMax`
-- and the Cooper peak if a test sets the ceiling (0 if none does). Left NULL, the script refuses the
-- export. The views are row-scoped to the owner.
-- Heart rate is merged as `mergeHrSources` does, and a day's peak is its fifth-highest reading from
-- 30 to 220, as `computeObservedHr` has it.
WITH params AS (
  SELECT NULL::text AS tz, NULL::int AS expected_max, NULL::int AS cooper_peak
),
bounds AS (
  SELECT ((now() AT TIME ZONE tz)::date - 180)::timestamp AT TIME ZONE tz AS from_at,
         (now() AT TIME ZONE tz)::date AS today
  FROM params
),
rows_in AS MATERIALIZED (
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
ranked AS (
  SELECT to_char(m.at AT TIME ZONE p.tz, 'YYYY-MM-DD') AS day, m.bpm,
         m.bpm BETWEEN 30 AND 220 AS plausible,
         row_number() OVER (
           PARTITION BY to_char(m.at AT TIME ZONE p.tz, 'YYYY-MM-DD'), m.bpm BETWEEN 30 AND 220
           ORDER BY m.bpm DESC) AS rank
  FROM merged m CROSS JOIN params p
),
raw AS (
  SELECT day, max(bpm) FILTER (WHERE plausible AND rank = 5) AS peak
  FROM ranked GROUP BY day
)
SELECT json_build_object(
  'expectedMax', p.expected_max, 'cooperPeak', p.cooper_peak, 'today', b.today::text,
  'stored', (SELECT COALESCE(json_agg(json_build_array(d.date, d.hr_max_observed, d.resting_hr)), '[]'::json)
             FROM claude_ro.body_battery_daily d WHERE d.date::text >= to_char(b.today - 180, 'YYYY-MM-DD')),
  'raw', (SELECT COALESCE(json_agg(json_build_array(day, peak)), '[]'::json) FROM raw)
) AS export
FROM params p, bounds b
