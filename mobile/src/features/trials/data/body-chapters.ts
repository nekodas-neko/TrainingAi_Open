import { z } from 'zod';
import { daysBetweenDateStrs, formatDateDisplay, normalizeDateParamIso, shiftDateStr } from '@trainingai/shared/date-utils';
import { plural } from '@trainingai/shared/format/plural';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { readStored } from './damaged.ts';
import { notEnoughInline } from './not-enough.ts';
import { FIGURES, changeText, readingsOf, valueText, type Row } from './recomp-lens.ts';

/**
 * Body chapters (#4879): the person names a start date for a stretch ("Started a new block", "Holiday") and the page shows,
 * for each stretch up to the next date, the first and last reading of weight, waist and, where the scale stored them,
 * fat-free mass and skeletal muscle, with the days and readings behind them. The figures are Recomp lens's
 * (`FIGURES`, `readingsOf`, the first-to-last rule): the scale's own stored readings, never one worked out from weight
 * and body fat, and no trend claim. A chapter owns its start date, so a reading on a start date belongs to the later
 * chapter. The dates and names are kept on this phone under one key and never sent anywhere or put in any share text;
 * switching the Trial off keeps them (#4788), and removing a date merges its stretch into the one before.
 */
export const CHAPTERS_KEY = 'trials.body-chapters.v1';
export const CHAPTERS_MAX = 12;
export const CHAPTER_NAME_MAX = 40;
/** Fewer readings than this in a chapter and a figure says so instead of a change. */
export const CHAPTER_MIN_READINGS = 2;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type Chapter = { date: string; name: string };
export type ChaptersState = Chapter[];
export const emptyChapters = (): ChaptersState => [];

/** A name as typed, tidied: one line, single spaces, 1 to 40 characters, else null. */
export function cleanChapterName(text: string): string | null {
  const tidy = text.replace(/\s+/g, ' ').trim();
  return tidy.length >= 1 && tidy.length <= CHAPTER_NAME_MAX ? tidy : null;
}

const entrySchema = z.object({ date: z.string().regex(DATE), name: z.string() });

const sorted = (list: readonly Chapter[]) => [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

/** What is on the phone. A damaged entry, a repeated date and anything past the limit are dropped on their own. */
export function parseChapters(raw: string | null): ChaptersState {
  if (!raw) return emptyChapters();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyChapters();
  }
  if (!Array.isArray(parsed)) return emptyChapters();
  const out: Chapter[] = [];
  for (const value of parsed) {
    const entry = entrySchema.safeParse(value);
    const date = entry.success ? normalizeDateParamIso(entry.data.date) : null;
    const name = entry.success ? cleanChapterName(entry.data.name) : null;
    if (date && name && !out.some((c) => c.date === date) && out.length < CHAPTERS_MAX) out.push({ date, name });
  }
  return sorted(out);
}

/** A storage failure throws: it is not "nothing saved" (#4824). The caller shows it and never writes over the key. */
export async function readChapters(storage: ScopedStorage): Promise<ChaptersState> {
  return readStored(storage, CHAPTERS_KEY, parseChapters, undefined, (v) => JSON.stringify(v));
}
export const saveChapters = (storage: ScopedStorage, state: ChaptersState) => storage.set(CHAPTERS_KEY, JSON.stringify(state));

/** Why a new chapter cannot be added, in words; null when it can. A date is a local day, today or earlier. */
export function chapterError(list: readonly Chapter[], dateText: string, nameText: string, today: string): string | null {
  const date = normalizeDateParamIso(dateText.trim());
  if (!date) return 'Enter the start date as year-month-day, for example 2026-11-03.';
  if (date > today) return 'A chapter starts today or earlier.';
  if (date < '2000-01-01') return 'Enter a date from 2000 on.';
  if (cleanChapterName(nameText) === null) return `Give it a name of 1 to ${CHAPTER_NAME_MAX} characters.`;
  if (list.some((c) => c.date === date)) return 'A chapter already starts on that day.';
  if (list.length >= CHAPTERS_MAX) return `You can keep up to ${CHAPTERS_MAX} chapters. Remove one first.`;
  return null;
}

/** The chapters with one added (check `chapterError` first); a repeated date keeps what was there. */
export function withChapter(list: readonly Chapter[], dateText: string, nameText: string): ChaptersState {
  const date = normalizeDateParamIso(dateText.trim());
  const name = cleanChapterName(nameText);
  if (!date || !name || list.some((c) => c.date === date) || list.length >= CHAPTERS_MAX) return [...list];
  return sorted([...list, { date, name }]);
}
export const withoutChapter = (list: readonly Chapter[], date: string): ChaptersState => list.filter((c) => c.date !== date);

export type ChapterLine = { key: string; text: string; readings: number };
export type ChapterCard = { date: string; name: string; title: string; count: string; lines: ChapterLine[]; spoken: string };

/** Each chapter from its start date up to the day before the next start (the last one to today), oldest first. */
export function chapterWindows(list: readonly Chapter[], today: string): { chapter: Chapter; from: string; to: string }[] {
  const ordered = sorted(list).filter((c) => c.date <= today);
  return ordered.map((chapter, i) => {
    const next = ordered[i + 1];
    const to = next ? shiftDateStr(next.date, -1) : today;
    return { chapter, from: chapter.date, to };
  });
}

const range = (from: string, to: string) => `${formatDateDisplay(from, 'short')} to ${formatDateDisplay(to, 'short')}`;

export function chapterCards(rows: readonly Row[], list: readonly Chapter[], today: string): ChapterCard[] {
  return chapterWindows(list, today).map(({ chapter, from, to }) => {
    const days = daysBetweenDateStrs(from, to) + 1;
    const lines: ChapterLine[] = [];
    for (const { key, label, scale } of FIGURES) {
      const readings = readingsOf(rows, key, from, to);
      if (readings.length === 0 && scale) continue;
      if (readings.length < CHAPTER_MIN_READINGS) {
        lines.push({ key, readings: readings.length, text: `${label}: ${notEnoughInline('readings', readings.length, CHAPTER_MIN_READINGS)}` });
        continue;
      }
      const first = readings[0];
      const last = readings[readings.length - 1];
      lines.push({
        key,
        readings: readings.length,
        text: `${label}: ${valueText(key, first.value)} on ${formatDateDisplay(first.date, 'short')} to ${valueText(key, last.value)} on ${formatDateDisplay(last.date, 'short')}, ${changeText(key, last.value - first.value)} (${plural(readings.length, 'reading', 'readings')})`,
      });
    }
    const title = chapter.name;
    const count = `${range(from, to)} · ${plural(days, 'day', 'days')}`;
    return { date: chapter.date, name: chapter.name, title, count, lines, spoken: `${title}, ${count}. ${lines.map((l) => `${l.text}.`).join(' ')}` };
  });
}

export const CHAPTERS_NOTE =
  'Each chapter runs from its start date to the day before the next one. A figure is the first reading in the chapter to the last, and fat-free mass and skeletal muscle are the figures your scale stored. A figure with fewer than two readings says so instead of a change. This compares readings; it does not say what caused them, and it sets no goal.';
export const CHAPTERS_LOCAL_NOTE = 'Your chapter names and dates stay on this phone. They are not in anything you share.';
export const CHAPTERS_EMPTY = 'Add a start date and a name for a stretch, such as a new training block, to see your readings across it.';
