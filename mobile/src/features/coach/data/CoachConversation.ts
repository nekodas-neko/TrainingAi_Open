import { Chat } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { autoSendDue, soleToolOfLastStep } from './auto-send.ts';
import { z } from 'zod';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import {
  coachError,
  archiveSchema,
  conversationSchema,
  emptyConversation,
  historySpec,
  inputSchema,
  type CoachScope,
  type LocalThread,
} from './models.ts';
import { WidgetResultSchema, type WidgetResult } from './widgets.ts';
import { appliedLine, undoneLine } from './changeOutcome.ts';
import { CoachTransport } from './CoachTransport.ts';
import { RENDERED_PATCH_DOMAINS } from './patch.ts';
import { failureNotice } from '../../../core/reporting/index.ts';
import { ApiError } from '../../account/api/client.ts';
import {
  buildDelta,
  messageFingerprint,
  THREAD_FULL,
  THREAD_MISMATCH,
  type ServerCopy,
} from '@trainingai/shared/coach/delta';
import { accountWipeCount } from '../../../core/account-caches.ts';
import type { CoachContext } from '@trainingai/shared/coach/context';
import { INTENT_NEEDS, type CoachIntent } from '@trainingai/shared/coach/chips';

/** How an entry point opens the Coach (#3896 steps 6-7): about one lift, session or workout, and
 *  optionally straight into one of its buttons (the action menu's shortcuts). */
export type CoachOpenRequest = { context?: CoachContext; chip?: string };

type State = {
  ready: boolean;
  /**
   * The unsent text. Typing updates it in place, without telling subscribers (the box being typed in
   * holds its own copy), so a keystroke redraws nothing but that box. Anything else that sets it
   * goes through `update` and bumps `inputRevision`, which tells the box to take this value.
   */
  input: string;
  inputRevision: number;
  threadId: string | null;
  localError: string | null;
  historyError: string | null;
  openError: string | null;
  opening: boolean;
  localThreads: LocalThread[];
  stopped: boolean;
  /** Why the reply stopped, when it was the person leaving Coach or the app rather than pressing Stop. */
  interrupted: 'left' | null;
  /** What this conversation was opened about; sent with every request, persisted with it. */
  context: CoachContext | null;
  /** A button an entry point asked to tap once the Coach's buttons have loaded. */
  pendingChip: string | null;
  /**
   * The button that started the exchange under way (#3896 review). Sent with every request of that
   * exchange — the button's own turn and each tool-result turn after it (`addToolResult`,
   * `sendAutomaticallyWhen`), which the SDK sends with no body of their own — until the user types a
   * message or taps another button. The server checks it on each request as on the first.
   */
  intent: CoachIntent | null;
  /** The lift this conversation was opened about no longer reads (a 404 from about): it was dropped. */
  contextGone: boolean;
};
const isAnswered = (part: UIMessage['parts'][number]) =>
  'state' in part && (part.state === 'output-available' || part.state === 'output-error');
/**
 * The last assistant message cut back to its last answered tool step: the part itself and everything
 * before it, as long as no tool call before it is still open. Null when it has no answered tool step.
 */
export function answeredPrefix(message: UIMessage | undefined): UIMessage | null {
  if (message?.role !== 'assistant') return null;
  let end = -1;
  for (let i = 0; i < message.parts.length; i++) {
    const part = message.parts[i];
    if (!part.type.startsWith('tool-')) continue;
    if (!isAnswered(part)) break;
    end = i;
  }
  return end < 0 ? null : { ...message, parts: message.parts.slice(0, end + 1) };
}
/**
 * `change` applied to every part; a message none of it touched stays the very same object, so the
 * bubble drawing it is not redrawn for a change to another message.
 */
