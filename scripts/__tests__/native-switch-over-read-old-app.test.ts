// #5234 — the copy of the old app's data is only read when it really holds the data. No browser,
// no device: the listing check alone.
import { describe, it, expect } from 'vitest'

type Mod = typeof import('../native-switch-over/read-old-app.mjs')
const load = async (): Promise<Mod> => (await import('../native-switch-over/read-old-app.mjs')) as Mod

const DB = './databases/trainingaiSQLite.db'
const LOG = './app_webview/Default/Local Storage/leveldb/000003.log'

describe('findInCopy', () => {
  it('finds the database, its sidecars and the storage folder', async () => {
    const { findInCopy } = await load()
    expect(findInCopy(['./', DB, `${DB}-wal`, LOG])).toEqual({
      database: DB,
      storage: './app_webview/Default/Local Storage/leveldb',
      sidecars: [`${DB}-wal`],
    })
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
