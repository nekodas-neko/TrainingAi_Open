import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4387: the weight wheel builds only the rows near the selection. The real NumberWheel runs under
// react-native-web in jsdom (fixtures/number-wheel-stubs.ts); a scroll is the element's scrollTop
// plus a scroll event.
const stubs = here('./number-wheel-stubs.ts');
const wheel = here('../../src/shared/ui/NumberWheel.tsx');
const dom = await loadDom([
  {
    from: wheel,
    to: stubs,
    specifiers: [
      './AppText',
      './AppButton',
      './NumericStepper',
      './Sheet',
      '../../integrations/feedback/haptics',
      '../theme/ThemeProvider',
    ],
  },
]);
const { NumberWheel } = await import(wheel);
const react = 'react';
const { useState } = (await import(react)) as { useState: <T>(v: T) => [T, (v: T) => void] };
const { h, act, root, wait } = dom;
const ROW = 40;

const rows = () =>
  [...document.querySelectorAll('[role=button]')].filter((el) =>
    /^(Set|Enter) Weight/.test(el.getAttribute('aria-label') ?? ''),
  ) as HTMLElement[];
const labels = () => rows().map((el) => el.textContent);
const scroller = () =>
  (document.querySelector('[style*="padding-top: 40px"]') as HTMLElement).parentElement as HTMLElement;
const px = (el: Element) => parseFloat((el as HTMLElement).style.height || '0');
/** Height of everything the scroll view holds: spacers and rows (the padding is the container's). */
const contentHeight = () =>
  [...(scroller().firstElementChild as HTMLElement).children].reduce((sum, el) => sum + px(el), 0);
const settle = () => act(async () => wait(400));

function mount(props: Record<string, unknown>, initial: string) {
  const stored: string[] = [];
  let setOutside: (v: string) => void = () => {};
  const Host = () => {
    const [value, setValue] = useState(initial);
    setOutside = setValue;
    return h(NumberWheel, {
      label: 'Weight',
      max: 500,
      step: 1.25,
      ...props,
      value,
      onChange: (next: string) => {
        stored.push(next);
        setValue(next);
      },
    });
  };
  return { stored, Host, set: (v: string) => setOutside(v) };
}
async function show(props: Record<string, unknown>, initial: string) {
  const mounted = mount(props, initial);
  await act(async () => root.render(h(mounted.Host)));
  await settle();
  return mounted;
}
const close = async () => {
  await act(async () => root.render(h('div')));
  await settle();
};
async function scrollTo(y: number) {
  const el = scroller();
  await act(async () => {
    Object.defineProperty(el, 'scrollTop', { value: y, configurable: true });
    el.dispatchEvent(new window.Event('scroll'));
    await wait(30);
  });
}

test('a 0 to 500 wheel at 1.25 mounts about twenty rows, not 401, around the selection', async () => {
  await show({}, '100');
  const shown = labels();
  assert.ok(shown.length <= 20, `${shown.length} rows`);
  assert.ok(shown.includes('100') && shown.includes('98.75') && shown.includes('101.25'));
  assert.equal(rows().find((r) => /^Enter/.test(r.getAttribute('aria-label')!))!.textContent, '100');
  await close();
});

test('the scroll geometry is unchanged: full content height, same offset, rows at their own offsets', async () => {
  await show({}, '100');
  // 401 values, 40 px each; the first rendered row sits after a spacer of its index times the row.
  assert.equal(contentHeight(), 401 * ROW);
  const first = (scroller().firstElementChild as HTMLElement).children[0] as HTMLElement;
  assert.equal(px(first), (80 - 8) * ROW, 'a spacer stands in for the rows above the window');
  await close();
});

test('a wheel at the very top or bottom has no spacer on that side and the same height', async () => {
  await show({}, '0');
  assert.equal(contentHeight(), 401 * ROW);
  assert.equal(labels()[0], '0');
  await close();
  await show({}, '500');
  assert.equal(contentHeight(), 401 * ROW);
  assert.equal(labels().at(-1), '500');
  await close();
});

test('a fling of 100 rows has rows at the landing offset before the momentum ends', async () => {
  await show({}, '100');
  const landing = 180;
  await scrollTo(landing * ROW);
  assert.ok(labels().includes(String(Math.round(landing * 1.25 * 100) / 100)), labels().join(','));
  assert.ok(rows().length <= 20);
  assert.equal(contentHeight(), 401 * ROW);
  await close();
});

test('tapping a neighbouring row selects it', async () => {
  const { stored } = await show({}, '100');
  await act(async () => {
    rows().find((r) => r.textContent === '101.25')!.click();
    await wait(0);
  });
  await settle();
  assert.deepEqual(stored, ['101.25']);
  assert.ok(labels().includes('101.25') && rows().length <= 20);
  await close();
});

test('a value set from outside, far from the old one, shows that row at once', async () => {
  const mounted = await show({}, '20');
  await act(async () => mounted.set('450'));
  assert.equal(rows().find((r) => /^Enter/.test(r.getAttribute('aria-label')!))!.textContent, '450');
  assert.ok(labels().includes('448.75'));
  await settle();
  assert.equal(contentHeight(), 401 * ROW);
  await close();
});

test('an off-grid value keeps its own row in the window', async () => {
  await show({ max: 200 }, '101');
  assert.ok(labels().includes('101'), labels().join(','));
  assert.equal(rows().find((r) => /^Enter/.test(r.getAttribute('aria-label')!))!.textContent, '101');
  assert.equal(contentHeight(), 162 * ROW, '161 grid rows plus the off-grid one');
  await close();
});

test('the kg and lb switch (a new key) rebuilds the window around the new unit', async () => {
  let setUnit: (u: 'kg' | 'lb') => void = () => {};
  const Host = () => {
    const [unit, set] = useState<'kg' | 'lb'>('kg');
    setUnit = set;
    return h(NumberWheel, {
      key: unit,
      label: 'Weight',
      value: unit === 'kg' ? '100' : '220',
      max: unit === 'kg' ? 500 : 1100,
      step: unit === 'kg' ? 1.25 : 1,
      onChange() {},
    });
  };
  await act(async () => root.render(h(Host)));
  await settle();
  assert.ok(labels().includes('100'));
  await act(async () => setUnit('lb'));
  await settle();
  assert.ok(labels().includes('220') && !labels().includes('100'));
  assert.equal(contentHeight(), 1101 * ROW);
  await close();
});

test('the wheel is still one labelled element carrying min, max and the current value', async () => {
  await show({}, '100');
  const adjustable = document.querySelector('[aria-label=Weight][aria-valuenow]') as HTMLElement | null;
  assert.ok(adjustable, 'the wheel is still one adjustable element');
  assert.equal(adjustable!.getAttribute('aria-valuenow'), '100');
  assert.equal(adjustable!.getAttribute('aria-valuemax'), '500');
  await close();
});
