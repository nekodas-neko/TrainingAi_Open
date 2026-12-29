import { formatDateDisplay, todayInTz } from '@trainingai/shared/date-utils';
import { AppText, Card, ProgressBar, Stack, StateCard } from '../../../shared/ui';
import { sleepSpec, trendsSpec } from '../../health/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { JoinedPage } from '../components/JoinedPage';
import { Part, type PartRead } from '../components/Part';
import { SpokenRow } from '../components/SpokenRow';
import { behaviourDaysSpec } from '../data/behaviour-trial';
import { COVERAGE_INPUTS, COVERAGE_NOTE, NOT_COUNTED, coverage, coverageRange, type CoverageKey } from '../data/coverage';
import { stillReading } from '../data/read-finished';
import { liftsWithin } from '../data/shared-reads';
import { spokenCard } from '../data/spoken';
import { trainingLiftsSpec } from '../data/training-days';
import { useTrialResource } from '../data/useTrialResource';
import { useTrialGateWithRetry } from '../data/useTrials';
import { WEAR_DAYS, dayLabel, dayText, hasWearReading, summaryLines, wearView } from '../data/wear-gaps';
import { WEEK_NIGHTS_QUERY, WINDOW_DAYS, weekCountedDaysSpec } from '../data/weekday-weekend';
import { WHO_DAYS, WHO_NOTE, kindText, whoActivitySpec, whoEmpty, whoSleepSpec, whoView } from '../data/who-recorded';
import { yearRowsSpec } from '../data/year-rows';

const tabular = { fontVariant: ['tabular-nums' as const] };

/**
 * Trial: whether the data is arriving. For the last 30 days, how many days have each input the other Trials lean
 * on and which source recorded sleep and workouts, then the hours the device was worn and its low wear days. Counts
 * only: it ranks no source and changes nothing. An input whose read failed says so rather than counting as none.
 */
