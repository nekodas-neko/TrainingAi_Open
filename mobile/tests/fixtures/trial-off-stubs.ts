// #4768: StateCard printing its props, so a test can read the action the off card offers.
import { createElement as h } from 'react';

export const StateCard = (props: Record<string, unknown>) =>
  h('div', {
    'data-ui': 'StateCard',
    'data-action': String(props.action ?? ''),
    'data-has-handler': String(typeof props.onAction === 'function'),
    'data-handler': '',
  });
