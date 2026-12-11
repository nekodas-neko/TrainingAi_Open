// The lost-read report as routes use it: `lib/lost-read-core.ts` with the server error log as its sink (#4579).
import { reportServerError } from '@/lib/observability'
import { reportLostReadOnce as once, type LostReadContext } from '@/lib/lost-read-core'

export { describeLostRead, lostReadReportCount, LOST_READ_REPORT_CAP, resetLostReadReports, type LostReadContext } from '@/lib/lost-read-core'

export function reportLostReadOnce(ctx: LostReadContext, name: string, err: unknown): void {
  once(ctx, name, err, (e, context) => reportServerError(e, context))
}
