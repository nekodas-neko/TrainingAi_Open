// #4680, #4684: every answer a friends route gives, each error branch included, carries
// `Cache-Control: private, no-store` (a 404 about an event names whose friend you are). The route
// tests exercise most branches; this reads every `return` in every route under app/api/friends so a new or edited
// branch that forgets the header fails here even when no request reaches it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', '..')

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' || name === '__check_fixture__' ? [] : routeFiles(path)
    return name === 'route.ts' ? [path] : []
  })
}

/** The expression after a `return`: up to the end of its line once every bracket is closed, carried on
 *  through a ternary whose next line starts with `?` or `:` (the code has no semicolons). */
function returnedExpression(rest: string): string {
  let depth = 0
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (c === '(' || c === '{' || c === '[') depth++
    else if (c === ')' || c === '}' || c === ']') depth--
    else if ((c === '\n' || c === ';') && depth <= 0) {
      const next = rest.slice(i + 1).trimStart()
      if (c === '\n' && (next.startsWith('?') || next.startsWith(':') || rest.slice(0, i).trimEnd().endsWith('?'))) continue
      return rest.slice(0, i).trim()
    }
  }
  return rest.trim()
}

// Returns inside a route file that are data for a later answer, not an answer: the leaderboard's date and
// streak helpers and the row objects it maps. Anything else must go through noStore.
const NOT_AN_ANSWER = /^(\{|dateStrMidnightInTz\(|computeDayStreak\()/

describe('friends routes answer private, no-store on every branch', () => {
  const files = routeFiles(ROOT)

  it('finds every friends route', () => {
    expect(files.length).toBeGreaterThanOrEqual(9)
  })

  for (const file of files) {
    it(file.slice(ROOT.length + 1), () => {
      const source = readFileSync(file, 'utf8')
      expect(source).not.toMatch(/\bNextResponse\.json\(|\bResponse\.json\(|new (Next)?Response\(/)
      const returns = source.split(/\breturn\b/).slice(1).map(returnedExpression)
      expect(returns.length).toBeGreaterThan(0)
      for (const expression of returns) {
        if (NOT_AN_ANSWER.test(expression)) continue
        expect(expression, `every returned answer goes through noStore: return ${expression}`).toMatch(/\bnoStore(Json|Empty|NotFound)?\(/)
      }
    })
  }
})
