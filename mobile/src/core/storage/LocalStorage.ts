import { migrateDatabase, type StorageDatabase } from './migrations.ts';
import { isAllowedLocalHttp } from '../network/local-backend.ts';
import { noteWriteFailure } from './write-failure.ts';

export type ScopedStorage = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  // The saved value of each key that exists, in one call. A key with no entry is left out.
  getMany?(keys: string[]): Promise<Map<string, string>>;
  // Writes (or, for null, removes) every entry in one transaction: all of them land or none do.
  setMany?(entries: [key: string, value: string | null][]): Promise<void>;
  // Every saved key that starts with `prefix`, so entries an index no longer lists can be found.
  keys?(prefix: string): Promise<string[]>;
};

function accountScope(origin: string, accountId: string) {
  const url = new URL(origin);
  if (
    (url.protocol !== 'https:' && !isAllowedLocalHttp(url)) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    !accountId.trim()
  ) {
    throw new Error('Account storage needs an HTTPS backend origin and an account ID.');
  }
  return JSON.stringify(['account', url.origin, accountId]);
}

const READ_CHUNK = 400;

export class LocalStorage {
  private database: StorageDatabase;
  private operations: Promise<unknown> = Promise.resolve();
  // One object per scope, so `device()` and `account()` hand back the same storage every time. A
  // component that keys an effect on it would otherwise re-run that effect on every render (#3366's
  // battery card re-read its saved alert, parsed a fresh object and re-rendered without end).
  private scopes = new Map<string, ScopedStorage>();

  constructor(database: StorageDatabase) {
    this.database = database;
  }

  device(): ScopedStorage {
    return this.scope(JSON.stringify(['device']));
  }

  account(backendOrigin: string, accountId: string): ScopedStorage {
    return this.scope(accountScope(backendOrigin, accountId));
  }
  clearAccount(origin: string, accountId: string) {
    const scope = accountScope(origin, accountId);
    return this.run(() =>
      this.database.runAsync('DELETE FROM local_values WHERE scope = ?', scope),
    );
  }

  /** #4721: whose data is on the phone, one entry per account scope. */
  accounts() {
    return this.run(async () => {
      const rows = await this.database.getAllAsync<{ scope: string }>(
        'SELECT DISTINCT scope FROM local_values WHERE scope <> ?',
        JSON.stringify(['device']),
      );
      return rows.map(({ scope }) => {
        const [, origin, accountId] = JSON.parse(scope) as [string, string, string];
        return { origin, accountId };
      });
    });
  }

  /** #3369: every account's data on the phone, queued writes included. The device scope stays. */
  clearAllAccounts() {
    return this.run(() =>
      this.database.runAsync('DELETE FROM local_values WHERE scope <> ?', JSON.stringify(['device'])),
    );
  }

  /**
   * #3396: every account's data except this one's. A phone with no device record may hold orphans of
   * other accounts; the signed-in account's own scope, queued writes included, stays.
   */
  clearOtherAccounts(origin: string, accountId: string) {
    const own = accountScope(origin, accountId);
    return this.run(() =>
      this.database.runAsync(
        'DELETE FROM local_values WHERE scope <> ? AND scope <> ?',
        JSON.stringify(['device']),
        own,
      ),
    );
  }

  /**
   * #3369: is any account's data on the phone other than this one's? A phone with no device record
   * cannot say whose orphans these are, so the caller wipes them rather than leave them.
   */
  holdsOtherAccounts(origin: string, accountId: string) {
    const own = accountScope(origin, accountId);
    return this.run(async () => {
      const row = await this.database.getFirstAsync<{ found: number }>(
        'SELECT 1 AS found FROM local_values WHERE scope <> ? AND scope <> ? LIMIT 1',
        JSON.stringify(['device']),
        own,
      );
      return row !== null && row !== undefined;
    });
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation);
    this.operations = result.catch(() => undefined);
    return result;
  }

  /** A write: the value it throws is noted as a failed write on this phone, and thrown unchanged. */
  private write(operation: () => Promise<void>): Promise<void> {
    return this.run(async () => {
      try {
        await operation();
      } catch (error) {
        throw noteWriteFailure(error);
      }
    });
  }

  private scope(scope: string): ScopedStorage {
    let storage = this.scopes.get(scope);
    if (!storage) {
      storage = this.build(scope);
      this.scopes.set(scope, storage);
    }
    return storage;
  }

  private build(scope: string): ScopedStorage {
    return {
      get: (key) =>
        this.run(async () => {
          const row = await this.database.getFirstAsync<{ value: string }>(
            'SELECT value FROM local_values WHERE scope = ? AND key = ?',
            scope,
            key,
          );
          return row?.value ?? null;
        }),
      getMany: (keys) =>
        this.run(async () => {
          const found = new Map<string, string>();
          // Stay under SQLite's limit on bound values in one statement.
          for (let start = 0; start < keys.length; start += READ_CHUNK) {
            const chunk = keys.slice(start, start + READ_CHUNK);
            const rows = await this.database.getAllAsync<{ key: string; value: string }>(
              `SELECT key, value FROM local_values WHERE scope = ? AND key IN (${chunk.map(() => '?').join(',')})`,
              scope,
              ...chunk,
            );
            for (const row of rows) found.set(row.key, row.value);
          }
          return found;
        }),
      set: (key, value) =>
        this.write(async () => {
          await this.database.runAsync(
            `INSERT INTO local_values (scope, key, value) VALUES (?, ?, ?)
           ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
            scope,
            key,
            value,
          );
        }),
      remove: (key) =>
        this.write(async () => {
          await this.database.runAsync(
            'DELETE FROM local_values WHERE scope = ? AND key = ?',
            scope,
            key,
          );
        }),
      keys: (prefix) =>
        this.run(async () => {
          const rows = await this.database.getAllAsync<{ key: string }>(
            'SELECT key FROM local_values WHERE scope = ? AND substr(key, 1, ?) = ? ORDER BY key',
            scope,
            prefix.length,
            prefix,
          );
          return rows.map((row) => row.key);
        }),
      setMany: (entries) =>
        this.write(async () => {
          await this.database.execAsync('BEGIN IMMEDIATE');
          try {
            for (const [key, value] of entries) {
              await (value === null
                ? this.database.runAsync(
                    'DELETE FROM local_values WHERE scope = ? AND key = ?',
                    scope,
                    key,
                  )
                : this.database.runAsync(
                    `INSERT INTO local_values (scope, key, value) VALUES (?, ?, ?)
           ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
                    scope,
                    key,
                    value,
                  ));
            }
            await this.database.execAsync('COMMIT');
          } catch (error) {
            await this.database.execAsync('ROLLBACK');
            throw error;
          }
        }),
    };
  }
}

export async function createLocalStorage(database: StorageDatabase) {
  await migrateDatabase(database);
  return new LocalStorage(database);
}
