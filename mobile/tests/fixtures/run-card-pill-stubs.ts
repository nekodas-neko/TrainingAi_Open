import { createElement as h } from 'react';

export const Badge = ({ label }: { label: string }) => h('span', { 'data-pill': label }, label);
