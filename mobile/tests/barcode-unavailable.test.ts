// "Open Food Facts is not responding" is said only when the barcode route says so itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiClient } from '../src/features/account/api/client.ts';
import { barcodeError, lookupBarcodeScan } from '../src/features/nutrition/data/scan-response.ts';

const messageFor = async (body: string, type: string) => {
  const client = createApiClient(
    'https://example.test',
    async () => 'made-up-token',
    async () => new Response(body, { status: 503, headers: { 'content-type': type } }),
  );
  return barcodeError(await lookupBarcodeScan(client, '9300000000001').catch((e) => e));
};

test('a 503 from the route with unavailable is the food database', async () => {
  assert.match(await messageFor('{"unavailable":true}', 'application/json'), /Open Food Facts is not responding/);
});

test('any other 503 is not blamed on Open Food Facts', async () => {
  for (const [body, type] of [['<html>restarting</html>', 'text/html'], ['{"error":"starting"}', 'application/json']]) {
    assert.match(await messageFor(body!, type!), /^Network error looking up barcode/);
  }
});
