// The card's stand-ins with the real Sheet, for how the key screen behaves when it is closed.
import { createElement as h } from 'react';
export * from './assistant-stubs-5019.ts';
export { Sheet } from '../../src/shared/ui/Sheet.tsx';
export const IconButton = ({ label, onPress }: { label: string; onPress: () => void }) =>
  h('button', { onClick: onPress }, label);
