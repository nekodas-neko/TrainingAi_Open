import { isClockFailure } from '../sync/clock.ts';
// What leaves the phone in an error report (#2913): the shape of a failure, never its data.
// Tokens, keys, emails and query strings go; so do every number (a weight, a heart rate, a date)
// and every quoted phrase (a food or exercise name someone typed). The HTTP status is added back
// from the error's own field by the reporter, not read out of text.

const MAX_MESSAGE = 300;
const MAX_REASON = 80;

export function scrubText(value: string, limit = MAX_MESSAGE): string {
  return (
    value
      .replace(/\b(Bearer|Basic|Digest)\s+\S+/gi, '$1 [redacted]')
      .replace(/\beyJ[\w-]*(?:\.[\w-]*)+/g, '[token]')
      // Any key name containing a credential word, snake_case or not (api_key, client_secret); the
      // value after an auth scheme word was redacted above and stays so.
      .replace(
        /\b([\w-]*(?:token|key|secret|password|passwd|authorization|cookie|code|verifier|state)[\w-]*)(\s*[:=]\s*)(?:(?:Bearer|Basic|Digest) \[redacted\]|\S+)/gi,
        '$1$2[redacted]',
      )
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
      .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1')
      // Relative paths too: a search query is user text (/api/foods/search?q=chicken breast).
      .replace(/((?:^|[\s(])\/[\w/.:-]*)[?#][^)]*?(?=\)|$|\s\[|\.\s)/g, '$1')
      .replace(/\b[\w-]{24,}\b/g, '[id]')
      .replace(/"[^"]*"|“[^”]*”|‘[^’]*’/g, '"…"')
      .replace(/(^|[^\w'])'[^']*'(?!\w)/g, '$1"…"')
      .replace(/\d+(?:[.,:]\d+)*/g, '#')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit)
  );
}

/** An `/api/` path with ids replaced and the query dropped, or undefined if it is not one. */
export function scrubApiPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const bare = path.split(/[?#]/)[0];
  if (!bare.startsWith('/api/')) return undefined;
  const scrubbed = bare
    .split('/')
    .map((segment) => (/\d/.test(segment) || segment.length > 32 ? ':id' : segment))
    .join('/')
    .replace(/[^A-Za-z0-9/_:-]/g, '')
    .slice(0, 115);
  return /^\/api\/[A-Za-z0-9/_:-]{0,110}$/.test(scrubbed) ? scrubbed : undefined;
}

export function scrubScreen(name: string | undefined): string {
  const value = name?.replace(/[^A-Za-z0-9 _:/-]/g, '').slice(0, 60);
  return value && /^[A-Za-z]/.test(value) ? value : 'App';
}

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600
    ? status
    : null;
}
function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : null;
}
/**
 * A schema failure's own message is a JSON dump of every issue. Its first issue says enough: the
 * field path (record keys can be user data, so only plain field names survive) and the code.
 */
function schemaFailure(error: unknown): string | null {
  const issues = (error as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return null;
  const issue = issues[0] as { path?: unknown; code?: unknown };
  const path = Array.isArray(issue.path)
    ? issue.path
        .map((key) => (typeof key === 'string' && /^[A-Za-z_]{1,30}$/.test(key) ? key : '*'))
        .join('.')
    : '';
  const code =
    typeof issue.code === 'string' && /^[a-z_]{1,40}$/.test(issue.code) ? issue.code : 'invalid';
  return `unexpected data at ${path || 'root'} (${code})`;
}
// A host name, a URL, a Java class or a stack line: what a raw transport error carries (#4565).
const RAW_TEXT = /:\/\/|\b[a-z0-9-]+(\.[a-z0-9-]+)+\b|\bjava\.|\bException\b|\n\s*at /i;
/** True when text looks like a transport error's own words, not a sentence of ours. */
export function looksRaw(text: string): boolean {
  return RAW_TEXT.test(text);
}
export function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    // expo/fetch on Android words a dropped or cancelled request as "fetch failed: Fetch request has
    // been canceled" or "fetch failed: java.net.SocketException: Socket closed" (12 Nov: five during
    // one workout whose sets all synced on retry).
    // A connection that could not be made or was cut, worded by the platform: refused, not found, reset,
    // an SSL handshake (#4565 review: each of these used to reach a notice with the host in it).
    /network request failed|failed to fetch|fetch failed|network error|aborted|cancell?ed|socket ?(closed|exception)|timed? ?out|unable to resolve host|unknownhost|econnrefused|enotfound|econnreset|connectexception|failed to connect|connection (reset|refused)|ssl handshake/i.test(
      error.message,
    )
  );
}

/**
 * Failures that are the app working as designed: no connection, signed out, not found, a conflict,
 * the rate limit, AI paused. They still show their notice; they are not faults worth a report.
 */
export function isExpectedFailure(error: unknown): boolean {
  if (isNetworkFailure(error)) return true;
  const status = statusOf(error);
  if (status !== null && [401, 403, 404, 409, 429].includes(status)) return true;
  if (codeOf(error) === 'ai_paused') return true;
  // #5263: the phone's date is wrong, which the person is told.
  if (isClockFailure(error)) return true;
  return error instanceof Error && /^(Sign in before|The account changed)/.test(error.message);
}

/** One line for `error_events.message`: the error's kind, its scrubbed text and its HTTP status. */
export function reportMessage(error: unknown): string {
  const name = error instanceof Error ? scrubText(error.name, 40) || 'Error' : typeof error;
  const text =
    schemaFailure(error) ??
    (error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'A non-error value was thrown.');
  const status = statusOf(error);
  const code = codeOf(error);
  const http = status ? ` [HTTP ${status}${code ? ` ${code}` : ''}]` : '';
  return `${name}: ${scrubText(text) || 'no message'}${http}`.slice(0, 500);
}

/** A short reason for a notice, so a screenshot says what failed. */
export function failureReason(error: unknown): string {
  if (isNetworkFailure(error)) return 'no connection';
  const status = statusOf(error);
  if (status) return `HTTP ${status}${codeOf(error) ? ` ${codeOf(error)}` : ''}`;
  const schema = schemaFailure(error);
  if (schema) return schema;
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const reason = scrubText(text, MAX_REASON).replace(/[.\s]+$/, '');
  // A host, URL, Java class or stack line left after scrubbing is not shown: a notice is read by a
  // person and can end up in a screenshot (#4565). The full text still goes to the error report.
  return reason && !looksRaw(reason) ? reason : 'unknown error';
}
