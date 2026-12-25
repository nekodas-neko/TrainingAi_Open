// Bundled by `backfill-overnight-hrv.cjs` (#3374). The work is `backfillOvernightHrv`.
export { backfillOvernightHrv } from '@/lib/data/postgres/overnight-hrv-backfill'
import { getPool } from '@/lib/data/postgres/client'

export async function closePool(): Promise<void> {
  await getPool().end()
}
