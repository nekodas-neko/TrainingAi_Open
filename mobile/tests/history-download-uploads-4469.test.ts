// #4469: the real HistoryDownloadProvider, mounted under react-dom. The queues it sends before a
// history download carries on must go through the pacer: a queue waiting out a failing route, and
// tried a moment ago, is not sent again just because the download resumes.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { uploadPacer } from '../src/core/sync/UploadPacer.ts';

const sent: string[] = [];
const queue = (name: string) => ({ sync: async () => void sent.push(name) });
const reader = { origin: 'https://example.com', userId: 'user-1' };
const resources = { changes: queue('training') };
const nutrition = { store: queue('nutrition') };
const history = { queue: queue('history') };
const storage = { account: () => ({}) };

const provider = here('../../src/features/settings/data/HistoryDownloadProvider.tsx');
const stubs: Record<string, string> = {
  '../../../core/storage/StorageProvider': 'export const useLocalStorage = () => o.storage;',
  '../../../core/sync/HistoryDownload': `export const emptyHistoryDownload = {};
export class HistoryDownload { async resumeIfInterrupted() {} stop() {} }`,
  '../../account/AccountProvider': 'export const useAccountContext = () => ({ dataReader: o.reader });',
  '../../nutrition/data/NutritionProvider': 'export const useNutrition = () => o.nutrition;',
  '../../workouts/data/WorkoutDataProvider': 'export const useWorkoutResources = () => o.resources;',
  '../../workouts/data/HistoryQueueProvider': 'export const useHistoryQueue = () => o.history;',
  './history-domains': 'export const historyDomains = () => [];',
  './sync-now-state': 'export const syncNowShared = { setAccount() {} };',
};
Object.assign(globalThis, { __stubs: { reader, resources, nutrition, history, storage } });
const dom = await loadDom(
  Object.entries(stubs).map(([specifier, body]) => ({
    from: provider,
    specifiers: [specifier],
    to: `data:text/javascript,${encodeURIComponent(`const o = globalThis.__stubs;\n${body}`)}`,
  })),
);
const { HistoryDownloadProvider } = await import(provider);
const unmount = () => dom.act(async () => dom.root.render(null));
after(async () => {
  await unmount();
  uploadPacer.reset();
});

const all = ['history', 'nutrition', 'training'];
async function mounted() {
  sent.length = 0;
  await dom.act(async () => {
    dom.root.render(dom.h(HistoryDownloadProvider as never, null));
  });
  const uploads = [...sent].sort();
  await unmount();
  return uploads;
}

test('with no wait running, mounting sends all three queues', async () => {
  uploadPacer.reset();
  assert.deepEqual(await mounted(), all);
});

for (const held of all) {
  test(`a ${held} queue that is waiting and was just tried is left alone; the others are sent`, async () => {
    uploadPacer.reset();
    uploadPacer.attempted(held);
    uploadPacer.failed(held);
    assert.deepEqual(await mounted(), all.filter((name) => name !== held));
  });
}
