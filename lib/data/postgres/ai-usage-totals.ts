/** The grand totals of the admin AI usage readout, summed from its per-section rows (#4542). */
export interface SectionTotalsInput {
  calls: number
  errors: number
  stoppedCalls: number
  totalTokens: number
  stoppedTotalTokens: number
}

export function sumSectionTotals(sections: readonly SectionTotalsInput[]) {
  return {
    totalCalls: sections.reduce((a, s) => a + s.calls + s.stoppedCalls, 0),
    totalErrors: sections.reduce((a, s) => a + s.errors, 0),
    totalStoppedCalls: sections.reduce((a, s) => a + s.stoppedCalls, 0),
    // Everything the provider reported, stopped calls' partial counts included, as the timeline sums.
    totalTokens: sections.reduce((a, s) => a + s.totalTokens + s.stoppedTotalTokens, 0),
  }
}
