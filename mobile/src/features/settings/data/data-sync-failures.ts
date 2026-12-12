import { formatCount } from '@trainingai/shared/format/number';
import { ApiError } from '../../account/api/client';
import { isNetworkFailure } from '../../../core/reporting/scrub';
import { dataSyncCopy } from './data-sync-copy';

// A host name, a URL, a Java class or a stack line: what a raw transport error carries.
const RAW = /:\/\/|\b[a-z0-9-]+(\.[a-z0-9-]+)+\b|\bjava\.|\bException\b|\n\s*at /i;

/**
 * #4565: one plain sentence for a failed card action. Our own sentences pass through; a connection
 * failure, an HTTP error or a raw transport message (with the server's host name, a Java class or a
 * stack) becomes words, never the raw text.
 */
export function plainFailure(cause: unknown, fallback: string): string {
  if (cause instanceof ApiError) {
    return `The server could not do that just now (HTTP ${cause.status}). Try again later.`;
  }
  if (isNetworkFailure(cause)) {
    const slow = cause instanceof Error && /timed? ?out/i.test(`${cause.name} ${cause.message}`);
    return slow
      ? 'The connection was too slow. Check it and try again.'
      : 'No connection. Check your connection and try again.';
  }
  if (cause instanceof Error && cause.message && !RAW.test(cause.message)) return cause.message;
  return fallback;
}

/** The line under the restore progress bar while the download has not completed. */
export function restoreProgressLine(
  status: 'running' | 'paused' | 'failed' | 'idle' | 'complete',
  done: number,
  total: number,
) {
  const stopped =
    status === 'paused' ? dataSyncCopy.restore.pausedSuffix : status === 'failed' ? dataSyncCopy.restore.stoppedSuffix : '';
  return `${formatCount(done)} of ${formatCount(total)} saved${stopped}`;
}

/** Which card draws which failure in its body (the header icon keeps showing them too). */
export function cardFailures(input: {
  historyStatus: string;
  historyError: string | null;
  exportError: string | null;
  importError: string | null;
  healthError: string | null;
}) {
  return {
    restore: input.historyStatus === 'failed' ? input.historyError : null,
    exportData: input.exportError,
    importHistory: input.importError ?? input.healthError,
  };
}
