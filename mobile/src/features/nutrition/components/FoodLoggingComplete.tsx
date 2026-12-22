import { formatTimeOfDay } from '@trainingai/shared/date-utils';
import { calibrationProgress, markedDayNote } from '@trainingai/shared/nutrition/calibration-progress';
import { useRef, useState, memo } from 'react';
import { View } from 'react-native';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { AppButton, AppText, Card, Icon, Skeleton, Stack } from '../../../shared/ui';
import { feedback } from '../../../integrations/feedback/haptics';
import {
  useNutritionBase,
  useNutritionSelector,
  useNutritionView,
} from '../data/NutritionProvider';
import { failureNotice } from '../../../core/reporting/index.ts';
import { loggingProgressHeight } from '../data/reserved-heights';

// The server's timestamp once synced; 'pending' while the mark waits in the outbox.
function markedAt(checkin: unknown): string | null | undefined {
  if (!checkin || typeof checkin !== 'object') return undefined;
  const value = (checkin as { foodLoggingCompletedAt?: unknown }).foodLoggingCompletedAt;
  return typeof value === 'string' ? value : value == null ? null : undefined;
}

function FoodLoggingCompleteImpl({
  date,
  isToday,
  daysLogged,
  calibrated,
  gapMessage,
  progressPending = false,
}: {
  date: string;
  isToday: boolean;
  daysLogged: number | null;
  calibrated: boolean;
  gapMessage: string | null;
  /** The energy read that supplies the calibration line is still in flight. */
  progressPending?: boolean;
}) {
  const view = useNutritionView(date);
  const { store, timezone } = useNutritionBase();
  const { theme } = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Until the day's check-in arrives, an already-marked day would flash the button, and a tap
  // would re-stamp the mark time.
  const loaded = useNutritionSelector(
    (state) => state.loaded.includes('checkin:' + date) || !!state.errors['checkin:' + date],
  );
  const completedAt = markedAt(view.checkin);
  const complete = completedAt != null;
  const time =
    completedAt && completedAt !== 'pending' && Number.isFinite(Date.parse(completedAt))
      ? formatTimeOfDay(completedAt, timezone)
      : null;
  const progress = calibrationProgress(daysLogged, calibrated, undefined, gapMessage);
  // #4431: a ref, because two taps in one frame both see `busy` as false.
  const setting = useRef(false);
  async function set(next: boolean) {
    if (setting.current) return;
    setting.current = true;
    setBusy(true);
    try {
      await store?.queueHttp('complete', date, { date, complete: next });
      feedback('success');
      setError(null);
    } catch (failure) {
      setError(
        failureNotice(next ? 'Could not mark the day complete.' : 'Could not undo.', failure),
      );
    } finally {
      setting.current = false;
      setBusy(false);
    }
  }
  return (
    <Card>
      {complete ? (
        <Stack direction="row" align="center">
          <Icon name="check" color={theme.colors.brand} size={theme.sizes.iconSmall} />
          <Stack gap="xs" style={{ flex: 1 }}>
            <AppText variant="subheading">Logging finished{isToday ? ' for today' : ''}</AppText>
            <AppText variant="explainerBody" tone="muted">
              {markedDayNote(isToday)}
              {time ? ` · marked ${time}` : ''}
            </AppText>
          </Stack>
          <AppButton title="Undo" variant="ghost" busy={busy} onPress={() => void set(false)} />
        </Stack>
      ) : (
        <>
          <Stack direction="row" align="flex-start">
            <Icon name="sets" tone="muted" size={theme.sizes.iconSmall} />
            <Stack gap="xs" style={{ flex: 1 }}>
              <AppText variant="subheading">
                Finished logging{isToday ? ' for today' : ' this day'}?
              </AppText>
              <AppText variant="explainerBody" tone="muted">
                Only days you mark are used to work out what you burn. A day you stop logging
                halfway through would otherwise look like a light day and drag the estimate down.
              </AppText>
            </Stack>
          </Stack>
          <AppButton
            title={loaded ? 'I’ve finished logging' : ''}
            variant="neutral"
            busy={busy || !loaded}
            onPress={() => void set(true)}
          />
        </>
      )}
      {error && (
        <AppText variant="caption" tone="danger">
          {error}
        </AppText>
      )}
      {!progress && progressPending && (
        <Skeleton
          style={{ height: loggingProgressHeight(theme), marginTop: theme.spacing.sm }}
        />
      )}
      {progress && (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: theme.spacing.sm,
          }}
        >
          <AppText variant="explainerBody" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
            <AppText
              variant="explainerBody"
              style={{ fontWeight: theme.typography.subheading.fontWeight }}
            >
              {progress.count}
            </AppText>{' '}
            {progress.detail}
          </AppText>
        </View>
      )}
    </Card>
  );
}

export const FoodLoggingComplete = memo(FoodLoggingCompleteImpl);
