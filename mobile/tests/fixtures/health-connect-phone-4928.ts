import {
  type HealthConnectRecord,
  type HealthConnectType,
} from '@trainingai/shared/validation/health-connect-import';
import { HealthConnectImportStore } from '../../src/features/health/data/HealthConnectImportStore.ts';
import { HealthConnectPersistence } from '../../src/features/health/data/health-connect-persistence.ts';
import type { HealthConnectReader } from '../../src/integrations/health-connect/types.ts';

// #4928: a made-up Health Connect with a change log, and a server of either age.

export const start = Date.parse('2026-11-20T05:00:00Z');
// Spelt out, so the tests say what they mean without the shared lists.
export const older = [
  'SleepSession', 'HeartRate', 'RestingHeartRate', 'HeartRateVariabilityRmssd',
  'Steps', 'ActiveCaloriesBurned', 'Weight', 'ExerciseSession',
] as HealthConnectType[];
export const newer = ['OxygenSaturation', 'RespiratoryRate'] as HealthConnectType[];
const at = (ms: number) => new Date(ms).toISOString();

export function reading(
  id: string,
  type: 'Steps' | 'OxygenSaturation' | 'RespiratoryRate',
  value: number,
  app = 'com.test.watch',
  when = start - 3 * 3_600_000,
): HealthConnectRecord {
  return {
    id,
    type,
    sourcePackage: app,
    recordingMethod: 2,
    modifiedAt: at(when),
    start: at(when),
    end: at(when),
    value,
  };
}

export function phone() {
  const records = new Map<string, HealthConnectRecord>();
  const log: { id: string; type: string; record?: HealthConnectRecord }[] = [];
  let granted: HealthConnectType[] = [...older];
  let onRequest: HealthConnectType[] | null = null;
  let server: 'old' | 'new' = 'old';
  let offline = false;
  let rebuildFails = false;
  let rebuilds = 0;
  let failing: string | null = null;
  let clock = start;
  const asked: HealthConnectType[][] = [];
  /** Every type Health Connect was asked to read, by a history page or a change token. */
  const read: string[] = [];
  /** Every upload's record ids and deletions, per account. */
  const sent: { user: string; ids: string[]; deleted: string[] }[] = [];
  const stored = new Set<string>();

  const reader: HealthConnectReader = {
    permissions: async () => [...granted],
    request: async (types) => {
      asked.push(types);
      if (onRequest) granted = onRequest;
      return [...granted];
    },
    history: async (type) => {
      if (!granted.includes(type)) throw new Error('SecurityException');
      read.push(type);
      if (type === failing) throw new Error('This type cannot be read');
      return {
        records: [...records.values()].filter((row) => row.type === type),
        pageToken: null,
        skipped: 0,
      };
    },
    changes: async (types, token) => {
      if (types.some((type) => !granted.includes(type))) throw new Error('SecurityException');
      read.push(...types);
      // A token is made for its types and never reports any other.
      const [from, made] = token ? token.split('|') : [String(log.length), types.join()];
      const page = token ? log.slice(Number(from)).filter((row) => made.split(',').includes(row.type)) : [];
      return {
        records: page.flatMap((row) => (row.record ? [row.record] : [])),
        deleted: page.filter((row) => !row.record).map((row) => row.id),
        token: `${log.length}|${made}`,
        expired: false,
        more: false,
        skipped: 0,
      };
    },
  };

  const storages = new Map<string, Map<string, string>>();
  function account(user = 'account-one') {
    let saved = storages.get(user);
    if (!saved) storages.set(user, (saved = new Map()));
    const map = saved;
    const storage = {
      get: async (key: string) => map.get(key) ?? null,
      set: async (key: string, value: string) => {
        map.set(key, value);
      },
      remove: async (key: string) => {
        map.delete(key);
      },
    };
    const connection = {
      origin: 'https://example.com',
      userId: user,
      timezone: 'Australia/Brisbane',
      get: async () => ({}),
      post: async (_path: string, body: unknown) => {
        if (offline) throw new Error('Offline');
        const answer = server === 'new' ? { acceptedTypes: [...older, ...newer] } : {};
        if ((body as { rebuild?: boolean }).rebuild) {
          rebuilds++;
          if (rebuildFails) throw new Error('Rebuild failed');
          return { ...answer, measurements: 0, nights: 0, days: 0, heartRate: 0, hrv: null, completedAt: at(clock) };
        }
        const batch = body as { records: HealthConnectRecord[]; deleted: string[] };
        const rejected =
          server === 'old' ? batch.records.filter((row) => (newer as string[]).includes(row.type)) : [];
        const taken = batch.records.filter((row) => !rejected.includes(row));
        sent.push({ user, ids: taken.map((row) => row.id), deleted: batch.deleted });
        for (const row of taken) stored.add(row.id);
        for (const id of batch.deleted) stored.delete(id);
        return {
          ...answer,
          accepted: taken.length,
          deleted: batch.deleted.length,
          rejected: rejected.map((row) => ({ id: row.id, reason: 'Invalid option' })),
        };
      },
    };
    const open = async () => {
      const store = new HealthConnectImportStore(storage, connection, reader, () => {}, () => clock);
      await store.initialize();
      return store;
    };
    return {
      open,
      disk: () => new HealthConnectPersistence(storage).read() as Promise<any>,
    };
  }

  return {
    account,
    reader,
    asked,
    read,
    sent,
    stored,
    /** How often each id reached the server. */
    times: (id: string) => sent.filter((batch) => batch.ids.includes(id)).length,
    write(record: HealthConnectRecord) {
      records.set(record.id, record);
      log.push({ id: record.id, type: record.type, record });
    },
    delete(id: string) {
      const type = records.get(id)!.type;
      records.delete(id);
      log.push({ id, type });
    },
    grant: (types: HealthConnectType[]) => {
      granted = types;
    },
    grantOnRequest: (types: HealthConnectType[]) => {
      onRequest = types;
    },
    server: (age: 'old' | 'new') => {
      server = age;
    },
    failReads: (type: HealthConnectType) => {
      failing = type;
    },
    failRebuild: (value: boolean) => {
      rebuildFails = value;
    },
    rebuilds: () => rebuilds,
    offline: (value: boolean) => {
      offline = value;
    },
    advance: (ms = 600_000) => {
      clock += ms;
    },
  };
}
