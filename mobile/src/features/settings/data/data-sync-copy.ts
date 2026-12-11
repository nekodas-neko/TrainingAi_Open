// Data & Sync wording, word for word as the current app's Data & Sync panel writes it
// (`components/more/data-sync-panel.tsx`, `components/more/history-import-row.tsx`).
import { HISTORY_WINDOW_DAYS } from '@trainingai/shared/health/health-connect-sync-limits';

export const dataSyncCopy = {
  sync: { title: 'Sync now', caption: 'Pull latest data from server' },
  restore: {
    title: 'Restore from cloud',
    caption: 'Rebuild full history after a wipe / on a new device',
    // Preview picks how far back to save, which the current app does not, so it says what that does.
    detail:
      'Saves your history to this phone so it opens offline. Your unsent changes and unfinished workouts are kept.',
    pausedSuffix: ' · Paused',
    stoppedSuffix: ' · Stopped',
    failedTitle: 'Restore stopped',
  },
  exportData: { title: 'Export my data', caption: 'Download everything as a single file', failedTitle: 'Export failed' },
  importHistory: { failedTitle: 'Import failed' },
} as const;

export function importCaption(deviceHealthName: string) {
  return `Pull older ${deviceHealthName} data, ${HISTORY_WINDOW_DAYS} days at a time`;
}

/** Under the Sync now caption, once a run has finished in this app session. */
export const lastSyncedLine = (when: string) => `Last synced ${when}`;