export function changeParts(
  messages: UIMessage[],
  change: (part: UIMessage['parts'][number]) => UIMessage['parts'][number],
): UIMessage[] {
  return messages.map((message) => {
    const parts = message.parts.map(change);
    return parts.some((part, i) => part !== message.parts[i]) ? { ...message, parts } : message;
  }) as UIMessage[];
}
/**
 * A refusal of a delta (#4408): the server's copy is not the one it was cut against (409), or the server
 * is an older one that does not know the field (a 400 in its own shape). Either way the full history is
 * what to send.
 */
function deltaRefused(error: unknown) {
  return (
    error instanceof ApiError &&
    ((error.status === 409 && error.serverMessage === THREAD_MISMATCH) ||
      (error.status === 400 && error.validation))
  );
}
/** The longest a turn waits for a save in flight before it is built (#4408). */
const SAVE_WAIT_MS = 2000;
export class CoachConversation {
  readonly chat: Chat<UIMessage>;
  private current: State = {
    ready: false,
    input: '',
    inputRevision: 0,
    threadId: null,
    localError: null,
    historyError: null,
    openError: null,
    opening: false,
    localThreads: [],
    stopped: false,
    interrupted: null,
    context: null,
    pendingChip: null,
    intent: null,
    contextGone: false,
  };
  private listeners = new Set<() => void>();
  private localWrites: Promise<unknown> = Promise.resolve();
  private historyWrites: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private disposed = false;
  private key: string;
  private inputKey: string;
  private inputAt = 0;
  private saved = '';
  private inputTimer: ReturnType<typeof setTimeout> | null = null;
  /** The wipe count at the last keystroke: moved since means the account it was typed in is gone. */
  private typedAt = 0;
  private requestCleanup: (() => void) | null = null;
  private continued = new Set<string>();
  /** Tool calls the phone answered itself; only these may make it send again on its own. */
  private answeredHere = new Set<string>();
  private localId: string;
  private visible = true;
  private inBackground = false;
  /**
   * What the phone knows the server holds of this thread (#4408): its revision and a fingerprint of
   * every message, as of the last save, open or restart that proved it. Null when unknown, and then
   * every turn and save sends the full history, as before. A server that sends no revision (an older
   * one) leaves it null for good, which is how the phone learns which server it is talking to.
   */
  private server: ServerCopy | null = null;
  /** History saves under way: a turn sent meanwhile is cut against a copy about to change, so it goes in full. */
  private saving = 0;
  constructor(
    readonly resources: WorkoutResources,
    scope: CoachScope,
    private uuid: () => string,
  ) {
    this.key = `coach-conversation.v1:${scope}`;
    this.inputKey = `${this.key}:input`;
    this.localId = uuid();
    this.chat = new Chat({
      generateId: uuid,
      transport: new CoachTransport({
        api: '/api/coach',
        // #3896 step 5: the gated patch domains this build renders, so the server offers them.
        // #3896 steps 6-7: and the context it was opened about, read at send time.
        body: () => ({
          scope,
          patchDomains: RENDERED_PATCH_DOMAINS,
          ...(this.current.context && { context: this.current.context }),
          ...(this.current.intent && { intent: this.current.intent }),
        }),
        fetch: async (_url, init) => {
          if (this.disposed || !resources.connection.coachStream)
            throw new Error('Coach is unavailable.');
          const body = JSON.parse(String(init?.body));
          if (body.messages.length > 60)
            throw new Error('Start a new conversation to continue.');
          const controller = new AbortController();
          const cancel = () => controller.abort();
          if (init?.signal?.aborted) cancel();
          init?.signal?.addEventListener('abort', cancel, { once: true });
          const timer = setTimeout(cancel, 120000);
          const cleanup = () => {
            clearTimeout(timer);
            init?.signal?.removeEventListener('abort', cancel);
            if (this.requestCleanup === cleanup) this.requestCleanup = null;
          };
          this.requestCleanup = cleanup;
          try {
            await this.settleSaves();
            const held = this.deltaBase();
            if (held) {
              const { messages, ...rest } = body;
              try {
                return await resources.connection.coachStream(
                  { ...rest, turn: buildDelta(messages, held) },
                  controller.signal,
                );
              } catch (error) {
                if (!deltaRefused(error)) throw error;
                // The server's copy is not what the phone thought: ask once more with everything.
                this.server = null;
              }
            }
            return await resources.connection.coachStream(body, controller.signal);
          } catch (error) {
            cleanup();
            throw error;
          }
        },
      }),
      sendAutomaticallyWhen: (state) => {
        if (!this.visible || this.inBackground || this.disposed) return false;
        if (!autoSendDue(state.messages, this.answeredHere) || state.messages.length >= 60)
          return false;
        const signature = JSON.stringify(
          state.messages.at(-1)?.parts.filter((part) => part.type.startsWith('tool-')),
        );
        if (this.continued.has(signature)) return false;
        this.continued.add(signature);
        return true;
      },
      onFinish: ({ isError, isAbort }) => {
        this.update({ stopped: isAbort || isError });
        this.requestCleanup?.();
        this.checkpoint();
        if (!isError && !isAbort) void this.saveHistory();
      },
      onError: () => {
        this.requestCleanup?.();
        this.update({ stopped: true });
        this.checkpoint();
      },
    });
  }
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  /** A time that never repeats or goes back, to tell which of two saved copies of the text is newer. */
  private stamp() {
    this.inputAt = Math.max(Date.now(), this.inputAt + 1);
  }
  private update(change: Partial<State>) {
    if (!this.disposed) {
      if ('input' in change) this.stamp();
      this.current = {
        ...this.current,
        ...change,
        ...('input' in change && { inputRevision: this.current.inputRevision + 1 }),
      };
      this.listeners.forEach((listener) => listener());
    }
  }
  private initializing: Promise<void> | null = null;
  /** One read at a time: the provider and `prepare` may both ask, and a second read finishing late
   *  must not put back a context `prepare` has just replaced. */
  initialize() {
    this.initializing ??= this.load().finally(() => {
      this.initializing = null;
    });
    return this.initializing;
  }
  private async load() {
    try {
      const [saved, archived, typed] = await Promise.all([
        this.resources.draft(this.key, conversationSchema),
        this.resources.draft(`${this.key}:archive`, archiveSchema),
        // A bad copy of the text alone must not cost the conversation.
        this.resources.draft(this.inputKey, inputSchema).catch(() => null),
      ]);
      if (this.disposed) return;
      const newer = !!typed && typed.at > (saved?.inputAt ?? 0);
      const input = newer ? typed.value : (saved?.input ?? '');
      this.inputAt = Math.max(this.inputAt, saved?.inputAt ?? 0, typed?.at ?? 0);
      this.chat.messages = saved?.messages ?? [];
      this.localId = saved?.localId ?? this.localId;
      this.update({ localThreads: archived ?? [], stopped: saved?.stopped ?? false });
      this.update({
        ready: true,
        input,
        threadId: saved?.threadId ?? null,
        context: saved?.context ?? this.current.context,
        intent: usableIntent(saved?.intent, saved?.context ?? this.current.context),
      });
      // Messages the server never received stay unsaved across a restart, so opening another
      // conversation keeps them (#4405).
      const synced = saved?.synced ?? !!saved?.threadId;
      this.saved = synced ? JSON.stringify(this.chat.messages) : '';
      // The saved frame names the revision the server last gave out. When every message here was
      // saved, that is a copy a delta can be cut against.
      this.server =
        synced && saved?.threadId && saved.revision
          ? this.serverCopy(saved.threadId, saved.revision, this.chat.messages)
          : null;
    } catch (failure) {
      this.update({
        localError: failureNotice(
          'Could not read your conversation. Reopen Coach to retry.',
          failure,
        ),
      });
    }
  }
  /** A keystroke: remembered at once, saved after a pause, and not announced to subscribers. */
  input(value: string) {
    if (this.disposed) return;
    this.current.input = value;
    this.typedAt = accountWipeCount();
    this.stamp();
    if (this.inputTimer) clearTimeout(this.inputTimer);
    this.inputTimer = setTimeout(() => {
      this.inputTimer = null;
      void this.checkpointInput();
    }, 350);
  }
  /** A typing pause: only the unsent text is written, under its own key. */
  checkpointInput() {
    if (!this.current.ready || this.disposed || accountWipeCount() !== this.typedAt) return;
    const epoch = this.epoch,
      value = { value: this.current.input, at: this.inputAt };
    return this.write(epoch, this.inputKey, value);
  }
  private write(epoch: number, key: string, frame: unknown) {
    this.localWrites = this.localWrites
      .catch(() => {})
      .then(async () => {
        if (this.disposed || epoch !== this.epoch) return;
        try {
          await this.resources.saveDraft(key, frame);
          this.update({ localError: null });
        } catch (failure) {
          this.update({
            localError:
              failureNotice(
                'Could not save this conversation on the phone. Keep Coach open and retry.',
                failure,
              ),
          });
        }
      });
    return this.localWrites;
  }
  checkpoint() {
    if (!this.current.ready || this.disposed) return;
    const epoch = this.epoch;
    const frame = {
      ...emptyConversation,
      localId: this.localId,
      stopped: this.current.stopped || this.busy,
      input: this.current.input,
      inputAt: this.inputAt,
      threadId: this.current.threadId,
      messages: this.chat.messages,
      context: this.current.context,
      intent: this.current.intent,
      synced: this.messagesSaved(),
      ...(this.server && { revision: this.server.revision }),
    };
    return this.write(epoch, this.key, frame);
  }
  /** What each card with an open outcome would have the Coach told if a message came next (#4404). */
  private openCards = new Map<string, WidgetResult>();
  noteOpen(toolCallId: string, result: WidgetResult | null) {
    if (result) this.openCards.set(toolCallId, result);
    else this.openCards.delete(toolCallId);
  }
  /**
   * A typed message overtakes every unanswered card, and the server would record each as cancelled.
   * A card whose Apply may have written says so instead (#4404). Nothing is sent from here.
   */
  private recordOpen() {
    if (!this.openCards.size) return;
    const open = this.openCards;
    this.openCards = new Map();
    this.chat.messages = changeParts(this.chat.messages, (part) =>
      'toolCallId' in part &&
      open.has(part.toolCallId) &&
      'state' in part &&
      part.state === 'input-available'
        ? ({ ...part, state: 'output-available', output: open.get(part.toolCallId) } as unknown as typeof part)
        : part,
    );
  }
  async send(text = this.current.input, intent?: CoachIntent | null) {
    if (
      !this.current.ready ||
      this.busy ||
      this.disposed ||
      !this.visible ||
      this.inBackground ||
      this.current.opening ||
      !text.trim()
    )
      return;
    if (this.chat.messages.length >= 60) return;
    this.recordOpen();
    // A button sets its intent for the exchange it starts; a typed message clears it. The transport's
    // `body` reads it at send time, so the tool-result turns that follow carry it too.
    this.update({ input: '', stopped: false, interrupted: null, intent: intent ?? null });
    const result = this.chat.sendMessage({ text: text.trim() });
    this.checkpoint();
    await result;
  }
  async retry() {
    if (!this.current.ready || this.busy || this.disposed || this.inBackground || !this.visible)
      return;
    this.update({ stopped: false, interrupted: null });
    // Regenerating cuts the conversation back to before the last assistant message. When that
    // message holds an answered tool step (an applied or dismissed change), that would delete the
    // card of a change already written. So continue from the last answered step instead, dropping
    // only what came after it (an unanswered proposal, text cut off mid-sentence). Nothing is
    // applied by either path (#4404).
    const kept = answeredPrefix(this.chat.messages.at(-1));
    if (kept) {
      this.chat.messages = [...this.chat.messages.slice(0, -1), kept];
      const result = this.chat.sendMessage();
      this.checkpoint();
      await result;
      return;
    }
    const result = this.chat.regenerate();
    this.checkpoint();
    await result;
  }
  get busy() {
    return this.chat.status === 'submitted' || this.chat.status === 'streaming';
  }
  enter() {
    this.visible = true;
  }
  leave() {
    this.visible = false;
    this.stopBecauseLeft();
  }
  background(value: boolean) {
    this.inBackground = value;
    if (value) this.stopBecauseLeft();
  }
  /** Leaving cancels a reply under way; remember that, so the card can say why (#4404). */
  private stopBecauseLeft() {
    if (this.busy) this.update({ interrupted: 'left' });
    this.stop();
  }
  resolve(toolCallId: string, result: WidgetResult) {
    if (this.disposed) return;
    this.openCards.delete(toolCallId);
    if (result.status === 'applied') {
      // A card applied on its own is confirmed here, in words, and the model is not asked (#4593).
      // The sentence joins the conversation as the Coach's own text, so the next turn still knows the
      // change was made. A card beside another tool call of its step goes back to the model as before.
      const own = result.changeId != null && soleToolOfLastStep(this.chat.messages.at(-1), toolCallId);
      this.chat.messages = changeParts(this.chat.messages, (part) =>
        'toolCallId' in part && part.toolCallId === toolCallId
          ? ({ ...part, state: 'output-available', output: result } as unknown as typeof part)
          : part,
      );
      if (own && !this.busy) this.appendCoachText(appliedLine(result.summary));
      this.checkpoint();
      const latest = this.chat.messages.at(-1);
      const part = latest?.parts.find(
        (part) => 'toolCallId' in part && part.toolCallId === toolCallId,
      );
      if (!this.busy && part?.type.startsWith('tool-')) {
        if (!own) this.answeredHere.add(toolCallId);
        void this.chat.addToolResult({ tool: part.type.slice(5), toolCallId, output: result });
      }
      if (!this.busy) void this.saveHistory();
      return;
    }
    if (this.busy) return;
    const latest = this.chat.messages.findLast((message) => message.role === 'assistant');
    const part = latest?.parts.find(
      (part) => 'toolCallId' in part && part.toolCallId === toolCallId,
    );
    if (
      !part ||
      !('state' in part) ||
      part.state !== 'input-available' ||
      !part.type.startsWith('tool-')
    )
      return;
    this.answeredHere.add(toolCallId);
    void this.chat.addToolResult({
      tool: part.type.slice(5),
      toolCallId,
      output: WidgetResultSchema.parse(result),
    });
    this.checkpoint();
  }
  /** The Coach's own line, added to the last message without a request. */
  private appendCoachText(text: string) {
    const last = this.chat.messages.at(-1);
    if (last?.role !== 'assistant') return;
    // A real reply is call → response → text: the text opens a new step, so `convertToModelMessages` cuts
    // model[call], user[response], model[text]. A second line (Undo after Apply) joins that step's text.
    const parts = last.parts;
    const lead = parts.at(-1)?.type === 'text' ? [] : [{ type: 'step-start' }];
    this.chat.messages = [
      ...this.chat.messages.slice(0, -1),
      { ...last, parts: [...parts, ...lead, { type: 'text', text }] },
    ] as UIMessage[];
  }
  /**
   * An applied card whose change was undone from the card itself (#4593). The part keeps its place and
   * says so, and a line of text says so too, which is how the next turn learns of it. No model request.
   */
  undone(toolCallId: string) {
    if (this.disposed) return;
    let summary: string | null = null;
    this.chat.messages = changeParts(this.chat.messages, (part) => {
      if (!('toolCallId' in part) || part.toolCallId !== toolCallId || !('output' in part)) return part;
      const parsed = WidgetResultSchema.safeParse(part.output);
      if (!parsed.success || parsed.data.status !== 'applied' || parsed.data.undone) return part;
      summary = parsed.data.summary;
      return { ...part, output: { ...parsed.data, undone: true } } as unknown as typeof part;
    });
    if (summary === null) return;
    if (!this.busy) this.appendCoachText(undoneLine(summary));
    this.checkpoint();
    if (!this.busy) void this.saveHistory();
  }
  reopen(toolCallId: string) {
    if (this.busy || this.disposed || this.chat.messages.length >= 60) return;
    const part = this.chat.messages
      .flatMap((message) => message.parts)
      .find((part) => 'toolCallId' in part && part.toolCallId === toolCallId);
    if (!part || !('output' in part) || (part.output as WidgetResult)?.status !== 'chose')
      return;
    this.chat.messages = [
      ...this.chat.messages,
      {
        id: this.uuid(),
        role: 'assistant',
        parts: [
          { ...part, toolCallId: this.uuid(), state: 'input-available', output: undefined },
        ],
      },
    ] as UIMessage[];
    this.checkpoint();
  }
  async open(id: string) {
    if (this.busy || this.current.opening || this.disposed) return false;
    this.update({ opening: true, openError: null });
    const archived = this.current.localThreads.find((thread) => thread.id === id);
    if (archived) {
      if (!(await this.archiveCurrent(id))) return false;
      this.localId = archived.id;
      this.chat.messages = archived.frame.messages;
      this.chat.clearError();
      this.saved = '';
      this.server = null;
      this.update({
        threadId: archived.frame.threadId,
        input: archived.frame.input,
        opening: false,
        stopped: archived.frame.stopped,
        context: archived.frame.context ?? null,
        intent: usableIntent(archived.frame.intent, archived.frame.context ?? null),
        pendingChip: null,
        contextGone: false,
      });
      await this.checkpoint();
      return true;
    }
    const epoch = this.epoch;
    try {
      const spec = {
        path: '/api/coach/threads',
        query: { threadId: z.uuid().parse(id) },
        schema: z.object({
          messages: z.array(
            z.object({
              role: z.enum(['user', 'assistant']),
              parts: z.array(z.object({ type: z.string() }).passthrough()),
            }),
          ),
          // #4408: absent from an older server.
          revision: z.string().max(40).optional(),
        }),
        ttl: 300000,
      };
      await this.resources.load(spec, true);
      const state = this.resources.state(spec);
      if (!state.data || epoch !== this.epoch || this.disposed)
        throw new Error('Thread not loaded.', { cause: state.error });
      if (!(await this.archiveCurrent())) return false;
      this.chat.messages = state.data.messages.map((message) => ({
        ...message,
        id: this.uuid(),
      })) as UIMessage[];
      this.localId = this.uuid();
      this.saved = JSON.stringify(this.chat.messages);
      this.server = state.data.revision
        ? this.serverCopy(id, state.data.revision, this.chat.messages)
        : null;
      this.chat.clearError();
      this.update({
        threadId: id,
        input: '',
        historyError: null,
        stopped: false,
        context: null,
        intent: null,
        pendingChip: null,
        contextGone: false,
      });
      this.checkpoint();
      return true;
    } catch (failure) {
      this.update({
        openError: failureNotice(
          'Could not open that conversation. Your current chat is still here.',
          failure,
        ),
      });
      return false;
    } finally {
      this.update({ opening: false });
    }
  }
  /**
   * Keeps the conversation on screen in the local list before it is replaced, unless it is empty.
   * Cards still waiting on the person are recorded first, so their outcome is archived with it
   * (#4404). `without` drops one entry from the list, the archive being opened. On a failed save the
   * conversation is left as it was and `opening` is cleared.
   */
  private async archiveCurrent(without?: string) {
    this.recordOpen();
    const messages = this.chat.messages;
    const unsaved = !!this.current.input.trim() || !this.messagesSaved();
    const frame = {
      stopped: this.current.stopped,
      localId: this.localId,
      input: this.current.input,
      threadId: this.current.threadId,
      messages,
      context: this.current.context,
      intent: this.current.intent,
      synced: !unsaved,
    };
    let archive = this.current.localThreads.filter((thread) => thread.id !== without);
    // Only what would otherwise be lost is kept: unsent text, or messages the server lacks.
    if (unsaved) {
      const title = messages
        .filter((m) => m.role === 'user')
        .flatMap((m) => m.parts)
        .find((part) => part.type === 'text');
      archive = [
        {
          id: this.localId,
          title: title?.type === 'text' ? title.text.slice(0, 120) : 'Unsent draft',
          updatedAt: new Date().toISOString(),
          frame,
          unsaved: true,
        },
        ...archive.filter((thread) => thread.id !== this.localId),
      ].slice(0, 20);
    } else if (archive.length === this.current.localThreads.length) return true;
    try {
      await this.resources.saveDraft(`${this.key}:archive`, archive);
    } catch (failure) {
      this.update({
        opening: false,
        localError: failureNotice(
          'Could not keep this conversation on the phone. Retry before starting a new one.',
          failure,
        ),
      });
      return false;
    }
    if (this.disposed) return false;
    this.update({ localThreads: archive });
    return true;
  }
  /** Whether the server holds every message on screen (none on screen counts as held). */
  private messagesSaved() {
    const messages = this.chat.messages;
    return !messages.length || JSON.stringify(messages) === this.saved;
  }
  async newConversation() {
    if (this.current.opening || this.busy) return false;
    this.update({ opening: true });
    if (!(await this.archiveCurrent())) return false;
    this.localId = this.uuid();
    this.epoch++;
    this.chat.messages = [];
    this.chat.clearError();
    this.saved = '';
    this.server = null;
    this.update({
      threadId: null,
      input: '',
      historyError: null,
      openError: null,
      opening: false,
      stopped: false,
      context: null,
      intent: null,
      pendingChip: null,
      contextGone: false,
    });
    this.checkpoint();
    return true;
  }
  /**
   * Called by every way into the Coach before it shows (#3896 steps 6-7). With a context: a
   * conversation already under way is kept in history and a fresh one starts about that lift,
   * session or workout, so its buttons show. Without one (the Coach button): an empty conversation
   * drops any context it was left with, and one under way is left as it is.
   */
  async prepare(request: CoachOpenRequest = {}) {
    if (this.disposed) return false;
    if (!this.current.ready) await this.initialize();
    const empty = !this.chat.messages.length && !this.current.input.trim();
    if (!request.context) {
      if (empty && (this.current.context || this.current.contextGone)) {
        this.update({ context: null, intent: null, pendingChip: null, contextGone: false });
        this.checkpoint();
      }
      return true;
    }
    const same = JSON.stringify(request.context) === JSON.stringify(this.current.context);
    if (!(empty && same)) {
      if (this.busy) {
        await this.chat.stop();
        this.stop();
      }
      if (!empty && !(await this.newConversation())) return false;
    }
    this.update({
      context: request.context,
      intent: null,
      pendingChip: request.chip ?? null,
      contextGone: false,
    });
    this.checkpoint();
    return true;
  }
  /**
   * The about read answered 404 for this conversation's context (#3896 review): an old recap's lift
   * that the program has since replaced. The context is dropped, so later requests do not 404 too,
   * and the screen shows the general buttons with a line saying the lift has changed.
   */
  dropContext() {
    if (this.disposed || !this.current.context) return;
    this.update({ context: null, intent: null, pendingChip: null, contextGone: true });
    this.checkpoint();
  }
  /** The entry point's button was tapped (or can't be): it is not tapped again. */
  takePendingChip = () => {
    const chip = this.current.pendingChip;
    if (chip) this.update({ pendingChip: null });
    return chip;
  }
  /**
   * A turn built while a save is in flight would be cut against a copy that is about to change, so it
   * waits for the save first, bounded: the Apply that starts a continuation also starts a save, and
   * without the wait that continuation always went in full (#4408 review). A save that does not land
   * in time is left behind and the turn goes in full, as before.
   */
  private async settleSaves() {
    if (this.saving === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.historyWrites.catch(() => {}),
      new Promise((resolve) => (timer = setTimeout(resolve, SAVE_WAIT_MS))),
    ]);
    clearTimeout(timer);
  }
  /** What the server holds, as the phone knows it, if it is this conversation's thread. */
  private deltaBase(ownSave = false): ServerCopy | null {
    const held = this.server;
    if (!held || held.threadId !== this.current.threadId) return null;
    return ownSave || this.saving === 0 ? held : null;
  }
  private serverCopy(
    threadId: string,
    revision: string,
    messages: readonly { role: string; parts: unknown[] }[],
  ): ServerCopy {
    return { threadId, revision, fingerprints: messages.map(messageFingerprint) };
  }
  /** A delta when the phone knows what the server holds, else (or when it refuses) everything. */
  private async saveBody(messages: UIMessage[]) {
    const reply = z.object({ threadId: z.uuid(), revision: z.string().max(40).optional() });
    const held = this.deltaBase(true);
    if (held) {
      try {
        return reply.parse(
          await this.resources.connection.post('/api/coach/threads', buildDelta(messages, held)),
        );
      } catch (failure) {
        if (!deltaRefused(failure)) throw failure;
        this.server = null;
      }
    }
    return reply.parse(
      await this.resources.connection.post('/api/coach/threads', {
        threadId: this.current.threadId,
        messages: messages.map(({ role, parts }) => ({ role, parts })),
      }),
    );
  }
  saveHistory(force = false) {
    const epoch = this.epoch,
      messages = this.chat.messages,
      fingerprint = JSON.stringify(messages);
    if (!messages.length || this.disposed || (!force && fingerprint === this.saved))
      return this.historyWrites;
    this.saving++;
    this.historyWrites = this.historyWrites
      .catch(() => {})
      .then(async () => {
        if (epoch !== this.epoch || this.disposed || (!force && fingerprint === this.saved))
          return;
        try {
          const response = await this.saveBody(messages);
          if (epoch !== this.epoch || this.disposed) return;
          this.saved = fingerprint;
          // An older server sends no revision: nothing to cut a delta against, so the next turn is full.
          this.server = response.revision
            ? this.serverCopy(response.threadId, response.revision, messages)
            : null;
          this.update({ threadId: response.threadId, historyError: null });
          this.checkpoint();
          this.resources.invalidate([historySpec.path]);
        } catch (failure) {
          // coachError(null): its status texts are about suggestions, not saving the history.
          // At the size ceiling (#4991) the server's sentence is the thing to say: retrying won't help.
          this.update({
            historyError:
              failure instanceof ApiError && failure.serverMessage === THREAD_FULL
                ? THREAD_FULL
                : failureNotice(coachError(null, 'save conversation history'), failure),
          });
        }
      })
      .finally(() => {
        this.saving--;
      });
    return this.historyWrites;
  }
  stop() {
    if (this.inputTimer) clearTimeout(this.inputTimer);
    this.inputTimer = null;
    void this.chat.stop();
    this.checkpoint();
  }
  dispose() {
    this.stop();
    this.disposed = true;
    this.epoch++;
    this.listeners.clear();
  }
}
/** A saved intent that still fits its saved context; a lift button without its lift is dropped, as the
 *  server would refuse it. */
function usableIntent(intent: CoachIntent | null | undefined, context: CoachContext | null) {
  if (!intent) return null;
  const lift = context?.origin === 'exercise' && !!context.sessionExerciseId;
  return INTENT_NEEDS[intent].lift === lift ? intent : null;
}
