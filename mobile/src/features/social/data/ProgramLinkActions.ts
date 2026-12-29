import { z } from 'zod';
import { AssignProgramBodySchema, type AssignProgramBody } from '@trainingai/shared/validation/trainer';
import { connectivity } from '../../../core/sync/Connectivity.ts';
import { CLOCK_MESSAGE, isClockFailure } from '../../../core/sync/clock.ts';
import { ApiError } from '../../account/api/client.ts';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { NOT_SENT_MESSAGES, unconfirmed } from '../../trials/data/trainer-actions.ts';
import { INCLUDE_PROGRAMS, friendProgramsSpec, programLinkSchema, programLinksSpec, receivedProgramIds, sendStanding, type ProgramLink } from './program-links.ts';

/**
 * The writes of "send a program to a friend". Every one needs a connection, and nothing is queued: what
 * cannot go now is not sent later by itself.
 */
export type LinkAct = 'ask' | 'accept' | 'decline' | 'end' | 'send';
/** `unanswered`: the send may have arrived, so only a deliberate second send repeats it. */
export type SendMark = 'sending' | 'sent' | 'unanswered';

const OFFLINE: Record<LinkAct, string> = {
  ask: 'You’re offline. Nothing was sent: asking needs a connection.',
  accept: 'You’re offline. Nothing was changed: accepting needs a connection.',
  decline: 'You’re offline. Nothing was changed: declining needs a connection.',
  end: 'You’re offline. Nothing was changed: ending this needs a connection.',
  send: 'You’re offline. Nothing was sent: sending needs a connection.',
};

export const sentLine = (name: string) => `Sent to ${name}. It arrives switched off.`;
export const unansweredLine = (name: string) =>
  `No answer came back, so it may have arrived. Check with ${name} before sending it again.`;
export const UNCHECKED_LINE = 'Couldn’t check your programs, so nothing was sent. Sending needs a connection.';
export const NOT_YOURS_LINE = 'That program was sent to you, so it can’t be sent on. Nothing was sent.';
export const notAgainYetLine = (name: string) => `${name} can’t be asked again just yet. Try again in a couple of weeks.`;

/** What a refused or failed call says. The server's own words are for developers. */
export function linkRefusalText(error: unknown, act: LinkAct, name: string): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  const notSent = error instanceof Error && !(error instanceof ApiError) ? NOT_SENT_MESSAGES[error.message] : undefined;
  if (notSent) return notSent;
  if (unconfirmed(error)) {
    if (act === 'send') return unansweredLine(name);
    return 'Couldn’t confirm that went through. It needs a connection: look again before trying once more.';
  }
  const { status, busy, serverMessage } = error as ApiError;
  if (busy) return 'The server was busy. Nothing was changed. Try again in a moment.';
  if (status === 401) return 'Your sign-in has run out. Sign in again, then try again. Nothing was changed.';
  if (status === 429) return 'Too many tries in a short time. Wait a while, then try again. Nothing was changed.';
  const said = (serverMessage ?? '').toLowerCase();
  if (act === 'ask') {
    if (status === 409) return `You can send ${name} programs already. Nothing new was asked.`;
    if (status === 403) return `${name} can’t be asked. Check that you’re still friends. Nothing was sent.`;
  }
  if (status === 403 || status === 404) {
    if (act === 'send') return `You can’t send ${name} programs any more. Nothing was sent.`;
    if (act === 'accept') return 'That request isn’t there any more. It may have been taken back. Nothing was changed.';
    return 'That has already ended, or isn’t there any more. Nothing was changed.';
  }
  if (act === 'send') {
    if (status === 409) {
      if (said.includes('already exists')) return `${name} already has a program with that name. Rename yours, then send it. Nothing was sent.`;
      return `You’ve sent ${name} as many programs as you can for now. Try again later. Nothing was sent.`;
    }
    if (status === 413) return 'That is too big to send. Nothing was sent.';
    return 'The server couldn’t take this program as built. Nothing was sent.';
  }
  return 'That didn’t go through. Nothing was changed.';
}

/**
 * What is in flight or already sent, per signed-in account: it outlives the screen that started it. The
 * sends that may have arrived are also kept on the phone, so a restart does not offer them as new.
 */
type Store = { running: boolean; sends: Map<string, SendMark>; listeners: Set<() => void>; version: number; loaded?: Promise<void> };
const UNANSWERED_KEY = 'programs.unanswered-sends';
const unansweredSchema = z.array(z.string());
const stores = new WeakMap<WorkoutResources, Store>();
function storeOf(resources: WorkoutResources): Store {
  let store = stores.get(resources);
  if (!store) {
    store = { running: false, sends: new Map(), listeners: new Set(), version: 0 };
    stores.set(resources, store);
  }
  return store;
}
const sendKey = (friendId: string, programId: string) => `${friendId}\u0000${programId}`;

export class ProgramLinkActions {
  constructor(
    private resources: WorkoutResources,
    private offline: () => boolean = () => connectivity.isOffline(),
  ) {}

  subscribe = (listener: () => void) => {
    const store = storeOf(this.resources);
    store.listeners.add(listener);
    return () => void store.listeners.delete(listener);
  };

  version = () => storeOf(this.resources).version;

  mark(friendId: string, programId: string): SendMark | undefined {
    return storeOf(this.resources).sends.get(sendKey(friendId, programId));
  }

  private announce() {
    const store = storeOf(this.resources);
    store.version += 1;
    store.listeners.forEach((listener) => listener());
  }

