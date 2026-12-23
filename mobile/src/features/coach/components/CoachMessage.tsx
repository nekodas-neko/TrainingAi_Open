import { memo, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import type { UIMessage } from 'ai';
import { AppButton, AppText, Card, Icon, MarkdownText, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  isWidgetToolName,
  WidgetResultSchema,
  type ChangePreviewArgs,
  type WidgetResult,
} from '../data/widgets';
import { historySpec, stripToolCitations } from '../data/models';
import { useCoach } from '../CoachProvider';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { singleFlight, undoFromRow, undoneInHistory } from '../data/appliedUndo';
import { userLabel } from '../data/speaker';
import { CoachWidget, type Destination } from './CoachWidget';
import { ChartPart } from './CoachChartPart';
import { appliedIn } from '../data/changeOutcome';
type Part = {
  type: string;
  text?: string;
  toolCallId?: string;
  state?: string;
  input?: unknown;
  output?: WidgetResult;
  url?: string;
  title?: string;
};
function CoachMessageView({
  message,
  live,
  onResult,
  onOpen,
  onReopen,
  onUndone,
  onReview,
  onNavigate,
}: {
  message: UIMessage;
  live: boolean;
  onResult: (id: string, result: WidgetResult) => void;
  onOpen: (id: string, result: WidgetResult | null) => void;
  onReopen: (id: string) => void;
  onUndone: (id: string) => void;
  onReview: (id: string, args: ChangePreviewArgs) => void;
  onNavigate: (destination: Destination) => void;
}) {
  const parts = message.parts as Part[];
  if (message.role === 'user')
    return (
      <Bubble user>
        {parts
          .filter((p) => p.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('')}
      </Bubble>
    );
  return (
    <Stack>
      {parts.map((p, i) => {
        if (p.type === 'text' && typeof p.text === 'string' && p.text)
          return <Bubble key={i}>{stripToolCitations(p.text)}</Bubble>;
        if (p.type === 'source-url' && p.url) {
          let url: URL;
          try {
            url = new URL(p.url);
            if (url.protocol !== 'https:') return null;
          } catch {
            return null;
          }
          return (
            <AppButton
              key={i}
              title={p.title ?? url.hostname}
              variant="ghost"
              onPress={() => {
                void Linking.openURL(url.href).catch(() => {});
              }}
            />
          );
        }
        if (!p.toolCallId || !p.type.startsWith('tool-') || !isWidgetToolName(p.type.slice(5)))
          return null;
        if (p.type === 'tool-renderChart')
          return (
            <ChartPart
              key={p.toolCallId}
              part={p}
              live={live}
              onResult={(result) => onResult(p.toolCallId!, result)}
              onNavigate={onNavigate}
            />
          );
        if (p.state === 'output-available' && p.output) {
          const parsed = WidgetResultSchema.safeParse(p.output);
          if (!parsed.success)
            return (
              <AppText key={i} tone="muted">
                This saved step could not be shown. Ask Coach for a fresh one.
              </AppText>
            );
          const output = parsed.data;
          if (output.status === 'chose')
            return (
              <View key={i} style={{ alignSelf: 'flex-end', maxWidth: '86%' }}>
                <AppButton
                  title={output.label}
                  icon="undo"
                  variant="surface"
                  onPress={() => onReopen(p.toolCallId!)}
                />
              </View>
            );
          if (output.status === 'applied')
            return (
              <AppliedRow
                key={i}
                summary={output.summary}
                changeId={output.changeId}
                undone={output.undone === true}
                onUndone={() => onUndone(p.toolCallId!)}
              />
            );
          return (
            <AppText key={i} variant="caption" tone="muted">
              {output.status === 'stale'
                ? output.detail
                : output.status === 'shown'
                  ? ''
                  : 'Dismissed.'}
            </AppText>
          );
        }
        if (!['input-available', 'output-available'].includes(p.state ?? '')) return null;
        return (
          <CoachWidget
            key={p.toolCallId}
            appliedBefore={appliedIn(parts)}
            input={p.input}
            onResult={
              live && p.state === 'input-available'
                ? (result) => onResult(p.toolCallId!, result)
                : undefined
            }
            onOpen={(result) => onOpen(p.toolCallId!, result)}
            onReview={(args) => onReview(p.toolCallId!, args)}
            onNavigate={onNavigate}
          />
        );
      })}
    </Stack>
  );
}
/**
 * The green row an applied change leaves behind (#4593). Its Undo is the History screen's own: the same
 * route on the same change record, so there is one way back. A change that cannot be undone any more
 * (training moved on) loses the button and says so; one without a record (confirmed by checking) has none.
 */
function AppliedRow({
  summary,
  changeId,
  undone,
  onUndone,
}: {
  summary: string;
  changeId?: string;
  undone: boolean;
  onUndone: () => void;
}) {
  const coach = useCoach();
  const history = useWorkoutResource(historySpec);
  const [busy, setBusy] = useState(false),
    [gone, setGone] = useState(false),
    [problem, setProblem] = useState<string | null>(null);
  const once = useRef(singleFlight()).current;
  // Undone in History → Changes since the card was drawn: no request, no button (#4593).
  const already = !undone && undoneInHistory(history.data, changeId);
  async function undo() {
    if (!coach || !changeId) return;
    await once(async () => {
      setBusy(true);
      setProblem(null);
      const verdict = await undoFromRow(coach.actions, changeId);
      if (verdict.kind === 'done') onUndone();
      else {
        if (verdict.kind === 'moved') setGone(true);
        setProblem(verdict.text);
      }
      setBusy(false);
    });
  }
  return (
    <Card tone="recovery">
      <Stack direction="row" align="center" gap="xs">
        <Icon name={undone || already ? 'undo' : 'check'} />
        <AppText style={{ flexShrink: 1 }}>{undone ? `${summary} · undone` : summary}</AppText>
      </Stack>
      {already && (
        <AppText variant="caption" tone="muted">
          Already undone
        </AppText>
      )}
      {!undone && !already && !gone && changeId && (
        <AppButton title="Undo" variant="surface" busy={busy} disabled={busy} onPress={() => void undo()} />
      )}
      {problem && (
        <AppText variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {problem}
        </AppText>
      )}
    </Card>
  );
}
/** A bubble is redrawn only when its message, whether it is live, or one of its handlers changed. */
export const CoachMessage = memo(CoachMessageView);
function Bubble({ user = false, children }: { user?: boolean; children: string }) {
  const { theme } = useTheme();
  if (!children.trim()) return null;
  return (
    <View
      accessible={user}
      accessibilityLabel={user ? userLabel(children) : undefined}
      style={{
        alignSelf: user ? 'flex-end' : 'flex-start',
        maxWidth: user ? '86%' : '92%',
        padding: theme.spacing.md,
        borderRadius: theme.radii.card,
        backgroundColor: user ? theme.colors.text : theme.colors.raised,
      }}
    >
      {user ? (
        <AppText selectable style={{ color: theme.colors.background }}>
          {children}
        </AppText>
      ) : (
        <MarkdownText selectable speaker="Coach">
          {children}
        </MarkdownText>
      )}
    </View>
  );
}
