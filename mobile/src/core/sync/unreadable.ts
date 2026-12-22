import { z } from 'zod';
import type { FailedItem } from './set-aside.ts';

// One queued change that no longer parses (#4720): an update tightened a schema and a change saved
// by the build before it fails the new check. It is set aside whole, `raw` exactly as it was
// stored, so nothing is lost, and the rest of the outbox opens, uploads and takes new writes. It
// cannot be retried as it is: Sync health lists it with Discard only. Every launch tries it
// against the current schema again, so a later build that reads it again takes it back.
export const unreadableSchema = z.object({
  id: z.string(),
  // The array of the saved record it came out of (`operations`, `rows`, ...).
  list: z.string(),
  raw: z.unknown(),
  error: z.string(),
  at: z.number(),
});
export type Unreadable = z.infer<typeof unreadableSchema>;

export const UNREADABLE_LABEL = 'A change saved by an older version could not be read';
export const UNREADABLE_DETAIL =
  'It is kept on this phone as it was saved, but cannot be sent as it is. Discard removes it.';

function idOf(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as { id?: unknown; payload?: { id?: unknown } | null };
  if (typeof record.id === 'string') {
    return record.id;
  }
  return typeof record.payload?.id === 'string' ? record.payload.id : null;
}

// Reads a saved record's change lists one change at a time. `lists` names each array and the
// schema one of its items must pass. Returns the record with the unreadable items taken out of its
// arrays, and those items, new and carried over. Not a record (or not an object at all): returned
// as it is, for the caller's own whole-record check to judge.
export function isolateUnreadable(
  value: unknown,
  lists: Record<string, z.ZodType>,
  now: number,
): { value: unknown; unreadable: Unreadable[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { value, unreadable: [] };
  }
  const record = { ...(value as Record<string, unknown>) };
  const carried = z.array(unreadableSchema).safeParse(record.unreadable);
  const previous = carried.success ? carried.data : [];
  const unreadable: Unreadable[] = [];
  const taken = new Set<string>();
  const unique = (id: string) => {
    let name = id;
    for (let n = 2; taken.has(name); n++) {
      name = `${id}#${n}`;
    }
    taken.add(name);
    return name;
  };
  for (const [list, schema] of Object.entries(lists)) {
    const items = record[list];
    if (!Array.isArray(items)) {
      continue;
    }
    // A change set aside by an earlier open goes back first if it reads now.
    const recovered = previous
      .filter((entry) => entry.list === list && schema.safeParse(entry.raw).success)
      .map((entry) => entry.raw);
    const kept: unknown[] = [];
    items.forEach((item, index) => {
      const result = schema.safeParse(item);
      if (result.success) {
        kept.push(item);
        return;
      }
      const issue = result.error.issues[0];
      unreadable.push({
        id: unique(idOf(item) ?? `${list}-${index}`),
        list,
        raw: item,
        error: issue ? `${issue.path.join('.') || 'record'}: ${issue.message}` : 'Invalid change.',
        at: now,
      });
    });
    record[list] = [...recovered, ...kept];
  }
  for (const entry of previous) {
    const schema = lists[entry.list];
    if (schema && schema.safeParse(entry.raw).success) {
      continue;
    }
    unreadable.push({ ...entry, id: unique(entry.id) });
  }
  record.unreadable = unreadable;
  return { value: record, unreadable };
}

// How Sync health lists a set-aside unreadable change: no Retry, only Discard.
export function unreadableItems(queue: string, unreadable: Unreadable[]): FailedItem[] {
  return unreadable.map((entry) => ({
    list: queue,
    id: entry.id,
    label: UNREADABLE_LABEL,
    date: '',
    error: UNREADABLE_DETAIL,
    attempts: 0,
    unreadable: true,
  }));
}
