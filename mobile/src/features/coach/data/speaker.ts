import { parseMarkdown, type Block, type Inline } from '../../../shared/ui/markdown-model.ts';

const plain = (nodes: Inline[]): string =>
  nodes.map((n) => ('text' in n ? n.text : plain(n.children))).join('');
const hasLink = (nodes: Inline[]): boolean =>
  nodes.some((n) => n.type === 'link' || ('children' in n && hasLink(n.children)));
const inlines = (block: Block): Inline[][] =>
  block.type === 'table' ? [block.header, ...block.rows].flat() : [block.children];

/**
 * What a screen reader says for a bubble: who spoke, then the words without markdown marks (#4405).
 * The label is for the bubble as one element; a reply with a link is left as separate elements so
 * the link stays reachable, and so carries no label here.
 */
export function bubbleLabel(user: boolean, text: string): { label: string; whole: boolean } {
  if (user) return { label: `You: ${text}`, whole: true };
  const blocks = parseMarkdown(text);
  const label = blocks.map((b) => inlines(b).map(plain).join(' ')).join(' ');
  return { label: `Coach: ${label}`, whole: !blocks.some((b) => inlines(b).some(hasLink)) };
}
