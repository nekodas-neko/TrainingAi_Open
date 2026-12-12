// #2300 review round 2: every answer a trainer route gives, each error branch included, carries
// `Cache-Control: private, no-store` (a 403/404 about a relationship names who trains whom). The route
// tests exercise most branches; this reads every `return` in every trainer route so a new or edited
// branch that forgets the header fails here even when no request reaches it.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')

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

describe('trainer routes answer private, no-store on every branch', () => {
  const files = routeFiles(ROOT)

  it('finds the four trainer routes', () => {
    expect(files.length).toBeGreaterThanOrEqual(4)
  })

  for (const file of files) {
    it(file.slice(ROOT.length + 1), () => {
      const source = readFileSync(file, 'utf8')
      expect(source).not.toMatch(/\bNextResponse\.json\(|\bResponse\.json\(|new (Next)?Response\(/)
      const returns = source.split(/\breturn\b/).slice(1).map(returnedExpression)
      expect(returns.length).toBeGreaterThan(0)
      for (const expression of returns) {
        expect(expression, `every returned answer goes through noStore: return ${expression}`).toMatch(/\bnoStore(Json)?\(/)
      }
    })
  }
})
