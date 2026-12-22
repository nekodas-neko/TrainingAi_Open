// #4952: a stand-in for the text field that hands the test its props, so it can type and blur.
import { createElement as h } from 'react';

export const field: { props: Record<string, any> } = { props: {} };
export const TextField = (props: Record<string, unknown>) => {
  field.props = props;
  return h('i', null, String(props.value));
};
