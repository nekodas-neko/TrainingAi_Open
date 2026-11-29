import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { V2_LADDERS } from '@trainingai/shared/collection/ladder';
import { LADDER_CLASS } from '@trainingai/shared/collection/sprites';
import { FAUCET_ORDER, nextMerge } from '@trainingai/shared/collection/summary';
import { hasContent, snapshotIdentity, widgetSnapshot, collectionArtKey, type SnapshotInput } from '../src/features/widgets/snapshot.ts';
import { guardHomeWidgets } from '../src/integrations/widgets/guarded.ts';
import type { HomeWidgets } from '../src/integrations/widgets/types.ts';
import { parseLaunchTarget } from '../src/features/widgets/launch-target.ts';
import { catArt } from '../src/features/collection/art/index.ts';
import type { Collections } from '../src/features/collection/data/models.ts';
import { resourceName, widgetArtKeys } from '../scripts/build-widget-cat-art.mjs';

// The Collection home-screen widget (#2190): the snapshot the app writes for it, the art it draws,
// and the places a sign-out has to clear.

const module = new URL('../modules/home-widgets/android/src/main/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, module), 'utf8');

const state = (stock: number[], over: Record<string, unknown> = {}) => ({ stock, duplicateDays: 0, decayEvents: 0, ...over });
const collections: Collections = {
  workout: state([3, 0, 0, 0, 0, 0]),
  steps: state([4, 1, 0, 0, 0, 0]),
  health: state([0, 0, 0, 0, 0, 0]),
  cardio: state([1, 0, 0, 0, 0, 0]),
};
const base = (over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  user: 'user-one',
  date: '2026-11-29',
  now: new Date('2026-11-29T07:42:00+11:00'),
  timezone: 'Australia/Sydney',
  scores: null,
  battery: undefined,
  recommendation: { kind: 'loading' } as never,
  energy: null,
  budget: null,
  water: null,
  ...over,
});

test('four ladders: each carries its name, progress, next cat and art key, in the collection screen\'s order', () => {
  const { collection } = widgetSnapshot(base({ collections }));
  assert.deepEqual(collection!.ladders.map((ladder) => ladder.key), [...FAUCET_ORDER]);
  assert.deepEqual(collection!.ladders.map((ladder) => ladder.name), ['Workouts', 'Steps', 'Health logging', 'Cardio sessions']);
  for (const ladder of collection!.ladders) {
    const merge = nextMerge(collections[ladder.key], V2_LADDERS[ladder.key])!;
    assert.equal(ladder.progress, `${merge.have} of ${merge.need}`);
    assert.equal(ladder.fraction, merge.have / merge.need);
    assert.equal(ladder.next, merge.towardName.charAt(0).toUpperCase() + merge.towardName.slice(1));
    // The art is the cat the merge makes: the tier above the one being gathered.
    assert.equal(ladder.art, `${LADDER_CLASS[ladder.key]}-${merge.fromTier + 2}`);
  }
  // A ladder where a merge is already further on shows that merge, not the bottom rung.
  assert.match(collection!.ladders[1]!.art!, /^ranger-\d$/);
});

test('an empty collection still names each ladder\'s first merge, at zero; one never loaded is null', () => {
  const empty: Collections = {
    workout: state([0, 0, 0, 0, 0, 0]),
    steps: state([0, 0, 0, 0, 0, 0]),
    health: state([0, 0, 0, 0, 0, 0]),
    cardio: state([0, 0, 0, 0, 0, 0]),
  };
  const { collection } = widgetSnapshot(base({ collections: empty }));
  for (const ladder of collection!.ladders) {
    assert.match(ladder.progress!, /^0 of \d+$/);
    assert.equal(ladder.fraction, 0);
    assert.ok(ladder.art);
  }
  assert.equal(widgetSnapshot(base({ collections: null })).collection, null);
  assert.equal(widgetSnapshot(base()).collection, null);
});

test('a loaded collection is content on its own, and a change to it is a new snapshot to write', () => {
  assert.equal(hasContent(widgetSnapshot(base())), false);
  const loaded = widgetSnapshot(base({ collections }));
  assert.equal(hasContent(loaded), true);
  const more = widgetSnapshot(base({ collections: { ...collections, workout: state([4, 0, 0, 0, 0, 0]) } }));
  assert.notEqual(snapshotIdentity(loaded), snapshotIdentity(more));
  assert.equal(snapshotIdentity(loaded), snapshotIdentity(widgetSnapshot(base({ collections, now: new Date('2026-11-29T09:00:00+11:00') }))));
});

