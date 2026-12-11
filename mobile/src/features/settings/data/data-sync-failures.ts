import { formatCount } from '@trainingai/shared/format/number';
import { dataSyncCopy } from './data-sync-copy';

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