export function DataHealthTrialScreen({ onBack }: { onBack: () => void }) {
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const { gate, retry } = useTrialGateWithRetry('data-health', today);
  const counted = useTrialResource(weekCountedDaysSpec(today), gate);
  const body = useTrialResource(yearRowsSpec(today), gate);
  const sleep = useTrialResource({ ...sleepSpec(today), query: { to: today, ...WEEK_NIGHTS_QUERY } }, gate);
  const checkins = useTrialResource(behaviourDaysSpec, gate);
  const lifts = useTrialResource(trainingLiftsSpec, gate);
  const sources = useTrialResource(whoSleepSpec(today), gate);
  const logs = useTrialResource(whoActivitySpec, gate);
  const trends = useTrialResource(trendsSpec(today), gate);

  const rows = body.data?.measuredOverview;
  const answered: Record<CoverageKey, { read: PartRead; has: boolean }> = {
    food: { read: counted, has: !!counted.data },
    weighIn: { read: body, has: !!rows },
    sleep: { read: sleep, has: !!sleep.data },
    checkin: { read: checkins, has: !!checkins.data },
    morning: { read: checkins, has: !!checkins.data },
    rated: { read: checkins, has: !!checkins.data },
    felt: { read: checkins, has: !!checkins.data },
    liftHr: { read: lifts, has: !!lifts.data },
  };
  // A missing read counts as nothing here, and every row that needs it is replaced below before it is drawn.
  const counts = coverage(today, {
    counted: counted.data ?? [],
    body: rows ?? [],
    nights: sleep.data ?? [],
    checkins: checkins.data?.days ?? [],
    lifts: liftsWithin(lifts.data?.sessions ?? [], today, WINDOW_DAYS),
    server: checkins.data?.coverage,
  });
  const failed = COVERAGE_INPUTS.map(({ key }) => answered[key]).filter((entry) => !entry.has && !stillReading(entry.read));
  const { from, to } = coverageRange(today);
  const who = sources.data && logs.data ? whoView(sources.data, logs.data.activityLogs, today) : null;
  const wear = trends.data ? wearView(trends.data.trends, today) : null;

  return (
    <JoinedPage
      title="Data health"
      subtitle="Trial · is the data arriving"
      onBack={onBack}
      gate={gate}
      retrySwitch={retry}
      reads={[counted, body, sleep, checkins, lifts, sources, logs, trends]}
    >
      <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(from, 'short')} to ${formatDateDisplay(to, 'short')}`}</AppText>
      {COVERAGE_INPUTS.map(({ key, label }) => {
        const entry = answered[key];
        if (!entry.has) {
          const text = stillReading(entry.read) ? 'Reading…' : 'Couldn’t read these days.';
          return (
            <Card key={`coverage:${key}`} accessible accessibilityLabel={spokenCard(label, text)}>
              <AppText variant="heading">{label}</AppText>
              <AppText tone="muted">{text}</AppText>
            </Card>
          );
        }
        // A count the server does not send has no row, as before.
        const row = counts.find((item) => item.key === key);
        return row ? (
          <Card key={`coverage:${key}`} accessible accessibilityLabel={row.spoken}>
            <AppText variant="heading">{row.label}</AppText>
            <AppText style={tabular}>{row.text}</AppText>
            <ProgressBar value={row.share} />
            <Stack gap="xs">
              {row.lines.map((line) => (
                <AppText key={line} variant="caption" tone="muted">{line}</AppText>
              ))}
            </Stack>
          </Card>
        ) : null;
      })}
      {failed.length > 0 ? (
        <InlineRetry failure={failed.map((entry) => entry.read.error)} message="Some of these days could not be read." what="day counts" onRetry={() => new Set(failed.map((entry) => entry.read)).forEach((read) => read.refresh())} />
      ) : null}
      <AppText variant="caption" tone="muted">
        {checkins.data && !checkins.data.coverage ? `${NOT_COUNTED} ${COVERAGE_NOTE}` : COVERAGE_NOTE}
      </AppText>

      <Part reads={[sources, logs]} ready={!!who} title="Couldn’t load your sleep and workouts" actionLabel="Retry who recorded what">
        {() =>
          who && !whoEmpty(who) ? (
            <>
              <Card>
                <AppText variant="heading">Where each kind came from</AppText>
                {who.rows.map((row) => (
                  <SpokenRow
                    key={row.kind}
                    label={row.kind}
                    text={kindText(row)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">{WHO_NOTE}</AppText>
            </>
          ) : (
            <StateCard title={`No sleep or workouts in the last ${WHO_DAYS} days`} message="Once some are recorded, the source of each shows here." />
          )
        }
      </Part>

      <Part reads={[trends]} ready={!!wear} title="Couldn’t load your wear hours">
        {() =>
          wear && hasWearReading(wear) ? (
            <>
              <Card accessible accessibilityLabel={spokenCard(...summaryLines(wear))}>
                {summaryLines(wear).map((line) => (
                  <AppText key={line} variant="label">{line}</AppText>
                ))}
              </Card>
              <Card>
                <AppText variant="heading">The days</AppText>
                <AppText variant="caption" tone="muted">
                  {`The last ${WEAR_DAYS} whole days, newest first. Low wear is only a day under the wear line; a day with no reading is shown as such.`}
                </AppText>
                {wear.days.map((day) => (
                  <SpokenRow
                    key={day.date}
                    label={dayLabel(day)}
                    text={dayText(day)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: tabular }}
                  />
                ))}
              </Card>
              <AppText variant="caption" tone="muted">A record of the hours only: it changes no score, and nothing in the app reads it.</AppText>
            </>
          ) : (
            <StateCard title={`No wear hours in the last ${WEAR_DAYS} days`} message="Once your device has recorded how long it was worn, each day shows here." />
          )
        }
      </Part>
    </JoinedPage>
  );
}
