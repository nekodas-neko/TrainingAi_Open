import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { ApiError, createApiClient } from '../src/features/account/api/client.ts';
import { keyLine, readKeyList } from '../src/features/settings/data/assistant-keys.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5019: connecting an assistant. The routes are stubbed with the shapes of
// `app/api/assistant-keys`.
const stubs = here('./assistant-stubs-5019.ts');
const src = (file: string) => here(`../../src/features/${file}`);
const card = src('settings/components/AssistantCard.tsx');
const addSheet = src('settings/components/AddAssistantSheet.tsx');
const UI = '../../../shared/ui';
const dom = await loadDom([
  { from: card, to: stubs, specifiers: [UI] },
  { from: addSheet, to: stubs, specifiers: [UI, '../../../shared/theme/ThemeProvider', 'expo-clipboard'] },
  { from: src('admin/components/ConfirmSheet.tsx'), to: stubs, specifiers: [UI] },
]);
const { AssistantCard } = await import(card);
const { clipboard, field, sheet } = await import('./fixtures/assistant-stubs-5019.ts');

const KEY = `tai_ro_${'a'.repeat(39)}7KQM`;
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Helper ${id}`,
  last4: `0${id}00`.slice(0, 4),
  areas: ['body'],
  status: 'active',
  createdAt: '2026-12-01T00:00:00.000Z',
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  ...extra,
});

let server: ReturnType<typeof row>[] = [];
let calls: { method: string; path: string; body?: unknown }[] = [];
let fail: Partial<Record<'get' | 'post' | 'delete', unknown>> = {};
let postGate: Promise<void> | null = null;
const reader = {
  origin: 'https://app.example.test',
  async get(path: string) {
    calls.push({ method: 'GET', path });
    if (fail.get) throw fail.get;
    return { keys: server, limit: 5 };
  },
  async post(path: string, body: any) {
    calls.push({ method: 'POST', path, body });
    await postGate;
    if (fail.post) throw fail.post;
    const made = row('9', { name: body.name, last4: '7KQM' });
    server = [made, ...server];
    return { key: KEY, ...made };
  },
  async delete(path: string) {
    calls.push({ method: 'DELETE', path });
    if (fail.delete) throw fail.delete;
    server = server.filter((k) => !path.endsWith(`/${k.id}`));
    return { ok: true };
  },
};
const logged: string[] = [];
for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
  console[name] = (...args: unknown[]) => void logged.push(args.map(String).join(' '));

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const buttons = () => [...doc().querySelectorAll('button')];
const button = (label: string) => buttons().find((b) => b.textContent === label);
const click = async (label: string, index = 0) => {
  const target = buttons().filter((b) => b.textContent === label)[index];
  assert.ok(target, `no button "${label}"`);
  await dom.act(async () => {
    target.click();
    await dom.wait(10);
  });
};
const areaRow = (title: string) => doc().querySelector(`[data-row="${title}"]`) as HTMLElement;
const tick = (title: string) => dom.act(async () => areaRow(title).click());
const type = (value: string) => dom.act(async () => field.type(value));
const posts = () => calls.filter((c) => c.method === 'POST');
async function show() {
  await dom.act(async () => dom.root.render(dom.h(AssistantCard, { key: Math.random(), reader })));
  await settle();
}
async function makeKey() {
  await show();
  await click('Add an assistant');
  await type('Laptop');
  await click('Make a key');
}

beforeEach(async () => {
  await dom.act(async () => dom.root.render(null));
  server = [];
  calls = [];
  fail = {};
  postGate = null;
  clipboard.copied = [];
  clipboard.fails = false;
  logged.length = 0;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a key row names the key, its ending and when it was last used', () => {
  const now = new Date('2026-12-23T12:00:00Z');
  const [never, used, off, old] = readKeyList({
    keys: [
      row('1', { last4: '7KQM' }),
      row('2', { last4: 'b2Cd', lastUsedAt: '2026-12-23T10:00:00Z' }),
      row('3', { status: 'revoked' }),
      row('4', { status: 'expired' }),
    ],
    limit: 5,
  }).keys;
  assert.equal(keyLine(never, now), 'Ends in 7KQM · not used yet');
  assert.equal(keyLine(used, now), 'Ends in b2Cd · used about 2 hours ago');
  assert.match(keyLine(off, now), /switched off$/);
  assert.match(keyLine(old, now), /expired$/);
});

test('the card: caption, a row per key, ended keys without Switch off', async () => {
  server = [row('1'), row('2', { status: 'revoked' })];
  await show();
  assert.ok(text().includes('Let your own assistant read your history. It can never change anything.'));
  assert.ok(text().includes('Helper 1') && text().includes('Helper 2'));
  assert.equal(buttons().filter((b) => b.textContent === 'Switch off').length, 1);
  assert.equal(button('Switch off')!.getAttribute('aria-label'), 'Switch off Helper 1, ending in 0100');
  assert.equal(button('Switch all off'), undefined, 'one live key');
});

test('a failed list read is never "no assistants", and Retry reads again', async () => {
  fail.get = new TypeError('Network request failed');
  await show();
  assert.match(text(), /Could not load your assistants\. A connection is needed\./);
  assert.ok(!text().includes('No assistants connected'));
  assert.equal(button('Add an assistant'), undefined);
  fail = {};
  await click('Retry');
  assert.ok(text().includes('No assistants connected'));
  assert.ok(button('Add an assistant'));
});

test('an answer that is not a key list is a failure, not an empty list', async () => {
  assert.throws(() => readKeyList({ keys: 'none' }));
  assert.throws(() => readKeyList({ keys: [{}], limit: 5 }));
});

test('Switch off asks first; Cancel keeps the key, confirming switches it off', async () => {
  server = [row('1')];
  await show();
  await click('Switch off');
  assert.match(text(), /stops being able to read at once\. This can’t be undone: make a new key instead\./);
  await click('Cancel');
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 0);
  await click('Switch off');
  await click('Switch off', 1);
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path), ['/api/assistant-keys/1']);
  assert.ok(text().includes('No assistants connected'));
});

test('Switch all off asks first and switches off every live key', async () => {
  server = [row('1'), row('2')];
  await show();
  await click('Switch all off');
  assert.match(text(), /Every assistant stops being able to read at once/);
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 0);
  await click('Switch all off', 1);
  assert.deepEqual(calls.filter((c) => c.method === 'DELETE').map((c) => c.path), [
    '/api/assistant-keys/1',
    '/api/assistant-keys/2',
  ]);
});

test('a key already switched off elsewhere says so and leaves the list', async () => {
  server = [row('1')];
  await show();
  server = [];
  fail.delete = new ApiError(404, undefined, undefined, undefined, true);
  await click('Switch off');
  await click('Switch off', 1);
  assert.match(text(), /Already switched off elsewhere\./);
  assert.ok(!text().includes('Helper 1'));
});

test('a 404 that is not the app\'s own does not claim the key is off', async () => {
  server = [row('1')];
  await show();
  fail.delete = new ApiError(404);
  await click('Switch off');
  await click('Switch off', 1);
  assert.match(text(), /Could not confirm it was switched off/);
  assert.ok(!text().includes('Already switched off'));
  assert.ok(text().includes('Helper 1'));
});

test('two keys of one name are told apart when one is switched off', async () => {
  server = [row('1', { name: 'Laptop' }), row('2', { name: 'Laptop' })];
  await show();
  assert.deepEqual(
    buttons().filter((b) => b.textContent === 'Switch off').map((b) => b.getAttribute('aria-label')),
    ['Switch off Laptop, ending in 0100', 'Switch off Laptop, ending in 0200'],
  );
  await click('Switch off', 1);
  assert.ok(text().includes('Switch off Laptop, ending in 0200?'));
});

test('a switch off with no answer does not claim the key is off', async () => {
  server = [row('1')];
  await show();
  fail.delete = new TypeError('Network request failed');
  await click('Switch off');
  await click('Switch off', 1);
  assert.match(text(), /Could not confirm it was switched off/);
  assert.ok(text().includes('Helper 1'));
});

test('at five live keys Add says to switch one off first', async () => {
  server = ['1', '2', '3', '4', '5'].map((id) => row(id));
  await show();
  assert.ok(text().includes('You have 5 keys. Switch one off first.'));
  assert.ok(button('Add an assistant')!.disabled);
});

test('the form: six areas ticked, a name required, one area required, the volume note', async () => {
  await show();
  await click('Add an assistant');
  const titles = ['Body', 'Training', 'Cardio', 'Sleep and recovery', 'Food', 'Injuries'];
  for (const title of titles) assert.equal(areaRow(title).getAttribute('aria-checked'), 'true', title);
  assert.ok(areaRow('Body').textContent!.includes('Weight, scans, measurements, blood tests'));
  assert.match(text(), /Never shared: your sign-in, exact places, photos, Coach chats/);
  assert.equal(doc().querySelector('input')!.getAttribute('data-max'), '80');
  assert.ok(button('Make a key')!.disabled, 'no name');
  await type('   ');
  assert.ok(button('Make a key')!.disabled, 'blank name');
  await type('Laptop');
  assert.ok(!button('Make a key')!.disabled);
  assert.ok(!text().includes('Without Body'));
  await tick('Body');
  assert.ok(text().includes('Without Body, figures worked out from your weight are left out: bodyweight-lift volume, calories an activity burned and the walk-test VO2 max.'));
  for (const title of titles.slice(1)) await tick(title);
  assert.ok(button('Make a key')!.disabled, 'nothing ticked');
  await tick('Food');
  await tick('Training');
  await click('Make a key');
  assert.deepEqual(posts()[0].body, { name: 'Laptop', areas: ['training', 'food'] });
});

// #5287: the second choice under "What it can read".
const mode = (label: string) =>
  [...doc().querySelectorAll('[role=radio]')].find((r) => r.textContent === label) as HTMLElement;
const choose = (label: string) => dom.act(async () => mode(label).click());
const chosen = () => doc().querySelector('[role=radio][aria-checked=true]')!.textContent;
const titles = ['Body', 'Training', 'Cardio', 'Sleep and recovery', 'Food', 'Injuries'];
const ticks = () => titles.map((title) => areaRow(title).getAttribute('aria-checked'));

test('totals only: a card and two lines in place of the list and "Never shared"', async () => {
  await show();
  await click('Add an assistant');
  assert.equal(doc().querySelector('[role=radiogroup]')!.getAttribute('aria-label'), 'What it can read');
  assert.equal(chosen(), 'Choose areas');
  assert.ok(!text().includes('One day at a time'));
  await choose('Nutrition totals only');
  assert.equal(chosen(), 'Nutrition totals only');
  for (const line of [
    'One day at a time, read only',
    'Calories, protein, carbs, fat, fibre, water and calories from exercise. Your targets for the day, and what is left.',
    'Not included: the foods you ate, supplements, weight, age, workout details or sleep.',
    'If your assistant uses an online AI, what it reads goes to that company.',
  ])
    assert.ok(text().includes(line), line);
  assert.equal(doc().querySelectorAll('[data-row]').length, 0);
  assert.ok(!text().includes('Never shared'));
  assert.ok(!text().includes('Tick at least one.'));
});

test('switching keeps the ticks and the name, and only Choose areas needs a tick', async () => {
  await show();
  await click('Add an assistant');
  await tick('Body');
  await type('Laptop');
  const before = ticks();
  await choose('Nutrition totals only');
  await choose('Choose areas');
  assert.deepEqual(ticks(), before);
  assert.equal(doc().querySelector('input')!.value, 'Laptop');
  for (const title of titles.slice(1)) await tick(title);
  assert.ok(button('Make a key')!.disabled, 'nothing ticked');
  await choose('Nutrition totals only');
  assert.ok(!button('Make a key')!.disabled, 'no ticks needed');
  await type(' ');
  assert.ok(button('Make a key')!.disabled, 'a name is still needed');
  await type('Laptop');
  await choose('Choose areas');
  assert.ok(button('Make a key')!.disabled, 'still nothing ticked');
});

test('a totals-only key is asked for by itself and shows the nutrition address', async () => {
  await show();
  await click('Add an assistant');
  await type('Laptop');
  await choose('Nutrition totals only');
  await click('Make a key');
  assert.deepEqual(posts()[0].body, { name: 'Laptop', areas: ['food_totals'] });
  const address = 'https://app.example.test/api/assistant/nutrition/day';
  assert.ok(text().includes(address));
  assert.ok(!text().includes('/api/mcp'));
  await click('Copy address');
  assert.deepEqual(clipboard.copied, [address]);
});

test('going to totals and back still sends the ticked areas and shows /api/mcp', async () => {
  await show();
  await click('Add an assistant');
  await type('Laptop');
  await choose('Nutrition totals only');
  await choose('Choose areas');
  await click('Make a key');
  assert.deepEqual(posts()[0].body, {
    name: 'Laptop',
    areas: ['body', 'training', 'cardio', 'sleep_recovery', 'food', 'injuries'],
  });
  assert.ok(text().includes('https://app.example.test/api/mcp'));
});

test('the choice cannot change while the key is being made, and the address follows the key', async () => {
  let release = () => {};
  postGate = new Promise((resolve) => (release = resolve));
  await show();
  await click('Add an assistant');
  await type('Laptop');
  await choose('Nutrition totals only');
  await click('Make a key');
  await choose('Choose areas');
  assert.equal(chosen(), 'Nutrition totals only');
  await dom.act(async () => {
    release();
    await dom.wait(10);
  });
  assert.ok(text().includes('https://app.example.test/api/assistant/nutrition/day'));
});

test('a double tap on Make a key makes one', async () => {
  let release = () => {};
  postGate = new Promise((resolve) => (release = resolve));
  await show();
  await click('Add an assistant');
  await type('Laptop');
  const make = button('Make a key')!;
  await dom.act(async () => {
    make.click();
    make.click();
  });
  assert.equal(posts().length, 1);
  await dom.act(async () => {
    release();
    await dom.wait(10);
  });
  assert.equal(posts().length, 1);
});

test('closing while the key is on its way does not lose it', async () => {
  let release = () => {};
  postGate = new Promise((resolve) => (release = resolve));
  await makeKey();
  await dom.act(async () => sheet.close());
  assert.ok(doc().querySelector('[role=dialog]'), 'still there');
  await dom.act(async () => {
    release();
    await dom.wait(10);
  });
  assert.ok(text().includes(KEY));
});

test('the key screen: the key, the address, and TalkBack hears only its ending', async () => {
  await makeKey();
  assert.ok(text().includes('Copy it into your assistant now. It isn’t shown again.'));
  assert.ok(text().includes('Lost it? Switch it off and make another.'));
  const shown = [...doc().querySelectorAll('p')].find((p) => p.textContent === KEY)!;
  assert.equal(shown.getAttribute('aria-label'), 'Key ending in 7KQM');
  await click('Copy key');
  await click('Copy address');
  assert.deepEqual(clipboard.copied, [KEY, 'https://app.example.test/api/mcp']);
});

test('leaving before copying asks first, by every way out', async () => {
  await makeKey();
  for (const out of [() => sheet.close(), () => sheet.back!()]) {
    await dom.act(async () => out());
    assert.match(text(), /You haven’t copied the key, and it isn’t shown again\./);
    assert.equal(button('Done'), undefined);
    await click('Stay');
    assert.ok(text().includes(KEY));
  }
  await dom.act(async () => sheet.close());
  await click('Leave');
  await settle();
  assert.ok(!text().includes(KEY));
  assert.ok(text().includes('Made but never copied? Switch it off.'));
});

test('after copying, or on Done, it closes without asking', async () => {
  await makeKey();
  await click('Copy key');
  assert.equal(sheet.back, undefined);
  await dom.act(async () => sheet.close());
  await settle();
  assert.equal(doc().querySelector('[role=dialog]'), null);
  assert.ok(!text().includes('never copied'));
  await click('Add an assistant');
  assert.ok(!text().includes(KEY), 'a new sheet starts empty');
  await type('Phone');
  await click('Make a key');
  await click('Done');
  assert.equal(doc().querySelector('[role=dialog]'), null);
});

test('a copy that fails says so, without the key, and still asks on leaving', async () => {
  await makeKey();
  clipboard.fails = true;
  await click('Copy key');
  assert.match(text(), /Could not copy\. Try again\./);
  await dom.act(async () => sheet.close());
  assert.match(text(), /Leave without copying\?/);
});

test('offline: a connection is needed, nothing is queued, no key is shown', async () => {
  fail.post = new TypeError('Network request failed');
  await makeKey();
  assert.match(text(), /A connection is needed, and nothing is waiting to be sent/);
  assert.equal(posts().length, 1);
  assert.ok(!text().includes('never copied'), 'nothing new on the list');
});

test('a create whose answer was lost marks the key that turned up', async () => {
  server = [row('1')];
  await show();
  await click('Add an assistant');
  await type('Laptop');
  const error = new Error('The request timed out.');
  error.name = 'TimeoutError';
  fail.post = error;
  server = [row('2'), ...server];
  await click('Make a key');
  await dom.act(async () => sheet.close());
  await settle();
  assert.equal(text().split('Made but never copied? Switch it off.').length - 1, 1);
});

test('a later key that did arrive is not marked as missing', async () => {
  await show();
  await click('Add an assistant');
  await type('Laptop');
  fail.post = new TypeError('Network request failed');
  await click('Make a key');
  fail = {};
  await click('Make a key');
  await click('Copy key');
  await click('Done');
  await settle();
  assert.ok(text().includes('Helper') || text().includes('Laptop'));
  assert.ok(!text().includes('never copied'));
});

test('the hourly limit and the other refusals are said plainly', async () => {
  for (const [status, line] of [
    [429, 'Too many keys made in the last hour. Try again later.'],
    [409, 'Switch one off first.'],
    [401, 'Sign in again to make a key.'],
    [400, 'Check the name and try again.'],
  ] as const) {
    fail = { post: new ApiError(status, undefined, undefined, undefined, true) };
    await makeKey();
    assert.ok(text().includes(line), String(status));
  }
});

test('the key is never logged, sent back, or handed on', async () => {
  const given: unknown[] = [];
  await show();
  await click('Add an assistant');
  await type('Laptop');
  await click('Make a key');
  await click('Copy key');
  await dom.act(async () => sheet.close());
  await settle();
  given.push(...calls);
  assert.ok(!JSON.stringify(given).includes(KEY));
  assert.ok(!logged.join('\n').includes(KEY));
  assert.ok(!text().includes(KEY), 'gone with the sheet');
});

test('the real client neither reports nor keeps a new key', async () => {
  const client = createApiClient(
    'https://app.example.test',
    async () => 'token',
    (async () =>
      new Response(JSON.stringify({ key: KEY, id: '9' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
  );
  assert.equal(((await client.post('/api/assistant-keys', {})) as { key: string }).key, KEY);
  assert.ok(!logged.join('\n').includes(KEY));
});

test('nothing that stores, reports or navigates is imported where the key is', () => {
  for (const file of [
    'settings/components/AddAssistantSheet.tsx',
    'settings/components/AssistantCard.tsx',
    'settings/data/assistant-keys.ts',
  ]) {
    const source = readFileSync(new URL(src(file)), 'utf8');
    const imports = [...source.matchAll(/(?:from\s+|import\()'([^']+)'/g)].map((m) => m[1]);
    for (const path of imports)
      assert.doesNotMatch(path, /storage|secure-store|sqlite|file-system|reporting|analytics|navigation/i, file);
    // Nothing fixed-width or unscaled that would cut a key off at 384 dp and 130% text.
    assert.doesNotMatch(source, /numberOfLines|allowFontScaling|adjustsFontSizeToFit|console\./, file);
  }
});

test('Data & Sync shows the card under Export my data, kept apart per account', () => {
  const screen = readFileSync(new URL(src('settings/screens/DataSyncScreen.tsx')), 'utf8');
  assert.ok(screen.indexOf('<AssistantCard') > screen.indexOf('title="Export my data"'));
  assert.match(screen, /<AssistantCard key=\{account\.dataReader\?\.userId \?\? ''\}/);
});
