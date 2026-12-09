import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: the scroll handler (and its 16 ms throttle) is opt-in. A rearrange still auto-scrolls from
// the offset the list has when it starts, including one reached while the handler was off.
const view = here('../../src/shared/ui/ReorderScrollView.tsx');
const recorder = here('./scrollview-recorder.ts');
const dom = await loadDom([]);
// Registered after the harness's hook, so it answers first.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native' && context.parentURL === view)
      return { url: recorder, shortCircuit: true };
    return next(specifier, context);
  },
});
const { ReorderScrollView, useDragScroll } = await import(view);
const { seen } = await import(recorder);

let control: ReturnType<typeof useDragScroll> = null;
function Probe() {
  control = useDragScroll();
  return null;
}
const mount = (props: object) =>
  dom.act(async () =>
    dom.root.render(dom.h(ReorderScrollView, props, dom.h(Probe))),
  );
const event = (y: number) => ({ nativeEvent: { contentOffset: { y } } });
const size = () =>
  dom.act(async () => {
    seen.props.onLayout({ nativeEvent: { layout: { height: 600 } } });
    seen.props.onContentSizeChange(300, 3000);
  });

test('no per-frame handler or throttle unless asked for', async () => {
  await mount({});
  assert.equal(seen.props.onScroll, undefined);
  assert.equal(seen.props.scrollEventThrottle, undefined);
  await mount({ trackScroll: true });
  assert.equal(typeof seen.props.onScroll, 'function');
  assert.equal(seen.props.scrollEventThrottle, 16);
});

test('a rearrange that starts after the handler was off begins from where the list rested', async () => {
  await mount({});
  await size();
  await dom.act(async () => seen.props.onMomentumScrollEnd(event(500)));
  await mount({ trackScroll: true });
  seen.scrolls.length = 0;
  const moved: number[] = [];
  await dom.act(async () => control.begin(590, (d: number) => moved.push(d)));
  await dom.act(async () => dom.wait(80));
  await dom.act(async () => control.end());
  assert.ok(seen.scrolls.length > 0, 'it auto-scrolled at the bottom edge');
  assert.ok(seen.scrolls[0] > 500, 'from the resting offset, not from the top');
  assert.ok(moved[0] > 0);
});

test('with tracking on, per-frame offsets are followed and passed on', async () => {
  const frames: number[] = [];
  await mount({ trackScroll: true, onScroll: (e: any) => frames.push(e.nativeEvent.contentOffset.y) });
  await size();
  await dom.act(async () => seen.props.onScroll(event(1200)));
  assert.deepEqual(frames, [1200]);
  seen.scrolls.length = 0;
  await dom.act(async () => control.begin(590, () => {}));
  await dom.act(async () => dom.wait(80));
  await dom.act(async () => control.end());
  assert.ok(seen.scrolls[0] > 1200);
});

test('a caller\'s own drag and momentum handlers still fire, and the offset is still kept', async () => {
  const calls: string[] = [];
  await mount({
    onScrollBeginDrag: () => calls.push('begin'),
    onScrollEndDrag: () => calls.push('end'),
    onMomentumScrollEnd: () => calls.push('momentum'),
  });
  await size();
  await dom.act(async () => seen.props.onScrollBeginDrag(event(10)));
  await dom.act(async () => seen.props.onScrollEndDrag(event(20)));
  await dom.act(async () => seen.props.onMomentumScrollEnd(event(700)));
  assert.deepEqual(calls, ['begin', 'end', 'momentum']);
  await mount({ trackScroll: true });
  seen.scrolls.length = 0;
  await dom.act(async () => control.begin(590, () => {}));
  await dom.act(async () => dom.wait(80));
  await dom.act(async () => control.end());
  assert.ok(seen.scrolls[0] > 700);
});

test('rearrange starts from the real offset when the tracked one is stale', async () => {
  await mount({});
  await size();
  await dom.act(async () => seen.props.onMomentumScrollEnd(event(500)));
  seen.real = 1500; // a fling ended without the handler seeing it
  await mount({ trackScroll: true });
  seen.scrolls.length = 0;
  const moved: number[] = [];
  await dom.act(async () => control.begin(590, (d: number) => moved.push(d)));
  await dom.act(async () => dom.wait(80));
  await dom.act(async () => control.end());
  seen.real = null;
  assert.ok(seen.scrolls.length > 0);
  assert.ok(seen.scrolls[0] > 1500, `first auto-scroll ${seen.scrolls[0]} starts from 1500, not 500`);
  assert.ok(moved[0] > 0 && moved[0] < 100, `delta ${moved[0]} is relative to the real offset`);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
