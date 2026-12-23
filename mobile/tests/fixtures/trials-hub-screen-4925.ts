// #4925: renders the real Trials hub over a real local store, for the hub's tests.
import assert from 'node:assert/strict';
import { createLocalStorage } from '../../src/core/storage/LocalStorage.ts';
import { here, loadDom } from './dom-harness.ts';
import { sqliteFixture } from '../storage-fixture.ts';

const trials = (path: string) => here(`../../src/features/trials/${path}`);
const stubs = here('./trials-hub-stubs-4925.ts');
const ui = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const providers = ['../../../core/storage/StorageProvider', '../../account/AccountProvider', '../../workouts/data/WorkoutDataProvider'];

const dom = await loadDom([
  { from: trials('screens/TrialsScreen.tsx'), to: stubs, specifiers: ['react-native', ...ui, '../components/useListScroller', '../components/StartAgain'] },
  { from: trials('components/TrialShortRow.tsx'), to: stubs, specifiers: ['react-native', ...ui, '../../../shared/ui/Pressable'] },
  { from: trials('components/TrialCard.tsx'), to: stubs, specifiers: ui },
  { from: trials('components/TrialNote.tsx'), to: stubs, specifiers: ui },
  { from: trials('components/SaveFailedNote.tsx'), to: stubs, specifiers: ui },
  { from: trials('components/MovedNotes.tsx'), to: stubs, specifiers: ui },
  { from: trials('data/useTrials.ts'), to: stubs, specifiers: [...providers, './trial-resources'] },
  { from: trials('data/useTrialsHub.ts'), to: stubs, specifiers: providers },
]);
const { TrialsScreen } = await import(trials('screens/TrialsScreen.tsx'));
const { world } = await import('./trials-hub-stubs-4925.ts');
const { clearAccountCaches } = await import('../../src/core/account-caches.ts');

export { dom };
export const opened: string[] = [];

/** A phone of its own, with nothing held in memory from an earlier one. */
export async function newPhone() {
  clearAccountCaches();
  const db = sqliteFixture();
  const storage = await createLocalStorage(db.database);
  world.storage = storage;
  world.connection = { origin: 'https://example.com', userId: 'one' };
  return storage.account('https://example.com', 'one');
}

const settle = () => dom.act(async () => dom.wait(20));
let mounts = 0;
/** Draws the hub as a fresh visit: a new instance each time. */
export async function showHub() {
  await dom.act(async () =>
    dom.root.render(dom.h(TrialsScreen, { key: ++mounts, onBack: () => {}, openAccount: () => {}, openTrial: (screen: string) => opened.push(screen), openMoved: (place: string) => opened.push(place) })),
  );
  await settle();
}
export const leave = () => dom.act(async () => dom.root.render(null));

const all = (selector: string) => [...(globalThis as any).document.querySelectorAll(selector)] as any[];
export const subtitle = () => all('h1')[0].textContent as string;
export const groups = () => all('[data-ui="GroupRow"]').map((row) => row.textContent as string);
export const group = (name: string) => all('[data-ui="GroupRow"]').find((row) => row.textContent.startsWith(name));
export const rows = () => all('[data-ui="RowArea"]');
export const switches = () => all('[role="switch"]');
export const text = () => (globalThis as any).document.body.textContent as string;
export const button = (label: string) => all('button').find((b) => b.getAttribute('aria-label') === label || b.textContent === label);
export async function press(target: any) {
  assert.ok(target, 'nothing to press');
  await dom.act(async () => {
    target.click();
  });
  await settle();
}
export async function search(value: string) {
  await dom.act(async () => world.type(value));
  await settle();
}