test('WidgetSync passes the loaded collection in, read passively: it adds no request', () => {
  const source = readFileSync(new URL('../src/features/widgets/WidgetSync.tsx', import.meta.url), 'utf8');
  assert.match(source, /usePassiveResource\(collectionSpec\)\.data\?\.v2\.collections/);
  assert.doesNotMatch(source, /useWorkoutResource\(collectionSpec/);
  assert.match(source, /\n\s+collections,\n/);
});

test('after sign-out nothing is written to the widget and the snapshot is cleared, collection included', () => {
  const calls: string[] = [];
  const native: HomeWidgets = {
    writeSnapshot: (json) => void calls.push(`write:${JSON.parse(json).collection ? 'collection' : 'none'}`),
    clearSnapshot: () => void calls.push('clear'),
    peekPending: () => '[]',
    ackPending: () => undefined,
    takeLaunchTarget: () => null,
  };
  const guarded = guardHomeWidgets(native);
  guarded.writeSnapshot(JSON.stringify(widgetSnapshot(base({ collections }))));
  guarded.clearSnapshot();
  // A debounced write from the account that just left is refused until the next account resumes.
  guarded.writeSnapshot(JSON.stringify(widgetSnapshot(base({ collections }))));
  assert.deepEqual(calls, ['write:collection', 'clear']);
  // The native store drops the whole snapshot on clear, which is where the collection lives.
  const store = read('java/expo/modules/homewidgets/WidgetStore.kt');
  assert.match(store, /fun clear\(context: Context\) \{\s*synchronized\(lock\) \{ prefs\(context\)\.edit\(\)\.remove\(KEY\)/);
});

test('a tap on the widget asks for the collection screen, which the app opens', () => {
  assert.deepEqual(parseLaunchTarget('collection'), { kind: 'collection' });
  const provider = read('java/expo/modules/homewidgets/CollectionWidgetProvider.kt');
  assert.match(provider, /WidgetRender\.openApp\(context, WidgetRender\.REQ_COLLECTION, "collection"\)/);
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /target\.kind === 'collection'\) \{\s*open\(\{ screen: 'collection' \}\)/);
});

test('empty and stale wording', () => {
  const strings = read('res/values/strings.xml');
  assert.match(strings, /name="home_widget_collection_empty">Open TrainingAi to load your collection</);
  const provider = read('java/expo/modules/homewidgets/CollectionWidgetProvider.kt');
  assert.match(provider, /home_widget_collection_empty else R\.string\.home_widget_stale/);
});

// --- the art ----------------------------------------------------------------------------------

test('every ladder\'s next cat, at every merge, has a bundled image, a drawable and an entry in the Kotlin map', () => {
  const kotlin = read('java/expo/modules/homewidgets/CollectionArt.kt');
  const files = new Set(readdirSync(new URL('res/drawable-nodpi/', module)));
  for (const faucet of FAUCET_ORDER) {
    const ladder = V2_LADDERS[faucet];
    for (let from = 0; from < ladder.tiers.length - 1; from++) {
      const key = collectionArtKey(faucet, from + 1);
      assert.ok(catArt[key], `the app has art for ${key}`);
      assert.ok(files.has(`${resourceName(key)}.png`), `${resourceName(key)}.png is bundled`);
      assert.ok(kotlin.includes(`"${key}" to R.drawable.${resourceName(key)},`), `${key} is in CollectionArt`);
    }
  }
});

test('the bundled art is exactly what the script makes: no stray files, no missing ones, all real PNGs', () => {
  const files = readdirSync(new URL('res/drawable-nodpi/', module)).sort();
  assert.deepEqual(files, widgetArtKeys.map((key) => `${resourceName(key)}.png`).sort());
  const kotlinKeys = [...read('java/expo/modules/homewidgets/CollectionArt.kt').matchAll(/"([a-z]+-\d)" to/g)].map((m) => m[1]);
  assert.deepEqual([...kotlinKeys].sort(), [...widgetArtKeys].sort());
  let bytes = 0;
  for (const file of files) {
    const png = readFileSync(new URL(`res/drawable-nodpi/${file}`, module));
    assert.equal(png.subarray(1, 4).toString(), 'PNG', file);
    bytes += png.length;
  }
  // The brief's budget for the whole widget is about 500 KB; the art is a fifth of that.
  assert.ok(bytes < 150_000, `${bytes} bytes of art`);
});

test('nothing at runtime draws SVG, applies a filter or fetches the network', () => {
  const dir = new URL('java/expo/modules/homewidgets/', module);
  const provider = read('java/expo/modules/homewidgets/CollectionWidgetProvider.kt').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
  assert.doesNotMatch(provider, /svg|Http|URL\(|Uri|ColorFilter|RenderEffect|Bitmap/i);
  assert.ok(existsSync(new URL('CollectionArt.kt', dir)));
  const layout = read('res/layout/home_widget_collection.xml');
  assert.match(layout, /@drawable\/home_widget_background/);
  assert.doesNotMatch(layout, /[\u{1F300}-\u{1FAFF}☀-➿]/u, 'icons, not emoji');
});

test('the layout names four ladders and the same id exists for each slot the provider fills', () => {
  const layout = read('res/layout/home_widget_collection.xml');
  const provider = read('java/expo/modules/homewidgets/CollectionWidgetProvider.kt');
  for (const n of [1, 2, 3, 4]) {
    for (const part of ['', '_name', '_art', '_next', '_progress', '_bar']) {
      assert.ok(layout.includes(`@+id/home_widget_ladder${n}${part}"`), `home_widget_ladder${n}${part}`);
      assert.ok(provider.includes(`R.id.home_widget_ladder${n}${part}`), `provider uses ladder${n}${part}`);
    }
  }
  const info = read('res/xml/home_widget_collection_info.xml');
  assert.match(info, /targetCellWidth="4"/);
  assert.match(info, /targetCellHeight="2"/);
});
