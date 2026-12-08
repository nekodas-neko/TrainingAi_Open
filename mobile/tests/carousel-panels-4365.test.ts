import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { useSyncExternalStore } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: a panel next to the selected one is active only while a swipe or a move is in flight. The
// real Carousel and RetainedView run under react-dom; each panel reads a store, as the Health ones do.
const carousel = here('../../src/shared/ui/Carousel.tsx');
const stubs = here('./carousel-stubs.ts');
const dom = await loadDom([
  {
    from: carousel,
    to: stubs,
    specifiers: [
      '../../integrations/feedback/haptics',
      '../theme/ThemeProvider',
      './PageDots',
      './useReducedMotion',
    ],
  },
]);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native' && context.parentURL === carousel)
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const { Carousel } = await import(carousel);
const { seen, Animated } = await import(stubs);
// The width normally arrives from a layout event, which jsdom does not produce.
const offset = new Animated.Value(0);
const motion = {
  offset,
  position: offset,
  width: 300,
  setWidth: () => {},
  request: { current: null },
  moveTo: () => {},
};

let version = 0;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
const publish = () => dom.act(async () => { version++; for (const l of listeners) l(); });
const renders: Record<string, number> = {};
function Panel({ id }: { id: string }) {
  useSyncExternalStore(subscribe, () => version);
  renders[id] = (renders[id] ?? 0) + 1;
  return null;
}
const items = [{ id: 'body' }, { id: 'training' }, { id: 'progress' }];
const approached: string[] = [];
const show = () =>
  dom.act(async () =>
    dom.root.render(
      dom.h(
        'div',
        { style: { width: 300, height: 400 } },
        dom.h(Carousel, {
          items,
          motion,
          lazy: true,
          selectedId: 'training',
          onSelect: () => {},
          onApproach: (id: string) => approached.push(id),
          label: (i: { id: string }) => i.id,
          renderItem: (i: { id: string }) => dom.h(Panel, { id: i.id }),
        }),
      ),
    ),
  );

test('at rest only the selected panel re-renders on a store publish; a drag wakes the neighbours', async () => {
  await show();
  await dom.act(async () => dom.wait(20));
  await publish();
  await publish();
  const before = { ...renders };
  await publish();
  assert.equal(renders.training, before.training + 1, 'the selected panel still updates');
  assert.equal(renders.body, before.body, 'a panel next to it at rest does not');
  assert.equal(renders.progress, before.progress);
  await dom.act(async () => seen.props.onScrollBeginDrag());
  const mid = { ...renders };
  await publish();
  assert.equal(renders.body, mid.body + 1, 'active again once a drag starts');
  assert.equal(renders.progress, mid.progress + 1);
  await dom.act(async () =>
    seen.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 300 } } }),
  );
  const rest = { ...renders };
  await publish();
  assert.equal(renders.body, rest.body, 'and quiet again at rest');
});

test('the approach callback runs when the pair changes, not on every frame', async () => {
  approached.length = 0;
  await dom.act(async () => seen.props.onScrollBeginDrag());
  const frame = (x: number) => ({ nativeEvent: { contentOffset: { x } } });
  for (const x of [310, 330, 360, 400, 450, 500, 560]) {
    await dom.act(async () => seen.props.onScroll(frame(x)));
  }
  assert.ok(approached.length <= 4, `called ${approached.length} times: ${approached}`);
  assert.ok(approached.includes('body') && approached.includes('progress'));
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
