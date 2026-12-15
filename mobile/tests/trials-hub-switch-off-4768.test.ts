import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { TRIAL_IDS } from '../src/features/trials/registry.ts';
import {
  SWITCH_OFF_NOTE,
  switchAction,
  switchOffConfirm,
  switchOffNeedsConfirm,
} from '../src/features/trials/data/trial-switch.ts';

// #4768 item 1: each card says what switching off clears; Sleep debt asks first.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/features/trials/components/TrialSwitchOffConfirm.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/props-stubs.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === file && specifier === '../../../shared/ui') {
      return { url: stubs, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { TrialSwitchOffConfirm } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');
const draw = (name: string | null) =>
  drawn(renderToStaticMarkup(createElement(TrialSwitchOffConfirm, { name, onConfirm: () => {}, onCancel: () => {} })));

test('the note under the switch says what turning off clears', () => {
  assert.equal(SWITCH_OFF_NOTE, 'Turning this off clears what it saved on this phone.');
});

test('only Sleep debt asks before switching off; every other Trial switches at once', () => {
  for (const id of TRIAL_IDS) {
    assert.equal(switchOffNeedsConfirm(id), id === 'sleep-debt', id);
    assert.equal(switchAction(id, true), 'change', `${id} on`);
    assert.equal(switchAction(id, false), id === 'sleep-debt' ? 'confirm' : 'change', `${id} off`);
  }
});

test('the sheet is not drawn with nothing pending, and is a danger card once Sleep debt asks', () => {
  assert.equal(draw(null).filter((e) => e.ui === 'ConfirmationCard').length, 0);
  const [card] = draw('Sleep debt').filter((e) => e.ui === 'ConfirmationCard');
  assert.ok(card);
  assert.equal(card.props.danger, true);
  assert.equal(card.props.confirmLabel, 'Turn off and clear');
  assert.equal(card.props.cancelLabel, 'Keep it on');
  assert.match(String(card.props.message), /sleep target you typed is deleted/);
  assert.equal(switchOffConfirm('Sleep debt').title, 'Turn off Sleep debt?');
});