  /** Reads the sends a restart left without an answer, once per account. */
  hydrate(): Promise<void> {
    const store = storeOf(this.resources);
    store.loaded ??= this.resources.draft(UNANSWERED_KEY, unansweredSchema).then(
      (keys) => {
        for (const key of keys ?? []) if (!store.sends.has(key)) store.sends.set(key, 'unanswered');
        this.announce();
      },
      () => undefined,
    );
    return store.loaded;
  }

  private setMark(key: string, mark: SendMark | null) {
    const store = storeOf(this.resources);
    if (mark) store.sends.set(key, mark);
    else store.sends.delete(key);
    return this.keep();
  }

  /** What was remembered about sends to someone who is no longer a friend. */
  async forgetSends(friendId: string) {
    await this.hydrate();
    const store = storeOf(this.resources);
    for (const key of [...store.sends.keys()]) if (key.startsWith(sendKey(friendId, ''))) store.sends.delete(key);
    await this.keep();
  }

  private async keep() {
    const store = storeOf(this.resources);
    this.announce();
    // A send still on its way counts as unanswered: the app may be closed before it is answered.
    const open = [...store.sends].filter(([, held]) => held !== 'sent').map(([held]) => held);
    await this.resources.saveDraft(UNANSWERED_KEY, open).catch(() => undefined);
  }

  private async write(act: LinkAct, name: string, ...args: Parameters<WorkoutResources['write']>): Promise<unknown> {
    if (this.offline()) throw new Error(OFFLINE[act]);
    try {
      return await this.resources.write(...args);
    } catch (error) {
      // The write may have happened, or the link may be gone: read again so the screen shows the server's.
      await this.reread();
      throw new Error(linkRefusalText(error, act, name), { cause: error });
    }
  }

  private async reread() {
    // Invalidate first: a read already under way started before the write.
    this.resources.invalidate([programLinksSpec.path]);
    await this.resources.load(programLinksSpec, true).catch(() => undefined);
  }

  /** A second tap while one is on its way does nothing. */
  private async once<T>(act: () => Promise<T>): Promise<T | undefined> {
    const store = storeOf(this.resources);
    if (store.running) return undefined;
    store.running = true;
    try {
      return await act();
    } finally {
      store.running = false;
    }
  }

  /** Ask a friend to take programs from you. Answers with a line to show when nothing is waiting afterwards. */
  ask(friendId: string, name: string): Promise<string | null | undefined> {
    return this.once(async () => {
      await this.write('ask', name, 'POST', '/api/trainer/program-links', { friendId: z.uuid().parse(friendId) }, [programLinksSpec.path]);
      await this.reread();
      // The server answers the same whether or not it asked, so the list is what says which.
      const read = this.resources.state(programLinksSpec);
      const standing = sendStanding(read.data, this.resources.connection.userId, friendId);
      return !read.error && standing?.state === 'none' ? notAgainYetLine(name) : null;
    });
  }

  /** The receiver says yes (accept) or no; either side ends it. */
  respond(act: 'accept' | 'decline' | 'end', link: ProgramLink, name: string) {
    return this.once(async () => {
      const answer = await this.write(
        act,
        name,
        'PATCH',
        `/api/trainer/relationships/${z.uuid().parse(link.id)}`,
        { action: act === 'accept' ? 'accept' : 'revoke' },
        [programLinksSpec.path, friendProgramsSpec.path],
        INCLUDE_PROGRAMS,
      );
      const changed = z.object({ programLink: programLinkSchema }).safeParse(answer);
      await this.reread();
      if (!changed.success || changed.data.programLink.id !== link.id) {
        throw new Error('Couldn’t confirm that went through. Look again before trying once more.');
      }
    });
  }

  /** The list on screen may be a saved one, so what was sent to you is read again before anything goes. */
  private async checkOwn(programId: string) {
    this.resources.invalidate([friendProgramsSpec.path], undefined, { background: true });
    await this.resources.load(friendProgramsSpec);
    const read = this.resources.state(friendProgramsSpec);
    if (read.error || !read.data) throw new Error(UNCHECKED_LINE);
    if (receivedProgramIds(read.data).includes(programId)) throw new Error(NOT_YOURS_LINE);
  }

  /**
   * Send your own program to a friend. A send that got no answer, or that already went, is repeated only
   * with `again`: a second copy would arrive under a numbered name without a word to anyone.
   */
  async send(friendId: string, name: string, programId: string, body: AssignProgramBody, again = false): Promise<void> {
    const key = sendKey(friendId, programId);
    await this.hydrate();
    const before = this.mark(friendId, programId);
    if (before === 'sending' || (before && !again)) return;
    const checked = AssignProgramBodySchema.parse(body);
    if (this.offline()) throw new Error(OFFLINE.send);
    // Marked before the first wait, so a second tap finds it.
    const marked = this.setMark(key, 'sending');
    try {
      await marked;
      await this.checkOwn(programId);
    } catch (error) {
      await this.setMark(key, before ?? null);
      throw error;
    }
    try {
      const answer = await this.resources.write('POST', `/api/trainer/trainees/${z.uuid().parse(friendId)}/programs`, checked);
      z.object({ ok: z.literal(true), assignmentId: z.string() }).parse(answer);
      await this.setMark(key, 'sent');
    } catch (error) {
      const lost = unconfirmed(error) && !(error instanceof Error && NOT_SENT_MESSAGES[error.message]);
      await this.setMark(key, lost ? 'unanswered' : (before ?? null));
      if (lost) return;
      // Ended, or the friendship did: the row must stop offering it.
      await this.reread();
      throw new Error(linkRefusalText(error, 'send', name), { cause: error });
    }
  }
}
