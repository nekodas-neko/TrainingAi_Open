import { useEffect, useMemo, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, Icon, PageLayout, Picker, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { pickClip, type PickedClip } from '../../../integrations/pose-landmarker/pick-clip';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import {
  LIFT_LABEL,
  PICK_LABEL,
  PRIVACY_NOTE,
  REP_CHECK_INTRO,
  REP_CHECK_SUBTITLE,
  TIPS,
  TIPS_TITLE,
  TODAY_SUBTITLE,
  clipSeconds,
  clipTooLongLine,
  liftChoices,
  type LiftChoice,
} from '../data/rep-check-flow';
import { tonightSessionSpec } from '../data/tonight-lifts';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

const PICKER_FAILED = 'The video picker could not be opened. Try again.';

/**
 * Trial: pick a video of one set and have the phone count its reps (#4893). It reads only what the person
 * picks, keeps nothing, and sends nothing: the video stays on the phone. The camera is not used.
 */
export function RepCheckTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const gate = useTrialGate('rep-check', todayInTz(timezone));
  const library = useTrialResource(librarySpec, gate);
  const records = useTrialResource(recordsSpec, gate);
  const tonight = useTrialResource(tonightSessionSpec, gate);
  const choices = useMemo(
    () => liftChoices(tonight.data, library.data?.exercises ?? [], records.data?.records ?? []),
    [tonight.data, library.data, records.data],
  );
  const [liftId, setLiftId] = useState<string | null>(null);
  const lift: LiftChoice = choices.find((choice) => choice.id === liftId) ?? choices[0]!;
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState<{ clip: PickedClip; lift: LiftChoice } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const on = gate === 'on';
  const readFailed = on && (library.error !== null || records.error !== null || tonight.error !== null);
  const refresh = () => {
    library.refresh();
    records.refresh();
    tonight.refresh();
  };

  async function choose() {
    if (picking) return;
    setPicking(true);
    setProblem(null);
    try {
      const clip = await pickClip();
      if (!alive.current) return clip?.discard();
      if (!clip) return;
      const tooLong = clipTooLongLine(clip.durationMs);
      if (tooLong) {
        clip.discard();
        setProblem(tooLong);
        return;
      }
      setReady({ clip, lift });
    } catch {
      if (alive.current) setProblem(PICKER_FAILED);
    } finally {
      if (alive.current) setPicking(false);
    }
  }

  return (
    <PageLayout
      title="Rep check"
      subtitle={ready ? `${ready.lift.name} · clip of ${clipSeconds(ready.clip.durationMs ?? 0)}` : REP_CHECK_SUBTITLE}
      onBack={onBack}
      actions={
        on ? (
          <StatusIndicator
            label="Rep check"
            busy={library.loading || records.loading || tonight.loading}
            error={library.data ? library.error : null}
            onRetry={refresh}
          />
        ) : undefined
      }
      footer={
        on && !ready ? (
          <AppButton title={PICK_LABEL} busy={picking} onPress={() => void choose()} />
        ) : undefined
      }
    >
      <TabPanel refreshing={library.refreshing} onRefresh={on ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : !on ? (
            <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          ) : ready ? (
            <AppText>{`Clip of ${clipSeconds(ready.clip.durationMs ?? 0)} picked.`}</AppText>
          ) : (
            <>
              <AppText>{REP_CHECK_INTRO}</AppText>
              <Card>
                <Stack gap="md">
                  <AppText variant="cardTitle" tone="muted" accessibilityRole="header">
                    {TIPS_TITLE}
                  </AppText>
                  {TIPS.map((tip) => (
                    <Stack key={tip.text} direction="row" gap="md" align="flex-start" accessible accessibilityLabel={tip.text}>
                      <Icon name={tip.icon} size={20} color={theme.colors.brand} />
                      <AppText style={{ flex: 1 }}>{tip.text}</AppText>
                    </Stack>
                  ))}
                </Stack>
              </Card>
              <Picker
                label={LIFT_LABEL}
                value={lift.id}
                onChange={setLiftId}
                options={choices.map((choice) => ({
                  value: choice.id,
                  label: choice.name,
                  subtitle: choice.today ? TODAY_SUBTITLE : undefined,
                }))}
              />
              {readFailed ? (
                <InlineRetry message="Couldn’t load your lifts. Another lift still works." onRetry={refresh} label="Try again" what="loading your lifts" />
              ) : null}
              <Card tone="brand">
                <Stack direction="row" gap="md" align="flex-start" accessible accessibilityLabel={PRIVACY_NOTE}>
                  <Icon name="lock" size={18} color={theme.colors.brand} />
                  <AppText variant="caption" style={{ flex: 1 }}>
                    {PRIVACY_NOTE}
                  </AppText>
                </Stack>
              </Card>
              {problem ? (
                <AppText tone="danger" accessibilityRole="alert">
                  {problem}
                </AppText>
              ) : null}
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
