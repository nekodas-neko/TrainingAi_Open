import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardFailures, restoreProgressLine } from '../src/features/settings/data/data-sync-failures.ts';

// #4565 item 2: each failure is drawn under the card whose action failed.
const none = { historyStatus: 'idle', historyError: null, exportError: null, importError: null, healthError: null };

test('a failed restore carries its reason under the restore card', () => {
  const f = cardFailures({ ...none, historyStatus: 'failed', historyError: 'History download paused: no connection.' });
  assert.equal(f.restore, 'History download paused: no connection.');
  assert.equal(f.exportData, null);
});

test('a paused restore draws no failure', () => {
  assert.equal(cardFailures({ ...none, historyStatus: 'paused', historyError: null }).restore, null);
});

test('export and import errors land on their own cards, the import error first', () => {
  const f = cardFailures({ ...none, exportError: 'Could not export.', importError: 'Import broke.', healthError: 'Read failed.' });
  assert.equal(f.exportData, 'Could not export.');
  assert.equal(f.importHistory, 'Import broke.');
  assert.equal(cardFailures({ ...none, healthError: 'Read failed.' }).importHistory, 'Read failed.');
});

test('a failed restore does not read as merely "N of M saved"', () => {
  assert.equal(restoreProgressLine('failed', 412, 1800), '412 of 1,800 saved · Stopped');
  assert.equal(restoreProgressLine('paused', 412, 1800), '412 of 1,800 saved · Paused');
  assert.equal(restoreProgressLine('running', 412, 1800), '412 of 1,800 saved');
});
