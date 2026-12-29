import { failureLine } from '../../../core/sync/clock.ts';
import { z } from 'zod';
import { ApiError } from '../../account/api/client';
import { MOBILE_CALLBACKS, type AccountConnection, type MobileClient } from '../../account/session';

// Connecting an Oura account (#2894). The server holds the grant; the app only starts the
// connection, finishes it with its own bearer, and shows the status.
export const OURA_PACKAGE = 'com.ouraring.oura';
const statusSchema = z.object({
  connected: z.boolean(),
  scope: z.string().nullable(),
  expiresAt: z.string().nullable(),
  // #2861: when the feed last spoke. Absent from a server that predates the stamps.
  lastDataAt: z.string().nullish(),
  lastWebhookAt: z.string().nullish(),
  // #3794: Oura refused the grant, so the connection stopped. Present only then.
  reauthRequired: z.boolean().optional(),
});
export type OuraStatus = z.infer<typeof statusSchema>;

/**
 * The connection status as a five-minute view (#4467), read by `OuraFeedProvider`. The schema is
 * left open on purpose: `ouraFeedLastDataAt` is the one place that decides what an answer means.
 */
export const ouraConnectionSpec = {
  path: '/api/oura/connection',
  ttl: 300_000,
  schema: z.unknown(),
};

const feedSchema = z.object({ lastDataAt: z.string().nullish() });
/**
 * When Oura data last reached the server, from a `/api/oura/connection` answer, for the "Oura ·
 * updated …" line (`OuraFeedProvider`). Kept whether or not the grant is alive (#3794): a stopped
 * connection is exactly when the line has to show the data going stale. `undefined` when the answer
 * could not be read, so the caller keeps what it knew.
 */
export function ouraFeedLastDataAt(answer: unknown): string | null | undefined {
  const parsed = feedSchema.safeParse(answer);
  return parsed.success ? (parsed.data.lastDataAt ?? null) : undefined;
}

/**
 * What the Oura account card shows (#3794). `stopped` is a connection that was working until Oura
 * refused the grant: it keeps when data last arrived and offers Connect again, instead of reading as
 * never connected. Null while the status has not been read.
 */
export type OuraAccountState = 'connected' | 'stopped' | 'not_connected';
export function ouraAccountState(status: OuraStatus | null): OuraAccountState | null {
  if (!status) return null;
  if (status.connected) return 'connected';
  return status.reauthRequired === true ? 'stopped' : 'not_connected';
}
export const OURA_ACCOUNT_COPY: Record<OuraAccountState, { badge: string; body: string; connect: string }> = {
  connected: {
    badge: 'Connected',
    body: 'Your ring’s sleep, readiness and activity reach TrainingAi from Oura after each sync.',
    connect: 'Connect Oura',
  },
  stopped: {
    badge: 'Stopped',
    body: 'Oura stopped sharing your data with TrainingAi. Connect again to pick up where it left off.',
    connect: 'Connect again',
  },
  not_connected: {
    badge: 'Not connected',
    body: 'Connect your Oura account so your ring’s data reaches TrainingAi. You approve it on Oura’s page and come straight back.',
    connect: 'Connect Oura',
  },
};
export type OuraCallback =
  | { kind: 'connected' }
  | { kind: 'pending'; handle: string }
  | { kind: 'error'; reason: string };
export type OuraResult = { ok: true } | { ok: false; cancelled?: boolean; message: string };

export function ouraCallback(client: MobileClient) {
  return `${MOBILE_CALLBACKS[client].split(':')[0]}:/oura/callback`;
}
/** Null unless `url` is this build's Oura return. */
export function parseOuraCallback(url: string, client: MobileClient): OuraCallback | null {
  const base = ouraCallback(client);
  if (url !== base && !url.startsWith(`${base}?`)) return null;
  const params = new URLSearchParams(url.slice(base.length + 1));
  const status = params.get('oura');
  const handle = params.get('handle');
  if (status === 'connected') return { kind: 'connected' };
  if (status === 'pending' && handle) return { kind: 'pending', handle };
  return { kind: 'error', reason: params.get('reason') ?? 'failed' };
}

const REASONS: Record<string, string> = {
  denied: 'Access was not allowed on Oura’s page, so nothing was connected.',
  expired: 'The connection timed out. Connect again.',
  in_use:
    'This Oura account is already connected to another TrainingAi account. Disconnect it there first.',
  signed_out: 'Sign in again, then connect Oura.',
  failed: 'Oura could not finish connecting. Try again.',
};
const STATUSES: Record<number, string> = {
  401: REASONS.signed_out,
  403: 'This connection was started from a different account. Connect again from this one.',
  409: REASONS.in_use,
  410: 'The connection expired before it finished. Connect again.',
  429: 'Too many attempts. Wait a few minutes and try again.',
  503: 'Oura connection is not set up on the server yet. Try again later.',
};
export function ouraMessage(error: unknown) {
  // The reason comes from a URL, so `__proto__` or `constructor` must never reach the prototype.
  if (typeof error === 'string')
    return Object.hasOwn(REASONS, error) ? REASONS[error] : REASONS.failed;
  if (error instanceof ApiError)
    return Object.hasOwn(STATUSES, error.status) ? STATUSES[error.status] : REASONS.failed;
  return failureLine(error, 'TrainingAi could not be reached. Check your connection and try again.');
}

/**
 * The status the app already holds as `ouraConnectionSpec`, read as the screen reads it. The view's
 * own schema is open, so a copy that does not parse is no seed: the screen then reads it as it did.
 */
export function savedOuraStatus(resources: {
  state(spec: typeof ouraConnectionSpec): { data: unknown };
} | null): OuraStatus | null {
  if (!resources) return null;
  const parsed = statusSchema.safeParse(resources.state(ouraConnectionSpec).data);
  return parsed.success ? parsed.data : null;
}

