import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { MIN_WEIGH_INS } from '@trainingai/shared/nutrition/adaptive-tdee';
import { AppText, Card, StateCard } from '../../../shared/ui';
import { MIN_COMPLETE_DAYS, REALITY_DAYS, WEEK_DAYS, intakeLine, realityCheck, trendLine, weekLabel, type CountedDay, type WeekFigures } from '../data/reality-check';
import { countedWithin, liftsWithin, type LiftingSession } from '../data/shared-reads';
import { spokenCard } from '../data/spoken';
import { WATER_NOTE, groupText, leftOutLine, waterEmpty, waterView } from '../data/water-scale';
import { RHYTHM_LIFT_DAYS, RHYTHM_NOTE, dayBeforeLines, leftOutText, swingLines, weekdayLines, weighInRhythm } from '../data/weigh-in-rhythm';
import { ComparisonLines } from './ComparisonLines';
import { GroupCard } from './GroupCard';
import { Part, type PartRead } from './Part';
import { SpokenRow } from './SpokenRow';

function WeekCard({ title, week }: { title: string; week: WeekFigures }) {
  const lines = [
    { label: 'Weight trend', text: trendLine(week) },
    { label: 'Average logged intake', text: intakeLine(week) },
    { label: 'Days food logging was finished', text: `${week.completeDays} of ${WEEK_DAYS} days` },
  ];
  return (
    <Card>
      <AppText variant="heading">{title}</AppText>
      <AppText variant="caption" tone="muted">{weekLabel(week.from, week.to)}</AppText>
      <ComparisonLines lines={lines} />
      {week.trendUnreliable ? <AppText variant="caption" tone="muted">Trend not reliable this week: {week.trendUnreliable}.</AppText> : null}
      {week.intakeUnreliable ? <AppText variant="caption" tone="muted">Intake not reliable this week: {week.intakeUnreliable}.</AppText> : null}
    </Card>
  );
}

type BodyRows = Parameters<typeof realityCheck>[2];

/** Weigh-in rhythm, what a lifting day or a lot of water does to the next morning, and the weekly reality check. */
export function WeightScale({
  today,
  body,
  rows,
  lifts,
  counted,
}: {
  today: string;
  body: PartRead;
  rows: (BodyRows & Parameters<typeof waterView>[0] & Parameters<typeof weighInRhythm>[1]) | null;
  lifts: PartRead & { data?: { sessions: LiftingSession[] } | null };
  counted: PartRead & { data?: CountedDay[] | null };
}) {
  const rhythm = rows && lifts.data ? weighInRhythm(today, rows, liftsWithin(lifts.data.sessions, today, RHYTHM_LIFT_DAYS)) : null;
  const water = rows ? waterView(rows, today) : null;
  const check = counted.data && rows ? realityCheck(today, countedWithin(counted.data, today, REALITY_DAYS), rows) : null;
  return (
    <>
      <Part reads={[body, lifts]} ready={!!rhythm} title="Couldn’t load your weigh-ins and lifts">
        {() => {
          if (rhythm!.weighIns === 0)
            return <StateCard title="No weigh-ins in these weeks" message="Weigh in on a few days a week and how each day sits against your week shows here." />;
          const skipped = leftOutText(rhythm!);
          return (
            <>
              <Card>
                <AppText variant="eyebrow" tone="muted">{`${formatDateDisplay(rhythm!.from, 'short')} to ${formatDateDisplay(rhythm!.to, 'short')}`}</AppText>
                <AppText variant="heading">{`${plural(rhythm!.weighIns, 'weighed day', 'weighed days')} in 8 weeks`}</AppText>
                <AppText tone="muted">Your own day-to-day noise, not a trend.</AppText>
              </Card>
              {[weekdayLines(rhythm!), dayBeforeLines(rhythm!), swingLines(rhythm!.swing)].map((g) => (
                <GroupCard key={g.title} title={g.title} count={g.count} lines={g.lines} label={g.label} />
              ))}
              {skipped ? <AppText tone="muted">{skipped}</AppText> : null}
              <AppText variant="caption" tone="muted">{RHYTHM_NOTE}</AppText>
            </>
          );
        }}
      </Part>
      <Part reads={[body]} ready={!!water} title="Couldn’t load your weigh-ins and water" actionLabel="Retry water and the scale">
        {() => {
          if (waterEmpty(water!))
            return <StateCard title="No days to compare yet" message="Once a day with water logged has a weigh-in that day and the next morning, the change shows here." />;
          const leftOut = leftOutLine(water!);
          return (
            <>
              <Card>
                <AppText variant="heading">Water and the next morning’s weigh-in</AppText>
                {water!.groups.map((group) => (
                  <SpokenRow
                    key={group.key}
                    label={group.label}
                    text={groupText(group)}
                    labelProps={{ variant: 'label' }}
                    textProps={{ variant: 'caption', tone: 'muted', style: { flexShrink: 1, textAlign: 'right' } }}
                  />
                ))}
              </Card>
              {leftOut ? (
                <Card accessible accessibilityLabel={spokenCard(leftOut)}>
                  <AppText variant="caption" tone="muted">{leftOut}</AppText>
                </Card>
              ) : null}
              <AppText variant="caption" tone="muted">{WATER_NOTE}</AppText>
            </>
          );
        }}
      </Part>
      <Part reads={[counted, body]} ready={!!check} title="Couldn’t load your weeks">
        {() => (
          <>
            <Card>
              <AppText variant="eyebrow" tone="muted">The two weeks</AppText>
              <AppText>{check!.sentence}</AppText>
            </Card>
            <WeekCard title="Last week" week={check!.last} />
            <WeekCard title="The week before" week={check!.prior} />
            <AppText variant="caption" tone="muted">
              The trend is the line through each week’s weigh-ins, and needs at least {MIN_WEIGH_INS} of them. The intake average needs{' '}
              {MIN_COMPLETE_DAYS} days marked complete. Today is left out.
            </AppText>
          </>
        )}
      </Part>
    </>
  );
}
