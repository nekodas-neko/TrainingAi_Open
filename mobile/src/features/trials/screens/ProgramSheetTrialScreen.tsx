import { useState } from 'react';
import { Share } from 'react-native';
import { todayInTz } from '@trainingai/shared/date-utils';
import { AppButton, AppText, Card, ChipPicker, PageLayout, Skeleton, Stack, StateCard, StatusIndicator, TabPanel } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useAccountContext } from '../../account/AccountProvider';
import { programSpec } from '../../workouts/data/models';
import { useWorkoutContext } from '../../workouts/WorkoutProvider';
import { GroupCard } from '../components/GroupCard';
import { TrialOff } from '../components/TrialOff';
import { SHEET_NOTE, SHEET_NO_SETS, programSheet } from '../data/program-sheet';
import { trialView } from '../data/trial-state';
import { useTrialGate } from '../data/useTrials';
import { useTrialResource } from '../data/useTrialResource';

/**
 * Trial: pick one of your own programs and get a plain-text sheet to copy or share: five counts, then each session
 * with its exercises in order, each one's role and muscles, the weekdays and the time budget. It prints only what the
 * program stores (no sets or reps are stored, so none are shown). Sharing uses the share sheet, as Your month does.
 */
export function ProgramSheetTrialScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { timezone } = useWorkoutContext();
  const today = todayInTz(timezone);
  const userId = useAccountContext().dataReader?.userId ?? null;
  const gate = useTrialGate('program-sheet', today);
  const read = useTrialResource(programSpec, gate);
  const [chosen, setChosen] = useState<string | null>(null);
  // Your own programs: the ones this account holds. A copy that names another account is never listed.
  const programs = (read.data?.programs ?? []).filter((program) => !!program.id && (!program.userId || !userId || program.userId === userId));
  const program = programs.find((item) => item.id === chosen) ?? programs.find((item) => item.isActive) ?? programs[0] ?? null;
  const sheet = program ? programSheet(program) : null;
  const shown = trialView({ gate, hasData: !!read.data, loading: read.loading, empty: !!read.data && programs.length === 0 });
  return (
    <PageLayout
      title="Program sheet"
      subtitle="Trial · your own programs"
      onBack={onBack}
      actions={
        gate === 'on' ? (
          <StatusIndicator label="Program sheet" busy={read.loading} error={read.data ? read.error : null} onRetry={read.refresh} />
        ) : undefined
      }
    >
      <TabPanel refreshing={read.refreshing} onRefresh={gate === 'on' ? read.refresh : undefined}>
        <Stack style={{ paddingHorizontal: theme.spacing.lg }} gap="lg">
          {shown === 'off' ? (
            <TrialOff />
          ) : shown === 'loading' ? (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          ) : shown === 'failed' || !sheet || !program ? (
            shown === 'empty' ? (
              <StateCard title="No programs yet" message="Once you have a program, its sheet shows here." />
            ) : (
              <StateCard
                error
                title="Couldn’t load your programs"
                message="Check your connection and try again."
                action="Retry"
                loading={read.refreshing}
                onAction={read.refresh}
              />
            )
          ) : (
            <>
              <ChipPicker
                label="Program"
                value={program.id ?? null}
                onChange={(value) => setChosen(value)}
                options={programs.map((item, index) => ({
                  label: item.name,
                  value: item.id as string,
                  accessibilityLabel: `Program ${index + 1} of ${programs.length}: ${item.name}`,
                }))}
              />
              <GroupCard
                title={sheet.name}
                count={sheet.schedule}
                lines={sheet.countLines}
                label={`${sheet.name}. ${sheet.countLines.join('. ')}. ${sheet.schedule}`}
              />
              {sheet.sessions.length === 0 ? (
                <StateCard title="No sessions yet" message="This program has no sessions to list." />
              ) : (
                sheet.sessions.map((session) => <GroupCard key={session.key} title={session.title} count={session.when} lines={session.lines} label={session.label} />)
              )}
              <AppText variant="caption" tone="muted">{SHEET_NO_SETS}</AppText>
              <AppButton
                title="Share this program sheet"
                variant="surface"
                onPress={() => void Share.share({ message: sheet.text }).catch(() => undefined)}
              />
              <AppText variant="caption" tone="muted">{SHEET_NOTE}</AppText>
            </>
          )}
        </Stack>
      </TabPanel>
    </PageLayout>
  );
}
