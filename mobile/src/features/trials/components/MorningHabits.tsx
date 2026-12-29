import { AppText, Card, ChipPicker } from '../../../shared/ui';
import {
  NOT_INCLUDED,
  NOT_INCLUDED_WITH_DAYS,
  SAYS,
  behaviourRows,
  metricOption,
  metricsFor,
  trialRows,
  behaviourDaysSpec,
  type MetricKey,
} from '../data/behaviour-trial';
import { stillReading } from '../data/read-finished';
import { spokenCard, spokenRow } from '../data/spoken';
import { HRV_GLOSS } from '../data/terms';
import { yearRowsSpec } from '../data/year-rows';
import { ComparisonLines } from './ComparisonLines';
import { Part, type PartRead } from './Part';
import { ReadFailedCard } from './ReadFailedCard';

/**
 * How the mornings after days with more steps, water or protein than your own usual compare with the mornings
 * after days with less, over the last 90 days. A difference is shown only with at least five days on each side.
 */
export function MorningHabits({
  today,
  body,
  days,
  metric,
  onMetric,
}: {
  today: string;
  body: PartRead & { data?: ReturnType<typeof yearRowsSpec>['schema']['_output'] | null };
  days: PartRead & { data?: (typeof behaviourDaysSpec)['schema']['_output'] | null };
  metric: MetricKey;
  onMetric: (metric: MetricKey) => void;
}) {
  const hasDays = !!days.data;
  // `measuredOverview: null` is the server saying its history read failed: shown as a failure, not as no days.
  const history = trialRows(body.data?.measuredOverview ?? null, days.data?.days);
  const rows = history ? behaviourRows(history, metric, today, hasDays) : null;
  return (
    <Part reads={[body, days]} ready={!!rows} title="Couldn’t load your readings" actionLabel="Retry your readings">
      {() => (
        <>
          <AppText tone="muted">{`${SAYS} ${HRV_GLOSS}`}</AppText>
          <ChipPicker label="Morning reading" value={metric} options={metricsFor(hasDays).map(metricOption)} onChange={(value) => value && onMetric(value)} horizontal />
          {rows!.map((row) => (
            <Card
              key={row.key}
              accessible
              accessibilityLabel={spokenCard(row.title, row.headline, ...(row.enough ? row.lines.map((line) => spokenRow(line.label, line.text)) : []), row.rule)}
            >
              <AppText variant="heading">{row.title}</AppText>
              <AppText variant="label" tone={row.enough ? undefined : 'muted'}>
                {row.headline}
              </AppText>
              {row.enough && <ComparisonLines lines={row.lines} />}
              <AppText variant="caption" tone="muted">
                {row.rule}
              </AppText>
            </Card>
          ))}
          {hasDays ? (
            <AppText variant="caption" tone="muted">{NOT_INCLUDED_WITH_DAYS}</AppText>
          ) : stillReading(days) ? null : days.error ? (
            // The days read failed, which is not the same as an older server that never answers it.
            <ReadFailedCard failure={days.error}
              title="Couldn’t load check-ins and supplements"
              message={days.error}
              actionLabel="Retry check-ins and supplements"
              loading={days.refreshing}
              onRetry={days.refresh}
            />
          ) : (
            <AppText variant="caption" tone="muted">{NOT_INCLUDED}</AppText>
          )}
        </>
      )}
    </Part>
  );
}
