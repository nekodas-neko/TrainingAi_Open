import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { useChat } from '@ai-sdk/react';
import {
  AppButton,
  AppText,
  Card,
  HoldButton,
  Icon,
  IconButton,
  PageLayout,
  Stack,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { useCoach } from '../CoachProvider';
import { EMPTY_STATE_LINE } from '../data/emptyState';
import { replyIsEmpty, COACH_EMPTY_TEXT } from '../data/emptyReply';
import { coachAnnouncement, type CoachSpoken } from '../data/announcements';
import {
  COACH_INTERRUPTED_TEXT,
  COACH_STOPPED_TEXT,
  coachError, stripToolCitations, type CoachScope, type previewSchema } from '../data/models';
import type { ChangePreviewArgs, WidgetResult } from '../data/widgets';
import type { z } from 'zod';
import { CoachMessage } from '../components/CoachMessage';
import { bubbleHandlers } from '../data/bubble-handlers';
import { CoachComposer } from '../components/CoachComposer';
import { CoachWaiting } from '../components/CoachWaiting';
import { waitingLine } from '../data/waiting-line';
import { CoachHistory } from '../components/CoachHistory';
import { ChangeRows, Consequences } from '../components/CoachChanges';
import type { Destination } from '../components/CoachWidget';
import type { CoachConversation } from '../data/CoachConversation';
import {
  canHoldApply,
  offersNoApply,
  cardOutcome,
  recordedAtOnce,
  uncertainResult,
  type CardOutcome,
} from '../data/changeOutcome';
import { failureNotice } from '../../../core/reporting/index.ts';
import {
  CoachAboutLine,
  CoachChips,
  CoachContextGone,
  useCoachAbout,
  useDropGoneContext,
  usePendingChip,
} from '../components/CoachStart';
export function CoachScreen({
  scope,
  onBack,
  onNavigate,
}: {
  scope: CoachScope;
  onBack: () => void;
  onNavigate: (destination: Destination) => void;
}) {
  const coach = useCoach();
  return coach ? (
    <Conversation
      key={scope}
      conversation={coach.conversations[scope]}
      scope={scope}
      onBack={onBack}
      onNavigate={onNavigate}
    />
  ) : (
    <PageLayout title="AI Coach" onBack={onBack}>
      <Card>
        <AppText>Sign in to use AI Coach.</AppText>
      </Card>
    </PageLayout>
  );
}
function Conversation({
  conversation,
  scope,
  onBack,
  onNavigate,
}: {
  conversation: CoachConversation;
  scope: CoachScope;
  onBack: () => void;
  onNavigate: (destination: Destination) => void;
}) {
  const { theme } = useTheme(),
    state = useSyncExternalStore(conversation.subscribe, conversation.getSnapshot);
  const chat = useChat({ chat: conversation.chat, experimental_throttle: 100 });
  const [history, setHistory] = useState(false),
    [review, setReview] = useState<{ id: string; args: ChangePreviewArgs } | null>(null);
  const scroll = useRef<ScrollView>(null),
    nearBottom = useRef(true);
  const busy = chat.status === 'submitted' || chat.status === 'streaming';
  const navigateRef = useRef(onNavigate);
  navigateRef.current = onNavigate;
  const handlers = useMemo(
    () =>
      bubbleHandlers(
        conversation,
        (id, args) => setReview({ id, args }),
        () => navigateRef.current,
      ),
    [conversation],
  );
  useEffect(() => {
    conversation.enter();
    return () => conversation.leave();
  }, [conversation]);
  const lastAssistant = chat.messages.findLastIndex((m) => m.role === 'assistant');
  const empty = replyIsEmpty(chat.messages, busy);
  const errorText = chat.error
    ? coachError(chat.error)
    : state.stopped
      ? state.interrupted
        ? COACH_INTERRUPTED_TEXT
        : COACH_STOPPED_TEXT
      : empty
        ? COACH_EMPTY_TEXT
        : null;
  // Say a finished reply and a new error aloud; the first render stays quiet.
  const spoken = useRef<CoachSpoken | undefined>(undefined);
  const replyText =
    lastAssistant >= 0
      ? stripToolCitations(
          (chat.messages[lastAssistant].parts as { type: string; text?: string }[])
            .filter((p) => p.type === 'text' && typeof p.text === 'string')
            .map((p) => p.text)
            .join(''),
        )
      : null;
  useEffect(() => {
    const now = { busy, error: errorText, reply: replyText };
    const said = coachAnnouncement(spoken.current, now);
    spoken.current = now;
    if (said) AccessibilityInfo.announceForAccessibility(said);
  }, [busy, errorText, replyText]);
  // #3896 steps 6-7: the context line and the buttons, chosen by the server for this context.
  const about = useCoachAbout(scope, state.context);
  const chips = about.data?.chips;
  useDropGoneContext(conversation, about.notFound === true, state.context);
  usePendingChip(
    chips,
    state.pendingChip,
    state.ready && !busy && chat.messages.length === 0,
    conversation.takePendingChip,
    (chip) => {
      void conversation.send(chip.message, chip.intent);
    },
  );
  function leave() {
    conversation.leave();
    onBack();
  }
  if (review)
    return (
      <ReviewChange
        args={review.args}
        onBack={() => setReview(null)}
        onUncertain={(result) => {
          conversation.resolve(review.id, result);
          setReview(null);
        }}
        onApplied={(summary, changeId) => {
          conversation.resolve(review.id, {
            status: 'applied',
            summary,
            ...(changeId && { changeId }),
          });
          setReview(null);
        }}
      />
    );
  return (
    <PageLayout
      title="AI Coach"
      onBack={history ? () => setHistory(false) : leave}
      actions={
        <IconButton
          icon="history"
          label="History"
          disabled={busy}
          onPress={() => setHistory((value) => !value)}
        />
      }
      footer={
        !history ? (
          <CoachComposer
            conversation={conversation}
            initial={state.input}
            revision={state.inputRevision}
            disabled={!state.ready || state.opening}
            busy={busy}
          />
        ) : undefined
      }
    >
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}
        onScroll={(event) => {
          const n = event.nativeEvent;
          nearBottom.current =
            n.contentSize.height - n.layoutMeasurement.height - n.contentOffset.y < 100;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          // An empty chat stays at the top, so the context line and the first buttons show.
          if (!history && nearBottom.current && chat.messages.length > 0)
            scroll.current?.scrollToEnd({ animated: false });
        }}
      >
        {history ? (
          <CoachHistory
            opening={state.opening}
            localThreads={state.localThreads}
            onOpen={(id) => {
              void conversation.open(id).then((opened) => {
                if (opened) {
                  setHistory(false);
                  nearBottom.current = true;
                }
              });
            }}
            onNew={() => {
              void conversation.newConversation().then((started) => {
                if (started) {
                  setHistory(false);
                  nearBottom.current = true;
                }
              });
            }}
          />
        ) : (
          <>
            {state.context && (
              <CoachAboutLine line={about.data?.about?.line} loading={!about.data && !about.error} />
            )}
            {state.contextGone && <CoachContextGone />}
            {chat.messages.length === 0 && (
              <Stack align="center" gap="md" style={{ paddingTop: theme.spacing.xl * 2 }}>
                <Icon name="coach" color={theme.tones.sleep.foreground} />
                <AppText variant="heading" style={{ textAlign: 'center' }}>
                  What do you want{'\n'}to work on?
                </AppText>
                <AppText
                  variant="caption"
                  tone="muted"
                  style={{ textAlign: 'center', maxWidth: 265 }}
                >
                  {EMPTY_STATE_LINE[scope]}
                </AppText>
                <CoachChips
                  chips={chips}
                  expected={state.context?.origin === 'exercise' ? 6 : scope === 'nutrition' ? 1 : 4}
                  disabled={!state.ready}
                  error={about.error}
                  onRetry={about.refresh}
                  onPress={(chip) => {
                    void conversation.send(chip.message, chip.intent);
                  }}
                />
              </Stack>
            )}
            <Stack>
              {chat.messages.map((message, i) => (
                <CoachMessage
                  key={message.id}
                  message={message}
                  live={i === lastAssistant && !busy}
                  {...handlers}
                />
              ))}
            </Stack>
            {busy && <CoachWaiting line={waitingLine(chat.messages)} />}
            {chat.messages.length >= 60 && (
              <Card>
                <AppText>This conversation is full. Start a new one to continue.</AppText>
                <AppButton
                  title="New conversation"
                  onPress={() => conversation.newConversation()}
                />
              </Card>
            )}
            {(chat.error || state.stopped || empty) && (
              <Card tone="heart" accessibilityRole="alert">
                <AppText>{errorText}</AppText>
                <AppButton
                  title="Retry reply"
                  disabled={busy}
                  onPress={() => {
                    void conversation.retry();
                  }}
                />
              </Card>
            )}
          </>
        )}
        {history && state.openError && <AppText tone="danger">{state.openError}</AppText>}
        {state.localError && (
          <Card tone="heart">
            <AppText>{state.localError}</AppText>
            <AppButton
              title={state.ready ? 'Retry saving on phone' : 'Retry loading conversation'}
              onPress={() => {
                if (state.ready) conversation.checkpoint();
                else void conversation.initialize();
              }}
            />
          </Card>
        )}
        {state.historyError && (
          <Card>
            <AppText>{state.historyError} Your conversation stays on this phone.</AppText>
            <AppButton
              title="Retry saving history"
              variant="ghost"
              disabled={busy || state.opening}
              onPress={() => {
                void conversation.saveHistory(true);
              }}
            />
          </Card>
        )}
      </ScrollView>
    </PageLayout>
  );
}
function ReviewChange({
  args,
  onBack,
  onApplied,
  onUncertain,
}: {
  args: ChangePreviewArgs;
  onBack: () => void;
  onApplied: (summary: string, changeId: string | null) => void;
  /** Leaving with a change that may be, or partly is, written: told to the Coach as it is (#4404). */
  onUncertain: (result: WidgetResult) => void;
}) {
  const coach = useCoach(),
    [preview, setPreview] = useState<z.infer<typeof previewSchema> | null>(null),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0),
    [outcome, setOutcome] = useState<CardOutcome>(null);
  const guard = useRef(false),
    settled = useRef(false);
  settled.current = outcome !== null;
  const unsure = outcome === 'unknown';
  // Leaving a card whose outcome is not settled never says "cancelled".
  function close() {
    const result = uncertainResult(outcome, error);
    if (result) onUncertain(result);
    else onBack();
  }
  useEffect(() => {
    let current = true;
    void coach?.actions
      .preview(args.patch)
      .then((p) => {
        if (current) {
          setPreview(p);
          // A verdict stays until the next tap.
          if (!settled.current) setError(null);
        }
      })
      .catch((failure) => {
        if (current) setError(failureNotice(
          'Could not check the consequences. Retry before confirming.',
          failure,
        ));
      });
    return () => {
      current = false;
    };
  }, [coach, args.patch, retry]);
  async function apply() {
    if (guard.current || !coach || !canHoldApply(preview, outcome)) return;
    guard.current = true;
    setBusy(true);
    try {
      const ids = args.patch.changes.map((c) => c.id);
      const result = unsure
        ? await coach.actions.check(args.patch, ids)
        : await coach.actions.apply(args.patch, ids);
      if (result) onApplied(result.summary, result.changeId);
    } catch (cause) {
      const next = cardOutcome(cause);
      const verdict = coachError(cause, 'apply this change');
      setOutcome(next);
      setError(verdict);
      if (recordedAtOnce(next)) {
        const recorded = uncertainResult(next, verdict);
        if (recorded) onUncertain(recorded);
      }
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  return (
    <PageLayout
      title="Review change"
      subtitle="This affects your whole block"
      onBack={!busy ? close : undefined}
      scroll
      footer={
        offersNoApply(preview) ? (
          // #5149: the reason is above; the screen only closes.
          <AppButton title="OK" variant="surface" disabled={busy} onPress={close} />
        ) : (
          <Stack>
            <Stack direction="row">
              <AppButton
                title="Cancel"
                variant="surface"
                disabled={busy}
                style={{ flex: 1 }}
                onPress={close}
              />
              <View style={{ flex: 1.6 }}>
                <HoldButton
                  title={busy ? (unsure ? 'Checking…' : 'Applying…') : unsure ? 'Hold to check again' : 'Hold to apply'}
                  disabled={busy || !canHoldApply(preview, outcome)}
                  onConfirm={() => {
                    void apply();
                  }}
                />
              </View>
            </Stack>
            <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
              Undoable until your next workout
            </AppText>
          </Stack>
        )
      }
    >
      <Stack>
        <AppText variant="heading">{args.title}</AppText>
        <Card>
          <ChangeRows patch={args.patch} />
        </Card>
        <AppText variant="label">What this does</AppText>
        <Consequences data={preview} />
        {error && <AppText tone="danger">{error}</AppText>}
        {!preview && (
          <AppButton
            title={error ? 'Retry preview' : 'Checking consequences…'}
            disabled={!error}
            variant="ghost"
            onPress={() => setRetry((n) => n + 1)}
          />
        )}
      </Stack>
    </PageLayout>
  );
}
