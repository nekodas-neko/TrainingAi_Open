import { plural } from '@trainingai/shared/format/plural';
import { useLayoutEffect, useState } from 'react';
import { syncNowShared } from '../data/sync-now-state';
import { SyncHealthCard } from '../components/SyncHealthCard';
import { AssistantCard } from '../components/AssistantCard';
import {
  AppButton,
  AppText,
  Card,
  ConfirmationCard,
  Notice,
  PageLayout,
  Picker,
  ProgressBar,
  Stack,
  StatusIndicator,
  TabPanel,
} from '../../../shared/ui';
import { useNativeDataActions } from '../data/useNativeDataActions';
import { useAccountContext } from '../../account/AccountProvider';
import { useAppleImport } from '../../health/HealthProvider';
import { shareAccountExport } from '../../../integrations/sharing/account-export';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { deviceHealthName } from '../../../integrations/device-health/platform';
import { dateStrMidnightInTz, formatDayAndTime, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { HISTORY_DOWNLOAD_DAYS } from '../data/history-domains';
import { HISTORY_WINDOW_DAYS } from '@trainingai/shared/health/health-connect-sync-limits';
import { dataSyncCopy, importCaption, lastSyncedLine } from '../data/data-sync-copy';
import { cardFailures, plainFailure, restoreProgressLine } from '../data/data-sync-failures';
import { useHistoryDownload } from '../data/HistoryDownloadProvider';
import { importPermissionNote, importStatusError, importStatusLines, permissionAnswer } from '../../health/data/device-import';
import { IMPORT_NEEDS_PERMISSION } from '../../health/data/HealthConnectImportStore';
import { deviceTimezone } from '../../../shared/device-timezone.ts';
export function DataSyncScreen({ onBack }: { onBack: () => void }) {
  const actions = useNativeDataActions(),
    account = useAccountContext(),
    health = useAppleImport(),
    history = useHistoryDownload(),
    { theme } = useTheme();
  const timezone =
    account.dataReader?.timezone ?? deviceTimezone();
  const today = todayInTz(timezone);
  const healthError = importStatusError(health);
  // The result text lasts for one visit: cleared on entering and on leaving (a run still going keeps it).
  useLayoutEffect(() => {
    syncNowShared.clearResult();
    return () => syncNowShared.clearResult();
  }, []);
  const [restore, setRestore] = useState(false),
    [days, setDays] = useState('30'),
    [range, setRange] = useState('90'),
    [busy, setBusy] = useState(false),
    [exportError, setExportError] = useState<string | null>(null),
    [importError, setImportError] = useState<string | null>(null),
    [needsPermission, setNeedsPermission] = useState(false),
    [answer, setAnswer] = useState<string | null>(null);
  async function exportData() {
    if (!account.dataReader) {
      return;
    }
    setBusy(true);
    // One action at a time has the floor: starting either clears the other's old failure too.
    setExportError(null);
    setImportError(null);
    try {
      await shareAccountExport(account.dataReader);
    } catch (cause) {
      setExportError(plainFailure(cause, 'Could not export your data.'));
    } finally {
      setBusy(false);
    }
  }
  function importNow(keepAnswer = false) {
    setNeedsPermission(false);
    if (!keepAnswer) setAnswer(null);
    setImportError(null);
    setExportError(null);
    void health.store
      ?.importHistory(
        dateStrMidnightInTz(shiftDateStr(today, -Number(days)), timezone).toISOString(),
      )
      .catch((cause) => {
        // #3906: no permission is an answer on this card, not a failure in the header.
        if (cause instanceof Error && cause.message === IMPORT_NEEDS_PERMISSION)
          return setNeedsPermission(true);
        setImportError(plainFailure(cause, 'Could not import health history.'));
      });
  }
  // The system dialog opens only from here. Its answer stays on this card: granted goes on to the
  // import and says so; denied or partly granted says what is still missing (#3906 review).
  async function allow() {
    setAnswer(null);
    try {
      const result = await health.store?.requestPermission?.();
      const reply = permissionAnswer(result, deviceHealthName);
      setNeedsPermission(reply.needsPermission);
      setAnswer(reply.text);
      if (!reply.proceed) return;
      importNow(true);
    } catch (cause) {
      // The newest failure has the header: an older export failure does not stay in front of it.
      setExportError(null);
      setImportError(plainFailure(cause, `Could not ask ${deviceHealthName} for permission.`));
    }
  }
  const failures = cardFailures({
    historyStatus: history.status,
    historyError: history.error,
    exportError,
    importError,
    healthError,
  });
  return (
    <PageLayout
      title="Data & Sync"
      onBack={onBack}
      actions={
        <StatusIndicator
          label="Data & Sync"
          busy={busy || actions.busy || health.busy || history.status === 'running'}
          error={
            exportError ?? importError ?? actions.error ?? healthError ?? history.error
          }
          message={actions.message}
        />
      }
    >
      <TabPanel>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }}>
          <SyncHealthCard />
          <Card>
            <AppText variant="subheading">{dataSyncCopy.sync.title}</AppText>
            <AppText variant="caption" tone="muted">
              {actions.error ?? actions.message ?? dataSyncCopy.sync.caption}
            </AppText>
            {actions.finishedAt !== null && (
              <AppText variant="caption" tone="muted">
                {lastSyncedLine(formatDayAndTime(actions.finishedAt, timezone))}
              </AppText>
            )}
            <AppText>
              {actions.pending
                ? `${plural(actions.pending, 'change', 'changes')} waiting to upload`
                : 'No changes waiting to upload'}
            </AppText>
            {actions.phoneOnly.map((line) => (
              <AppText key={line} variant="caption" tone="muted">
                {line}
              </AppText>
            ))}
            {actions.unsaved && (
              <AppText variant="caption" tone="muted">
                {actions.unsaved}
              </AppText>
            )}
            {actions.lost && (
              <AppText variant="caption" tone="muted" onPress={actions.dismissLost} accessibilityRole="button">
                {actions.lost} Tap to dismiss.
              </AppText>
            )}
            {actions.scaleCut && (
              <AppText variant="caption" tone="muted">
                {actions.scaleCut}
              </AppText>
            )}
            {actions.strapRefused && (
              <AppText variant="caption" tone="muted">
                {actions.strapRefused}
              </AppText>
            )}
            <AppButton
              title="Sync now"
              busy={actions.busy}
              disabled={!account.dataReader || busy}
              onPress={() => void actions.sync()}
            />
          </Card>
          <Card>
            <AppText variant="subheading">{dataSyncCopy.restore.title}</AppText>
            <AppText variant="caption" tone="muted">
              {dataSyncCopy.restore.caption}
            </AppText>
            <AppText variant="caption" tone="muted">
              {dataSyncCopy.restore.detail}
            </AppText>
            <Picker
              label="How far back to restore"
              value={range}
              options={HISTORY_DOWNLOAD_DAYS.map((days) => ({
                value: String(days),
                label: days === 365 ? '1 year' : `${days} days`,
              }))}
              onChange={setRange}
              disabled={
                history.status === 'running' ||
                history.status === 'paused' ||
                history.status === 'failed'
              }
            />
            {history.plan && history.status !== 'idle' && (
              <>
                <ProgressBar
                  value={history.total ? history.done / history.total : 0}
                  complete={history.status === 'complete'}
                />
                <AppText variant="caption" tone="muted">
                  {history.status === 'complete'
                    ? `Saved for offline use. ${history.domains
                        .map(
                          (domain) =>
                            `${domain.label}: ${plural(
                              domain.total - domain.skipped,
                              domain.unit,
                              `${domain.unit}s`,
                            )}`,
                        )
                        .join(' · ')}`
                    : restoreProgressLine(history.status, history.done, history.total)}
                </AppText>
                {history.skipped > 0 && (
                  <AppText variant="caption" tone="muted">
                    {plural(history.skipped, 'item', 'items')} couldn't be saved. Restore again
                    later to retry.
                  </AppText>
                )}
              </>
            )}
            {failures.restore && (
              <Notice title={dataSyncCopy.restore.failedTitle} message={failures.restore} error />
            )}
            {history.status === 'running' ? (
              <AppButton
                title="Cancel"
                variant="secondary"
                onPress={() => void history.download?.cancel()}
              />
            ) : history.status === 'paused' || history.status === 'failed' ? (
              <AppButton
                title="Resume"
                disabled={!history.download}
                onPress={() => void history.download?.resume()}
              />
            ) : (
              <AppButton
                title="Restore from cloud"
                variant="secondary"
                disabled={!account.dataReader || !history.download || actions.busy || busy}
                onPress={() => setRestore(true)}
              />
            )}
          </Card>
          {restore && (
            <ConfirmationCard
              title="Restore saved records?"
              message="Your local changes are kept. The app will upload what it can, then save your history to this phone."
              confirmLabel="Restore"
              cancelLabel="Cancel"
              onCancel={() => setRestore(false)}
              onConfirm={() => {
                setRestore(false);
                void actions.sync(true).then(() =>
                  history.download?.start({
                    anchor: todayInTz(timezone),
                    days: Number(range),
                  }),
                );
              }}
            />
          )}
          <Card>
            <AppText variant="subheading">Import more history</AppText>
            <AppText variant="caption" tone="muted">
              {importCaption(deviceHealthName)}
            </AppText>
            <Picker
              label="How far back to read"
              value={days}
              options={[
                { value: '30', label: `${HISTORY_WINDOW_DAYS} days` },
                { value: '90', label: '90 days' },
                { value: '180', label: '180 days' },
              ]}
              onChange={setDays}
            />
            <AppText variant="caption" tone="muted">
              {answer ??
                (needsPermission ? IMPORT_NEEDS_PERMISSION : null) ??
                importPermissionNote(health, deviceHealthName) ??
                'Reads permitted records and resumes across app opens. Records already imported are not added twice.'}
            </AppText>
            {importStatusLines(health).map((line) => (
              <AppText key={line} variant="caption" tone="muted">
                {line}
              </AppText>
            ))}
            {failures.importHistory && (
              <Notice
                title={dataSyncCopy.importHistory.failedTitle}
                message={failures.importHistory}
                error
              />
            )}
            <AppButton
              title="Import history"
              disabled={!health.store || health.busy}
              busy={health.busy}
              onPress={() => importNow()}
            />
            {needsPermission && health.store?.requestPermission && (
              <AppButton
                title={`Allow in ${deviceHealthName}`}
                variant="secondary"
                onPress={() => void allow()}
              />
            )}
          </Card>
          <Card>
            <AppText variant="subheading">{dataSyncCopy.exportData.title}</AppText>
            <AppText variant="caption" tone="muted">
              {dataSyncCopy.exportData.caption}
            </AppText>
            {failures.exportData && (
              <Notice
                title={dataSyncCopy.exportData.failedTitle}
                message={failures.exportData}
                error
              />
            )}
            <AppButton
              title="Export my data"
              busy={busy}
              disabled={!account.dataReader || actions.busy}
              onPress={() => void exportData()}
            />
          </Card>
          {/* Keyed by account, so nothing of one person's keys is left for the next. By the session's
              account, not the profile's: that can load later, and would close an open key unasked. */}
          <AssistantCard key={account.dataReader?.userId ?? ''} reader={account.dataReader} />
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
