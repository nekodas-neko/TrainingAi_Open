import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { findViolations } = require('../check-printed-errors.js') as {
  findViolations: (src: string, file?: string) => { line: number; name: string }[]
}

const names = (src: string) => findViolations(src, 'app/api/x/route.ts').map(v => v.name)

describe('check-printed-errors (#4148)', () => {
  it('fails on a planted bare console.error / console.warn of a caught error', () => {
    expect(names(`try { go() } catch (err) { console.error('[x] failed:', err) }`)).toEqual(['err'])
    expect(names(`try { go() } catch (boom) { console.warn('[x]', boom) }`)).toEqual(['boom'])
    expect(names(`p.catch(e => console.error('[x]', e))`)).toEqual(['e'])
    expect(names(`try { go() } catch (e) { console.error('[x]', (e as Error).message) }`)).toEqual(['e'])
    expect(names(`try { go() } catch (err) { console.error('[x]', String(err).slice(0, 200)) }`)).toEqual(['err'])
    expect(names(`try { go() } catch (err) { const msg = err instanceof Error ? err.message : 'x'; console.error('[x]', msg) }`)).toEqual(['msg'])
    expect(names(`try { go() } catch (err) { console.error(\`[x] \${err}\`) }`)).toEqual(['err'])
  })

  it('keeps its state across a template expression (the 15 sites it missed)', () => {
    expect(names('try {} catch (err) { console.error(`x ${d}`, err) }')).toEqual(['err'])
    expect(names('try {} catch (err) { console.error(`[x] ${d} failed:`, err) }')).toEqual(['err'])
    expect(names('try {} catch (err) { console.error(`a ${`b ${c}`} d`, err) }')).toEqual(['err'])
    expect(names('try {} catch (err) { console.error(`a ${ {k: 1}.k } d`, err) }')).toEqual(['err'])
    expect(names('try {} catch (err) { console.error(`${err}`) }')).toEqual(['err'])
    expect(names('try {} catch (err) { console.error(`x ${d} the word err`, id) }')).toEqual([])
    expect(names('try {} catch (err) { console.error(`x ${d}`, err.name) }')).toEqual([])
  })

  it('flags a destructured catch binding printed bare', () => {
    expect(names("try {} catch ({ message }) { console.error('[x]', message) }")).toEqual(['message'])
    expect(names("try {} catch ({ message }) { logError('[x]', message) }")).toEqual([])
  })

  it('reports the line of the call', () => {
    const v = findViolations(`const a = 1\ntry {} catch (err) {\n  console.error('x', err)\n}`, 'lib/a.ts')
    expect(v.map(x => x.line)).toEqual([3])
  })

  it('accepts the helper, the scrubbed text, a name or code, and non-error arguments', () => {
    expect(names(`try {} catch (err) { logError('[x]', err) }`)).toEqual([])
    expect(names(`try {} catch (err) { logWarn('[x]', err) }`)).toEqual([])
    expect(names(`try {} catch (err) { console.error('[x]', safeErrorText(err)) }`)).toEqual([])
    expect(names(`try {} catch (err) { console.error('[x]', err.name, err.code) }`)).toEqual([])
    expect(names(`console.error('[x] the error is logged elsewhere', userId, { n: 1 })`)).toEqual([])
    expect(names(`console.error('[x] the word err in a string')`)).toEqual([])
  })

  it('does not read a comment as a print, nor let a comment hide one', () => {
    expect(names(`// console.error('x', err)\n/* console.warn('x', err) */`)).toEqual([])
    expect(names(`/* err */ try {} catch (err) { console.error('x', /* err */ err) }`)).toEqual(['err'])
  })

  it('exempts only the helper itself', () => {
    expect(findViolations(`catch (err) { console.error('x', err) }`, 'lib/observability/log-error.ts')).toEqual([])
  })

  it('the repository is clean', () => {
    const out = execFileSync('node', [path.join(__dirname, '..', 'check-printed-errors.js')], { encoding: 'utf8' })
    expect(out).toMatch(/no bare console\.error\/warn of a caught error/)
  })
})
