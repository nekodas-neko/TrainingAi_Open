import { formatCount } from '@trainingai/shared/format/number';
import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { View } from 'react-native';
import type { z } from 'zod';
import { AppButton, AppText, Card, DecimalStepper, Icon, Stack, SwitchRow } from '../../../shared/ui';
import { GOAL_BOUNDS } from '@trainingai/shared/validation/goal-bounds';
import { dialProblem } from '../data/dial';
import { useCoach } from '../CoachProvider';
import { acceptedPatch } from '../data/CoachActions';
import { coachError, type previewSchema } from '../data/models';
import {
  applyUnavailable,
  cancelResult,
  cardFrozen,
  cardOutcome,
  measureKey,
  offersNoApply,
  recordedAtOnce,
  showRetryPreview,
  tapApply,
  uncertainResult,
  type CardOutcome,
} from '../data/changeOutcome';
import {
  DOMAIN_TIER,
  DURATION_LABEL,
  FIELD_LABEL,
  FIELD_UNIT,
  LIFT_PREFERENCE_DURATION,
  liftPreferenceValueLabel,
  withResolvedChanges,
  isInjuryGoneDrift,
  type CoachPatch,
  type PatchChange,
} from '../data/patch';
import type { CoachWidget as Widget, WidgetResult } from '../data/widgets';
import { failureNotice } from '../../../core/reporting/index.ts';
/** A drifted field in the words its row uses ("area", not `muscleName`). */
const driftLabel = (field: string) =>
  FIELD_LABEL[field as PatchChange['field']]?.toLowerCase() ?? field;
