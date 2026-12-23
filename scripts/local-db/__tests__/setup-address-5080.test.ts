// #5080: the address the setup script prints has to be one `new URL` accepts, or six test files fail
// with it. The real script runs from a throwaway tree, with the Postgres commands stood in.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const made: string[] = []
afterAll(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })))

function run(listensOnTcp: boolean) {
  const root = mkdtempSync(path.join(tmpdir(), 'local-db-5080-'))
  made.push(root)
  for (const dir of ['scripts/local-db', 'bin', 'data']) mkdirSync(path.join(root, dir), { recursive: true })
  copyFileSync(path.resolve(__dirname, '../setup.sh'), path.join(root, 'scripts/local-db/setup.sh'))
  const stub = (name: string, body: string) => {
    writeFileSync(path.join(root, 'bin', name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(path.join(root, 'bin', name), 0o755)
  }
  stub('su', `case "$3" in
  *"-h localhost"*) exit ${listensOnTcp ? 0 : 2} ;;
  *-lqt*) echo "trainingai_dev|" ;;
  *"count(*)"*) echo 1 ;;
esac`)
  stub('chown', 'exit 0')
  stub('node', 'exit 0')
  const out = execFileSync('bash', [path.join(root, 'scripts/local-db/setup.sh')], {
    encoding: 'utf8',
    env: {
      NODE_ENV: 'test',
      PATH: `${path.join(root, 'bin')}:${process.env.PATH}`,
      LOCAL_PGDATA: path.join(root, 'data'),
      LOCAL_PGLOG: path.join(root, 'log/pg.log'),
    },
  })
  return {
    printed: out.match(/Ready\. DATABASE_URL=(\S+)/)![1],
    envFile: readFileSync(path.join(root, '.env.local'), 'utf8').trim(),
  }
}

describe('the local database address', () => {
  it('is the TCP form when the server answers on localhost', () => {
    const { printed, envFile } = run(true)
    expect(printed).toBe('postgresql://postgres:postgres@localhost:5433/trainingai_dev')
    expect(new URL(printed).hostname).toBe('localhost')
    expect(envFile).toBe(`DATABASE_URL=${printed}`)
  })

  it('stays the socket form when it does not', () => {
    expect(run(false).printed).toBe('postgresql://postgres:postgres@/trainingai_dev?host=/tmp&port=5433')
  })
})
