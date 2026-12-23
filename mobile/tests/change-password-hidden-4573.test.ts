import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiClient } from '../src/features/account/api/client.ts';
import { passwordFormProblem } from '../src/features/account/data/change-password.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4573: an account without a password is not offered "Change password".
const panelFile = here('../../src/features/account/components/AccountPanel.tsx');
const stubs = here('./account-panel-stubs-4573.ts');
const dom = await loadDom([
  {
    from: panelFile,
    to: stubs,
    specifiers: [
      '../../../integrations/device-health/platform',
      '../../../shared/ui',
      '../AccountProvider',
      '../../settings/components/SignOutSheet',
      './ChangePasswordSheet',
    ],
  },
  {
    from: here('../../src/features/account/components/SignIn.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../AccountProvider'],
  },
]);
const { AccountPanel } = await import(panelFile);
const { account } = await import('./fixtures/account-panel-stubs-4573.ts');
const text = () => document.getElementById('root')!.textContent ?? '';
const button = () => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Change password');

async function show(extra: Record<string, unknown>) {
  account.state.profile = {
    id: 'user-1', email: 'sam@example.com', name: 'Sam', timezone: null, signInProviders: [], ...extra,
  };
  await dom.act(async () => dom.root.render(dom.h(AccountPanel, { key: Math.random() })));
}

test('without a password the row is a line naming the provider', async () => {
  for (const [signInProviders, line] of [
    [['google'], 'You sign in with Google. A password can be set on the website.'],
    [['apple'], 'You sign in with Apple. A password can be set on the website.'],
    [['apple', 'google'], 'You sign in with Google. A password can be set on the website.'],
  ] as const) {
    await show({ hasPassword: false, signInProviders });
    assert.equal(button(), false);
    assert.ok(text().includes(line), line);
  }
  await show({ hasPassword: false });
  assert.equal(button(), false);
  assert.ok(text().includes('A password can be set on the website.'));
  assert.ok(!text().includes('You sign in with'));
});

test('with a password, or from a server that does not say, the row is as before', async () => {
  for (const extra of [{ hasPassword: true, signInProviders: ['google'] }, { signInProviders: ['google'] }]) {
    await show(extra);
    assert.equal(button(), true);
    assert.ok(!text().includes('set on the website'));
  }
});

test('the profile read keeps the yes/no and nothing else about the password', async () => {
  const read = async (body: Record<string, unknown>) =>
    createApiClient(
      'https://example.test',
      async () => 'token',
      (async () =>
        new Response(
          JSON.stringify({ user: { id: 'user-1', email: 'sam@example.com', name: null, timezone: null }, ...body }),
          { headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
    ).profile();
  assert.equal((await read({ hasPassword: false })).hasPassword, false);
  assert.equal((await read({ hasPassword: true })).hasPassword, true);
  for (const body of [{}, { hasPassword: 'no' }]) assert.equal('hasPassword' in (await read(body)), false);
});

test('the length problem says the limit a person can meet', () => {
  const long = 'a'.repeat(73);
  assert.equal(
    passwordFormProblem({ current: 'old-pass-1', next: long, confirm: long }),
    'The new password must be at most 72 characters (fewer with accents or emoji).',
  );
});
