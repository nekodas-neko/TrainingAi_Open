import { useCallback, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, View } from 'react-native';
import { AppButton, AppText, Card, ChipPicker, DisclosureIcon, ListRow, PageLayout, Skeleton, Stack, StateCard, TextField } from '../../../shared/ui';
import { OnAccentContext } from '../../../shared/ui/accent-context';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { TRIALS, TRIALS_INTRO, trialById, type MovedTrial, type TrialId, type TrialScreen } from '../registry';
import { movedNotes, saveFailedHere, type Verdict } from '../data/trial-state';
import { useTrials } from '../data/useTrials';
import { useTrialsHub } from '../data/useTrialsHub';
import { isNewTrial } from '../data/hub-memory';
import { countOn, groupLine, groupSpoken, hubItems, hubSubtitle, onLine, type HubItem } from '../data/hub-list';
import { useListScroller } from '../components/useListScroller';
import { MovedNotes } from '../components/MovedNotes';
import { StartAgain } from '../components/StartAgain';
import { TrialCard } from '../components/TrialCard';
import { TrialShortRow } from '../components/TrialShortRow';
import { SignInCard } from '../../account/components/SignIn';

/**
 * More → Trials: the groups, closed until opened; an open one lists its Trials as short rows, and a row opens
 * into the Trial's card with Keep / Drop and a note (#4925).
 */
