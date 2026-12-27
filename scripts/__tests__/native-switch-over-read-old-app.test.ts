// #5234 — the copy of the old app's data is only read when it really holds the data. No browser,
// no device: the listing check alone.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

type Mod = typeof import('../native-switch-over/read-old-app.mjs')
const load = async (): Promise<Mod> => (await import('../native-switch-over/read-old-app.mjs')) as Mod

const DB = './databases/trainingaiSQLite.db'
const LOG = './app_webview/Default/Local Storage/leveldb/000003.log'

describe('assertWholeArchive', () => {
  it('passes a whole tar and refuses one cut between two entries, which tar -tf accepts', async () => {
    const { assertWholeArchive } = await load()
    const dir = mkdtempSync(path.join(tmpdir(), 'old-app-test-'))
    try {
      writeFileSync(path.join(dir, 'a'), 'x'.repeat(3000))
      writeFileSync(path.join(dir, 'b'), 'y'.repeat(3000))
      execFileSync('tar', ['-cf', 'whole.tar', 'a', 'b'], { cwd: dir })
      // One header block and six of data: exactly the first entry.
      writeFileSync(path.join(dir, 'cut.tar'), readFileSync(path.join(dir, 'whole.tar')).subarray(0, 7 * 512))
      expect(execFileSync('tar', ['-tf', 'cut.tar'], { cwd: dir, encoding: 'utf8' }).trim()).toBe('a')
      expect(() => assertWholeArchive(path.join(dir, 'whole.tar'))).not.toThrow()
      expect(() => assertWholeArchive(path.join(dir, 'cut.tar'))).toThrow('cut short')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('nodeIsNewEnough', () => {
  it.each([['22.12.0', false], ['20.19.0', false], ['22.13.0', true], ['24.1.0', true]])('%s', async (version, ok) => {
    const { nodeIsNewEnough } = await load()
    expect(nodeIsNewEnough(version)).toBe(ok)
  })
})

describe('findInCopy', () => {
  it('finds the database, its sidecars and the storage folder', async () => {
    const { findInCopy } = await load()
    expect(findInCopy(['./', DB, `${DB}-wal`, LOG])).toEqual({
      database: DB,
      storage: './app_webview/Default/Local Storage/leveldb',
      sidecars: [`${DB}-wal`],
    })
  })

  it('reads a listing with CRLF line ends, as Windows\u2019 tar.exe prints', async () => {
    const { findInCopy, listEntries } = await load()
    const found = findInCopy(listEntries(['./', DB, LOG, ''].join('\r\n')))
    expect(found.database).toBe(DB)
  })

  it.each([
    ['nothing at all, as a refused run-as leaves', []],
    ['no database', [LOG]],
    ['no WebView storage', [DB]],
  ])('refuses a copy with %s', async (_name, entries) => {
    const { findInCopy } = await load()
    expect(() => findInCopy(entries)).toThrow('not complete')
  })
})
