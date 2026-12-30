import { AI_DAILY_LIMIT_MESSAGE, AI_PAUSED_CODE, AI_PAUSED_MESSAGE, aiPausedMessage } from '@trainingai/shared/ai-paused-notice';
import { reportError } from '../../../core/reporting/index.ts';
import { connectivity } from '../../../core/sync/Connectivity.ts';
import { EXPIRED_LIMITS, failureLine, isClockFarOff, type ClockLimits } from '../../../core/sync/clock.ts';
import { isAllowedLocalHttp } from '../../../core/network/local-backend.ts';
import { REFRESH_TOKEN_RE } from '@trainingai/shared/auth/refresh-token';
import { APP_BUILD_HEADER, APP_VERSION_HEADER } from '@trainingai/shared/native-min-build';
import { nativeAppVersion, nativeBuildCode } from '../../../integrations/app-info/platform';

export class ApiError extends Error {
  status: number;
  code?: string;
  /** Set only for the AI-paused 503: the fixed sentence a screen may show as it is. */
  notice?: string;
  /** The `/api/` path that failed, when the client made the request. */
  path?: string;
  /**
   * A 400 whose body is our own validation error (JSON with a string `error`, the shape every route
   * answers a failed schema with). A 400 without it is a proxy or gateway page, not the server.
   */
  validation: boolean;
  /**
   * The server's own `error` sentence for a refused request (at most 200 characters), for the few
   * screens that show it as written, such as a wrong current password (#3882). Never the paused
   * notice, and never put into `message`, which is what gets reported.
   */
  serverMessage?: string;
  /**
   * A 409 whose body says `busy: true` (#4084): the server gave up waiting for a lock another save
   * held and changed nothing, so the request is still good and can be sent again. An older server
   * sends no flag, which reads as false.
   */
  busy = false;
  /** A 503 whose body says `unavailable: true`: the route says the outside service did not answer. */
  unavailable = false;
  /** #4469: the server's `Retry-After` on this answer, in milliseconds, when it sent whole seconds. */
  retryAfterMs?: number;
  constructor(status: number, code?: string, notice?: string, path?: string, validation = false, serverMessage?: string) {
    super(`TrainingAi request failed (${status}).`);
    this.status = status;
    this.code = code;
    this.notice = notice;
    this.path = path;
    this.validation = validation;
    this.serverMessage = serverMessage;
  }
}
/** A sign-in reply whose token is already past its time on this phone's clock. */
export class ExpiredOnArrival extends Error {
  constructor() {
    super('Invalid session response.');
  }
}
/** The server took a push but refused this item for good, in the body of a 200. */
export class UploadRejected extends Error {
  constructor() {
    super('Upload not accepted.');
  }
}
/**
 * A 400 in our own validation shape (JSON with a string `error`). The one rule every queue uses to
 * decide that a 400 is the server refusing this write; a 400 from a proxy or gateway is not.
 */
export function isValidationRejection(error: unknown): boolean {
  return error instanceof ApiError && error.status === 400 && error.validation;
}
/**
 * The server answered a write with a 4xx in its own JSON error, so it refused this request itself:
 * 400 and 413 from the validation, 404 for a row it does not hold, 401 and 403 from the auth gates.
 * 429 is the rate limit, and a busy 409 is "try again": neither says anything about the write. A 4xx from a proxy or gateway (an HTML
 * or empty body) is not this and is retried without counting.
 */
export function isRefusedByServer(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.validation &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 429 &&
    // A 409 `busy: true` is "try again", not a refusal of this write (#4098): a queue retries it with
    // its normal backoff and never counts it toward setting the change aside.
    !error.busy
  );
}
/**
 * The server's own auth gate said no: a 401 or 403 carrying its JSON error. A 401 or 403 from a
 * proxy or captive portal (an HTML or empty body) is not this, and a store must treat it as a
 * transient failure: keep what it holds and retry on the next refresh.
 */
export function isAuthRefusal(error: unknown): error is ApiError {
  return (
    error instanceof ApiError && error.validation && (error.status === 401 || error.status === 403)
  );
}
/**
 * The server will never take this write, so retrying it only blocks the queue: its own validation
 * 400, a 422, or a push it answered 200 with this item's rejection. A 400 from anything else (an
 * HTML proxy page, an empty body) says nothing about the write and is retried like any failure.
 */
