import { ApiError, backendOrigin, createApiClient, ExpiredOnArrival, REFRESH_TOKEN_RE } from './api/client.ts';
import type { AccountProfile, DeviceInfo, SessionToken } from './api/client.ts';
import { clearAccountCaches, noteAccountWipe } from '../../core/account-caches.ts';
import { failureNotice } from '../../core/reporting/index.ts';
import {
  CLOCK_MESSAGE,
  ClockError,
  RENEWAL_LIMITS,
  RENEW_BEFORE_SECONDS,
} from '../../core/sync/clock.ts';
import { pacedPush, uploadPacer } from '../../core/sync/UploadPacer.ts';
import {
  type UnsentChanges,
  DEVICE_RECORD_KEY,
  epochHeader,
  parseDeviceRecord,
  reconcileDevice,
  type DeviceRecord,
} from './device-record.ts';

export const AUTH_CALLBACK = 'com.fitnessai.training:/auth/callback';
export const MOBILE_CALLBACKS = {
  ios: AUTH_CALLBACK,
  android: 'com.trainingai.app:/auth/callback',
  'android-dev': 'com.trainingai.app.dev:/auth/callback',
  'android-preview': 'com.trainingai.app.preview:/auth/callback',
} as const;
export type MobileClient = keyof typeof MOBILE_CALLBACKS;
const SESSION_KEY = 'fitnessai.session.v1';
const PENDING_KEY = 'fitnessai.pending.v1';
/** #5091: the backend a working sign-in ran out on, kept until a sign-in works again. */
const RAN_OUT_KEY = 'fitnessai.ran-out.v1';
/** #5091: what a tab and the Account screen say after a working sign-in expired. */
export const RAN_OUT_MESSAGE =
  'Your sign-in ran out. Sign in again to carry on. Anything not uploaded yet is still on this phone.';
const TRANSACTION_AGE = 10 * 60 * 1000;
/** How long a browser sign-in may sit without a callback before a new tap replaces it. */
export const STUCK_ATTEMPT_GRACE = 90 * 1000;
/** How long to wait for the callback after the app returns to the foreground mid sign-in. */
export const FOREGROUND_CALLBACK_WAIT = 2 * 1000;
const RANDOM_RE = /^[A-Za-z0-9_-]{43}$/;
/** After a renewal that could not reach the server, wait this long before renewing early again. */
const RENEW_BACKOFF_MS = 30_000;
/** How a renewal ended. `transient` holds the error when the server could not be reached or was
 *  busy; the session is kept and a caller that needed the new token sees that error. */
type Renewal = { transient?: unknown };
const nowSeconds = () => Date.now() / 1000;
type SavedSession = SessionToken & {
  origin: string;
  userId: string | null;
  timezone?: string | null;
};
export type AccountReader = {
  origin: string;
  userId: string;
  get(path: string, query?: Record<string, string>): Promise<unknown>;
};
export type AccountConnection = AccountReader & {
  coachStream?(body: unknown, signal?: AbortSignal | null): Promise<Response>;
  streamExport?(write: (bytes: Uint8Array) => Promise<void>): Promise<void>;
  readonly timezone: string | null;
  post(path: string, body: unknown, query?: Record<string, string>): Promise<unknown>;
  put?(path: string, body: unknown): Promise<unknown>;
  patch?(path: string, body: unknown, query?: Record<string, string>): Promise<unknown>;
  delete?(path: string, body: unknown, query?: Record<string, string>): Promise<unknown>;
  media?(source: string): Promise<string>;
};
type Pending = { origin: string; verifier: string; state: string; createdAt: number };
export type AccountState = {
  status: 'loading' | 'signedOut' | 'signingIn' | 'checking' | 'signedIn' | 'storageError';
  profile: AccountProfile | null;
  hasSession: boolean;
  expiresAt: number | null;
  message: string | null;
  /** A browser sign-in has waited past the grace period, so the sign-in button may replace it. */
  attemptStale: boolean;
  /** #4721: another account's unsent changes, while the sign-in waits for an answer about them. */
  unsentSwitch?: UnsentChanges | null;
  /**
   * #5091: a sign-in that worked before expired. Not set by signing out, on a first start, by a
   * refused or switched-off account, or by a server that could not be reached.
   */
  ranOut?: boolean;
};
/**
 * "Retry account check" is for a saved session whose account could not be read: no profile yet, or
 * a check that failed and left a message. A signed-in account with its profile and no problem has
 * nothing to retry, so the button would only be noise.
 */
