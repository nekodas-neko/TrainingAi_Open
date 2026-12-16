import { useCallback, useMemo, useRef } from 'react';
import { FlatList, View } from 'react-native';
import { AppText, Card, PageLayout, Skeleton, Stack, StateCard } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { TRIALS, TRIALS_GLOSS, TRIALS_INTRO, TRIALS_LOCAL_ONLY, trialById, type TrialId, type TrialScreen } from '../registry';
import { saveFailedHere, type Verdict } from '../data/trial-state';
import { useTrials } from '../data/useTrials';
import { useListScroller } from '../components/useListScroller';
import { StartAgain } from '../components/StartAgain';
import { TrialCard } from '../components/TrialCard';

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
  // One gap between cards: the separator only. A `gap` on the list's container would also open around
  // its off-screen spacer views, so the cards would sit twice as far apart and the scroll height would shift.
  const Separator = useMemo(() => {
    const height = theme.spacing.lg;
    return function TrialSeparator() {
      return <View style={{ height }} />;
    };
  }, [theme.spacing.lg]);
  const { state, signedIn, failedId, readFailed, retry, startAgain, change } = useTrials();
  // Switching off never deletes what the person typed (#4788, #4824): it changes at once.
  const toggle = useCallback((id: TrialId, on: boolean) => change(id, { on }), [change]);
  // The caller's `openTrial` may be a new function each render; the card gets one that never changes.
  const latestOpen = useRef(openTrial);
  latestOpen.current = openTrial;
  const open = useCallback((id: TrialId) => {
    const trial = trialById(id);
    if (trial) latestOpen.current(trial.screen);
  }, []);
  const setVerdict = useCallback((id: TrialId, verdict: Verdict | null) => change(id, { verdict }), [change]);
  const setNote = useCallback((id: TrialId, note: string) => change(id, { note }), [change]);
  const listRef = useRef<FlatList<never>>(null);
  useListScroller(listRef);
  const ready = signedIn && !!state;
  const renderCard = useCallback(
    ({ item }: { item: (typeof TRIALS)[number] }) => {
      const record = state?.[item.id];
      if (!record) return null;
      return (
        <TrialCard
          id={item.id}
          name={item.name}
          sentence={item.sentence}
          on={record.on}
          lastOpened={record.lastOpened}
          verdict={record.verdict}
          note={record.note}
          failed={saveFailedHere(failedId, item.id)}
          onToggle={toggle}
          onOpen={open}
          onVerdict={setVerdict}
          onNote={setNote}
        />
      );
    },
    [state, failedId, toggle, open, setVerdict, setNote],
  );
  return (
    <PageLayout title="Trials" subtitle="Features to try" onBack={onBack}>
      {/* A list, so 35 cards with their chips and note fields are not all mounted at once. */}
      <FlatList
        ref={listRef as never}
        style={{ flex: 1 }}
        data={ready ? TRIALS : []}
        extraData={state}
        keyExtractor={keyOf}
        renderItem={renderCard as never}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ItemSeparatorComponent={Separator}
        ListHeaderComponentStyle={{ marginBottom: theme.spacing.lg }}
        contentContainerStyle={{
          paddingHorizontal: theme.spacing.lg,
          paddingVertical: theme.spacing.md,
          paddingBottom: theme.spacing.xl,
        }}
        ListHeaderComponent={
          <Stack gap="lg">
            <AppText tone="muted">{TRIALS_INTRO}</AppText>
            <AppText variant="caption" tone="muted">{TRIALS_LOCAL_ONLY}</AppText>
            <AppText variant="caption" tone="muted">{TRIALS_GLOSS}</AppText>
            {readFailed && state ? (
              <StateCard
                error
                title="Couldn’t read your Trial switches"
                message="These are the switches as last read. Nothing saved on this phone was changed."
                action="Retry"
                onAction={retry}
              />
            ) : null}
          </Stack>
        }
        ListEmptyComponent={
          !signedIn ? (
            <StateCard
              title="Connect your account"
              message="Sign in to try features. Your choices are kept on this phone for your account."
              action="Sign in"
              onAction={openAccount}
            />
          ) : readFailed ? (
            <Stack gap="md">
              <StateCard
                error
                title="Couldn’t read your Trial switches"
                message="Nothing saved on this phone was changed. Try reading it again."
                action="Retry"
                onAction={retry}
              />
              {startAgain ? <StartAgain onConfirm={startAgain} what="your Trial switches" /> : null}
            </Stack>
          ) : (
            <Card>
              <Skeleton style={{ height: theme.sizes.weekVolumeChart }} />
            </Card>
          )
        }
      />
    </PageLayout>
  );
}

const keyOf = (item: { id: string }) => item.id;
