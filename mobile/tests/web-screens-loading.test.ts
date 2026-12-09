import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_WAIT_MS,
  installLoadingProbe,
  waitFromSeconds,
} from '../scripts/web-screens-loading.mjs';

/** A page whose elements are described by the selectors they answer to, run through the real probe. */
function probeOn(elements: { kind: 'spinner' | 'placeholder' | 'bar'; visible?: boolean; behind?: boolean }[]) {
  const nodes = elements.map((e) => ({
    kind: e.kind,
    getBoundingClientRect: () => ({ width: e.visible === false ? 0 : 100, height: e.visible === false ? 0 : 40 }),
    offsetParent: e.visible === false ? null : {},
    closest: (sel: string) => (sel === '[aria-hidden="true"]' && e.behind ? {} : null),
  }));
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = g;
  g.document = {
    querySelectorAll: (selector: string) =>
      nodes.filter(
        (n) =>
          (n.kind === 'spinner' && selector.includes('role="progressbar"')) ||
          (n.kind === 'placeholder' && selector.includes('first-paint-placeholder')),
      ),
  };
  installLoadingProbe();
  return (g.__webScreensSpinning as () => boolean)();
}

test('a visible first-paint placeholder counts as still loading', () => {
  assert.equal(probeOn([{ kind: 'placeholder' }]), true);
});

test('a spinner still counts as still loading', () => {
  assert.equal(probeOn([{ kind: 'spinner' }]), true);
});

test('a placeholder that is hidden or behind another screen does not count', () => {
  assert.equal(probeOn([{ kind: 'placeholder', visible: false }]), false);
  assert.equal(probeOn([{ kind: 'placeholder', behind: true }]), false);
  assert.equal(probeOn([{ kind: 'bar' }]), false);
});

test('--wait is seconds, defaults to 45 s, and rejects nonsense', () => {
  assert.equal(DEFAULT_WAIT_MS, 45_000);
  assert.equal(waitFromSeconds('90'), 90_000);
  assert.equal(waitFromSeconds('0.5'), 500);
  assert.throws(() => waitFromSeconds('soon'));
  assert.throws(() => waitFromSeconds('-1'));
});
