#!/usr/bin/env node
// #5234 — reads what the old app holds, from the copy of its data folder, without opening the app.
// Opening it is not read-only: a workout started more than four hours ago is dropped on load
// (lib/stores/workout-store.ts). Runbook: docs/runbooks/native-switch-over.md, step 2a.
//
//   node scripts/native-switch-over/read-old-app.mjs <data.tar> [<browser executable>]
//
// It uses Playwright's Chromium, or else the installed Google Chrome; name an executable to use
// another one.
//
// It works on a temporary copy, deleted afterwards. The WebView's localStorage is read by a local
// Chromium or Chrome with every request answered by a blank page, so no app code runs and nothing
// leaves the PC. The output holds personal data: keep it beside data.tar.
import { execFileSync } from 'node:child_process';
import { closeSync, cpSync, fstatSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ORIGIN = 'https://trainingai-production.up.railway.app';
export const STORAGE_KEYS = [
  'ta_store_owner', 'ta_workout_state', 'ta_activity_state', 'ta_guided_walk_v1',
  'auto-detection-store', 'ta_prefs_unsynced', 'detection-events-outbox', 'ta-cadence-captures',
  'ta-oura-ble-pending-live-steps', 'ta-oura-ble-pending-live-steps-auto', 'ta-oura-ble-pending-accel-chunks',
];

/** `tar -tf`'s lines. Windows' tar.exe ends them with CRLF. */
export function listEntries(output) {
  return output.split(/\r?\n/).filter(Boolean);
}

/**
 * A tar ends with two blocks of zeros. `tar -tf` exits 0 on a file cut between two entries, and
 * what is missing (the database's -wal, say) would read as an empty outbox.
 */
export function assertWholeArchive(tarPath) {
  const fd = openSync(tarPath, 'r');
  try {
    const { size } = fstatSync(fd);
    const end = Buffer.alloc(1024, 1);
    if (size >= 1024) readSync(fd, end, 0, 1024, size - 1024);
    if (size % 512 !== 0 || end.some((byte) => byte !== 0)) {
      throw new Error(`${tarPath} is cut short: the archive does not end. Stop and tell the Orchestrator.`);
    }
  } finally {
    closeSync(fd);
  }
}

/** Where the database and the localStorage are in the listing; throws when either is not there. */
export function findInCopy(entries) {
  const database = entries.find((e) => /^(\.\/)?databases\/trainingaiSQLite\.db$/.test(e));
  const storage = entries.map((e) => /^(\.\/)?app_webview\/(Default\/)?Local Storage\/leveldb\//.exec(e)?.[0]).find(Boolean);
  if (!database || !storage) {
    throw new Error(
      `The copy is not complete: no ${!database ? 'databases/trainingaiSQLite.db' : 'app_webview localStorage'} in it. ` +
        'A refused run-as writes its error text into the file instead. Stop and tell the Orchestrator.',
    );
  }
  return { database, storage: storage.slice(0, -1), sidecars: entries.filter((e) => e.startsWith(`${database}-`)) };
}

/** `node:sqlite` needs no flag from 22.13. */
export function nodeIsNewEnough(version) {
  const [major, minor] = version.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 13);
}

async function readStorage(profile, executablePath) {
  const { chromium } = await import('@playwright/test');
  const open = (which) => chromium.launchPersistentContext(profile, { ...which, serviceWorkers: 'block' });
  const context = executablePath
    ? await open({ executablePath })
    : await open({}).catch(() => open({ channel: 'chrome' }));
  try {
    await context.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    const page = await context.newPage();
    await page.goto(ORIGIN);
    return await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  } finally {
    await context.close();
  }
}

async function main(tarPath, executablePath) {
  if (!nodeIsNewEnough(process.versions.node)) {
    throw new Error(`This needs Node 22.13 or newer; this is ${process.versions.node}. Update Node, or the Orchestrator reads the copy.`);
  }
  const tar = resolve(tarPath);
  const run = (args) => execFileSync('tar', args, { cwd: dirname(tar), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let listing;
  try {
    listing = listEntries(run(['-tf', basename(tar)]));
  } catch {
    throw new Error(`${tar} is not a readable tar file. Stop and tell the Orchestrator.`);
  }
  assertWholeArchive(tar);
  const found = findInCopy(listing);

  const work = mkdtempSync(join(tmpdir(), 'old-app-'));
  try {
    run(['-xf', basename(tar), '-C', work, found.database, ...found.sidecars, found.storage]);

    const profile = join(work, 'profile');
    const leveldb = join(profile, 'Default', 'Local Storage', 'leveldb');
    mkdirSync(dirname(leveldb), { recursive: true });
    cpSync(join(work, found.storage), leveldb, { recursive: true });
    rmSync(join(leveldb, 'LOCK'), { force: true });
    const storage = await readStorage(profile, executablePath);
    if (Object.keys(storage).length === 0) {
      throw new Error(
        `No localStorage was read for ${ORIGIN}. That is NOT proof that nothing is unsent: stop, and the ` +
          'Orchestrator reads it with the owner.',
      );
    }

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(work, found.database));
    const outbox = db
      .prepare('select user_id, domain, status, count(*) as rows from mutations_outbox group by 1, 2, 3')
      .all();
    db.close();

    console.log('OUTBOX (mutations_outbox)');
    if (!found.sidecars.some((e) => e.endsWith('-wal'))) {
      console.log('  note: no trainingaiSQLite.db-wal in the copy; this is the main database file alone');
    }
    if (outbox.length === 0) console.log('  empty');
    for (const r of outbox) console.log(`  ${r.user_id}  ${r.domain}  ${r.status}  ${r.rows}`);
    console.log(`BROWSER STORAGE (${Object.keys(storage).length} keys read)`);
    for (const key of STORAGE_KEYS) console.log(`  ${key}: ${storage[key] ?? '(absent)'}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [tarPath, executablePath] = process.argv.slice(2);
  if (!tarPath) {
    console.error('Usage: node scripts/native-switch-over/read-old-app.mjs <data.tar> [<browser executable>]');
    process.exit(2);
  }
  main(tarPath, executablePath).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
