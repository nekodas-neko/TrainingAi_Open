// #4969: what is typed in Log Food inside the box's 150 ms wait survives the ways the sheet can go.
// Real: FoodLogger, FoodLoggerFields, useWorkoutDraft, WorkoutResources. Every other import of those
// files is a generated stand-in. Lives in mobile/tests/ (needs fixtures/dom-harness.ts only).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { noteAccountWipe } from '../src/core/account-caches.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const logger = here('../../src/features/nutrition/components/FoodLogger.tsx');
const fields = here('../../src/features/nutrition/components/FoodLoggerFields.tsx');
const draftHook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const REAL = new Set(['react', 'zod', './FoodLoggerFields', '../../workouts/data/useWorkoutDraft', './draft-claims', './draft-rules.ts', '../../../core/account-caches.ts']);

// What the stand-ins return where FoodLogger looks at the value.
const special: Record<string, string> = {
  AppState: `{ addEventListener: (_n, run) => { globalThis.__appState.add(run); return { remove: () => globalThis.__appState.delete(run) }; } }`,
  useWorkoutResources: `() => React.useContext(globalThis.__context)`,
  useNutrition: `() => ({ view: { mealTypes: [{ id: 'made-up-meal' }], retiredFoodIds: [], foods: [], recent: [], meals: [] }, store: null })`,
  useTheme: `() => ({ theme: anything })`,
  useWorkoutResource: `() => ({ data: null })`,
  openingDraft: `() => null`,
  takeStaleDraft: `() => false`,
  logOnceThenClose: `() => async () => {}`,
  pressLock: `() => async () => {}`,
  useAmountBlocked: `() => [false, () => {}]`,
  energySpec: `() => ({})`,
  randomUUID: `() => 'made-up-id'`,
  failureNotice: `(notice) => notice`,
  reportError: `() => {}`,
  logFoodTitle: `() => 'Log Food'`,
  TextField: `({ label, value, onChangeText }) => React.createElement('input', { 'aria-label': label, value: value ?? '', onChange: (e) => onChangeText(e.target.value) })`,
};
const names = new Map<string, Set<string>>();
for (const file of [logger, fields, draftHook]) {
  const source = readFileSync(fileURLToPath(file), 'utf8');
  for (const [, clause, from] of source.matchAll(/^import\s+(?!type\b)\{([^}]*)\}\s+from\s+'([^']+)';/gm)) {
    if (REAL.has(from)) continue;
    const set = names.get(`${file}|${from}`) ?? new Set<string>();
    for (const part of clause.split(',').map((x) => x.trim()).filter(Boolean))
      if (!part.startsWith('type ')) set.add(part.split(/\s+as\s+/)[0]);
    names.set(`${file}|${from}`, set);
  }
}
(globalThis as any).__appState = new Set<(s: string) => void>();
const dom = await loadDom([]);
const React = await import('react');
(globalThis as any).__react = React;
registerHooks({
  resolve(specifier, context, next) {
    const key = `${context.parentURL}|${specifier}`;
    if (names.has(key)) return { url: `stub:${encodeURIComponent(key)}`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('stub:')) return next(url, context);
    const exported = [...names.get(decodeURIComponent(url.slice(5)))!];
    const source = [
      `const React = globalThis.__react;`,
      `const anything = new Proxy(function () {}, { get: (_t, k) => k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : anything, apply: () => anything });`,
      `const draw = (props) => props?.children ?? null;`,
      ...exported.map((n) => `export const ${n} = ${special[n] ?? (/^[A-Z]/.test(n) ? 'draw' : '() => null')};`),
    ].join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});

const Context = React.createContext<unknown>(null);
(globalThis as any).__context = Context;
const { FoodLogger } = await import(logger);
const { WorkoutResources } = await import(here('../../src/features/workouts/data/WorkoutResources.ts'));

const saved = new Map<string, string>();
const storage = {
  get: async (k: string) => saved.get(k) ?? null,
  set: async (k: string, v: string) => void saved.set(k, v),
  remove: async (k: string) => void saved.delete(k),
};
const DATE = '2030-01-01';
const KEY = `workout-draft.v1:food-logger:${DATE}:log`;
const make = () => new WorkoutResources(storage as never, { origin: 'https://made-up.test', userId: 'made-up-user', get: async () => ({}), post: async () => ({}) } as never);
// A draft is stored beside the value the form was seeded with (#5088), or on its own.
const savedText = () => {
  const stored = JSON.parse(saved.get(KEY) ?? '{}');
  return (stored.$draft ?? stored).text ?? '';
};

// The part of WorkoutResourcesProvider that matters here: it cancels the account's resources.
function Provider({ resources, children }: { resources: any; children?: unknown }) {
  React.useEffect(() => () => resources?.cancel(), [resources]);
  return dom.h(Context.Provider, { value: resources }, children) as never;
}
// As in App.tsx: the provider stays; the tabs under it are keyed by the account.
const shell = (resources: unknown, account: string, mode = 'visible') =>
  dom.h(Provider, { resources },
    dom.h(dom.Activity, { key: account, mode },
      account === 'signed-out' ? null : dom.h(FoodLogger, { date: DATE, onClose: () => {}, onRecipes: () => {} })));
const render = (el: unknown) => dom.act(async () => { dom.root.render(el); await dom.wait(0); });
const type = async (text: string) => {
  const win = (globalThis as any).window;
  const input = (globalThis as any).document.querySelector('input[aria-label="What did you eat?"]');
  assert.equal(!!input, true, 'the describe box is on screen');
  await dom.act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
};
const open = async () => {
  await render(null);
  saved.clear();
  const resources = make();
  await render(shell(resources, 'a'));
  await dom.act(async () => dom.wait(20));
  return resources;
};
const settle = () => dom.act(async () => dom.wait(600));
after(() => render(null));

for (const wait of [0, 200, 700]) {
  test(`sign-out ${wait} ms after typing keeps the text (button and forced sign-out unmount alike)`, async () => {
    await open();
    await type('made-up soup');
    await dom.act(async () => dom.wait(wait));
    await render(shell(null, 'signed-out'));
    await settle();
    assert.equal(savedText(), 'made-up soup');
  });
}
test('another account takes over the shell: the text is saved by the old account', async () => {
  await open();
  await type('made-up toast');
  await render(shell(make(), 'b'));
  await settle();
  assert.equal(savedText(), 'made-up toast');
});
test('the account is wiped: the typing is not saved', async () => {
  await open();
  await type('made-up stew');
  noteAccountWipe();
  saved.clear();
  await render(shell(null, 'signed-out'));
  await settle();
  assert.equal(savedText(), '');
});
test('the app goes to the background, then is killed (nothing unmounts)', async () => {
  await open();
  await type('made-up rice');
  await dom.act(async () => { for (const run of (globalThis as any).__appState) run('background'); });
  assert.equal(savedText(), 'made-up rice');
});
test('the sheet is hidden with its tab, then signed out', async () => {
  const resources = await open();
  await type('made-up pie');
  await render(shell(resources, 'a', 'hidden'));
  await render(shell(null, 'signed-out'));
  await settle();
  assert.equal(savedText(), 'made-up pie');
});
