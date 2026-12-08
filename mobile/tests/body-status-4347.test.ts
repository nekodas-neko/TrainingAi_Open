import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4347 item 1. A status in a page body draws nothing when idle (it used to reserve a blank 48 dp
// box) and states an error as a Notice with its retry, not behind an icon you must press.
const component = here('../../src/shared/ui/BodyStatus.tsx');
const stubs = here('./body-status-stubs.ts');
const dom = await loadDom([
  {
    from: component,
    to: stubs,
    specifiers: ['./AppButton', './AppText', './LoadingIndicator', './Notice', './Stack'],
  },
]);
const { BodyStatus } = await import(component);
const mount = (props: Record<string, unknown>) =>
  dom.act(async () => dom.root.render(dom.h(BodyStatus, { label: 'Goals', ...props })));
const html = () => document.getElementById('root')!.innerHTML;

test('idle draws nothing at all', async () => {
  await mount({});
  assert.equal(html(), '');
});

test('an error is a Notice with a Retry that runs onRetry', async () => {
  let retried = 0;
  await mount({ error: 'Could not reach the server', onRetry: () => (retried += 1) });
  assert.match(document.body.textContent!, /Goals unavailable \/ Could not reach the server/);
  assert.ok(document.querySelector('[role=alert]'));
  await dom.click('Retry');
  assert.equal(retried, 1);
});

test('an error with no retry draws no button', async () => {
  await mount({ error: 'Nope' });
  assert.equal(document.querySelectorAll('button').length, 0);
});

test('busy shows the spinner; a message prop draws nothing (#4362: no row that comes and goes)', async () => {
  await mount({ busy: true });
  assert.ok(document.querySelector('progress[aria-label="Loading Goals"]'));
  await mount({ message: 'Saved' });
  assert.equal(html(), '');
});

test('Profile details and Goals keep Busy and Saved in the header, not in a body row', async () => {
  for (const name of ['ProfileDetailsScreen', 'ProfileGoalsScreen']) {
    const source = await readFile(
      new URL(`../src/features/settings/screens/${name}.tsx`, import.meta.url),
      'utf8',
    );
    const body = source.match(/<BodyStatus[^>]*>/gs) ?? [];
    for (const tag of body) assert.doesNotMatch(tag, /busy=|message=/, name);
    assert.doesNotMatch(source, /Edits saved on this phone/, name);
    assert.match(source, /message=\{(form\.)?saved \? 'Saved' : null\}/, name);
  }
});

test('the body sites use BodyStatus; only the Profile details header keeps the icon', async () => {
  const expected: Record<string, number> = {
    '../src/features/settings/screens/ProfileDetailsScreen.tsx': 1,
    '../src/features/settings/screens/ProfileGoalsScreen.tsx': 1,
    '../src/features/settings/components/ProfileOverview.tsx': 0,
    '../src/features/devices/screens/SignedInDevicesScreen.tsx': 0,
    '../src/features/devices/screens/OuraScreen.tsx': 0,
    '../src/features/devices/components/ChestStrapCard.tsx': 0,
    '../src/features/devices/components/ScaleCard.tsx': 0,
  };
  for (const [path, headers] of Object.entries(expected)) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.equal((source.match(/<StatusIndicator/g) ?? []).length, headers, path);
    assert.match(source, /<BodyStatus/, path);
  }
});
