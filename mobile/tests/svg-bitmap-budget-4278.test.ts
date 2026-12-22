import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { boundedSvg } from '../src/shared/ui/svg-budget.ts';

// #4278: at font scale 1.3 the Sleep screen's page gradient asked Android for a 160 MB bitmap and the
// app closed. Android refuses a bitmap over 100 MB. This runner has no native canvas, so the test
// checks the sizing the screen draws at, not the bitmap itself: it cannot be made to fail by
// rendering on main, only by the sizing rule (the first test is the one main fails).
const SCREEN = { width: 412, height: 915 };
const DENSITY = 3.5;
const LIMIT_BYTES = 100 * 1024 * 1024;
const bytes = (box: { width: number; height: number }) =>
  Math.round(box.width * DENSITY) * Math.round(box.height * DENSITY) * 4;

// The Sleep page: a hero, then cards whose height follows the text. Made-up row heights.
function sleepPageHeight(fontScale: number): number {
  const hero = 260;
  const text = 4300; // the card text at font scale 1
  const fixed = 900; // charts, rings and padding that do not follow text
  return hero + fixed + text * fontScale;
}

test('the page gradient is drawn within the screen at every font scale, and stays under 100 MB', () => {
  for (const fontScale of [0.8, 1, 1.15, 1.3]) {
    const page = { width: SCREEN.width, height: sleepPageHeight(fontScale) };
    const drawn = boundedSvg(page, SCREEN);
    assert.ok(drawn.width <= SCREEN.width, `${fontScale}: width`);
    assert.ok(drawn.height <= SCREEN.height, `${fontScale}: height`);
    assert.ok(bytes(drawn) < LIMIT_BYTES, `${fontScale}: ${bytes(drawn)} bytes`);
    // Stretched back to the page's own size, so what the person sees does not move.
    assert.ok(Math.abs(drawn.height * drawn.scaleY - page.height) < 1e-6);
    assert.ok(Math.abs(drawn.width * drawn.scaleX - page.width) < 1e-6);
  }
  // The unclamped size is what crashed: the page at 1.3 is over the limit.
  const raw = { width: SCREEN.width, height: sleepPageHeight(1.3) };
  assert.ok(bytes(raw) > LIMIT_BYTES);
});

test('a layer that already fits the screen is drawn exactly as measured', () => {
  const card = { width: 380, height: 220 };
  assert.deepEqual(boundedSvg(card, SCREEN), { ...card, scaleX: 1, scaleY: 1 });
  assert.deepEqual(boundedSvg({ width: 0, height: 0 }, SCREEN), {
    width: 0,
    height: 0,
    scaleX: 1,
    scaleY: 1,
  });
});

async function files(dir: URL): Promise<URL[]> {
  const out: URL[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const child = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) out.push(...(await files(child)));
    else if (entry.name.endsWith('.tsx')) out.push(child);
  }
  return out;
}

test('the SVG layers that follow a measured size go through the bound, and none is sized from text', async () => {
  const src = new URL('../src/', import.meta.url);
  for (const name of ['shared/ui/PageGradient.tsx', 'shared/ui/Card.tsx']) {
    const text = await readFile(new URL(name, src), 'utf8');
    assert.match(text, /<BoundedSvgLayer/, `${name} draws through BoundedSvgLayer`);
  }
  for (const file of await files(src)) {
    const text = await readFile(file, 'utf8');
    for (const tag of text.matchAll(/<Svg\b[^>]*>/g)) {
      assert.doesNotMatch(
        tag[0],
        /fontScale|getFontScale|lineHeight|textScale/,
        `${file.pathname}: an Svg sized from a text value`,
      );
    }
  }
});
