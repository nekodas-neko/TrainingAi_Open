import { healthConnectTypes } from '@trainingai/shared/validation/health-connect-import';

// #4928: a later build may save types this one does not know, and the saved import is checked as a
// whole, so one of them would stop every type. Their records are kept beside the import, and go back
// in once a build knows the type. A scan of one is dropped: its page token may be refused by the
// time it would go back, and a fresh scan starts by itself.

type Row = { type: string };
type Entry = Row & Record<string, unknown>;
type Batch = { records: Entry[]; deleted: string[] };
export type Aside = {
  records: Record<string, Entry>;
  uploads: Entry[];
};

const known = (type: string) => (healthConnectTypes as readonly string[]).includes(type);

/** Records cut into upload batches the route accepts: at most 100, or 1 MB. */
export function uploadChunks<T>(records: T[]): T[][] {
  const chunks: T[][] = [];
  let chunk: T[] = [];
  let bytes = 0;
  for (const row of records) {
    const size = new TextEncoder().encode(JSON.stringify(row)).length;
    if (chunk.length && (chunk.length >= 100 || bytes + size > 1024 * 1024)) {
      chunks.push(chunk);
      chunk = [];
      bytes = 0;
    }
    chunk.push(row);
    bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

/** The saved import with unknown types moved into `aside`, and known ones moved back out. */
export function setAsideUnknownTypes(saved: any): { saved: any; changed: boolean } {
  // Read key by key: a half-shaped entry must not stop the import opening.
  const { records: keptRecords, uploads: keptUploads } = Object(saved.aside) as Partial<Aside>;
  const kept: Aside = {
    records: typeof keptRecords === 'object' && keptRecords ? keptRecords : {},
    uploads: Array.isArray(keptUploads) ? keptUploads : [],
  };
  const aside: Aside = { records: {}, uploads: [] };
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
  for (const records of uploadChunks(back)) {
    queue.push({ records, deleted: [] });
    changed = true;
  }

  let scan = saved.scan ?? null;
  if (scan && !scan.types.every(known)) {
    scan = null;
    changed = true;
  }

  return { saved: { ...saved, records, queue, blocked, scan, aside }, changed };
}
