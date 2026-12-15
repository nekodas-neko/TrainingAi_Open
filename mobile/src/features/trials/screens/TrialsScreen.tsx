import { useState } from 'react';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import {
  AppButton,
  AppText,
  Card,
  ChipPicker,
  PageLayout,
  Skeleton,
  Stack,
  StateCard,
  SwitchRow,
  TabPanel,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { TRIALS, TRIALS_INTRO, TRIALS_LOCAL_ONLY, trialById, type TrialId, type TrialScreen } from '../registry';
import { SAVE_FAILED_NOTE, lastOpenedLine, saveFailedHere } from '../data/trial-state';
import { useTrials } from '../data/useTrials';
import { TrialNote } from '../components/TrialNote';
import { TrialSwitchOffConfirm } from '../components/TrialSwitchOffConfirm';
import { SWITCH_OFF_NOTE, switchAction } from '../data/trial-switch';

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
  const toggle = (id: TrialId, on: boolean) => {
    if (switchAction(id, on) === 'confirm') setAskOff(id);
    else change(id, { on });
  };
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
                  <Card key={trial.id}>
                    <AppText variant="heading">{trial.name}</AppText>
                    <AppText tone="muted">{trial.sentence}</AppText>
                    <SwitchRow
                      label={`Try ${trial.name}`}
                      value={record.on}
                      onValueChange={(on) => toggle(trial.id, on)}
                    />
                    <AppText variant="caption" tone="muted">{SWITCH_OFF_NOTE}</AppText>
                    <AppText variant="caption" tone="muted">
                      {lastOpenedLine(record.lastOpened, (date) => formatDateDisplay(date, 'short'))}
                    </AppText>
                    {record.on && (
                      <AppButton
                        title={`Open ${trial.name}`}
                        variant="surface"
                        onPress={() => openTrial(trial.screen)}
                      />
                    )}
                    <ChipPicker
                      label={`Verdict on ${trial.name}`}
                      value={record.verdict}
                      options={[
                        { label: 'Keep', value: 'keep', accessibilityLabel: `Keep ${trial.name}` },
                        { label: 'Drop', value: 'drop', accessibilityLabel: `Drop ${trial.name}` },
                      ]}
                      onChange={(verdict) => change(trial.id, { verdict })}
                      horizontal
                      clearable
                    />
                    <TrialNote
                      name={trial.name}
                      saved={record.note}
                      onSave={(note) => change(trial.id, { note })}
                    />
                    {saveFailedHere(failedId, trial.id) && (
                      <AppText variant="caption" tone="danger" accessibilityRole="alert">
                        {SAVE_FAILED_NOTE}
                      </AppText>
                    )}
                  </Card>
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