export function canRetryAccountCheck(
  state: Pick<AccountState, 'hasSession' | 'profile' | 'message'>,
): boolean {
  return state.hasSession && (state.profile === null || state.message !== null);
}
export type AuthPlatform = {
  client?: MobileClient;
  fetch?: typeof fetch;
  revokeSession?(origin: string, accessToken: string, refreshToken?: string): Promise<void>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  random(): Promise<string>;
  /** This install's label and random id, sent at sign-in so the account can list its devices
   *  (#3280). Optional: without it the device is listed as "Native app". */
  device?(): Promise<DeviceInfo>;
  challenge(verifier: string): Promise<string>;
  open(url: string): Promise<{ type: string; url?: string }>;
  appleSignIn?(
    nonce: string,
    state: string,
  ): Promise<{ identityToken: string; state: string | null; name?: string }>;
  dismiss(): void;
  /**
   * Removes what the phone keeps for an account outside the session, such as the home-screen
   * widget snapshot (#3279). Called whenever no account is signed in any more.
   */
  clearAccountData?(): void;
  /**
   * #3369. Wipes what the phone keeps in its local database for an account, queued writes included
   * (a user id), or for every account (null). Without it the phone cannot honour an admin reset, so
   * the session does not try.
   */
  wipeAccountData?(origin: string, userId: string | null): Promise<void>;
  holdsOtherAccountData?(origin: string, userId: string): Promise<boolean>;
  /** #4721: unsent changes of every account on the phone, leaving out `keepUserId`'s when given. */
  unsentAccountChanges?(origin: string, keepUserId: string | null): Promise<UnsentChanges>;
  /** #3396: wipe every account scope except this user's. */
  wipeOtherAccountData?(origin: string, userId: string): Promise<void>;
  /** The phone's owner changed: reset device-scoped state that belonged to the previous owner. */
  deviceOwnerChanged?(): Promise<void>;
};
const RESET_MESSAGE = 'Your account data was reset. Sign in again to start fresh.';

export function parseAuthCallback(
  raw: string,
  pending: Pending,
  callback: string = AUTH_CALLBACK,
): { token: string } | { error: string } {
  const url = new URL(raw);
  if (
    `${url.protocol}${url.pathname}` !== callback ||
    url.host ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll('state').length !== 1 ||
    url.searchParams.get('state') !== pending.state ||
    [...url.searchParams.keys()].some((key) => !['state', 'token', 'error'].includes(key))
  ) {
    throw new Error('Invalid sign-in return.');
  }
  const token = url.searchParams.get('token');
  const error = url.searchParams.get('error');
  if (
    token &&
    !error &&
    url.searchParams.getAll('token').length === 1 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)
  ) {
    return { token };
  }
  if (
    error &&
    !token &&
    url.searchParams.getAll('error').length === 1 &&
    ['account_pending', 'authentication_failed'].includes(error)
  ) {
    return { error };
  }
  throw new Error('Invalid sign-in return.');
}

/** Whether a callback carries the state of the attempt in progress. */
function isReplyTo(raw: string, pending: Pending): boolean {
  try {
    const states = new URL(raw).searchParams.getAll('state');
    return states.length === 1 && states[0] === pending.state;
  } catch {
    return false;
  }
}

