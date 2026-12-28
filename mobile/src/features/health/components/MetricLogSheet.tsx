import { useState } from 'react';
import { metricAmount } from '../data/metric-amount';
import { ZodError } from 'zod';
import { AppButton, AppText, Grid, Notice, Sheet, TextField } from '../../../shared/ui';
import { useHealthData, useHealthSelector } from '../data/HealthDataProvider';
import { knownWaterMl, waterEntry, waterLogAction, waterTodayLine } from '../data/water-entry';
import { useUndo } from '../../../shared/ui/undo/UndoProvider';
export type LogMetric = 'weightKg' | 'bodyFat' | 'steps' | 'waterMl';
export const logLabels: Record<LogMetric, string> = {
  weightKg: 'Body weight',
  bodyFat: 'Body fat',
  steps: 'Steps',
  waterMl: 'Water',
};
// Module-level so a sheet reopened during an earlier save cannot reuse its action key.
let waterLogs = 0;
// #4431: module level like `waterLogs`, because two taps in one frame both see `busy` as false.
let saving = false;

export function MetricLogSheet({
  field,
  initial,
  deviceSteps,
  onClose,
}: {
  field: LogMetric;
  initial: number | null;
  /** #5238: the devices' step count as today's row knows it. */
  deviceSteps?: number | null;
  onClose: () => void;
}) {
  const health = useHealthData();
  const todayLine = waterTodayLine(useHealthSelector(knownWaterMl));
  const [value, setValue] = useState(initial === null ? '' : String(initial));
  // What the field was filled with, and the devices' count then: a later read must not move either
  // under the person.
  const [opened] = useState({ filled: initial, deviceSteps });
  const undo = useUndo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const water = field === 'waterMl' ? waterEntry(value) : null;
  const unit =
    field === 'weightKg'
      ? 'kg'
      : field === 'bodyFat'
        ? '%'
        : field === 'waterMl'
          ? 'ml'
          : 'steps';
  async function save(preset?: number) {
    if (busy || saving) {
      return;
    }
    saving = true;
    setError(null);
    setBusy(true);
    try {
      const entered = preset === undefined ? value : String(preset);
      const amount = metricAmount(entered);
      // #5238: saving the count the sheet was filled with is not typing one.
      if (field === 'steps' && amount === opened.filled) {
        onClose();
        return;
      }
      if (!health.store) {
        throw new Error('Sign in to save health records.');
      }
      if (field === 'waterMl') {
        // #4361: a logged amount offers the app's usual Undo, which queues the opposite amount.
        // The whole number the sheet showed as valid, so the log and its undo use the same one.
        const ml = waterEntry(entered).ml;
        if (ml === null) {
          throw new Error('Enter an amount between 1 and 5,000 ml.');
        }
        const action = waterLogAction(health.store, ml, health.today, ++waterLogs);
        let applied = false;
        let applyError: unknown = null;
        const done = await undo.perform({
          ...action,
          apply: async () => {
            try {
              await action.apply();
            } catch (failure) {
              applyError = failure;
              throw failure;
            }
            applied = true;
          },
        });
        // False after a successful apply means the store was cancelled (signed out): nothing to report.
        if (!done && !applied) {
          if (applyError) throw applyError;
          setError('Could not save on this phone. Try again.');
          return;
        }
      } else {
        await health.store.logMetric(field, amount, health.today, opened.deviceSteps);
      }
      onClose();
    } catch (error) {
      setError(
        error instanceof ZodError
          ? field === 'weightKg'
            ? 'Enter a weight between 20 and 500 kg.'
            : field === 'bodyFat'
              ? 'Enter body fat between 1 and 80%.'
              : 'Enter steps between 0 and 200,000.'
          : error instanceof Error &&
              /valid number|Sign in|Check your account|Enter an amount/.test(error.message)
            ? error.message
            : 'Could not save on this phone. Try again.',
      );
    } finally {
      saving = false;
      setBusy(false);
    }
  }
  return (
    <Sheet visible title={`Log ${logLabels[field]}`} onClose={onClose}>
      {field === 'waterMl' && todayLine && <AppText tone="muted">{todayLine}</AppText>}
      {field === 'waterMl' && (
        <Grid columns={3}>
          {[150, 250, 330, 500, 750, 1000].map((ml) => (
            <AppButton
              key={ml}
              title={`+${ml} ml`}
              variant="surface"
              disabled={busy || !health.ready || !health.store}
              onPress={() => {
                void save(ml);
              }}
            />
          ))}
        </Grid>
      )}
      <TextField
        label={`${logLabels[field]} (${unit})`}
        value={value}
        onChangeText={setValue}
        keyboardType="decimal-pad"
      />
      {water?.error && <Notice title="Check the amount" message={water.error} error />}
      {error && <Notice title="Could not save" message={error} error />}
      <AppButton
        title={field === 'waterMl' ? 'Log' : 'Save'}
        disabled={
          !health.ready || !health.store || !value.trim() || (water !== null && water.ml === null)
        }
        busy={busy}
        onPress={() => {
          void save();
        }}
      />
    </Sheet>
  );
}
