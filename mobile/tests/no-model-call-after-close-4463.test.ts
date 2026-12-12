// #4463: a screen that is closed before a model call is sent sends none, and one that is closed
// while it runs writes nothing. Every model route here is a counting fake: no model is ever called.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { scanIfOpen } from '../src/features/nutrition/data/analysis-guards.ts';
import { WorkoutResources, WriteNotSent } from '../src/features/workouts/data/WorkoutResources.ts';
import type { AccountConnection } from '../src/features/account/session.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// The recipe photo import: the picker, then the post. The person closes the sheet while the
// picker or the photo preparation is still running.
test('recipe photo: closed while the photo is prepared, the scan route is called 0 times', async () => {
  let open = true;
  let calls = 0;
  const pick = async () => (await tick(), { base64: 'x' });
  const image = await pick();
  open = false;
  const answer = await scanIfOpen({
    scan: async () => (calls++, image),
    abandoned: () => !open,
  });
  assert.equal(answer, null);
  assert.equal(calls, 0);
});

// The meal plan: saving the restrictions and syncing come before the generate post.
test('meal plan: closed during the sync, the generate route is called 0 times', async () => {
  let open = true;
  let calls = 0;
  const sync = async () => {
    await tick();
    open = false;
  };
  await sync();
  const plan = await scanIfOpen({ scan: async () => (calls++, 'plan'), abandoned: () => !open });
  assert.equal(plan, null);
  assert.equal(calls, 0);
});

test('a sheet that stays open makes exactly one call and shows its answer', async () => {
  let calls = 0;
  assert.equal(await scanIfOpen({ scan: async () => (calls++, 'plan'), abandoned: () => false }), 'plan');
  assert.equal(calls, 1);
});

// Every screen that posts to a model route after an await goes through the guard. The scan route
// is the one an `analyse()`-style caller can reach from several buttons, so each post to it, and
// to the meal plan generator, must sit inside a `scanIfOpen(` call or be listed here with why it
// needs none. A new caller that posts bare fails this test.
const NO_AWAIT_BEFORE_THE_POST = [
  // The tap posts at once: nothing sits between the press and the call, and the answer is the
  // person's own log entry.
  ['DayReviewDetails.tsx', 'text: draft.value[id]'],
  // The URL import posts on the press itself; an answer after the close lands on an unmounted draft.
  ['RecipesSheet.tsx', 'url: d.url'],
  // Adding a typed meal posts on the press itself too.
  ['MealPlansSheet.tsx', 'text: newText'],
] as const;
async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await sources(path)));
    else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}
const ROUTES = ["'/api/nutrition/scan'", "'/api/nutrition/meal-plans/generate'"];

test('every post to a scan or plan route is inside scanIfOpen or analyseFood, or posts on the press itself', async () => {
  const root = new URL('../src/', import.meta.url).pathname;
  const seen: string[] = [];
  for (const file of await sources(root)) {
    const text = await readFile(file, 'utf8');
    for (const route of ROUTES) {
      let at = text.indexOf(`connection.post(${route}`);
      while (at !== -1) {
        const name = file.slice(root.length);
        const open = Math.max(text.lastIndexOf('scanIfOpen(', at), text.lastIndexOf('analyseFood(', at));
        const guarded = open !== -1 && text.indexOf('abandoned:', at) !== -1 && at - open < 900;
        const after = text.slice(at, at + 300);
        const exempt = NO_AWAIT_BEFORE_THE_POST.some(
          ([base, marker]) => name.endsWith(base) && after.includes(marker),
        );
        assert.ok(guarded || exempt, `${name}: a post to ${route} is neither guarded nor listed`);
        seen.push(`${name}:${route}`);
        at = text.indexOf(`connection.post(${route}`, at + 1);
      }
    }
  }
  // The guarded callers named by the issue are all found, so the walk cannot pass by finding none.
  for (const name of ['RecipesSheet.tsx', 'FoodLogger.tsx', 'MealPlansSheet.tsx']) {
    assert.ok(seen.some((entry) => entry.includes(name)), `${name} was not walked`);
  }
});

