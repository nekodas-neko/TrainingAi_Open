import { useState } from 'react';
import { formatDateDisplay, normalizeDateParamIso, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { formatKg } from '@trainingai/shared/format/units';
import { AppButton, AppText, BarChart, Card, MetricTile, Skeleton, Stack, StateCard, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  CHAPTERS_EMPTY,
  CHAPTERS_LOCAL_NOTE,
  CHAPTERS_NOTE,
  CHAPTER_NAME_MAX,
  chapterCards,
  chapterError,
  withChapter,
  withoutChapter,
  type ChaptersState,
} from '../data/body-chapters';
import { RECOMP_EMPTY, RECOMP_NOTE, changeText, readingsOf, recomp, type Row } from '../data/recomp-lens';
import { spokenCard } from '../data/spoken';
import { GroupCard } from './GroupCard';
import { Part, type PartRead } from './Part';
import { SaveFailedNote } from './SaveFailedNote';
import { StoredFailedCard } from './StoredFailedCard';

export const TREND_WEEKS = 8;

const mean = (values: readonly number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** The average weigh-in of each of the last 8 weeks, Monday to Sunday, the last one up to today. */
export function weeklyWeights(rows: readonly Row[], today: string) {
  const thisWeek = weekStartForDay(today);
  return Array.from({ length: TREND_WEEKS }, (_, i) => {
    const from = shiftDateStr(thisWeek, -7 * (TREND_WEEKS - 1 - i));
    const readings = readingsOf(rows, 'weightKg', from, i === TREND_WEEKS - 1 ? today : shiftDateStr(from, 6));
    return { from, days: readings.length, kg: mean(readings.map((r) => r.value)) };
  });
}

function Figures({ rows, today }: { rows: readonly Row[]; today: string }) {
  const { theme } = useTheme();
  const windows = recomp(rows, today);
  if (windows.every((window) => window.lines.every((line) => line.readings === 0))) return <StateCard title="No readings yet" message={RECOMP_EMPTY} />;
  const weeks = weeklyWeights(rows, today);
  const week = weeks[weeks.length - 1];
  // The shared tile is one TalkBack stop of its own: its label, figure and caption.
  const tile = (label: string, value: string | null, caption: string) => <MetricTile key={label} tone="neutral" label={label} value={value} caption={caption} />;
  const change = (label: string, key: 'waistCm' | 'fatFreeMassKg') => {
    const line = windows[0].lines.find((entry) => entry.key === key);
    if (!line) return tile(label, null, 'no scale readings');
    return line.change === null ? tile(label, null, 'needs 2 readings') : tile(label, changeText(key, line.change), `over ${TREND_WEEKS} weeks`);
  };
  const known = weeks.flatMap((w) => (w.kg === null ? [] : [w.kg]));
  // Bars start just under the lowest week, so a change of a kilogram can be seen. The card says where they start.
  const floor = known.length ? Math.max(0, Math.floor(Math.min(...known)) - 1) : 0;
  const spokenWeeks = weeks.map((w) => `Week of ${formatDateDisplay(w.from, 'short')}: ${w.kg === null ? 'no weigh-in' : formatKg(w.kg)}`);
  return (
    <>
      <Stack direction="row" gap="sm">
        {tile('This week', week.kg === null ? null : formatKg(week.kg), week.kg === null ? 'no weigh-in yet' : `average of ${plural(week.days, 'day', 'days')}`)}
        {change('Waist', 'waistCm')}
        {change('Lean', 'fatFreeMassKg')}
      </Stack>
      {known.length > 0 ? (
        <Card>
          <Stack gap="sm" accessible accessibilityLabel={spokenCard(`Weekly average weight, ${TREND_WEEKS} weeks`, ...spokenWeeks)}>
            <AppText variant="heading">{`${TREND_WEEKS} weeks`}</AppText>
            <BarChart
              label="Weekly average weight"
              yAxis
              formatTick={(tick) => String(Math.round((tick + floor) * 10) / 10)}
              height={theme.sizes.weekVolumeChart}
              // Each bar says its own week and weight: the drawn value is only the height above the floor.
              bars={weeks.map((w) => ({
                label: String(Number(w.from.slice(8))),
                accessibleLabel: `Week of ${formatDateDisplay(w.from, 'short')}`,
                spokenValue: w.kg === null ? 'no weigh-in' : formatKg(w.kg),
                value: w.kg === null ? 0 : w.kg - floor,
                colors: [theme.colors.brand],
              }))}
            />
            <AppText variant="caption" tone="muted">{`Weekly average weigh-in in kg, by the day each week starts, from ${formatDateDisplay(weeks[0].from, 'short')}. The bars start at ${floor} kg, not at zero.`}</AppText>
          </Stack>
        </Card>
      ) : null}
      {windows.map((window) => (
        <GroupCard
          key={window.weeks}
          title={window.title}
          count={window.count}
          lines={[...window.lines.map((line) => line.text), ...(window.note ? [window.note] : [])]}
          label={window.spoken}
        />
      ))}
      <AppText variant="caption" tone="muted">{RECOMP_NOTE}</AppText>
    </>
  );
}

export type ChapterDraft = { name: string; date: string };

/**
 * Weight this week, waist and lean change over 8 weeks, the weekly averages, then the person's own named stretches.
 * The stretches stay on this phone and survive switching the Trial off.
 */
export function WeightTrend({
  today,
  body,
  rows,
  stored,
  draft,
  onDraft,
}: {
  today: string;
  body: PartRead;
  /** Null until the body read has answered with its history. */
  rows: readonly Row[] | null;
  stored: { value: ChaptersState; loaded: boolean; failed: boolean; saveFailed: boolean; retry: () => void; startAgain?: () => void; change: (next: ChaptersState, onSaved?: () => void) => void };
  draft: ChapterDraft;
  onDraft: (draft: ChapterDraft) => void;
}) {
  const { theme } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const cards = rows ? chapterCards(rows.map((row) => ({ ...row, date: normalizeDateParamIso(row.date) ?? row.date })), stored.value, today) : [];
  const add = () => {
    const problem = chapterError(stored.value, draft.date, draft.name, today);
    setError(problem);
    if (problem) return;
    setAdded(false);
    stored.change(withChapter(stored.value, draft.date, draft.name), () => setAdded(true));
    onDraft({ ...draft, name: '' });
  };
  return (
    <>
      <Part reads={[body]} ready={!!rows} title="Couldn’t load your readings">
        {() => <Figures rows={rows!} today={today} />}
      </Part>
      {stored.failed ? (
        <StoredFailedCard onRetry={stored.retry} onStartAgain={stored.startAgain} />
      ) : !stored.loaded ? (
        <Card>
          <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
        </Card>
      ) : (
        <>
          <Card>
            <AppText variant="heading">Add a chapter</AppText>
            <TextField label="Chapter name" value={draft.name} onChangeText={(name) => onDraft({ ...draft, name })} maxLength={CHAPTER_NAME_MAX} placeholder="Started a new block" />
            <TextField label="Start date (year-month-day)" value={draft.date} onChangeText={(date) => onDraft({ ...draft, date })} placeholder="2026-11-03" />
            {error ? <AppText tone="muted">{error}</AppText> : null}
            <AppButton title="Add chapter" variant="surface" onPress={add} />
            {/* A chapter's card needs the readings, so without them the save has to be said. */}
            {added && !rows ? (
              <AppText tone="muted" accessibilityRole="alert">Saved on this phone. It shows here once your readings load.</AppText>
            ) : null}
          </Card>
          {stored.value.length === 0 ? <AppText tone="muted">{CHAPTERS_EMPTY}</AppText> : null}
          {cards.map((card) => (
            <Stack key={`chapter:${card.date}`} gap="sm">
              <GroupCard title={card.title} count={card.count} lines={card.lines.map((l) => l.text)} label={card.spoken} />
              <AppButton
                title="Remove this start date"
                accessibilityLabel={`Remove the start date of ${card.title}`}
                variant="surface"
                onPress={() => stored.change(withoutChapter(stored.value, card.date))}
              />
            </Stack>
          ))}
          {stored.saveFailed ? <SaveFailedNote /> : null}
          <AppText variant="caption" tone="muted">{CHAPTERS_NOTE}</AppText>
          <AppText variant="caption" tone="muted">{CHAPTERS_LOCAL_NOTE}</AppText>
        </>
      )}
    </>
  );
}
