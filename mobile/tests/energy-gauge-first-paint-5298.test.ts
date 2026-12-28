import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5298, rendered: the Full dial has its height from the commit itself. jsdom reports no layout
// events, so only a measure made while committing can crop the box here.
const gauge = here('../../src/features/home/components/EnergyGauge.tsx');
const dom = await loadDom([
  {
    from: gauge,
    to: here('./gauge-stubs-5298.ts'),
    specifiers: ['react-native-svg', '../../../shared/theme/ThemeProvider'],
  },
]);
const words = { offsetTop: 0, offsetHeight: 0 };
for (const key of ['offsetTop', 'offsetHeight'] as const) {
  Object.defineProperty(window.HTMLElement.prototype, key, {
    configurable: true,
    get: () => words[key],
  });
}
const { EnergyGauge } = await import(gauge);

async function show(props: { crop: boolean; top: number; height: number }) {
  Object.assign(words, { offsetTop: props.top, offsetHeight: props.height });
  await dom.act(() => {
    dom.root.render(
      dom.h(
        EnergyGauge,
        { shape: 'dial', size: 244, stroke: 15, level: 50, morning: 80, crop: props.crop },
        dom.h('p', null, `words ${props.height}`),
      ),
    );
  });
  return (document.getElementById('root')!.firstElementChild as HTMLElement).style.height;
}

test('the first paint is cropped to the measured words, and follows them when they change', async () => {
  // 244 * 0.04 + 40 + 140 = 189.76.
  assert.equal(await show({ crop: true, top: 40, height: 140 }), '190px');
  // The waiting line leaves.
  assert.equal(await show({ crop: true, top: 48, height: 124 }), '182px');
  // "No data yet": shorter than the arc, which then sets the height.
  assert.equal(await show({ crop: true, top: 55, height: 100 }), '181px');
  // Hidden, with nothing laid out: the last height stays.
  assert.equal(await show({ crop: true, top: 0, height: 0 }), '181px');
});

test('Compact and Slim keep their square', async () => {
  await dom.act(() => dom.root.render(null));
  assert.equal(await show({ crop: false, top: 40, height: 140 }), '244px');
});