export function TrialsScreen({
  onBack,
  openTrial,
  openMoved,
  openAccount,
}: {
  onBack: () => void;
  openTrial: (screen: TrialScreen) => void;
  /** Opens the place a moved Trial went to. */
  openMoved: (place: MovedTrial['place']) => void;
  openAccount: () => void;
}) {
  const { theme } = useTheme();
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
  const { hub, toggleGroup, markSeen } = useTrialsHub();
  const isNew = useCallback((id: TrialId) => !!state && !!hub && isNewTrial(hub, id, state[id].lastOpened), [state, hub]);
  const fresh = useMemo(() => TRIALS.filter((trial) => isNew(trial.id)).length, [isNew]);
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<'all' | 'on'>('all');
  // The one Trial whose full card is showing.
  const [expanded, setExpanded] = useState<TrialId | null>(null);
  // The row that was pressed goes away, so TalkBack is moved to the card that took its place. Once: a card
  // the list draws again after scrolling must not take focus back.
  const focusCard = useRef(false);
  const cardHeader = useCallback((node: View | null) => {
    if (!node || !focusCard.current) return;
    focusCard.current = false;
    // The web preview has no such call.
    AccessibilityInfo.sendAccessibilityEvent?.(node, 'focus');
  }, []);
  const expand = useCallback(
    (id: TrialId) => {
      focusCard.current = true;
      markSeen(id);
      setExpanded(id);
    },
    [markSeen],
  );
  const ready = signedIn && !!state && !!hub;
  const items = useMemo(
    () => (signedIn && state && hub ? hubItems({ state, open: hub.open, query, onOnly: show === 'on', isNew }) : []),
    [signedIn, state, hub, query, show, isNew],
  );
  const renderItem = useCallback(
    ({ item, index }: { item: HubItem; index: number }) => {
      // The rows are one framed list: each draws its own sides, the ends close it.
      const last = index === items.length - 1;
      const frame = {
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderTopWidth: 1,
        borderBottomWidth: last ? 1 : 0,
        borderTopLeftRadius: index === 0 ? theme.radii.card : 0,
        borderTopRightRadius: index === 0 ? theme.radii.card : 0,
        borderBottomLeftRadius: last ? theme.radii.card : 0,
        borderBottomRightRadius: last ? theme.radii.card : 0,
        overflow: 'hidden' as const,
      };
      if (item.kind === 'group') {
        // An open group's row is tinted; while searching nothing opens, so none is.
        const tinted = item.toggles && item.open;
        const spoken = groupSpoken(item.name, item.total, item.on, item.fresh);
        const row = (
          <ListRow
            divider={false}
            title={item.name}
            subtitle={groupLine(item.total, item.fresh)}
            accessibilityLabel={spoken}
            expanded={item.toggles ? item.open : undefined}
            trailing={
              <Stack direction="row" align="center" gap="md">
                <OnPill on={item.on} />
                {item.toggles && <DisclosureIcon expanded={item.open} />}
              </Stack>
            }
            onPress={item.toggles ? () => toggleGroup(item.group) : undefined}
          />
        );
        return (
          <View style={tinted ? { ...frame, backgroundColor: theme.colors.brandSurface } : frame}>
            <OnAccentContext.Provider value={tinted}>
              {/* While searching there is nothing to open or close: a heading, still read in one stop. */}
              {item.toggles ? row : (
                <View accessible accessibilityRole="header" accessibilityLabel={spoken}>
                  {row}
                </View>
              )}
            </OnAccentContext.Provider>
          </View>
        );
      }
      if (item.kind === 'moved') {
        const { name, went, place } = item.moved;
        return (
          <View style={frame}>
            <View style={{ paddingHorizontal: theme.spacing.md }}>
              <ListRow divider={false} title={name} subtitle={`Moved to ${went}`} accessibilityLabel={`${name}. Moved to ${went}`} onPress={() => openMoved(place)} />
            </View>
          </View>
        );
      }
      const { trial } = item;
      const record = state?.[trial.id];
      if (!record) return null;
      const props = {
        id: trial.id,
        name: trial.name,
        sentence: trial.sentence,
        on: record.on,
        failed: saveFailedHere(failedId, trial.id),
        onToggle: toggle,
        onOpen: open,
      };
      return (
        <View style={frame}>
          {expanded === trial.id ? (
            <View style={{ padding: theme.spacing.sm, gap: theme.spacing.sm }}>
              <TrialCard
                {...props}
                lastOpened={record.lastOpened}
                verdict={record.verdict}
                note={record.note}
                earlier={record.earlier}
                onVerdict={setVerdict}
                onNote={setNote}
                headerRef={cardHeader}
              />
              <AppButton
                title="Show less"
                accessibilityLabel={`Show less of ${trial.name}`}
                accessibilityState={{ expanded: true }}
                variant="surface"
                onPress={() => setExpanded(null)}
              />
            </View>
          ) : (
            <TrialShortRow {...props} isNew={isNew(trial.id)} onExpand={expand} />
          )}
        </View>
      );
    },
    [items.length, theme, state, failedId, expanded, toggle, open, setVerdict, setNote, toggleGroup, isNew, expand, cardHeader, openMoved],
  );
  const onCount = state ? countOn(state) : 0;
  return (
    <PageLayout title="Trials" subtitle={hubSubtitle(signedIn ? state : null, fresh)} onBack={onBack}>
      {/* A list: an open group, or a search, can be long. A closed group has no rows at all. */}
      <FlatList
        ref={listRef as never}
        style={{ flex: 1 }}
        data={items}
        extraData={renderItem}
        keyExtractor={keyOf}
        renderItem={renderItem as never}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={7}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ListHeaderComponentStyle={{ marginBottom: theme.spacing.lg }}
        contentContainerStyle={{
          paddingHorizontal: theme.spacing.lg,
          paddingVertical: theme.spacing.md,
          paddingBottom: theme.spacing.xl,
        }}
        ListHeaderComponent={
          <Stack gap="lg">
            {ready ? (
              <>
                <TextField
                  label="Search Trials"
                  placeholder="Search Trials"
                  hideLabel
                  leadingIcon="search"
                  value={query}
                  onChangeText={setQuery}
                  autoCorrect={false}
                  returnKeyType="search"
                />
                <ChipPicker
                  label="Show"
                  showLabel={false}
                  horizontal
                  value={show}
                  options={[
                    { label: `All ${TRIALS.length}`, value: 'all' },
                    { label: `On ${onCount}`, value: 'on' },
                  ]}
                  onChange={(next) => setShow(next ?? 'all')}
                />
              </>
            ) : null}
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
        ListFooterComponentStyle={{ marginTop: theme.spacing.lg }}
        ListFooterComponent={
          <Stack gap="lg">
            {signedIn && state ? <MovedNotes notes={movedNotes(state)} /> : null}
            <AppText variant="caption" tone="muted">{TRIALS_INTRO}</AppText>
          </Stack>
        }
        ListEmptyComponent={
          ready ? (
            <AppText tone="muted" accessibilityLiveRegion="polite">
              {show === 'on' && !query.trim() ? 'No Trials are switched on.' : 'No Trials match.'}
            </AppText>
          ) : !signedIn ? (
            <SignInCard
              otherwise={
                <StateCard
                  title="Connect your account"
                  message="Sign in to try features. Your choices are kept on this phone for your account."
                  action="Sign in"
                  onAction={openAccount}
                />
              }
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

/** How many of a group's Trials are on: filled once any is. The row speaks the count itself. */
function OnPill({ on }: { on: number }) {
  const { theme } = useTheme();
  return (
    <View
      style={{
        borderRadius: theme.radii.pill,
        backgroundColor: on ? theme.colors.brandSurface : 'transparent',
        paddingHorizontal: theme.spacing.sm,
        paddingVertical: theme.spacing.xs,
      }}
    >
      <AppText variant="caption" tone={on ? 'text' : 'muted'}>
        {onLine(on)}
      </AppText>
    </View>
  );
}

const keyOf = (item: { key: string }) => item.key;
