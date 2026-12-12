// #4457: closing Log Food while a photo is saving leaves nothing behind for the next opening.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveCapturedPhoto } from '../src/features/nutrition/data/photo-capture.ts';

const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// A stand-in for the phone's draft store, shared by every opening of the sheet.
// Like the phone's LocalStorage, it runs writes strictly in the order they were issued.
function store() {
  const drafts = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = (job: () => Promise<void>) => {
    const run = queue.then(job);
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    drafts,
    save: (key: string, value: unknown, ms = 0, fail = false) =>
      inOrder(async () => {
        await later(ms);
        if (fail) throw new Error('disk');
        drafts.set(key, value);
      }),
    clear: (key: string) => inOrder(async () => void drafts.delete(key)),
  };
}

// The photo path of one opening: save the photo, then (only if kept) analyse it with the mock.
function sheet(s: ReturnType<typeof store>, opts: { saveMs?: number; fail?: boolean; tag?: string } = {}) {
  const x = { abandoned: false, analyses: 0, shown: [] as string[], errors: [] as unknown[] };
  const photoKey = 'food-photo:2030-01-01:log';
  return Object.assign(x, {
    close() {
      x.abandoned = true;
      void s.clear(photoKey); // what the close button does
    },
    async photo() {
      try {
        const kept = await saveCapturedPhoto({
          key: photoKey,
          account: '',
          save: () => s.save(photoKey, { base64: opts.tag ?? 'AAAA' }, opts.saveMs, opts.fail),
          discard: () => s.clear(photoKey),
          abandoned: () => x.abandoned,
        });
        if (!kept) return;
        x.shown.push('thumbnail');
        x.analyses += 1;
      } catch (e) {
        if (!x.abandoned) x.errors.push(e);
      }
    },
    // What the next opening restores: the retry state exists only if a photo draft does.
    reopen: () => (s.drafts.has(photoKey) ? 'photo-retry' : 'empty'),
  });
}

test('closed during the save: no draft, no analysis, next opening is empty', async () => {
  const s = store();
  const a = sheet(s, { saveMs: 10 });
  const run = a.photo();
  a.close();
  await run;
  assert.equal(s.drafts.size, 0);
  assert.equal(a.analyses, 0);
  assert.deepEqual(a.shown, []);
  assert.equal(sheet(s).reopen(), 'empty');
});

test('closed during the save, then the save FAILS: nothing shown, nothing left', async () => {
  const s = store();
  const a = sheet(s, { saveMs: 10, fail: true });
  const run = a.photo();
  a.close();
  await run;
  assert.deepEqual(a.errors, []);
  assert.equal(a.analyses, 0);
  assert.equal(s.drafts.size, 0);
  assert.equal(sheet(s).reopen(), 'empty');
});

test('closed before the save starts: the photo is never saved', async () => {
  const s = store();
  const a = sheet(s);
  a.abandoned = true;
  await a.photo();
  assert.equal(s.drafts.size, 0);
  assert.equal(a.analyses, 0);
});

test('not closed: saved, shown and analysed once; a killed app reopens to the retry state', async () => {
  const s = store();
  const a = sheet(s, { saveMs: 5 });
  await a.photo();
  assert.deepEqual(a.shown, ['thumbnail']);
  assert.equal(a.analyses, 1);
  assert.equal(s.drafts.size, 1);
  assert.equal(sheet(s).reopen(), 'photo-retry');
});

test('not closed: a failed save is shown, nothing analysed', async () => {
  const s = store();
  const a = sheet(s, { fail: true });
  await a.photo();
  assert.equal(a.errors.length, 1);
  assert.equal(a.analyses, 0);
});

test('a closed sheet\'s late discard does not remove the reopened sheet\'s photo', async () => {
  const s = store();
  const a = sheet(s, { saveMs: 20, tag: 'A' });
  const runA = a.photo();
  a.close();
  const b = sheet(s, { saveMs: 0, tag: 'B' });
  const runB = b.photo(); // issued before A's save has finished
  await Promise.all([runA, runB]);
  assert.equal(a.analyses, 0);
  assert.equal(b.analyses, 1);
  assert.deepEqual(s.drafts.get('food-photo:2030-01-01:log'), { base64: 'B' });
  assert.equal(sheet(s).reopen(), 'photo-retry');
});