export async function readOuraStatus(connection: AccountConnection): Promise<OuraStatus> {
  return statusSchema.parse(await connection.get('/api/oura/connection'));
}
/** Finishes a return URL: a native connection comes back pending and needs this app's bearer. */
export async function finishOuraCallback(
  connection: AccountConnection,
  result: OuraCallback,
): Promise<OuraResult> {
  if (result.kind === 'error') return { ok: false, message: ouraMessage(result.reason) };
  if (result.kind === 'connected') return { ok: true };
  try {
    await connection.post('/api/oura/connect/complete', { handle: result.handle });
    return { ok: true };
  } catch (error) {
    return { ok: false, message: ouraMessage(error) };
  }
}
/** How long after the consent browser closes a late return link is still accepted. On Android
 *  the browser can report "closed" a moment before the link that closed it arrives. */
export const RETURN_GRACE_MS = 15_000;
/** A cold start may finish a connect only this soon after the phone started it: the server's
 *  connect ticket and pending handle each last ten minutes. */
export const COLD_START_MAX_AGE_MS = 20 * 60 * 1000;

/**
 * Finishes each Oura return URL exactly once. On Android the consent browser
 * (`openAuthSessionAsync`) and the screen's own `Linking` listener both receive the same return,
 * and the listener receives it first; both ask here and share one `/complete` call.
 *
 * A return is accepted only while a connect started on this phone is open (or just closed), so a
 * link fired at the app by anything else is ignored. The one exception is a cold start: Android
 * killed the app while Oura's page was open and the return relaunched it. The caller passes
 * `coldStart` only after checking this phone recorded starting a connect within
 * `COLD_START_MAX_AGE_MS`.
 */
export class OuraReturns {
  private readonly finishing = new Map<string, Promise<OuraResult>>();
  private open = 0;
  private graceUntil = 0;
  constructor(private readonly now: () => number = Date.now) {}
  begin() {
    this.open += 1;
  }
  end() {
    this.open = Math.max(0, this.open - 1);
    this.graceUntil = this.now() + RETURN_GRACE_MS;
  }
  /** A connect is waiting on the consent browser; it reports its own result. */
  get connecting() {
    return this.open > 0;
  }
  get expecting() {
    return this.open > 0 || this.now() <= this.graceUntil;
  }
  /** The one shared result for `url`, or null when it is not an Oura return this phone is waiting for. */
  finish(
    url: string,
    client: MobileClient,
    connection: AccountConnection,
    options: { coldStart?: boolean } = {},
  ): Promise<OuraResult> | null {
    const started = this.finishing.get(url);
    if (started) return started;
    const result = parseOuraCallback(url, client);
    if (!result || !(this.expecting || options.coldStart)) return null;
    const finishing = finishOuraCallback(connection, result);
    this.finishing.set(url, finishing);
    return finishing;
  }
}

export async function connectOura(
  connection: AccountConnection,
  client: MobileClient,
  open: (url: string, redirect: string) => Promise<{ type: string; url?: string }>,
  returns: OuraReturns = new OuraReturns(),
): Promise<OuraResult> {
  let url: string;
  try {
    const value = z
      .object({ url: z.string().url() })
      .parse(await connection.post('/api/oura/connect', { client }));
    url = value.url;
  } catch (error) {
    return { ok: false, message: ouraMessage(error) };
  }
  returns.begin();
  try {
    const opened = await open(url, ouraCallback(client)).catch(() => null);
    const finishing =
      opened?.type === 'success' && opened.url
        ? returns.finish(opened.url, client, connection)
        : null;
    if (!finishing)
      return {
        ok: false,
        cancelled: true,
        message: 'Oura was closed before the connection finished.',
      };
    return await finishing;
  } finally {
    returns.end();
  }
}

/** A connect this phone started, saved so a cold-start return can tell it apart from a stray link. */
export const CONNECT_STARTED_KEY = 'trainingai.oura.connect_started';
export function connectStartedRecently(saved: string | null, now = Date.now()) {
  const at = saved === null ? NaN : Number(saved);
  return Number.isSafeInteger(at) && at <= now && now - at <= COLD_START_MAX_AGE_MS;
}
export async function disconnectOura(connection: AccountConnection): Promise<OuraResult> {
  if (!connection.delete) return { ok: false, message: REASONS.failed };
  try {
    await connection.delete('/api/oura/connection', undefined);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: ouraMessage(error) };
  }
}

/** The Oura screen's row that hands off to the Oura app. It is not Data & Sync's "Sync now" (which
 *  pulls from the server), so it says what it does, and it is offered only while Oura is connected
 *  (#4347). */
export function ouraSyncRow(connected: boolean): { title: string; subtitle: string } | null {
  return connected
    ? {
        title: 'Open Oura to sync',
        subtitle: 'Opens the Oura app, which sends its latest data to TrainingAi',
      }
    : null;
}

export type OuraBusy = 'status' | 'connect' | 'disconnect' | null;

/**
 * What the screen's busy state is after a status read ends. A read clears only its own spinner: with
 * a saved status on screen the read runs behind live buttons' labels, and it must not end the
 * "Connecting" or "Disconnecting" of an action the person started meanwhile (#4482).
 */
export const busyAfterStatusRead = (busy: OuraBusy): OuraBusy => (busy === 'status' ? null : busy);

/**
 * Whether Connect and Disconnect may be pressed. Not while anything is in flight, and not before the
 * first status read of this visit has answered or failed: a saved status paints the card at once, but
 * acting on it before the server has spoken could start a second connect on a ring that is connected.
 */
export const ouraActionsReady = (busy: OuraBusy, firstReadDone: boolean) => busy === null && firstReadDone;
