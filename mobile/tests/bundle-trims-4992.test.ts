import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { CHANGELOG } from '@trainingai/shared/changelog';

// #4992: the app ships the newest release note, not every one of them.

const require = createRequire(import.meta.url);
const root = join(import.meta.dirname, '..');

test('the bundle is handed a generated module holding the newest entry alone', async () => {
  const config = require('../metro.config.cjs');
  const stub = join(root, 'src/features/settings/data/latest-changelog.ts');
  const resolved = config.resolver.resolveRequest(
    { resolveRequest: () => ({ type: 'sourceFile', filePath: stub }) },
    '../data/latest-changelog',
    'android',
  );
  assert.notEqual(resolved.filePath, stub);

  const text = readFileSync(resolved.filePath, 'utf8');
  assert.ok(text.length < 20_000, `${text.length} characters`);
  const generated = await import(`${pathToFileURL(resolved.filePath).href}?${Date.now()}`);
  assert.deepEqual({ ...(generated.LATEST_CHANGELOG ?? generated.default.LATEST_CHANGELOG) }, CHANGELOG[0]);
});

test('every other module resolves as it did', () => {
  const config = require('../metro.config.cjs');
  const other = { type: 'sourceFile', filePath: join(root, 'src/features/settings/data/changelog-preview.ts') };
  const resolved = config.resolver.resolveRequest({ resolveRequest: () => other }, './changelog-preview', 'android');
  assert.equal(resolved, other);
});

test('only latest-changelog.ts imports the whole changelog', () => {
  const importers = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => readFileSync(join(root, 'src', file), 'utf8').includes("'@trainingai/shared/changelog'"));
  assert.deepEqual(importers, [join('features', 'settings', 'data', 'latest-changelog.ts')]);
});

test('the zod the ai packages ask for is the same build the app imports', () => {
  const config = require('../metro.config.cjs');
  const zod = join(require.resolve('zod/package.json'), '..');
  const resolvedTo = (filePath: string) =>
    config.resolver.resolveRequest({ resolveRequest: () => ({ type: 'sourceFile', filePath }) }, 'zod/v4', 'android')
      .filePath as string;
  // What Metro picks for `zod/v4` and `zod/v3`, from the folders' own package.json.
  for (const folder of ['v4', 'v3']) {
    assert.equal(resolvedTo(join(zod, folder, 'index.cjs')), join(zod, folder, 'index.js'));
  }
  assert.equal(resolvedTo(join(zod, 'index.js')), join(zod, 'index.js'));
  const other = join(root, 'node_modules', 'elsewhere', 'index.cjs');
  assert.equal(resolvedTo(other), other);
});
