import { useCallback, useRef, useState } from 'react';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { TRIALS, TRIALS_INTRO, TRIALS_LOCAL_ONLY, trialById, type TrialId, type TrialScreen } from '../registry';
import { saveFailedHere, type Verdict } from '../data/trial-state';
import { useTrials } from '../data/useTrials';
import { TrialCard } from '../components/TrialCard';
import { TrialSwitchOffConfirm } from '../components/TrialSwitchOffConfirm';
import { switchAction } from '../data/trial-switch';

/** More → Trials: each trial with its switch, when it was last opened, Keep / Drop and a note. */
export function TrialsScreen({
  onBack,
  openTrial,
  openAccount,
}: {
  onBack: () => void;
  openTrial: (screen: TrialScreen) => void;
  openAccount: () => void;
}) {
  const { theme } = useTheme();
  const { state, signedIn, failedId, change } = useTrials();
  // A switch-off that would delete typed data waits here for the sheet's answer.
  const [askOff, setAskOff] = useState<TrialId | null>(null);
  const toggle = useCallback(
    (id: TrialId, on: boolean) => {
      if (switchAction(id, on) === 'confirm') setAskOff(id);
      else change(id, { on });
    },
    [change],
  );
  // The caller's `openTrial` may be a new function each render; the card gets one that never changes.
  const latestOpen = useRef(openTrial);
  latestOpen.current = openTrial;
  const open = useCallback((id: TrialId) => {
    const trial = trialById(id);
    if (trial) latestOpen.current(trial.screen);
  }, []);
  const setVerdict = useCallback((id: TrialId, verdict: Verdict | null) => change(id, { verdict }), [change]);
  const setNote = useCallback((id: TrialId, note: string) => change(id, { note }), [change]);
  return (
    <PageLayout title="Trials" subtitle="Features to try" onBack={onBack}>
      <TabPanel>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          <AppText tone="muted">{TRIALS_INTRO}</AppText>
          <AppText variant="caption" tone="muted">{TRIALS_LOCAL_ONLY}</AppText>
          {!signedIn ? (
            <StateCard
              title="Connect your account"
              message="Sign in to try features. Your choices are kept on this phone for your account."
              action="Sign in"
              onAction={openAccount}
            />
          ) : !state ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : (
            <>
              {TRIALS.map((trial) => {
                const record = state[trial.id];
                return (
                  <TrialCard
                    key={trial.id}
                    id={trial.id}
                    name={trial.name}
                    sentence={trial.sentence}
                    on={record.on}
                    lastOpened={record.lastOpened}
                    verdict={record.verdict}
                    note={record.note}
                    failed={saveFailedHere(failedId, trial.id)}
                    onToggle={toggle}
                    onOpen={open}
                    onVerdict={setVerdict}
                    onNote={setNote}
                  />
                );
              })}
            </>
          )}
        </Stack>
      </TabPanel>
      <TrialSwitchOffConfirm
        name={askOff ? (trialById(askOff)?.name ?? null) : null}
        onCancel={() => setAskOff(null)}
        onConfirm={() => {
          if (askOff) change(askOff, { on: false });
          setAskOff(null);
        }}
      />
    </PageLayout>
  );
}
