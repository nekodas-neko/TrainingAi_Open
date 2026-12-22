import { normalizeDateParamIso } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import { median } from '@trainingai/shared/stats';
import { ILLNESS_CONTEXT_OPTIONS, type IllnessContext } from '@trainingai/shared/types/day-checkin';
import { bpm, ms } from './group-text';
import { notEnoughInline } from './not-enough';
import { durationText } from './sleep-debt';
import { usableNightsOf, type WeekNight } from './weekday-weekend';
import { HRV_GLOSS } from './terms.ts';

/**
 * Mornings after a tag (#4879): the mornings the person ticked "Alcohol last night" or "Travel / poor sleep environment"
 * in the morning check-in, against the other mornings that had a check-in, on resting heart rate, HRV, sleep score and
 * time asleep. Each side shows the MEDIAN of its mornings with its own count, and a side with fewer than 8 mornings (or a
 * figure with fewer than 8 readings) shows "not enough", never a number. It names no cause. The tags are read as the
 * check-in stores them (one per morning), so a morning is in exactly one tag's group and, for the other tag, among the
 * others. "Feeling sick" is a health reading, not a habit, so it is not one of the tags here; a morning ticked sick is left
 * out of every "others" group and counted. A day with no morning check-in is in no group: it is not an untagged morning.
 * The tags stay on this phone: nothing here is in a share text or in Your month.
 */
export const TAG_MIN_MORNINGS = 8;
export const TAGS = ['alcohol', 'poor_sleep'] as const satisfies readonly IllnessContext[];
export type Tag = (typeof TAGS)[number];
export const tagLabel = (tag: Tag) => ILLNESS_CONTEXT_OPTIONS.find((o) => o.value === tag)!.label;

export type TagDay = { date: string; illnessContext?: IllnessContext | null; hasMorningCheckin?: boolean | null; sleepScore?: number | null };
type BodyRow = { date: string; restingHeartRate?: unknown; hrvMs?: unknown };
type Side = 'tagged' | 'others';
export type MetricId = 'rhr' | 'hrv' | 'sleepScore' | 'asleep';
export const METRICS: readonly { id: MetricId; label: string; render: (value: number) => string }[] = [
  { id: 'rhr', label: 'Resting heart rate', render: (v) => bpm(v) },
  { id: 'hrv', label: 'HRV', render: (v) => ms(v) },
  { id: 'sleepScore', label: 'Sleep score', render: (v) => `${Math.round(v)} points` },
  { id: 'asleep', label: 'Time asleep', render: (v) => durationText(v) },
];

export type SideFigure = { n: number; median: number | null };
export type TagComparison = {
  tag: Tag;
  tagged: number;
  others: number;
  enough: boolean;
  figures: Record<MetricId, Record<Side, SideFigure>>;
};
export type TagView = { comparisons: TagComparison[]; sick: number; noCheckin: number };

const positive = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

export function tagView(days: readonly TagDay[], body: readonly BodyRow[], nights: readonly WeekNight[] | null): TagView {
  const bodyBy = new Map<string, BodyRow>();
  for (const row of body) {
    const date = normalizeDateParamIso(row.date);
    if (date) bodyBy.set(date, row);
  }
  const asleepBy = new Map<string, number>();
  for (const night of nights ? usableNightsOf(nights) : []) {
    const date = normalizeDateParamIso(night.date);
    const hours = positive(night.durationHours);
    if (date && hours !== null && !asleepBy.has(date)) asleepBy.set(date, hours * 60);
  }
  const seen = new Set<string>();
  const mornings: { date: string; context: IllnessContext | null; day: TagDay }[] = [];
  let noCheckin = 0;
  for (const day of days) {
    if (seen.has(day.date)) continue;
    seen.add(day.date);
    if (day.hasMorningCheckin !== true) {
      noCheckin += 1;
      continue;
    }
    mornings.push({ date: day.date, context: day.illnessContext ?? null, day });
  }
  const valueOf = (m: { date: string; day: TagDay }, id: MetricId): number | null => {
    const row = bodyBy.get(m.date);
    if (id === 'rhr') return positive(row?.restingHeartRate);
    if (id === 'hrv') return positive(row?.hrvMs);
    if (id === 'sleepScore') return positive(m.day.sleepScore);
    return asleepBy.get(m.date) ?? null;
  };
  const comparisons = TAGS.map((tag): TagComparison => {
    const tagged = mornings.filter((m) => m.context === tag);
    const others = mornings.filter((m) => m.context !== tag && m.context !== 'sick');
    const enough = tagged.length >= TAG_MIN_MORNINGS && others.length >= TAG_MIN_MORNINGS;
    const figure = (group: typeof mornings, id: MetricId): SideFigure => {
      const values = group.map((m) => valueOf(m, id)).filter((v): v is number => v !== null);
      return { n: values.length, median: enough && values.length >= TAG_MIN_MORNINGS ? median(values) : null };
    };
    const figures = Object.fromEntries(METRICS.map((m) => [m.id, { tagged: figure(tagged, m.id), others: figure(others, m.id) }])) as TagComparison['figures'];
    return { tag, tagged: tagged.length, others: others.length, enough, figures };
  });
  return { comparisons, sick: mornings.filter((m) => m.context === 'sick').length, noCheckin };
}

const mornings = (n: number) => plural(n, 'morning', 'mornings');
export const countLine = (c: TagComparison) => `Tagged: ${mornings(c.tagged)}. Others: ${c.others}.`;

const sideText = (figure: SideFigure, render: (v: number) => string) =>
  figure.median === null ? notEnoughInline('mornings', figure.n, TAG_MIN_MORNINGS) : `median ${render(figure.median)} (${mornings(figure.n)})`;

export type TagLines = { title: string; count: string; lines: string[]; label: string };
/** One tag read whole, for the screen and for TalkBack. */
export function tagLines(c: TagComparison): TagLines {
  const title = `After “${tagLabel(c.tag)}”`;
  const count = countLine(c);
  const lines = c.enough
    ? METRICS.map((m) => `${m.label}: tagged ${sideText(c.figures[m.id].tagged, m.render)}; others ${sideText(c.figures[m.id].others, m.render)}`)
    : [`Not enough mornings yet: ${c.tagged} tagged and ${c.others} others, of at least ${TAG_MIN_MORNINGS} each.`];
  return { title, count, lines, label: `${title}. ${count} ${lines.join('. ')}.` };
}

export function leftOutLines(view: TagView): string[] {
  const out: string[] = [];
  if (view.sick > 0) out.push(`${mornings(view.sick)} ticked “Feeling sick” left out of the others: that is a health reading, not a habit, so it is not compared here.`);
  if (view.noCheckin > 0) out.push(`${plural(view.noCheckin, 'day', 'days')} with no morning check-in are in neither group.`);
  return out;
}

export const TAGGED_NOTE =
  `A median is the middle morning of a group. Tagged mornings are set beside the other mornings that had a check-in, from the last 90 days; time asleep comes from the last 56 nights. A side needs at least 8 mornings before a figure is shown. This shows what the mornings looked like, not why. Your tags stay on this phone and are not in anything you share. ${HRV_GLOSS}`;
