import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { experimentConfirm } from '../src/features/trials/data/experiment.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4713: End, Clear and Restart ask first, in the sheet Training others uses.
(globalThis as { React?: unknown }).React = React;
const file = new URL('../src/features/trials/components/ExperimentConfirm.tsx', import.meta.url).href;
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
const { ExperimentConfirm } = await import(file);
const { drawn } = await import('./fixtures/props-stubs.ts');

const draw = (action: string | null) =>
  drawn(renderToStaticMarkup(createElement(ExperimentConfirm, { action, onConfirm: () => {}, onCancel: () => {} })));

test('with nothing pending the confirmation card is not drawn', () => {
  assert.equal(draw(null).filter((e) => e.ui === 'ConfirmationCard').length, 0);
});

test('each of End, Clear and Restart draws a danger card with its own confirm label', () => {
  const labels = (['end', 'clear', 'restart'] as const).map((action) => {
    const [card] = draw(action).filter((e) => e.ui === 'ConfirmationCard');
    assert.ok(card, action);
    assert.equal(card.props.danger, true);
    assert.equal(card.props.cancelLabel, 'Keep it');
    return card.props.confirmLabel;
  });
  assert.deepEqual(labels, ['End this experiment', 'Clear result', 'Restart from today']);
});

test('the sheet carries the joined screen’s name', () => {
  const [sheet] = draw('end').filter((e) => e.ui === 'Sheet');
  assert.equal(sheet.props.title, trialById('mornings')!.name);
});

test('the copy says what is lost', () => {
  assert.match(experimentConfirm('end').message, /not compared/);
  assert.match(experimentConfirm('restart').message, /dropped/);
});
