// #4612: the Challenges screen with its sections that read on demand stood in for, so what mounts when is visible.
import { createElement as h, useState, type ReactNode } from 'react';
export * from './trials-friends-catch-up-stubs.ts';

export const Disclosure = ({ title, children }: { title: string; children?: ReactNode }) => {
  const [open, setOpen] = useState(false);
  return h('div', null, h('button', { onClick: () => setOpen(!open) }, title), open ? children : null);
};
export const Badge = ({ label }: { label: string }) => h('span', null, label);
export const Sheet = ({ visible, children }: { visible: boolean; children?: ReactNode }) => (visible ? h('div', null, children) : null);
export const ConfirmationCard = ({ title }: { title: string }) => h('p', null, title);
export const useChallengeWrites = () => ({ busyKey: null, problem: null, run: async () => true, clearProblem: () => {} });
export const TargetFigures = () => h('p', null, 'figures-mounted');
export const CrewTotalsSection = () => h('p', null, 'crew-mounted');
export const NewChallenge = () => h('p', null, 'new-mounted');