// A queued write: it waits behind the one before it, and the screen can close in that wait.
function queue(post: (path: string) => Promise<unknown>) {
  const memory = new Map<string, string>();
  return new WorkoutResources(
    {
      get: async (k) => memory.get(k) ?? null,
      set: async (k, v) => void memory.set(k, v),
      remove: async (k) => void memory.delete(k),
    },
    { origin: 'https://example.test', userId: 'u1', timezone: 'UTC', post } as unknown as AccountConnection,
  );
}

test('a generate queued behind a slow write is not sent once the screen has closed', async () => {
  const sent: string[] = [];
  let release!: () => void;
  const resources = queue((path) => {
    sent.push(path);
    return path === '/api/slow' ? new Promise((resolve) => (release = () => resolve({}))) : Promise.resolve({});
  });
  let open = true;
  const slow = resources.write('POST', '/api/slow', {});
  const generate = resources.write('POST', '/api/generate-program', {}, [], undefined, () => open);
  await tick();
  open = false;
  release();
  await slow;
  await assert.rejects(generate, WriteNotSent);
  assert.deepEqual(sent, ['/api/slow']);
});

test('a generate on a screen that stays open is sent once, in turn', async () => {
  const sent: string[] = [];
  let release!: () => void;
  const resources = queue((path) => {
    sent.push(path);
    return path === '/api/slow' ? new Promise((resolve) => (release = () => resolve({}))) : Promise.resolve({ ok: 1 });
  });
  const slow = resources.write('POST', '/api/slow', {});
  const generate = resources.write('POST', '/api/generate-program', {}, [], undefined, () => true);
  await tick();
  release();
  await slow;
  assert.deepEqual(await generate, { ok: 1 });
  assert.deepEqual(sent, ['/api/slow', '/api/generate-program']);
});

// The three builders pass their own open flag, so a screen that forgot would fail here.
test('the program builder, chat and exercise generator pass the open check to write', async () => {
  for (const [file, routes] of [
    ['features/programs/AIProgramBuilder.tsx', ['/api/generate-program', '/api/builder-chat']],
    ['features/programs/CreateExercise.tsx', ['/api/exercises/generate']],
  ] as const) {
    const text = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    for (const route of routes) {
      const call = text.slice(text.indexOf(`'${route}'`));
      assert.match(call.slice(0, call.indexOf('alive.current') + 14), /\[\], undefined, \(\) => alive\.current\)/, `${file} ${route}`);
    }
  }
});

// The helper tests above use their own flag. These pin that each sheet hands the helper ITS flag,
// and that the flag is the one its unmount sets: a sheet that passed `() => false` would send
// after a close with every other test green.
test('the recipe and meal plan sheets pass their own closed flag, set when they unmount', async () => {
  for (const file of [
    'features/nutrition/components/RecipesSheet.tsx',
    'features/meal-plans/components/MealPlansSheet.tsx',
  ]) {
    const text = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const guard = text.indexOf('scanIfOpen(');
    assert.ok(guard !== -1, `${file}: no scanIfOpen call`);
    const call = text.slice(guard, guard + 1400);
    assert.match(call, /abandoned: \(\) => abandoned\.current,/, `${file}: the guard is not given the sheet's flag`);
    assert.match(
      text,
      /const abandoned = useRef\(false\);\s+useEffect\(\(\) => \{\s+abandoned\.current = false;\s+return \(\) => \{\s+abandoned\.current = true;\s+\};\s+\}, \[\]\);/,
      `${file}: the flag is not set on unmount`,
    );
  }
});

// A program the builder was asked for is kept when its answer arrives after the screen closed:
// only a request not yet sent is dropped.
test('the program builder still saves a generated program that arrives after the close', async () => {
  const text = await readFile(new URL('../src/features/programs/AIProgramBuilder.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(text, /if \(!alive\.current\) return;/);
  assert.equal(text.split("await draft.resources.saveDraft('ai-program-builder', next);").length - 1, 2);
});
