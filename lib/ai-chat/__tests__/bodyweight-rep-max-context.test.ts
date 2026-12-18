import { describe, it, expect } from 'vitest'
import { stripComments } from '../../../scripts/lib/strip-comments.js'

// `oneRmFields` in `tools.ts` is a closure inside `chatTools(repo, …)` and is not reachable without
// standing up a repository and driving a tool call, so this asserts it at the source — the same
// fallback `back-action-on-tab.test.ts` uses for a handler it cannot invoke. It is a weaker test
// than a direct call and is here because the alternative is no test at all: this is the second of
// the two sites that hand a rep max to the model.
describe('ai-chat tools report the stored bodyweight estimate through the right inverse', () => {
  it('uses bodyweightRepMax, never repMaxFromOneRm', async () => {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(new URL('../tools.ts', import.meta.url), 'utf8')
    // Comments stripped first: the fix's own note NAMES the helper it replaced, and a substring
    // check that reads prose fails on the explanation rather than on the code. Exactly the shape
    // that made `check-e2e-stub-dates.js` flag a date inside its own header.
    const code = stripComments(raw)
    expect(code).toContain('bodyweightRepMax')
    expect(code).not.toContain('repMaxFromOneRm')
  })
})