export function isRejectedForGood(error: unknown): boolean {
  return (
    error instanceof UploadRejected ||
    isValidationRejection(error) ||
    (error instanceof ApiError && error.status === 422)
  );
}
/**
 * The server answered, in its own JSON, that there is nothing to answer: /api/sleep-verdict and
 * /api/readiness-verdict send a 404 `{ error }` when no verdict was announced for that date. Waiting
 * will not change it. An HTML or empty 404 (a proxy, or a server without the route) is not this.
 */
export function isNothingToAnswer(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.validation;
}
/**
 * The error for a failed response whose body (already parsed, or null) may be the paused notice.
 * Only the fixed sentence is kept, never the body's own text.
 */
function failedRequest(path: string, status: number, body: unknown, code?: string) {
  const error = (body as { error?: unknown } | null)?.error;
  const paused = aiPausedMessage(status, body);
  // Still only a fixed sentence: the daily limit's own (#4631), which says when AI comes back.
  if (paused !== null) {
    const notice = paused === AI_DAILY_LIMIT_MESSAGE ? AI_DAILY_LIMIT_MESSAGE : AI_PAUSED_MESSAGE;
    return new ApiError(status, AI_PAUSED_CODE, notice, path);
  }
  const failure = new ApiError(
    status,
    code,
    undefined,
    path,
    typeof error === 'string' && error.length > 0,
    typeof error === 'string' && error.length > 0 && error.length <= 200 ? error : undefined,
  );
  failure.busy = status === 409 && (body as { busy?: unknown } | null)?.busy === true;
  failure.unavailable = status === 503 && (body as { unavailable?: unknown } | null)?.unavailable === true;
  return failure;
}
/** The paused sentence for an AI failure, else the caller's own line. Never any other server text. */
export function aiFailureText(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.notice) return error.notice;
  // A Coach reply that fails after the stream opened arrives as an error part holding the sentence.
  if (error instanceof Error && error.message === AI_DAILY_LIMIT_MESSAGE) return AI_DAILY_LIMIT_MESSAGE;
  if (error instanceof Error && error.message === AI_PAUSED_MESSAGE) return AI_PAUSED_MESSAGE;
  return failureLine(error, fallback);
}
/**
 * #3724. This build's versionCode and versionName, read from the installed APK, sent on every call
 * so the server can tell which builds still call it. A value that is not short printable ASCII is
 * left out rather than sent, since a header cannot carry it.
 */
export function appIdentityHeaders(
  build: string = nativeBuildCode,
  version: string = nativeAppVersion,
): Record<string, string> {
  const safe = (value: string) => /^[\x21-\x7e]{1,40}$/.test(value);
  return {
    ...(safe(build) ? { [APP_BUILD_HEADER]: build } : {}),
    ...(safe(version) ? { [APP_VERSION_HEADER]: version } : {}),
  };
}
export function backendOrigin(baseUrl: string): string {
  const base = new URL(baseUrl);
  if (
    (base.protocol !== 'https:' && !isAllowedLocalHttp(base)) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    base.pathname !== '/'
  ) {
    throw new Error(
      'Configure an HTTPS backend origin without credentials, paths, queries or fragments.',
    );
  }
  return base.origin;
}

export type AccountProfile = {
  id: string;
  email: string;
  name: string | null;
  timezone: string | null;
  signInProviders: ('apple' | 'google')[];
  /** Absent from a server that does not say (#4573); the screen then behaves as if there is one. */
  hasPassword?: boolean;
};
/** What this install tells the server about itself at sign-in (#3280), for the device list. */
export type DeviceInfo = { label?: string; id?: string };
export type SessionToken = {
  accessToken: string;
  expiresAt: number;
  /** Absent on sessions saved before #2076; those last until `expiresAt` and cannot renew. */
  refreshToken?: string;
  refreshExpiresAt?: number;
};
export { REFRESH_TOKEN_RE };

/**
 * `renew` is asked for a new access token after a 401 on the token it is given. The request is
 * sent again once with what it returns; null, the same token or a second 401 ends it.
 */
