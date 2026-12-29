import { useEffect, useMemo, useRef, useState } from 'react';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, Icon, LoadingIndicator, PageLayout, Picker, Skeleton, Stack, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { pickClip, type PickedClip } from '../../../integrations/pose-landmarker/pick-clip';
import { librarySpec, recordsSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { RepCheckResultView } from '../components/RepCheckResultView';
import { SaveFailedNote } from '../components/SaveFailedNote';
import { InlineRetry } from '../components/InlineRetry';
import { TrialOff } from '../components/TrialOff';
import {
  KEEP_LABEL,
  KEPT_LABEL,
  LIFT_LABEL,
  NO_BODY_LINE,
  NO_REPS_LINE,
  PICK_LABEL,
  PRIVACY_NOTE,
  REP_CHECK_INTRO,
  REP_CHECK_SUBTITLE,
  TIPS,
  TIPS_TITLE,
  TODAY_SUBTITLE,
  clipRefusedLine,
  clipSeconds,
  clipTooLongLine,
  liftChoices,
  type LiftChoice,
} from '../data/rep-check-flow';
import { READING_NOTE, READING_TITLE, READ_FAILED_LINE, STOP_LABEL, runRepCheck, isTooLong, readErrorLine, wasStopped, type RepCheckOutcome } from '../data/rep-check-run';
import { HIDE_LABEL, PLAY_LABEL, firstRepIndex, repPathsDrawn, resultSubtitle } from '../data/rep-check-result';
import { keptResult } from '../data/rep-check-kept';
import { useKeepRepCheck } from '../data/useRepCheckKept';
import { tonightSessionSpec } from '../data/tonight-lifts';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

const PICKER_FAILED = 'The video picker could not be opened. Try again.';

/**
 * Trial: pick a video of one set and have the phone count its reps (#4893). It reads only what the person
 * picks and sends nothing: the video stays on the phone, and only a result's numbers are kept, when asked, for 14 days.
 * The camera is not used.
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
  // The clip being read (or that failed to read), and what its read ended in. The picker's copy of the video is
  // removed the moment the read finishes, fails or is stopped, so Retry picks a clip afresh.
  const [job, setJob] = useState<{ clip: PickedClip; lift: LiftChoice; status: 'reading' | 'failed' | 'done'; line?: string; tooLong?: boolean; outcome?: RepCheckOutcome } | null>(null);
  // The rep the person tapped on the result; null until then, so the best rep is the one shown.
  const [tapped, setTapped] = useState<number | null>(null);
  const [keeping, setKeeping] = useState<'no' | 'saving' | 'kept' | 'failed'>('no');
  const keepNumbers = useKeepRepCheck();
  const [playing, setPlaying] = useState(false);
  const alive = useRef(true);
  const current = useRef<{ clip: PickedClip; abort: AbortController } | null>(null);
  // Stops any read and removes the picker's copy of the video.
  const release = () => {
    const held = current.current;
    current.current = null;
    held?.abort.abort();
    held?.clip.discard();
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      release();
    };
  }, []);
  const on = gate === 'on';
  // What the Trial's switch is right now, for work that finishes after the screen last rendered.
  const trialOn = useRef(on);
  trialOn.current = on;
  // Switched off from the hub while a clip is open: nothing it read is kept, and the video goes.
  useEffect(() => {
    if (gate !== 'off') return;
    release();
    setJob(null);
  }, [gate]);
  const readFailed = on && (library.error !== null || records.error !== null || tonight.error !== null);
  const refresh = () => {
    library.refresh();
    records.refresh();
    tonight.refresh();
  };

  // Reads the clip from its first frame. A new read replaces any earlier one for this clip.
  async function read(clip: PickedClip, chosen: LiftChoice) {
    // Switched off (or not yet known) while the picker was open: nothing is read and the copy goes.
    if (!trialOn.current) {
      clip.discard();
      return;
    }
    current.current?.abort.abort();
    const abort = new AbortController();
    current.current = { clip, abort };
    setTapped(null);
    setKeeping('no');
    setPlaying(false);
    setJob({ clip, lift: chosen, status: 'reading' });
    try {
      const outcome = await runRepCheck(clip.uri, chosen, abort.signal);
      if (!alive.current || current.current?.abort !== abort) return;
      current.current = null;
      clip.discard();
      setJob({ clip, lift: chosen, status: 'done', outcome });
    } catch (error) {
      if (!alive.current || current.current?.abort !== abort) return;
      if (wasStopped(error)) return;
      if (isTooLong(error)) {
        // The same clip would be refused again, so it goes and the person picks another.
        current.current = null;
        clip.discard();
        setJob({ clip, lift: chosen, status: 'failed', line: clipRefusedLine(clip.durationMs), tooLong: true });
        return;
      }
      // The copy goes as soon as the read fails; Retry picks a clip afresh.
      current.current = null;
      clip.discard();
      setJob({ clip, lift: chosen, status: 'failed', line: readErrorLine(error) });
    }
  }
  // Stop, or Back out of a read: the read ends at its next frame, the copy of the video goes, and the person is
  // back where they chose the clip with the lift they had.
  const stop = () => {
    release();
    setJob(null);
  };

  async function choose() {
    if (picking) return;
    setPicking(true);
    setProblem(null);
    try {
      const clip = await pickClip();
      if (!alive.current) return clip?.discard();
      if (!clip) return;
      if (!trialOn.current) return clip.discard();
      const tooLong = clipTooLongLine(clip.durationMs);
      if (tooLong) {
        clip.discard();
        setProblem(tooLong);
        return;
      }
      void read(clip, lift);
    } catch {
      if (alive.current) setProblem(PICKER_FAILED);
    } finally {
      if (alive.current) setPicking(false);
    }
  }

  // A read clip with reps in it is the result screen; one with none says why in a line.
  const shown = on && job?.status === 'done' && job.outcome && job.outcome.reps > 0 ? { lift: job.lift, outcome: job.outcome } : null;
  const subtitle = !job
    ? REP_CHECK_SUBTITLE
    : shown
      ? resultSubtitle(shown.lift.name, shown.outcome.reps, job.clip.durationMs ?? shown.outcome.clipMs)
      : job.clip.durationMs === null
        ? job.lift.name
        : `${job.lift.name} · clip of ${clipSeconds(job.clip.durationMs)}`;

  const selected = shown ? (tapped ?? firstRepIndex(shown.outcome.result)) : 0;
  // Offered only when the camera's track gives a path for some rep; off for a rep that has none.
  const anyPath = shown ? shown.outcome.result.reps.some((rep) => repPathsDrawn(rep).length > 0) : false;
  const hasPath = shown ? repPathsDrawn(shown.outcome.result.reps[selected]).length > 0 : false;
  // A rep with no path shows the height chart, so the button must not still offer to hide one.
  const pathShown = playing && hasPath;

  function keep() {
    if (!shown) return;
    setKeeping('saving');
    keepNumbers(keptResult(shown.outcome.result, shown.outcome.clipMs, Date.now())).then(
      () => alive.current && setKeeping('kept'),
      () => alive.current && setKeeping('failed'),
    );
  }

  return (
    <PageLayout
      title="Rep check"
      subtitle={subtitle}
      onBack={() => {
        release();
        // Back from a result is back to choosing a clip, as between the other steps.
        if (shown) return setJob(null);
        onBack();
      }}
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
        !on ? undefined : shown ? (
          <Stack direction="row" gap="sm">
            {anyPath ? (
              <AppButton title={pathShown ? HIDE_LABEL : PLAY_LABEL} variant="surface" disabled={!hasPath} style={{ flex: 1 }} onPress={() => setPlaying((on) => !on)} />
            ) : null}
            <AppButton title={keeping === 'kept' ? KEPT_LABEL : KEEP_LABEL} busy={keeping === 'saving'} disabled={keeping === 'kept'} style={{ flex: 1 }} onPress={keep} />
          </Stack>
        ) : !job || job.status === 'done' ? (
          <AppButton title={job ? 'Pick another clip' : PICK_LABEL} busy={picking} onPress={() => (job ? stop() : void choose())} />
        ) : job.status === 'reading' ? (
          <AppButton title={STOP_LABEL} variant="surface" onPress={stop} />
        ) : undefined
      }
    >
      <TabPanel refreshing={library.refreshing} onRefresh={on ? refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {gate === 'off' ? (
            <TrialOff />
          ) : !on ? (
            <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
          ) : job?.status === 'reading' ? (
            <Stack gap="lg" align="center" accessible accessibilityLabel={`${READING_TITLE}. ${READING_NOTE}`}>
              <LoadingIndicator size="large" />
              <AppText variant="heading">{READING_TITLE}</AppText>
              <AppText tone="muted" variant="caption" style={{ textAlign: 'center' }}>
                {READING_NOTE}
              </AppText>
            </Stack>
          ) : job?.status === 'failed' ? (
            <Stack gap="lg">
              {job.tooLong ? (
                <AppText tone="danger" accessibilityRole="alert">
                  {job.line}
                </AppText>
              ) : (
                <InlineRetry failure={null}
                  message={job.line ?? READ_FAILED_LINE}
                  onRetry={() => {
                    release();
                    setJob(null);
                    void choose();
                  }}
                  what="reading the clip"
                />
              )}
              <AppButton title="Pick another clip" variant="surface" onPress={stop} />
            </Stack>
          ) : shown ? (
            <>
              <RepCheckResultView
                result={shown.outcome.result}
                clipMs={shown.outcome.clipMs}
                selected={selected}
                playing={pathShown}
                onSelect={setTapped}
              />
              {keeping === 'failed' ? <SaveFailedNote /> : null}
            </>
          ) : job?.status === 'done' && job.outcome ? (
            <Stack gap="md" accessible accessibilityLabel={`0 reps counted. ${job.outcome.bodyFound ? NO_REPS_LINE : NO_BODY_LINE}`}>
              <AppText variant="hero">0 reps counted</AppText>
              <AppText tone="muted">{job.outcome.bodyFound ? NO_REPS_LINE : NO_BODY_LINE}</AppText>
            </Stack>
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
                <InlineRetry failure={[library.error, records.error, tonight.error]} message="Couldn’t load your lifts. Another lift still works." onRetry={refresh} what="loading your lifts" />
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
