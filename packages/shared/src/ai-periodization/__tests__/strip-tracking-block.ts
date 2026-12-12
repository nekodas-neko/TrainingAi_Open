/**
 * #3901: the prescription prompt now carries a "Block tracking" section, written by code from the stored
 * logs (`renderTrackingBlock`). The identity tests pin that NOTHING ELSE in a plan or prompt moved, so
 * they compare the prompt with that one section taken out. The block has its own tests
 * (`plan-progress-block-3901.test.ts`).
 */
export function withoutTrackingBlock(prompt: string): string {
  return prompt.replace(/\nBlock tracking [^\n]*(?:\n {2}[^\n]*)+\n/, '')
}
