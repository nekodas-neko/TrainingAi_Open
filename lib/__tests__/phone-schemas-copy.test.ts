// The copies in `helpers/phone-schemas.ts` of schemas the phone keeps inline in a component file (bundling the
// component would pull in its whole screen) must stay in step with the component's own text.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { HEALTH_INSIGHT_SCHEMA_TEXT } from './helpers/phone-schemas'

describe('phone-schemas copies', () => {
  it("HealthInsight.tsx still parses the insight answer with the schema the helper copies (#4579)", () => {
    const src = readFileSync('mobile/src/features/health/components/HealthInsight.tsx', 'utf8')
    expect(src).toContain(HEALTH_INSIGHT_SCHEMA_TEXT)
    expect(src).toContain('if (!result.degraded)')
  })
})