export function patchValue(value: unknown, field: PatchChange['field']) {
  if (value === null || value === undefined || value === '') return '—';
  const lift = liftPreferenceValueLabel(field, value);
  if (lift) return lift;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return `${typeof value === 'number' ? formatCount(value) : value}${FIELD_UNIT[field] ?? ''}`;
}
export function ChangeRows({ patch }: { patch: CoachPatch }) {
  return (
    <Stack>
      {patch.changes.map((change) => (
        <Stack key={change.id} gap="xs">
          <AppText variant="label">{FIELD_LABEL[change.field]}</AppText>
          <AppText variant="caption" tone="muted">
            {patchValue(change.from, change.field)} → {patchValue(change.to, change.field)}
          </AppText>
        </Stack>
      ))}
    </Stack>
  );
}
export function Consequences({ data }: { data: z.infer<typeof previewSchema> | null }) {
  const { theme } = useTheme();
  return (
    <Stack>
      {data?.consequences.map((c, i) => (
        <Stack
          key={i}
          direction="row"
          align="center"
          gap="xs"
          accessible
          accessibilityLabel={`${c.kind === 'warn' ? 'Warning: ' : c.kind === 'good' ? 'Good: ' : ''}${c.text}`}
        >
          {c.kind !== 'info' && (
            <Icon
              name={c.kind === 'warn' ? 'alert' : 'check'}
              size={theme.sizes.iconSmall}
              tone="muted"
            />
          )}
          <AppText variant="caption" tone="muted" style={{ flexShrink: 1 }}>
            {c.text}
          </AppText>
        </Stack>
      ))}
      {!!data?.drift.length && (
        <AppText variant="caption" tone="danger">
          This suggestion is out of date —{' '}
          {isInjuryGoneDrift(data.drift[0])
            ? 'the injury is no longer active.'
            : `${driftLabel(data.drift[0].field)} is now ${data.drift[0].actual}.`}{' '}
          Ask Coach for a fresh one.
        </AppText>
      )}
    </Stack>
  );
}
export function ChangeCard({
  args,
  appliedBefore = 0,
  onResult,
  onOpen,
}: {
  args: Extract<Widget, { kind: 'number_dial' | 'change_preview' }>;
  appliedBefore?: number;
  onResult?: (result: WidgetResult) => void;
  /** Tells the conversation what to record if a message is typed while this card's outcome is open. */
  onOpen?: (result: WidgetResult | null) => void;
}) {
  const coach = useCoach();
  const [accepted, setAccepted] = useState(args.patch.changes.map((c) => c.id));
  const [value, setValue] = useState(Number(args.patch.changes[0].to));
  const [previewRaw, setPreview] = useState<{ key: string; data: z.infer<typeof previewSchema> } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0),
    // #4404: the last Apply may have been written; the button checks before it would ever write again.
    [outcome, setOutcome] = useState<CardOutcome>(null);
  const guard = useRef(false),
    live = useRef(!!onResult),
    // What was sent, so a check measures that question and never an edited one (#4404).
    sent = useRef<{ patch: CoachPatch; ids: string[] } | null>(null),
    frozen = useRef(false);
  live.current = !!onResult;
  frozen.current = cardFrozen(outcome);
  const unsure = outcome === 'unknown';
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  useEffect(() => {
    onOpenRef.current?.(unsure ? uncertainResult(outcome, error) : null);
  }, [unsure, outcome, error]);
  // The consequences are measured for the rows left switched on, the rows Apply would write (#4404).
  const acceptedKey = args.patch.changes
    .filter((c) => accepted.includes(c.id))
    .map((c) => c.id)
    .join(',');
  const measuring = measureKey(acceptedKey, appliedBefore);
  // A preview for another set of rows, or from before a change beside it, is not shown or applied from.
  const preview = previewRaw?.key === measuring ? previewRaw.data : null;
  // The preview runs for an interactive card only; a new callback identity must not repeat it.
  const interactive = !!onResult;
  useEffect(() => {
    if (!coach || !interactive || !acceptedKey) return;
    let current = true;
    const kept = acceptedKey.split(',');
    void coach.actions
      .preview(acceptedPatch(args.patch, kept))
      .then((data) => {
        if (current) {
          setPreview({ key: measuring, data });
          // A verdict stays until the next tap; a preview must not wipe it.
          if (!frozen.current) setError(null);
        }
      })
      .catch((failure) => {
        if (current) setError(failureNotice(
          'Could not check this suggestion. Retry before applying it.',
          failure,
        ));
      });
    return () => {
      current = false;
    };
  }, [coach, args.patch, interactive, retry, acceptedKey, measuring]);
  const change = args.patch.changes[0],
    step =
      change.field === 'stepsGoal'
        ? 500
        : change.field === 'waterGoalMl'
          ? 250
          : ['calories', 'calorieGoal'].includes(change.field)
            ? 50
            : 5;
  const dial =
    args.kind === 'number_dial' &&
    args.patch.changes.length === 1 &&
    DOMAIN_TIER[args.patch.domain] === 1 &&
    typeof change.to === 'number';
  const problem = dial ? dialProblem(change.field, value) : null;
  async function apply() {
    if (!coach || guard.current || !live.current || !preview || preview.drift.length || preview.refusal) return;
    guard.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await tapApply(
        sent,
        outcome,
        () => ({
          patch: dial
            ? ({ ...args.patch, changes: [{ ...change, to: value }] } as CoachPatch)
            : // The range the card showed, never the relative word (#3896).
              withResolvedChanges(args.patch, preview.resolved, preview.target?.id),
          ids: dial ? [change.id] : accepted,
        }),
        ({ patch, ids }) =>
          unsure ? coach.actions.check(patch, ids) : coach.actions.apply(patch, ids),
      );
      if (result)
        onResult?.({
          status: 'applied',
          summary: result.summary,
          ...(result.changeId && { changeId: result.changeId }),
        });
    } catch (cause) {
      const next = cardOutcome(cause);
      const verdict = coachError(cause, 'apply this change');
      setOutcome(next);
      setError(verdict);
      // Part of it is written, or it may be: tell the Coach what happened, never "cancelled" or "applied".
      if (recordedAtOnce(next)) {
        const recorded = uncertainResult(next, verdict);
        if (recorded) onResult?.(recorded);
      }
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  return (
    <Card tone="sleep" style={{ opacity: onResult ? 1 : 0.6 }}>
      <AppText variant="label">{args.title}</AppText>
      {dial ? (
        <Stack>
          <DecimalStepper
            label={FIELD_LABEL[change.field]}
            value={value}
            onValue={(v) => setValue(v ?? NaN)}
            step={step}
            min={0}
            max={GOAL_BOUNDS[change.field as keyof typeof GOAL_BOUNDS]?.max ?? 0}
            disabled={!onResult || busy || cardFrozen(outcome)}
          />
          <AppText variant="caption" tone="muted">
            Current: {patchValue(change.from, change.field)} · Proposed:{' '}
            {patchValue(value, change.field)}
          </AppText>
          {problem && (
            <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
              {problem}
            </AppText>
          )}
        </Stack>
      ) : (
        args.patch.changes.map((change) => {
          const row = preview?.shown?.find((x) => x.changeId === change.id) ?? change;
          return (
          <Stack key={change.id} gap="xs">
            <SwitchRow
              label={FIELD_LABEL[change.field]}
              value={accepted.includes(change.id)}
              disabled={!onResult || busy || cardFrozen(outcome) || !!preview?.drift.length}
              onValueChange={(yes) =>
                setAccepted((ids) =>
                  yes ? [...ids, change.id] : ids.filter((id) => id !== change.id),
                )
              }
            />
            <AppText variant="caption" tone="muted">
              {patchValue(row.from, change.field)} → {patchValue(row.to, change.field)}
              {change.field in LIFT_PREFERENCE_DURATION
                ? ` · ${DURATION_LABEL[LIFT_PREFERENCE_DURATION[change.field as keyof typeof LIFT_PREFERENCE_DURATION]]}`
                : ''}
            </AppText>
          </Stack>
          );
        })
      )}
      <View style={{ minHeight: 44 }}>
        <Consequences data={preview} />
      </View>
      {error && (
        <AppText variant="caption" tone="danger">
          {error}
        </AppText>
      )}
      {showRetryPreview(!!preview, !!onResult) && (
        <AppButton
          title={error ? 'Retry preview' : 'Checking suggestion…'}
          variant="ghost"
          disabled={!error}
          onPress={() => setRetry((n) => n + 1)}
        />
      )}
      {onResult && offersNoApply(preview) && (
        // #4596: a change the server says moves nothing is not offered; the card only closes.
        <AppButton
          title="OK"
          variant="surface"
          onPress={() => onResult(cancelResult(outcome, error))}
        />
      )}
      {onResult && !offersNoApply(preview) && (
        <Stack direction="row">
          <AppButton
            title="Cancel"
            variant="surface"
            disabled={busy}
            style={{ flex: 1 }}
            onPress={() => onResult(cancelResult(outcome, error))}
          />
          <AppButton
            title={
              unsure
                ? 'Check again'
                : dial
                ? 'Set'
                : accepted.length === args.patch.changes.length
                  ? 'Apply'
                  : `Apply ${accepted.length}`
            }
            busy={busy}
            style={{ flex: 1.5 }}
            disabled={
              !preview ||
              applyUnavailable(outcome) ||
              !!preview.drift.length ||
              !!preview.refusal ||
              !accepted.length ||
              (dial && (value === change.from || !!problem))
            }
            onPress={() => {
              void apply();
            }}
          />
        </Stack>
      )}
    </Card>
  );
}