/** The longest an export may run in all, however steadily it is arriving (#4483). */
export const EXPORT_TOTAL_LIMIT_MS = 30 * 60_000;

export function createApiClient(
  baseUrl: string,
  getToken: () => Promise<string | null>,
  fetcher?: typeof fetch,
  renew?: (stale: string) => Promise<string | null>,
  /**
   * #3369. `dataEpoch` is the `X-Data-Epoch` value this phone claims for the signed-in account
   * (`device-record.ts`); every write carries it. `onDataEpochStale` runs when the server answers a
   * write 409 `data-epoch-stale`: an admin reset the account since this phone last wiped.
   */
  epoch?: { dataEpoch?: () => string | null; onDataEpochStale?: () => void },
) {
  const base = backendOrigin(baseUrl);
  const staleEpoch = (status: number, value: { error?: unknown } | null) => {
    if (status === 409 && value?.error === 'data-epoch-stale') epoch?.onDataEpochStale?.();
  };
  async function request(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body?: unknown,
    authenticated = method === 'GET',
    query?: Record<string, string>,
    format: 'json' | 'ndjson' = 'json',
    write?: (bytes: Uint8Array) => Promise<void>,
  ): Promise<unknown> {
    if (!/^\/api\/[a-zA-Z0-9/_-]+$/.test(path)) {
      throw new Error('Expected a relative /api/ path.');
    }
    const token = authenticated ? await getToken() : null;
    if (authenticated && !token) {
      throw new Error('Sign in before contacting TrainingAi.');
    }
    const controller = new AbortController();
    const slow = [
      '/api/nutrition/scan',
      '/api/nutrition/meal-plans/generate',
      '/api/daily-digest',
      '/api/session-explain/insight',
      '/api/nutrition-goals/recommend',
      '/api/generate-program',
      '/api/builder-chat',
      '/api/exercises/generate',
      '/api/workout-review/session/',
      '/api/ai-periodization/session/',
      // The admin data jobs read and rewrite history in one request; a client timeout would read as
      // a failure while the server went on to commit.
      '/api/admin/backfill-',
      '/api/admin/rederive-',
      '/api/admin/reencode-',
      '/api/admin/recompute-',
    ].some((prefix) => path.startsWith(prefix));
    // An admin reset or delete runs one transaction whose statements the server allows 120 s each (a
    // ring-heavy account cascades through hundreds of thousands of rows in one statement), so the
    // whole request can take longer. Cut off sooner, it would read as a failure while the server
    // went on to commit, and a self-reset would never sign out.
    const wipe =
      path === '/api/admin/users/reset-data' || (path === '/api/admin/users' && method === 'DELETE');
    // #3913: an aborted fetch does not always settle on Android, and a request that never settles
    // holds every later load of the same view behind it until the app restarts. This settles it.
    let expire: (error: Error) => void = () => {};
    const expired = new Promise<never>((_, reject) => {
      expire = reject;
    });
    const limit =
      path === '/api/export' ? 120000 : wipe ? 130_000 : slow ? 65_000 : 15_000;
    let over = false;
    const fire = () => {
      over = true;
      controller.abort();
      const error = new Error('The request timed out.');
      error.name = 'TimeoutError';
      expire(error);
    };
    let timeout = setTimeout(fire, limit);
    // #4483: the export is a long download, so its limit is silence, not total time. Each chunk that
    // arrives starts the wait again; every other request keeps its one fixed timer.
    const idle = path === '/api/export';
    // Silence is the export's limit, but not its only one: a stream that trickles for ever is cut
    // after half an hour, far beyond any real export.
    const cap = idle ? setTimeout(fire, EXPORT_TOTAL_LIMIT_MS) : undefined;
    const touch = () => {
      if (!idle || over) return;
      clearTimeout(timeout);
      timeout = setTimeout(fire, limit);
    };
    const attempt = async () => {
      const url = new URL(path, base);
      if (query) {
        url.search = new URLSearchParams(query).toString();
      }
      const send = (bearer: string | null) =>
        (fetcher ?? fetch)(url, {
          method,
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          headers: {
            Accept:
              path === '/api/session-explain/insight'
                ? 'text/plain'
                : format === 'ndjson'
                  ? 'application/x-ndjson'
                  : 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...appIdentityHeaders(),
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
            ...(method !== 'GET' && epoch?.dataEpoch?.() ? { 'X-Data-Epoch': epoch.dataEpoch()! } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      let response = await send(token);
      connectivity.reached();
      if (response.status === 401 && token && renew) {
        const fresh = await renew(token);
        if (fresh && fresh !== token) {
          await response.body?.cancel().catch(() => {});
          response = await send(fresh);
        }
      }
      if (!response.ok) {
        let code: string | undefined;
        let value: { error?: unknown } | null = null;
        if (response.headers.get('content-type')?.includes('application/json')) {
          value = (await response.json().catch(() => null)) as { error?: unknown } | null;
          staleEpoch(response.status, value);
          if (typeof value?.error === 'string' && /^[a-z_]{1,64}$/.test(value.error)) {
            code = value.error;
          }
        }
        const failure = failedRequest(path, response.status, value, code);
        const wait = response.headers.get('retry-after')?.trim();
        if (wait && /^\d{1,6}$/.test(wait)) failure.retryAfterMs = Number(wait) * 1000;
        throw failure;
      }
      if (path === '/api/session-explain/insight') {
        if (!response.headers.get('content-type')?.includes('text/plain'))
          throw new Error('The workout insight is unavailable.');
        const text = await response.text();
        if (text.includes('[[AI_STREAM_ERROR]]'))
          throw new Error('The workout insight was cut short. Try again.');
        return text;
      }
      if (response.status === 204 && format === 'json') {
        return undefined;
      }
      if (format === 'ndjson') {
        if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
          throw new Error('Expected a data export from TrainingAi.');
        }
        if (!write || !response.body) {
          throw new Error('Streaming export is unavailable.');
        }
        const reader = response.body.getReader();
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) {
              break;
            }
            touch();
            await write(part.value);
            touch();
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        return;
      }
      if (!response.headers.get('content-type')?.includes('application/json')) {
        throw new Error('Expected JSON from TrainingAi.');
      }
      return await response.json();
    };
    try {
      return await Promise.race([attempt(), expired]);
    } catch (error) {
      // An error status is an answer. Only a request that never reached the server says the network
      // is down; a timeout does not (a slow route on a working network times out too).
      if (error instanceof ApiError) connectivity.reached();
      else connectivity.failed(error);
      // Every screen's server faults pass here, so they are reported once, with their path. The
      // reporter skips offline, auth and other expected failures, and its own intake.
      if (path !== '/api/client-error') reportError(error, { apiPath: path });
      throw error;
    } finally {
      over = true;
      clearTimeout(timeout);
      clearTimeout(cap);
    }
  }
  return {
    async coachStream(body: unknown, signal?: AbortSignal | null): Promise<Response> {
      const token = await getToken();
      if (!token) {
        throw new Error('Sign in before contacting TrainingAi.');
      }
      const send = (bearer: string) =>
        (fetcher ?? fetch)(new URL('/api/coach', base), {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          headers: {
            Accept: 'text/event-stream',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearer}`,
            ...(epoch?.dataEpoch?.() ? { 'X-Data-Epoch': epoch.dataEpoch()! } : {}),
          },
          body: JSON.stringify(body),
          signal,
        });
      let response = await send(token);
      if (response.status === 401 && renew) {
        const fresh = await renew(token);
        if (fresh && fresh !== token) {
          await response.body?.cancel().catch(() => {});
          response = await send(fresh);
        }
      }
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        staleEpoch(response.status, failure as { error?: unknown } | null);
        throw failedRequest('/api/coach', response.status, failure);
      }
      if (
        !response.headers.get('content-type')?.includes('text/event-stream') ||
        !response.body
      ) {
        throw new Error('Coach could not start a reply. Please retry.');
      }
      return response;
    },
    async streamExport(write: (bytes: Uint8Array) => Promise<void>) {
      await request('/api/export', 'GET', undefined, true, undefined, 'ndjson', write);
    },
    get(path: string, query?: Record<string, string>) {
      return request(path, 'GET', undefined, true, query);
    },
    post(path: string, body: unknown, query?: Record<string, string>) {
      return request(path, 'POST', body, true, query);
    },
    put(path: string, body: unknown) {
      return request(path, 'PUT', body, true);
    },
    patch(path: string, body: unknown, query?: Record<string, string>) {
      return request(path, 'PATCH', body, true, query);
    },
    delete(path: string, body: unknown, query?: Record<string, string>) {
      return request(path, 'DELETE', body, true, query);
    },
    async media(source: string): Promise<string> {
      const url = new URL(source, base);
      const localOwn = url.origin === base && isAllowedLocalHttp(url);
      if ((url.protocol !== 'https:' && !localOwn) || url.username || url.password) {
        throw new Error('Invalid exercise media URL.');
      }
      const own = url.origin === base;
      if (own && url.pathname.startsWith('/exercise-media/')) {
        url.pathname = `/api${url.pathname}`;
      }
      if (own && !url.pathname.startsWith('/api/exercise-media/')) {
        throw new Error('Invalid exercise media path.');
      }
      const token = own ? await getToken() : null;
      if (own && !token) {
        throw new Error('Sign in before loading exercise media.');
      }
      const send = (bearer: string | null) =>
        fetch(url, {
          credentials: 'omit',
          redirect: 'error',
          headers: { Accept: 'image/*', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
          signal: AbortSignal.timeout(20_000),
        });
      let response = await send(token);
      if (response.status === 401 && token && renew) {
        const fresh = await renew(token);
        if (fresh && fresh !== token) {
          await response.body?.cancel().catch(() => {});
          response = await send(fresh);
        }
      }
      if (!response.ok) {
        throw new ApiError(response.status);
      }
      const type = response.headers.get('content-type')?.split(';')[0];
      if (!type || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) {
        throw new Error('Invalid exercise media response.');
      }
      const length = Number(response.headers.get('content-length'));
      if (length > 8 * 1024 * 1024) {
        throw new Error('Exercise media is too large.');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > 8 * 1024 * 1024) {
        throw new Error('Exercise media is too large.');
      }
      let binary = '';
      for (let index = 0; index < bytes.length; index += 16_384) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 16_384));
      }
      return `data:${type};base64,${btoa(binary)}`;
    },
    /**
     * #5263. True only when our own server's `Date` is far from this phone's clock. Asks the public,
     * signed-out `/api/version`, so nothing is spent; throws when the server could not be reached.
     */
    async clockIsWrong(limits: ClockLimits = EXPIRED_LIMITS): Promise<boolean> {
      const controller = new AbortController();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      // As in `request`: an aborted fetch does not always settle on Android (#3913).
      const expired = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          const error = new Error('The request timed out.');
          error.name = 'TimeoutError';
          reject(error);
        }, 15_000);
      });
      const attempt = async () => {
        const sentAt = Date.now();
        const url = new URL('/api/version', base);
        // A new address each time, so no cache in between can answer with an old date.
        url.search = new URLSearchParams({ at: String(sentAt) }).toString();
        const response = await (fetcher ?? fetch)(url, {
          method: 'GET',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          headers: { Accept: 'application/json', ...appIdentityHeaders() },
          signal: controller.signal,
        });
        const receivedAt = Date.now();
        connectivity.reached();
        // A captive portal or proxy page has a date of its own: only our answer counts.
        const body = (await response.json().catch(() => null)) as { version?: unknown } | null;
        return (
          response.ok &&
          typeof body?.version === 'string' &&
          isClockFarOff(response.headers, sentAt, receivedAt, limits)
        );
      };
      try {
        return await Promise.race([attempt(), expired]);
      } catch (error) {
        connectivity.failed(error);
        reportError(error, { apiPath: '/api/version' });
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    },
    async exchange(token: string, verifier: string, device?: DeviceInfo): Promise<SessionToken> {
      const value = (await request('/api/auth/exchange-mobile-token', 'POST', {
        token,
        verifier,
        responseType: 'token',
        ...(device?.label ? { deviceLabel: device.label } : {}),
        ...(device?.id ? { deviceId: device.id } : {}),
      })) as Record<string, unknown> | null;
      return sessionResponse(value);
    },
    /** Unauthenticated: the refresh token is the credential (#2076). */
    async refreshSession(refreshToken: string): Promise<SessionToken> {
      const value = (await request(
        '/api/auth/native-session/refresh',
        'POST',
        { refreshToken },
        false,
      )) as Record<string, unknown> | null;
      const token = sessionResponse(value);
      if (!token.refreshToken) {
        throw new Error('Invalid session response.');
      }
      return token;
    },
    async beginApple(link = false) {
      const value = (await request('/api/auth/apple/begin', 'POST', { link }, link)) as {
        attemptId?: unknown;
        nonce?: unknown;
      } | null;
      if (
        typeof value?.attemptId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          value.attemptId,
        ) ||
        typeof value.nonce !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(value.nonce)
      ) {
        throw new Error('Invalid Apple sign-in attempt.');
      }
      return { attemptId: value.attemptId, nonce: value.nonce };
    },
    async completeApple(
      attemptId: string,
      identityToken: string,
      name?: string,
      link = false,
    ): Promise<SessionToken> {
      const value = (await request(
        '/api/auth/apple/complete',
        'POST',
        { attemptId, identityToken, ...(name ? { name } : {}) },
        link,
      )) as Record<string, unknown> | null;
      return sessionResponse(value);
    },
    /** The moment an admin last reset this account, in whole seconds (0 when never). */
    async dataEpoch(): Promise<number> {
      let value: { epoch?: unknown } | null;
      try {
        value = (await request('/api/account/data-epoch', 'GET')) as { epoch?: unknown } | null;
      } catch (error) {
        // A server from before #3369 has no such route, and the route ships with the only thing that
        // can reset an account, so that server has never reset it: nothing to wipe. A Preview build
        // installed ahead of the server update then still signs in. Any other failure still throws.
        if (error instanceof ApiError && error.status === 404) return 0;
        throw error;
      }
      if (typeof value?.epoch !== 'number' || !Number.isSafeInteger(value.epoch) || value.epoch < 0) {
        throw new Error('Invalid data epoch response.');
      }
      return value.epoch;
    },
    async profile(): Promise<AccountProfile> {
      const value = (await request('/api/user/profile', 'GET')) as {
        user?: Record<string, unknown>;
        signInProviders?: unknown;
        hasPassword?: unknown;
      } | null;
      const user = value?.user;
      if (
        !user ||
        typeof user.id !== 'string' ||
        !user.id ||
        typeof user.email !== 'string' ||
        !user.email ||
        (user.name !== null && typeof user.name !== 'string') ||
        (user.timezone !== null && typeof user.timezone !== 'string')
      ) {
        throw new Error('Invalid account response.');
      }
      if (user.isActive === false) {
        throw new ApiError(403);
      }
      const signInProviders = Array.isArray(value?.signInProviders)
        ? value.signInProviders.filter(
            (x): x is 'apple' | 'google' => x === 'apple' || x === 'google',
          )
        : [];
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        timezone: user.timezone,
        signInProviders,
        ...(typeof value?.hasPassword === 'boolean' ? { hasPassword: value.hasPassword } : {}),
      };
    },
  };
}

function sessionResponse(value: Record<string, unknown> | null): SessionToken {
  if (
    !value ||
    value.ok !== true ||
    value.tokenType !== 'Bearer' ||
    typeof value.accessToken !== 'string' ||
    !value.accessToken ||
    value.accessToken.length > 16_384 ||
    typeof value.expiresAt !== 'number' ||
    !Number.isSafeInteger(value.expiresAt)
  ) {
    throw new Error('Invalid session response.');
  }
  if (value.expiresAt <= Date.now() / 1000) {
    throw new ExpiredOnArrival();
  }
  if (value.refreshToken === undefined) {
    return { accessToken: value.accessToken, expiresAt: value.expiresAt };
  }
  if (
    typeof value.refreshToken !== 'string' ||
    !REFRESH_TOKEN_RE.test(value.refreshToken) ||
    typeof value.refreshExpiresAt !== 'number' ||
    !Number.isSafeInteger(value.refreshExpiresAt)
  ) {
    throw new Error('Invalid session response.');
  }
  return {
    accessToken: value.accessToken,
    expiresAt: value.expiresAt,
    refreshToken: value.refreshToken,
    refreshExpiresAt: value.refreshExpiresAt,
  };
}
