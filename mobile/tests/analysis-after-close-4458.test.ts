// #4458: a Log Food sheet that is closed starts no analysis and leaves no draft behind.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimDraft } from '../src/features/nutrition/data/photo-capture.ts';
import { saveAnalysedDraft, scanIfOpen } from '../src/features/nutrition/data/analysis-guards.ts';

// A counting stand-in for the scan route: no model is ever called.
function fakeScan() {
  const x = { calls: 0, scan: async () => (x.calls++, ['food']) };
  return x;
}

for (const caller of ['photo', 'retry', 'text estimate']) {
  test(`closed before the analysis starts (${caller}): the scan route is called 0 times`, async () => {
    const f = fakeScan();
    const out = await scanIfOpen({ scan: f.scan, abandoned: () => true });
    assert.equal(out, null);
    assert.equal(f.calls, 0);
  });
}

test('closed while the scan runs: the answer is dropped', async () => {
  const f = fakeScan();
  let closed = false;
  const out = await scanIfOpen({
    scan: async () => {
      const r = await f.scan();
      closed = true;
      return r;
    },
    abandoned: () => closed,
  });
  assert.equal(out, null);
  assert.equal(f.calls, 1);
});

test('a sheet that stays open: one scan call and its answer', async () => {
  const f = fakeScan();
  assert.deepEqual(await scanIfOpen({ scan: f.scan, abandoned: () => false }), ['food']);
  assert.equal(f.calls, 1);
});

// A stand-in draft store that runs writes in order, as the phone's LocalStorage does.
function store(slowMs = 0) {
  const drafts = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = (job: () => void, ms = 0) => {
    const run = queue.then(async () => {
      await new Promise((r) => setTimeout(r, ms));
      job();
    });
    queue = run;
    return run;
  };
  return {
    drafts,
    save: (key: string, v: unknown) => inOrder(() => void drafts.set(key, v), slowMs),
    clear: (key: string) => inOrder(() => void drafts.delete(key)),
  };
}
const LOGGER = 'food-logger:2030-01-01:log';
const PHOTO = 'food-photo:2030-01-01:log';
function finish(s: ReturnType<typeof store>, abandoned: () => boolean) {
  return saveAnalysedDraft({
    saveLogger: () => s.save(LOGGER, { step: 'review' }),
    clearPhoto: () => s.clear(PHOTO),
    discardLogger: () => s.clear(LOGGER),
    discardPhoto: () => s.clear(PHOTO),
    loggerLatest: claimDraft(LOGGER, ''),
    photoLatest: claimDraft(PHOTO, ''),
    abandoned,
  });
}

test('closed while the analysed food is being saved: no logger draft, no photo draft', async () => {
  const s = store(15);
  await s.save(PHOTO, { base64: 'AAAA' });
  let closed = false;
  const run = finish(s, () => closed);
  closed = true;
  void s.clear(PHOTO).then(() => s.clear(LOGGER)); // the close's own clears
  assert.equal(await run, false);
  assert.equal(s.drafts.size, 0);
});

test('closed during the save and the close\'s clears were lost: the check clears both', async () => {
  const s = store(5);
  await s.save(PHOTO, { base64: 'AAAA' });
  let closed = false;
  const run = finish(s, () => closed);
  closed = true;
  assert.equal(await run, false);
  assert.equal(s.drafts.size, 0);
});

test('closed during the save, a reopened sheet saved its own logger draft: it is kept', async () => {
  const s = store(10);
  let closed = false;
  const run = finish(s, () => closed);
  closed = true;
  claimDraft(LOGGER, ''); // the reopened sheet's own write to the shared key
  void s.save(LOGGER, { step: 'review', own: true });
  assert.equal(await run, false);
  assert.deepEqual(s.drafts.get(LOGGER), { step: 'review', own: true });
});

test('a sheet that stays open: the draft is written before the review is shown, one scan call', async () => {
  const s = store(5);
  const f = fakeScan();
  const scans = await scanIfOpen({ scan: f.scan, abandoned: () => false });
  assert.ok(scans);
  assert.equal(await finish(s, () => false), true);
  assert.equal(f.calls, 1);
  assert.deepEqual(s.drafts.get(LOGGER), { step: 'review' });
  assert.equal(s.drafts.has(PHOTO), false);
});

// #4463: drive `analyseFood` itself (the function every `analyse()` call goes through), so a caller
// that skipped the open check would fail here rather than only in a source-text test.
import { analyseFood } from '../src/features/nutrition/data/analysis-guards.ts';

function runAnalysis(s: ReturnType<typeof store>, f: ReturnType<typeof fakeScan>, abandoned: () => boolean) {
  return analyseFood({
    scan: f.scan,
    build: (scans) => ({ step: 'review', scans }),
    save: (next) => ({
      saveLogger: () => s.save(LOGGER, next),
      clearPhoto: () => s.clear(PHOTO),
      discardLogger: () => s.clear(LOGGER),
      discardPhoto: () => s.clear(PHOTO),
      loggerLatest: claimDraft(LOGGER, 'acct-a'),
      photoLatest: claimDraft(PHOTO, 'acct-a'),
      abandoned,
    }),
    abandoned,
  });
}

for (const caller of ['photo', 'retry', 'text estimate']) {
  test(`analyseFood closed before it starts (${caller}): scan route called 0 times, nothing saved`, async () => {
    const s = store();
    const f = fakeScan();
    assert.equal(await runAnalysis(s, f, () => true), null);
    assert.equal(f.calls, 0);
    assert.equal(s.drafts.size, 0);
  });
}

test('analyseFood closed while the scan runs: answer dropped, nothing saved', async () => {
  const s = store();
  const f = fakeScan();
  let closed = false;
  const out = await runAnalysis(s, { ...f, scan: async () => { const r = await f.scan(); closed = true; return r; } }, () => closed);
  assert.equal(out, null);
  assert.equal(s.drafts.size, 0);
});

test('analyseFood on a sheet that stays open: one scan call, draft saved', async () => {
  const s = store(5);
  const f = fakeScan();
  assert.deepEqual(await runAnalysis(s, f, () => false), { step: 'review', scans: ['food'] });
  assert.equal(f.calls, 1);
  assert.deepEqual(s.drafts.get(LOGGER), { step: 'review', scans: ['food'] });
});

test('write counts are per account: another account\'s write to the same key does not stop a discard', () => {
  const mine = claimDraft('shared-key', 'acct-a');
  claimDraft('shared-key', 'acct-b');
  assert.equal(mine(), true);
  claimDraft('shared-key', 'acct-a');
  assert.equal(mine(), false);
});

// #4518: the photo removal after the logger save is guarded by the photo key's claim too.
test('a slow logger save, the sheet reopened and took a new photo: the new photo survives', async () => {
  const s = store(20);
  const run = finish(s, () => true);
  claimDraft(PHOTO, ''); // the reopened sheet's own photo write
  void s.save(PHOTO, { base64: 'NEW' });
  assert.equal(await run, false);
  assert.deepEqual(s.drafts.get(PHOTO), { base64: 'NEW' });
});

test('nobody reopened: the sheet\'s own photo is still removed after the save', async () => {
  const s = store(5);
  await s.save(PHOTO, { base64: 'OLD' });
  assert.equal(await finish(s, () => false), true);
  assert.equal(s.drafts.has(PHOTO), false);
});
