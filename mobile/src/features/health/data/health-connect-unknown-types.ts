import { healthConnectTypes } from '@trainingai/shared/validation/health-connect-import';

// #4928: a later build may save types this one does not know, and the saved import is checked as a
// whole, so one of them would stop every type. Their records and scans are kept beside the import,
// and go back in once a build knows the type.

type Row = { type: string };
type Entry = Row & Record<string, unknown>;
type Batch = { records: Entry[]; deleted: string[] };
export type Aside = {
  records: Record<string, Entry>;
  uploads: Entry[];
  scans: { types: string[] }[];
};

const known = (type: string) => (healthConnectTypes as readonly string[]).includes(type);

/** The saved import with unknown types moved into `aside`, and known ones moved back out. */
export function setAsideUnknownTypes(saved: any): { saved: any; changed: boolean } {
  const kept: Aside = saved.aside ?? { records: {}, uploads: [], scans: [] };
  const aside: Aside = { records: {}, uploads: [], scans: [] };
  let changed = false;

  const records: Record<string, Entry> = {};
  for (const [id, row] of Object.entries<Entry>(saved.records ?? {}))
    if (known(row.type)) records[id] = row;
    else {
      aside.records[id] = row;
      changed = true;
    }
  for (const [id, row] of Object.entries(kept.records))
    if (known(row.type)) {
      records[id] ??= row;
      changed = true;
    } else aside.records[id] = row;

  // A batch with nothing unknown stays the same object, so it is not written again.
  const split = (batch: Batch): Batch | null => {
    if (batch.records.every((row) => known(row.type))) return batch;
    changed = true;
    aside.uploads.push(...batch.records.filter((row) => !known(row.type)));
    const rest = { ...batch, records: batch.records.filter((row) => known(row.type)) };
    return rest.records.length || rest.deleted.length ? rest : null;
  };
  const queue: object[] = (saved.queue ?? []).flatMap((item: any) =>
    item.records ? (split(item) ?? []) : item,
  );
  const blocked = (saved.blocked ?? []).flatMap((entry: any) => {
    const batch = split(entry.batch);
    return batch?.records.length ? { ...entry, batch } : [];
  });
  const back = kept.uploads.filter((row) => known(row.type));
  aside.uploads.push(...kept.uploads.filter((row) => !known(row.type)));
  for (let i = 0; i < back.length; i += 100) {
    queue.push({ records: back.slice(i, i + 100), deleted: [] });
    changed = true;
  }

  let scan = saved.scan ?? null;
  if (scan && !scan.types.every(known)) {
    aside.scans.push(scan);
    scan = null;
    changed = true;
  }
  for (const waiting of kept.scans)
    if (!scan && waiting.types.every(known)) {
      scan = waiting;
      changed = true;
    } else aside.scans.push(waiting);

  return { saved: { ...saved, records, queue, blocked, scan, aside }, changed };
}
