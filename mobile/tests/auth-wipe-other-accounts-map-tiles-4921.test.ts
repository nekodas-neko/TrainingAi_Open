// #4921 item 4b: another account signing in also clears the previous account's downloaded map tiles.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const target = new URL('../src/integrations/auth/platform.native.ts', import.meta.url).href;
const stubs = new URL('./fixtures/auth-platform-stubs-4921.ts', import.meta.url).href;
const doubled = new Set([
  'expo/fetch', 'expo', 'react-native',
  '../../features/account/session', '../../features/account/device-id',
  '../../features/activities/data/map-tiles', '../widgets/platform',
  '../../core/storage/open', '../../features/devices/data/ring-battery',
]);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === target && doubled.has(specifier)) return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const { authPlatform } = (await import(target)) as { authPlatform: { wipeOtherAccountData(o: string, u: string): Promise<void> } };
const { calls } = await import(stubs) as { calls: string[] };

test('wipeOtherAccountData clears the other accounts and the map tiles, and keeps the signed-in one', async () => {
  calls.length = 0;
  await authPlatform.wipeOtherAccountData('https://example.test', 'user-b');
  assert.ok(calls.includes('clearOtherAccounts:user-b'));
  assert.ok(calls.includes('clearMapTiles'), 'the previous account\u2019s map imagery stays on the phone');
});
