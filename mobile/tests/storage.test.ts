import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  migrateDatabase,
  StorageUpgradeRequired,
  type StorageDatabase,
} from '../src/core/storage/migrations.ts';
import { sqliteFixture } from './storage-fixture.ts';

test('data survives reopening and migrations preserve existing records', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'fitnessai-storage-'));
  const path = join(directory, 'test.sqlite');
  let fixture = sqliteFixture(path);
  try {
    const storage = await createLocalStorage(fixture.database);
    await storage.device().set('appearance', '{"mode":"dark"}');
    fixture.connection.close();
    fixture = sqliteFixture(path);
    const reopened = await createLocalStorage(fixture.database);
    assert.equal(await reopened.device().get('appearance'), '{"mode":"dark"}');
    assert.equal(
      (await fixture.database.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
        ?.user_version,
      1,
    );
  } finally {
    fixture.connection.close();
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test('account, backend and device storage stay separate, including removals', async () => {
  const fixture = sqliteFixture();
  try {
    const storage = await createLocalStorage(fixture.database);
    const first = storage.account('https://example.com', 'one');
    const second = storage.account('https://example.com', 'two');
    const otherBackend = storage.account('https://other.example.com', 'one');
    const device = storage.device();
    await Promise.all([
      first.set('same', 'first'),
      second.set('same', 'second'),
      otherBackend.set('same', 'other'),
      device.set('same', 'device'),
    ]);
    assert.equal(await storage.account('https://EXAMPLE.com:443/', 'one').get('same'), 'first');
    await first.remove('same');
    assert.equal(await first.get('same'), null);
    assert.equal(await second.get('same'), 'second');
    assert.equal(await otherBackend.get('same'), 'other');
    assert.equal(await device.get('same'), 'device');
    assert.throws(() => storage.account('https://user:secret@example.com', 'one'));
    assert.throws(() => storage.account('https://example.com/path', 'one'));
    assert.throws(() => storage.account('https://example.com', ''));
  } finally {
    fixture.connection.close();
  }
});

test('bound keys and values are literal data and rapid writes preserve call order', async () => {
  const fixture = sqliteFixture();
  try {
    const storage = (await createLocalStorage(fixture.database)).device();
    const key = "'; DROP TABLE local_values; --";
    await Promise.all([
      storage.set(key, 'one'),
      storage.set(key, 'two'),
      storage.set(key, 'three'),
    ]);
    assert.equal(await storage.get(key), 'three');
    await storage.set('another', 'safe');
    assert.equal(await storage.get('another'), 'safe');
  } finally {
    fixture.connection.close();
  }
});

test('a failed migration rolls back its schema and version and can be retried', async () => {
  const fixture = sqliteFixture();
  try {
    await assert.rejects(
      migrateDatabase({
        ...fixture.database,
        async execAsync(sql) {
          await fixture.database.execAsync(sql);
          if (sql.startsWith('CREATE TABLE')) {
            throw new Error('Interrupted migration');
          }
        },
      }),
      /Interrupted migration/,
    );
    assert.equal(
      await fixture.database.getFirstAsync(
        "SELECT name FROM sqlite_master WHERE name = 'local_values'",
      ),
      null,
    );
    assert.equal(
      (await fixture.database.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
        ?.user_version,
      0,
    );
    const storage = await createLocalStorage(fixture.database);
    await storage.device().set('recovered', 'yes');
    assert.equal(await storage.device().get('recovered'), 'yes');
  } finally {
    fixture.connection.close();
  }
});

test('an older app refuses a newer database without resetting saved data', async () => {
  const fixture = sqliteFixture();
  try {
    const storage = await createLocalStorage(fixture.database);
    await storage.device().set('keep', 'saved');
    await fixture.database.execAsync('PRAGMA user_version = 2');
    await assert.rejects(createLocalStorage(fixture.database), StorageUpgradeRequired);
    assert.equal(await storage.device().get('keep'), 'saved');
    assert.equal(
      (await fixture.database.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
        ?.user_version,
      2,
    );
  } finally {
    fixture.connection.close();
  }
});

test('holdsOtherAccounts sees data of any account but the one asked about, and ignores the device scope', async () => {
  const { database } = sqliteFixture();
  const storage = await createLocalStorage(database);
  const origin = 'https://example.com';
  await storage.device().set('theme', 'dark');
  assert.equal(await storage.holdsOtherAccounts(origin, 'u1'), false);
  await storage.account(origin, 'u1').set('k', 'v');
  assert.equal(await storage.holdsOtherAccounts(origin, 'u1'), false);
  await storage.account(origin, 'old').set('k', 'v');
  assert.equal(await storage.holdsOtherAccounts(origin, 'u1'), true);
  await storage.clearAllAccounts();
  assert.equal(await storage.holdsOtherAccounts(origin, 'u1'), false);
});

test('clearOtherAccounts removes every other account\'s data and keeps this account and the device scope', async () => {
  const { database } = sqliteFixture();
  const storage = await createLocalStorage(database);
  const origin = 'https://example.com';
  await storage.device().set('theme', 'dark');
  await storage.account(origin, 'u1').set('outbox', 'unsent');
  await storage.account(origin, 'old').set('k', 'v');
  await storage.account('https://other.example', 'u1').set('k', 'v');
  await storage.clearOtherAccounts(origin, 'u1');
  assert.equal(await storage.account(origin, 'u1').get('outbox'), 'unsent');
  assert.equal(await storage.device().get('theme'), 'dark');
  assert.equal(await storage.account(origin, 'old').get('k'), null);
  assert.equal(await storage.account('https://other.example', 'u1').get('k'), null);
  assert.equal(await storage.holdsOtherAccounts(origin, 'u1'), false);
});

// #3366: a component that keys an effect on the scoped storage re-ran it on every render while
// each call built a new object; the battery card then read, parsed and re-rendered without end.
test('device() and account() hand back the same storage object every time', async () => {
  const fixture = sqliteFixture(':memory:');
  try {
    const storage = await createLocalStorage(fixture.database);
    assert.equal(storage.device(), storage.device());
    const origin = 'https://example.com';
    assert.equal(storage.account(origin, 'u1'), storage.account(origin, 'u1'));
    assert.notEqual(storage.account(origin, 'u1'), storage.account(origin, 'u2'));
    assert.notEqual(storage.account(origin, 'u1'), storage.device());
    await storage.device().set('k', 'v');
    assert.equal(await storage.device().get('k'), 'v');
  } finally {
    fixture.connection.close();
  }
});

test('getMany returns only the keys that exist, within one scope, past the per-statement limit', async () => {
  const fixture = sqliteFixture();
  try {
    const storage = await createLocalStorage(fixture.database);
    const scope = storage.account('https://example.com', 'one');
    const other = storage.account('https://example.com', 'two');
    const keys = Array.from({ length: 1000 }, (_, n) => `k${n}`);
    await scope.setMany!(keys.filter((_, n) => n % 2 === 0).map((key) => [key, `v-${key}`]));
    await other.set('k0', 'other');
    const found = await scope.getMany!([...keys, 'absent']);
    assert.equal(found.size, 500);
    assert.equal(found.get('k0'), 'v-k0');
    assert.equal(found.has('k1'), false);
    assert.equal((await scope.getMany!([])).size, 0);
  } finally {
    fixture.connection.close();
  }
});

function countingDatabase(database: StorageDatabase) {
  const calls: string[] = [];
  const counted: StorageDatabase = {
    execAsync: async (sql) => (calls.push(`exec ${sql.slice(0, 20)}`), database.execAsync(sql)),
    runAsync: async (sql, ...params) => (calls.push('run'), database.runAsync(sql, ...params)),
    getFirstAsync: async (sql, ...params) => (calls.push('first'), database.getFirstAsync(sql, ...params)),
    getAllAsync: async (sql, ...params) => (calls.push('all'), database.getAllAsync(sql, ...params)),
  };
  return { calls, counted };
}

test('opening a database already at the current version makes 2 database calls, with no transaction (#4707)', async () => {
  const fixture = sqliteFixture();
  try {
    await migrateDatabase(fixture.database);
    const { calls, counted } = countingDatabase(fixture.database);
    await migrateDatabase(counted);
    assert.equal(calls.length, 2, calls.join(' | '));
    assert.ok(!calls.some((call) => /BEGIN|COMMIT/.test(call)));
  } finally {
    fixture.connection.close();
  }
});

test('opening a database with a migration pending still runs it inside a transaction (#4707)', async () => {
  const fixture = sqliteFixture();
  try {
    const { calls, counted } = countingDatabase(fixture.database);
    await migrateDatabase(counted);
    assert.ok(calls.some((call) => call.startsWith('exec BEGIN')));
    assert.ok(calls.some((call) => call.startsWith('exec COMMIT')));
    assert.equal(
      (await fixture.database.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))
        ?.user_version,
      1,
    );
    await fixture.database.getAllAsync('SELECT * FROM local_values');
  } finally {
    fixture.connection.close();
  }
});

test('start-up waits for the saved appearance but not for the weather background (#4707)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(
    new URL('../src/app/providers/LocalStorageProvider.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /await preferences\.load\(\)/);
  assert.doesNotMatch(source, /await[^;]*weather\.initialize\(\)/);
  assert.match(source, /void weather\.initialize\(\)/);
});
