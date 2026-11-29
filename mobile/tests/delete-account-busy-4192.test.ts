import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4192 review: a busy 409 from DELETE /api/account deleted nothing; the sheet said "Could not finish deleting
// your account. Retry when connected. (HTTP 409)". It now says what the server said.
const component = here('../../src/features/settings/components/DeleteAccountSheet.tsx');
const stubs = here('./delete-account-stubs.ts');
await loadDom([
  {
    from: component,
    to: stubs,
    specifiers: [
      '../../../integrations/device-health/platform',
      '../../../shared/ui',
      '../../account/AccountProvider',
      '../data/useNativeDataActions',
      '../../../core/reporting/index.ts',
    ],
  },
]);
const { deleteFailureNotice, DELETE_BUSY_NOTICE } = await import(component);
const failure = (status: number, extra: object) => Object.assign(new Error('x'), { status, ...extra });

test('a busy 409 shows the server sentence: nothing was deleted, try again', () => {
  const notice = deleteFailureNotice(failure(409, { busy: true, serverMessage: 'Nothing was deleted; try again in a moment.' }));
  assert.equal(notice, 'Nothing was deleted; try again in a moment.');
  assert.doesNotMatch(notice, /Could not finish|HTTP/);
});

test('a busy 409 from an older server, with no sentence, shows the same words', () => {
  assert.equal(deleteFailureNotice(failure(409, { busy: true })), DELETE_BUSY_NOTICE);
});

test('a 409 that is not busy, and any other failure, keep the old notice', () => {
  assert.match(deleteFailureNotice(failure(409, { busy: false })), /Could not finish deleting your account.*HTTP 409/);
  assert.match(deleteFailureNotice(failure(500, {})), /Could not finish deleting your account.*HTTP 500/);
  assert.match(deleteFailureNotice(new Error('fetch failed')), /Could not finish deleting your account/);
});