export class AccountSession {
  private origin: string;
  private session: SavedSession | null = null;
  private pending: Pending | null = null;
  private generation = 0;
  /** #3806: bumped by every sign-out; a reader response started before one is discarded. */
  private signOuts = 0;
  private browserTimeout: ReturnType<typeof setTimeout> | null = null;
  private staleTimeout: ReturnType<typeof setTimeout> | null = null;
  private returnTimeout: ReturnType<typeof setTimeout> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  private listeners = new Set<(state: AccountState) => void>();
  private current: AccountState = {
    status: 'loading',
    profile: null,
    hasSession: false,
    expiresAt: null,
    message: null,
    attemptStale: false,
  };
  private api: ReturnType<typeof createApiClient>;
  private platform: AuthPlatform;
  readonly callback: string;
  private client: MobileClient;
  private events: { at: string; event: string; httpStatus?: number }[] = [];
  private reader: AccountConnection | null = null;
  private profileRequest: { generation: number; promise: Promise<void> } | null = null;
  private renewal: Promise<Renewal> | null = null;
  private renewBackoffUntil = 0;
  /** #3369: the account this phone's data belongs to and the admin reset it has wiped for. */
  private device: DeviceRecord | null = null;
  private ranOut = false;
  private staleRun: Promise<void> | null = null;
  /** #4721: the open question about another account's unsent changes. */
  private switchQuestion: { unsent: UnsentChanges; answer: (proceed: boolean) => void } | null = null;
  constructor(origin: string, platform: AuthPlatform) {
    this.platform = platform;
    this.client = platform.client ?? 'ios';
    this.callback = MOBILE_CALLBACKS[this.client];
    this.origin = backendOrigin(origin);
    this.api = createApiClient(
      this.origin,
      () => this.accessToken(),
      platform.fetch,
      (stale) => this.renewedToken(stale),
      this.epochOptions(),
    );
  }
  private epochOptions() {
    return {
      dataEpoch: () => epochHeader(this.device, this.origin, this.session?.userId ?? null),
      onDataEpochStale: () => void this.dataEpochStale(),
    };
  }
  private deviceDeps() {
    const wipe = this.platform.wipeAccountData?.bind(this.platform);
    return wipe
      ? {
          read: () => this.platform.get(DEVICE_RECORD_KEY),
          write: (value: string) => this.platform.set(DEVICE_RECORD_KEY, value),
          // #4964. Counted before the wipe starts, so a timer firing while it runs saves nothing.
          wipe: async (origin: string, accountId: string | null) => {
            noteAccountWipe();
            await wipe(origin, accountId);
          },
          holdsOtherAccounts: this.platform.holdsOtherAccountData?.bind(this.platform),
          wipeOthers: this.platform.wipeOtherAccountData?.bind(this.platform),
          ownerChanged: this.platform.deviceOwnerChanged?.bind(this.platform),
          unsentChanges: this.platform.unsentAccountChanges?.bind(this.platform),
        }
      : null;
  }
  /**
   * #3369. Settle this phone against the server's reset moment for the account that is signing in,
   * before any of the account's stores can be opened (its user id is not on the session yet).
   */
  private async settleDevice(
    userId: string,
    confirmWipe?: (unsent: UnsentChanges) => Promise<boolean>,
  ): Promise<'ok' | 'wiped' | 'declined'> {
    const deps = this.deviceDeps();
    if (!deps) return 'ok';
    const result = await reconcileDevice(
      { ...deps, confirmWipe },
      this.origin,
      userId,
      await this.api.dataEpoch(),
    );
    if (result.outcome === 'declined') return result.outcome;
    this.device = result.record;
    // A switch to another account, or a wipe, leaves nothing held from the one before. A plain resume
    // ('ok': same owner, same epoch) keeps them, so a Trial screen still paints at once (#4805).
    if (result.outcome === 'wiped') {
      noteAccountWipe();
      clearAccountCaches();
    }
    return result.outcome;
  }
  /** Waits for the person. A sign-in that has moved on in the meantime answers no. */
  private askToSwitch(unsent: UnsentChanges, generation: number, profile: AccountProfile | null) {
    if (generation !== this.generation) return Promise.resolve(false);
    return new Promise<boolean>((answer) => {
      this.switchQuestion = { unsent, answer };
      this.publish('checking', null, profile);
    });
  }
  answerAccountSwitch(proceed: boolean) {
    const question = this.switchQuestion;
    if (!question) return;
    this.switchQuestion = null;
    this.publish(this.current.status, this.current.message, this.current.profile);
    question.answer(proceed);
  }
  /**
   * The server refused a write because an admin reset this account after the phone last wiped.
   * Ask again, and if the phone is behind, wipe it and sign out so the stores reopen empty. One at
   * a time; a failure leaves the next 409 to try again.
   */
  private dataEpochStale(): Promise<void> {
    if (this.staleRun) return this.staleRun;
    const run = (async () => {
      const userId = this.session?.userId;
      if (!userId || !this.deviceDeps()) return;
      try {
        if ((await this.settleDevice(userId)) === 'wiped') await this.signOut(RESET_MESSAGE);
      } catch (error) {
        this.record('data_epoch_failed', error);
      }
    })().finally(() => {
      this.staleRun = null;
    });
    this.staleRun = run;
    return run;
  }
  /** Both tokens are past their time, as this phone's clock reads it. */
  private expired(session: Partial<SavedSession>) {
    const past = (at: unknown) => typeof at === 'number' && at <= nowSeconds();
    return past(session.expiresAt) && (!session.refreshToken || past(session.refreshExpiresAt));
  }
  /** #5091. Only words a card: a failed save never changes what happens to the sign-in. */
  private async setRanOut(value: boolean) {
    this.ranOut = value;
    try {
      await this.write(() =>
        value ? this.platform.set(RAN_OUT_KEY, this.origin) : this.platform.remove(RAN_OUT_KEY),
      );
    } catch (error) {
      this.record('ran_out_store_failed', error);
    }
  }
  /** #5263. No answer is no proof: whatever asked carries on as it would have. */
  private clockWrong() {
    return this.api.clockIsWrong().catch(() => false);
  }
  /** A session can make requests while its access token is live, or while it can renew one. */
  private usable(session: SavedSession | null): session is SavedSession {
    return !!session && (session.expiresAt > nowSeconds() || !!session.refreshToken);
  }
  /**
   * The access token for a request, renewed first when it is about to run out. Null when there is
   * no session (or it belongs to another user than `userId`). When renewal could not reach the
   * server and the token has already lapsed, the request fails, but the session and everything
   * saved on the phone stay; the next request tries again.
   */
  private async accessToken(userId?: string): Promise<string | null> {
    const current = this.session;
    if (!current || (userId !== undefined && current.userId !== userId)) {
      return null;
    }
    const lapsed = current.expiresAt <= nowSeconds();
    let renewed: Renewal = {};
    if (
      current.refreshToken &&
      current.expiresAt - nowSeconds() < RENEW_BEFORE_SECONDS &&
      // Early renewal backs off after a failure; a lapsed token always tries.
      (lapsed || Date.now() >= this.renewBackoffUntil)
    ) {
      renewed = await this.renew(current.accessToken);
    }
    const session = this.session;
    if (!session || (userId !== undefined && session.userId !== userId)) {
      return null;
    }
    if (session.expiresAt > nowSeconds()) {
      return session.accessToken;
    }
    if (session.refreshToken) {
      if (renewed.transient instanceof ClockError) throw renewed.transient;
      throw new Error('Could not renew the session. Check the connection and retry.');
    }
    return null;
  }
  /**
   * After a 401 on `stale`: a different, live token to retry with once, or null. When renewal could
   * not reach the server its error is thrown instead, so the caller reports a connection problem
   * rather than the 401, which would read as a session the server ended.
   */
  private async renewedToken(stale: string, userId?: string): Promise<string | null> {
    const { transient } = await this.renew(stale);
    if (transient !== undefined) {
      throw transient;
    }
    const session = this.session;
    return session &&
      (userId === undefined || session.userId === userId) &&
      session.accessToken !== stale &&
      session.expiresAt > nowSeconds()
      ? session.accessToken
      : null;
  }
  /**
   * Swap the refresh token for a new pair, once for every caller holding `stale`: concurrent
   * requests share one call, because presenting a refresh token twice revokes the device's sign-in.
   */
  private renew(stale: string): Promise<Renewal> {
    const session = this.session;
    if (!session?.refreshToken || session.accessToken !== stale) {
      return this.renewal ?? Promise.resolve({});
    }
    this.renewal ??= this.runRenewal(session).finally(() => {
      this.renewal = null;
    });
    return this.renewal;
  }
  private async runRenewal(session: SavedSession): Promise<Renewal> {
    const presented = session.refreshToken!;
    this.record('renew_started');
    let token: SessionToken;
    try {
      // #5263: a refresh token works once, and with a wrong clock the pair it buys looks expired
      // and is thrown away. So the clock is checked first. No backoff: once the date is put right
      // the next request renews.
      if (await this.api.clockIsWrong(RENEWAL_LIMITS)) {
        this.record('renew_clock_wrong');
        return { transient: new ClockError() };
      }
      // Signed out, or replaced, while the clock was being checked.
      if (this.session?.refreshToken !== presented) {
        return {};
      }
      token = await this.api.refreshSession(presented);
    } catch (error) {
      this.record('renew_failed', error);
      // Only our own refresh route saying no ends the session: a 400, 401 or 403 carrying its JSON
      // `{ error }` body (`validation`). Offline, a timeout, 429, 5xx, and a 4xx from a proxy or
      // captive portal (an HTML or empty body) keep the session and retry after the backoff.
      if (
        error instanceof ApiError &&
        error.validation &&
        [400, 401, 403].includes(error.status) &&
        this.session?.refreshToken === presented
      ) {
        // #5091: refused after its own time was up is a sign-in that ran out. Refused before that
        // was revoked or switched off.
        const expiredAt = session.refreshExpiresAt;
        if (session.userId && expiredAt !== undefined && expiredAt <= nowSeconds()) {
          await this.signOut(null, 'ranOut');
        } else {
          await this.signOut('Your session ended. Sign in again.');
        }
        return {};
      }
      this.renewBackoffUntil = Date.now() + RENEW_BACKOFF_MS;
      return { transient: error };
    }
    this.renewBackoffUntil = 0;
    try {
      await this.write(async () => {
        // Signed out, or another sign-in replaced the session, while the call was out.
        if (this.session?.refreshToken !== presented) {
          return;
        }
        const next: SavedSession = { ...this.session, ...token };
        // Memory first: the old refresh token is spent, so the new one must survive a failed write.
        this.session = next;
        await this.platform.set(SESSION_KEY, JSON.stringify(next));
      });
      this.record('renewed');
    } catch (error) {
      this.record('renew_store_failed', error);
    }
    if (this.session?.refreshToken === token.refreshToken) {
      this.publish(this.current.status, this.current.message, this.current.profile);
    }
    return {};
  }
  get state() {
    return this.current;
  }
  get dataReader(): AccountConnection | null {
    const userId = this.session?.userId;
    if (!userId || !this.usable(this.session)) {
      return null;
    }
    if (this.reader?.userId === userId) {
      return this.reader;
    }
    // A sign-in or an account switch starts the upload pacer afresh.
    uploadPacer.reset();
    const api = createApiClient(
      this.origin,
      () => this.accessToken(userId),
      this.platform.fetch,
      (stale) => this.renewedToken(stale, userId),
      this.epochOptions(),
    );
    const readTimezone = () => this.session?.timezone ?? null;
    // #3806: a response is the account's only while the same sign-in is live. Comparing the user id
    // alone let a response from before a sign-out through when the same account signed back in.
    const begin = () => this.signOuts;
    const ensure = (since: number) => {
      if (this.session?.userId !== userId || this.signOuts !== since) {
        throw new Error('The account changed during the request.');
      }
    };
    const guarded =
      <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
      async (...args: A): Promise<R> => {
        const since = begin();
        const value = await call(...args);
        ensure(since);
        return value;
      };
    this.reader = {
      origin: this.origin,
      userId,
      get timezone() {
        return readTimezone();
      },
      streamExport: async (write) => {
        const since = begin();
        await api.streamExport(async (bytes) => {
          ensure(since);
          await write(bytes);
        });
        ensure(since);
      },
      coachStream: async (body, signal) => {
        const since = begin();
        const response = await api.coachStream(body, signal);
        if (this.session?.userId !== userId || this.signOuts !== since) {
          await response.body?.cancel();
        }
        ensure(since);
        return response;
      },
      get: guarded((path: string, query?: Record<string, string>) => api.get(path, query)),
      post: (() => {
        const send = guarded((path: string, body: unknown, query?: Record<string, string>) =>
          api.post(path, body, query),
        );
        // #4469: what the push route answers paces every queue that uploads through it.
        return (path: string, body: unknown, query?: Record<string, string>) => {
          if (path !== '/api/sync/push') return send(path, body, query);
          const since = begin();
          return pacedPush(
            () => send(path, body, query),
            uploadPacer,
            () => this.session?.userId === userId && this.signOuts === since,
          );
        };
      })(),
      put: guarded((path: string, body: unknown) => api.put(path, body)),
      patch: guarded((path: string, body: unknown, query?: Record<string, string>) => api.patch(path, body, query)),
      delete: guarded((path: string, body: unknown, query?: Record<string, string>) => api.delete(path, body, query)),
      media: guarded((source: string) => api.media(source)),
    };
    return this.reader;
  }
  get diagnostics() {
    return {
      status: this.current.status,
      hasSession: this.session !== null,
      hasProfile: this.current.profile !== null,
      hasPending: this.pending !== null,
      events: [...this.events],
    };
  }
  private record(event: string, error?: unknown) {
    this.events.push({
      at: new Date().toISOString(),
      event,
      ...(error instanceof ApiError ? { httpStatus: error.status } : {}),
    });
    this.events = this.events.slice(-40);
  }
  subscribe(listener: (state: AccountState) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private publish(
    status: AccountState['status'],
    message: string | null = null,
    profile: AccountProfile | null = null,
  ) {
    this.record(`state_${status}`);
    this.current = {
      status,
      message,
      profile,
      hasSession: this.session !== null,
      expiresAt: this.session?.expiresAt ?? null,
      attemptStale: status === 'signingIn' && this.stale,
      unsentSwitch: this.switchQuestion?.unsent ?? null,
      ranOut: this.ranOut,
    };
    this.listeners.forEach((listener) => listener(this.current));
  }
  private get stale() {
    return this.pending !== null && Date.now() - this.pending.createdAt >= STUCK_ATTEMPT_GRACE;
  }
  private clearAttemptTimers() {
    for (const key of ['browserTimeout', 'staleTimeout', 'returnTimeout'] as const) {
      if (this[key]) {
        clearTimeout(this[key]);
        this[key] = null;
      }
    }
  }
  /** Expiry, and the moment the sign-in button may replace the attempt. */
  private startAttemptTimers(pending: Pending) {
    const age = Date.now() - pending.createdAt;
    this.browserTimeout = setTimeout(() => {
      void this.cancel('Sign-in expired. Start again.');
    }, TRANSACTION_AGE - age);
    this.staleTimeout = setTimeout(() => {
      if (this.pending === pending && this.current.status === 'signingIn') {
        this.publish('signingIn');
      }
    }, Math.max(0, STUCK_ATTEMPT_GRACE - age));
  }
  private write(operation: () => Promise<unknown>) {
    const result = this.writes.then(operation);
    this.writes = result.catch(() => undefined);
    return result;
  }
  private validPending(value: unknown): value is Pending {
    const pending = value as Partial<Pending> | null;
    return (
      !!pending &&
      pending.origin === this.origin &&
      typeof pending.verifier === 'string' &&
      RANDOM_RE.test(pending.verifier) &&
      typeof pending.state === 'string' &&
      RANDOM_RE.test(pending.state) &&
      typeof pending.createdAt === 'number' &&
      pending.createdAt <= Date.now() &&
      pending.createdAt > Date.now() - TRANSACTION_AGE
    );
  }
  async initialize(initialUrl: string | null) {
    this.record(
      initialUrl?.startsWith(this.callback.split(':')[0] + ':')
        ? 'initialize_callback'
        : 'initialize',
    );
    const generation = ++this.generation;
    try {
      const [stored, savedPending, savedDevice, savedRanOut] = await Promise.all([
        this.platform.get(SESSION_KEY),
        this.platform.get(PENDING_KEY),
        this.platform.get(DEVICE_RECORD_KEY),
        this.platform.get(RAN_OUT_KEY),
      ]);
      this.ranOut = savedRanOut === this.origin;
      this.device = parseDeviceRecord(savedDevice);
      const raw = stored ? (JSON.parse(stored) as Partial<SavedSession>) : null;
      if (generation !== this.generation) {
        return;
      }
      const wellFormed =
        !!raw &&
        raw.origin === this.origin &&
        typeof raw.accessToken === 'string' &&
        raw.accessToken.length > 0 &&
        raw.accessToken.length <= 16_384 &&
        typeof raw.expiresAt === 'number' &&
        Number.isSafeInteger(raw.expiresAt) &&
        (raw.refreshToken === undefined ||
          (typeof raw.refreshToken === 'string' &&
            REFRESH_TOKEN_RE.test(raw.refreshToken) &&
            typeof raw.refreshExpiresAt === 'number' &&
            Number.isSafeInteger(raw.refreshExpiresAt))) &&
        (raw.userId === null || typeof raw.userId === 'string') &&
        (raw.timezone == null || typeof raw.timezone === 'string');
      // #5263: one that only looks expired because the date is wrong is kept.
      const keep =
        wellFormed &&
        (raw.expiresAt! > nowSeconds() ||
          (raw.refreshToken !== undefined && raw.refreshExpiresAt! > nowSeconds()) ||
          (await this.clockWrong()));
      if (generation !== this.generation) {
        return;
      }
      if (keep) {
        this.session = raw as SavedSession;
      } else {
        if (raw && raw.origin === this.origin && raw.userId && this.expired(raw)) {
          await this.setRanOut(true);
        }
        this.clearAccountData();
        await this.write(() => this.platform.remove(SESSION_KEY));
      }
      const pending: unknown = savedPending ? JSON.parse(savedPending) : null;
      if (generation !== this.generation) {
        return;
      }
      this.pending = this.validPending(pending) ? pending : null;
      if (initialUrl?.startsWith(this.callback.split(':')[0] + ':') && this.pending) {
        const restored = this.pending;
        await this.complete(initialUrl);
        // The link was not this attempt's reply (#4904): the attempt still waits for its own.
        if (this.pending === restored && generation === this.generation) {
          if (this.session) {
            await this.refresh();
          } else {
            this.startAttemptTimers(restored);
            this.publish('signingIn');
          }
        }
      } else {
        this.pending = null;
        if (savedPending) {
          await this.write(() => this.platform.remove(PENDING_KEY));
        }
        if (generation !== this.generation) {
          return;
        }
        if (this.session) {
          await this.refresh();
        } else {
          this.publish(
            'signedOut',
            savedPending ? 'The previous sign-in was interrupted. Start again.' : null,
          );
        }
      }
    } catch (failure) {
      if (generation !== this.generation) {
        return;
      }
      this.session = null;
      this.pending = null;
      this.clearAccountData();
      this.publish(
        'signedOut',
        failureNotice(
          'Could not read secure sign-in storage. Unlock your phone and try again; if it keeps happening, close and reopen the app.',
          failure,
        ),
      );
    }
  }
  private async saveSession(
    token: SessionToken,
    generation: number,
    userId: string | null = null,
  ) {
    const session: SavedSession = { ...token, origin: this.origin, userId };
    await this.write(() => this.platform.set(SESSION_KEY, JSON.stringify(session)));
    if (generation !== this.generation) {
      return;
    }
    this.session = session;
    uploadPacer.reset();
    this.record('session_saved');
    await this.refresh();
  }
  async signInWithApple() {
    this.record('apple_requested');
    const link = this.session !== null;
    if (
      !this.platform.appleSignIn ||
      !['signedOut', 'signedIn'].includes(this.current.status)
    ) {
      return;
    }
    if (link && !this.usable(this.session)) {
      await this.signOutExpired();
      return;
    }
    const generation = ++this.generation;
    const previousProfile = this.current.profile;
    const previousUserId = this.session?.userId ?? null;
    this.publish('signingIn', null, previousProfile);
    try {
      const state = await this.platform.random();
      const attempt = await this.api.beginApple(link);
      if (generation !== this.generation) {
        return;
      }
      const credential = await this.platform.appleSignIn(attempt.nonce, state);
      if (generation !== this.generation) {
        return;
      }
      if (credential.state !== state || !credential.identityToken) {
        throw new Error('Invalid Apple response.');
      }
      this.publish('checking', null, previousProfile);
      const token = await this.api.completeApple(
        attempt.attemptId,
        credential.identityToken,
        credential.name,
        link,
      );
      if (generation !== this.generation) {
        return;
      }
      await this.saveSession(token, generation, previousUserId);
    } catch (error) {
      this.record('apple_failed', error);
      if (generation !== this.generation) {
        return;
      }
      const cancelled =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ERR_REQUEST_CANCELED';
      if (error instanceof ApiError && error.code === 'account_pending' && this.ranOut) {
        await this.setRanOut(false);
      }
      const clock = error instanceof ExpiredOnArrival && (await this.clockWrong());
      if (generation !== this.generation) {
        return;
      }
      const message = clock
        ? CLOCK_MESSAGE
        : cancelled
        ? 'Apple sign-in cancelled.'
        : error instanceof ApiError && error.code === 'account_pending'
          ? 'Your account is awaiting approval.'
          : error instanceof ApiError && error.status === 409
            ? 'Sign in with the account you already use, then connect Apple from Settings.'
            : error instanceof ApiError && error.status === 429
              ? 'Too many sign-in attempts. Wait a few minutes and try again.'
              : 'Could not complete Apple sign-in. Try again.';
      this.publish(link && this.session ? 'signedIn' : 'signedOut', message, previousProfile);
    }
  }
  async signIn() {
    this.record('browser_requested');
    if (this.current.status === 'signingIn' && !this.session && this.stale) {
      // The browser never reported back: drop the old attempt (its verifier and state die with it,
      // so a late callback for it fails the state check) and fall through to a fresh one.
      this.record('attempt_replaced');
      await this.cancel(null);
    }
    if (this.current.status !== 'signedOut' || this.session) {
      return;
    }
    const generation = ++this.generation;
    this.publish('signingIn');
    try {
      const verifier = await this.platform.random();
      const state = await this.platform.random();
      const challenge = await this.platform.challenge(verifier);
      if (generation !== this.generation) {
        return;
      }
      const pending = { origin: this.origin, verifier, state, createdAt: Date.now() };
      if (!this.validPending(pending) || !RANDOM_RE.test(challenge)) {
        throw new Error('Invalid randomness.');
      }
      await this.write(() => this.platform.set(PENDING_KEY, JSON.stringify(pending)));
      if (generation !== this.generation) {
        return;
      }
      this.pending = pending;
      this.startAttemptTimers(pending);
      const url = new URL('/mobile-signin/begin', this.origin);
      url.search = new URLSearchParams({ client: this.client, challenge, state }).toString();
      const result = await this.platform.open(url.toString());
      this.record(
        result.type === 'success'
          ? 'browser_success'
          : result.type === 'cancel'
            ? 'browser_cancelled'
            : 'browser_dismissed',
      );
      if (generation !== this.generation || this.pending !== pending) {
        return;
      }
      if (result.type === 'success' && result.url) {
        await this.complete(result.url);
      } else {
        await this.cancel('Sign-in cancelled.');
      }
    } catch (error) {
      this.record('browser_failed', error);
      if (generation === this.generation) {
        await this.cancel('Could not complete sign-in. Start again.');
      }
    }
  }
  async complete(rawUrl: string) {
    this.record('callback_received');
    const pending = this.pending;
    if (!pending) {
      this.record('callback_without_attempt');
      return;
    }
    let result: ReturnType<typeof parseAuthCallback>;
    try {
      if (!this.validPending(pending)) {
        throw new Error('Expired transaction.');
      }
      // #4904: another attempt's reply, or a link that is no reply at all, is dropped. Anything on
      // the phone can open this scheme, so it must not end the sign-in in progress.
      if (!isReplyTo(rawUrl, pending)) {
        this.record('callback_rejected');
        return;
      }
      result = parseAuthCallback(rawUrl, pending, this.callback);
    } catch {
      this.record('callback_rejected');
      await this.cancel('The sign-in return did not match this attempt. Start again.');
      return;
    }
    this.pending = null;
    this.clearAttemptTimers();
    const generation = ++this.generation;
    this.publish('checking');
    try {
      await this.write(() => this.platform.remove(PENDING_KEY));
      if (generation !== this.generation) {
        return;
      }
      if ('error' in result) {
        this.record(`callback_${result.error}`);
        if (result.error === 'account_pending' && this.ranOut) await this.setRanOut(false);
        this.publish(
          'signedOut',
          result.error === 'account_pending'
            ? 'Your account is awaiting approval.'
            : 'Authentication failed. Start sign-in again.',
        );
        return;
      }
      this.record('exchange_started');
      // A device the platform cannot name is still signed in; it just lists under the default.
      const device = await this.platform.device?.().catch(() => undefined);
      const token = await this.api.exchange(result.token, pending.verifier, device);
      this.record('exchange_succeeded');
      if (generation !== this.generation) {
        return;
      }
      await this.saveSession(token, generation);
    } catch (error) {
      this.record('exchange_failed', error);
      if (generation !== this.generation) {
        return;
      }
      const clock = error instanceof ExpiredOnArrival && (await this.clockWrong());
      if (generation !== this.generation) {
        return;
      }
      this.publish(
        'signedOut',
        clock
          ? CLOCK_MESSAGE
          : error instanceof ApiError && error.status === 429
            ? 'Too many sign-in attempts. Wait a few minutes and try again.'
            : 'Could not exchange or save the session. Start sign-in again.',
      );
    }
  }
  refresh(): Promise<void> {
    if (!this.session) {
      return Promise.resolve();
    }
    if (!this.usable(this.session)) {
      return this.signOutExpired();
    }
    if (this.profileRequest?.generation === this.generation) {
      return this.profileRequest.promise;
    }
    const generation = ++this.generation;
    const profile = this.current.profile;
    this.publish('checking', null, profile);
    const promise = this.verifyProfile(generation, profile).finally(() => {
      if (this.profileRequest?.generation === generation) {
        this.profileRequest = null;
      }
    });
    this.profileRequest = { generation, promise };
    return promise;
  }
  private async verifyProfile(generation: number, previousProfile: AccountProfile | null) {
    this.record('profile_started');
    try {
      const profile = await this.api.profile();
      if (generation !== this.generation || !this.session) {
        return;
      }
      if (this.session.userId && this.session.userId !== profile.id) {
        await this.signOut('The account did not match the saved session. Sign in again.');
        return;
      }
      // #3369: before the user id goes on the session, which is what opens the account's stores. A
      // phone behind an admin reset, or last used by another account, is wiped here. If stores were
      // already open (a saved session found at launch) they are not trusted: sign in again.
      const storesOpen = this.session.userId !== null;
      // #4721: only a new sign-in is asked about another account's unsent changes. Until it is
      // answered the session has no user id, so no store opens, and a restart asks again.
      const settled = await this.settleDevice(
        profile.id,
        storesOpen ? undefined : (unsent) => this.askToSwitch(unsent, generation, previousProfile),
      );
      if (settled === 'declined') {
        // Go back: signed out, with the other account's data as it was.
        // Not a sign-out of the person's: an earlier expiry still holds for the data on the phone.
        if (generation === this.generation) await this.signOut(null, this.ranOut ? 'ranOut' : 'chosen');
        return;
      }
      if (settled === 'wiped' && storesOpen) {
        if (generation === this.generation) await this.signOut(RESET_MESSAGE);
        return;
      }
      if (generation !== this.generation || !this.session) {
        return;
      }
      // Built inside the write queue from the session as it is then, so a renewal that finished
      // while the profile was loading is kept rather than overwritten with the spent token.
      await this.write(async () => {
        if (!this.session || generation !== this.generation) {
          return;
        }
        const session = { ...this.session, userId: profile.id, timezone: profile.timezone };
        await this.platform.set(SESSION_KEY, JSON.stringify(session));
        if (generation === this.generation) {
          this.session = session;
        }
      });
      if (generation !== this.generation) {
        return;
      }
      if (this.ranOut) await this.setRanOut(false);
      if (generation !== this.generation) {
        return;
      }
      this.record('profile_verified');
      this.publish('signedIn', null, profile);
    } catch (error) {
      this.record('profile_failed', error);
      if (generation !== this.generation) {
        return;
      }
      // Only our own JSON 401 (`{ error: 'Unauthorized' }`) ends the session; a proxy or captive
      // portal answering 401 with an HTML or empty page does not.
      if (error instanceof ApiError && error.status === 401 && error.validation) {
        await this.signOut('Your session ended. Sign in again.');
      } else {
        this.publish(
          'signedIn',
          error instanceof ClockError
            ? CLOCK_MESSAGE
            : error instanceof ApiError && error.status === 403
            ? 'Your account cannot access this backend. Contact the account administrator or sign out.'
            : error instanceof ApiError && error.status === 429
              ? 'Too many requests. Wait a moment, then retry.'
              : 'Could not verify your account. Check the connection and retry. Your saved session is retained.',
          previousProfile,
        );
      }
    }
  }
  /** The app came back to the foreground; an attempt still waiting after a short moment is dead. */
  returnedToForeground() {
    const pending = this.pending;
    if (this.current.status !== 'signingIn' || !pending || this.returnTimeout) {
      return;
    }
    this.returnTimeout = setTimeout(() => {
      this.returnTimeout = null;
      if (this.pending === pending && this.current.status === 'signingIn') {
        this.record('attempt_cleared_on_return');
        void this.cancel("Sign-in didn't finish. Try again.");
      }
    }, FOREGROUND_CALLBACK_WAIT);
  }
  async cancel(message: string | null = 'Sign-in cancelled.') {
    const generation = ++this.generation;
    this.pending = null;
    this.clearAttemptTimers();
    try {
      this.platform.dismiss();
    } catch {}
    try {
      await this.write(() => this.platform.remove(PENDING_KEY));
      if (generation === this.generation) {
        this.publish(this.session ? 'signedIn' : 'signedOut', message, this.current.profile);
      }
    } catch (failure) {
      if (generation === this.generation) {
        this.publish(
          'storageError',
          failureNotice(
            'Could not clear the interrupted sign-in. Retry on an unlocked phone.',
            failure,
          ),
        );
      }
    }
  }
  private clearAccountData() {
    uploadPacer.reset();
    // #4803. The in-memory reads held per account for the run go with the account's scope.
    clearAccountCaches();
    try {
      this.platform.clearAccountData?.();
    } catch {}
  }
  private async signOutExpired() {
    const session = this.session;
    const generation = this.generation;
    const wrong = await this.clockWrong();
    if (generation !== this.generation || this.session !== session) return;
    if (wrong) {
      this.publish('signedIn', CLOCK_MESSAGE, this.current.profile);
      return;
    }
    return this.session?.userId
      ? this.signOut(null, 'ranOut')
      : this.signOut('Your session expired. Sign in again.');
  }
  /**
   * `why` is 'chosen' when the person signed out, which forgets an earlier expiry and waits for the
   * server to end the sign-in; 'ranOut' remembers this one (#5091).
   */
  async signOut(
    message: string | null = null,
    why: 'chosen' | 'ranOut' | 'other' = message === null ? 'chosen' : 'other',
  ) {
    const previous = this.session;
    this.signOuts += 1;
    const generation = ++this.generation;
    this.session = null;
    this.pending = null;
    this.clearAttemptTimers();
    // A sign-out while the question is open answers it: nothing is wiped.
    this.switchQuestion?.answer(false);
    this.switchQuestion = null;
    if (why === 'ranOut') this.ranOut = true;
    if (why === 'chosen') this.ranOut = false;
    this.publish('checking');
    try {
      this.platform.dismiss();
    } catch {}
    this.clearAccountData();
    // #4904: every sign-out ends the sign-in on the server, not only the one the person taps. It starts before the
    // secure-storage write, so a failed write can't skip it; a forced sign-out (message set) never waits for it.
    const revoke =
      previous && this.platform.revokeSession
        ? this.platform.revokeSession(previous.origin, previous.accessToken, previous.refreshToken).catch(() => {})
        : null;
    try {
      if (why !== 'other') await this.setRanOut(why === 'ranOut');
      await this.write(async () => {
        await this.platform.remove(SESSION_KEY);
        await this.platform.remove(PENDING_KEY);
      });
      if (generation === this.generation) {
        this.publish(this.session ? 'signedIn' : 'signedOut', message, this.current.profile);
      }
      if (why === 'chosen' && revoke) await revoke;
    } catch (failure) {
      if (generation === this.generation) {
        this.publish(
          'storageError',
          failureNotice(
            'Sign-in is cleared in memory, but secure storage could not be cleared. Retry sign-out before closing the app.',
            failure,
          ),
        );
      }
    }
  }
}
