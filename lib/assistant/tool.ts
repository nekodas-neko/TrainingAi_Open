// #5019. The shape every tool of the assistant connection shares: its inputs, its date range, its
// paging, and what every answer goes through on the way out (`shapeAnswer`).
import { z } from 'zod'
import { formatInTimeZone } from 'date-fns-tz'
import { normalizeDateParamIso, shiftDateStr, daysBetweenDateStrs } from '@trainingai/shared/date-utils'
import type { AssistantArea } from '@trainingai/shared/assistant/key'
import type { User } from '@trainingai/shared/types/user'
import type { WorkoutRepository } from '@/lib/data/repository'

export interface ToolContext {
  repo: WorkoutRepository
  /** The key's account. Never anything the assistant sent. */
  userId: string
  user: User
  tz: string
  /** `YYYY-MM-DD` in the person's time zone. */
  today: string
  /** What this key may read. */
  areas: ReadonlySet<AssistantArea>
}

export interface ToolResult {
  data: Record<string, unknown>
  /** How many records the answer holds, for the call log. */
  rows: number
  /** Why a null field is null, by field name. A null without an entry reads "not recorded". */
  reasons?: Record<string, string>
}

export interface AssistantTool {
  name: string
  /** The key needs this area for the tool to be listed. Null: every key has it. */
  area: AssistantArea | null
  description: string
  input: z.ZodObject
  run(ctx: ToolContext, args: unknown): Promise<ToolResult>
}

/** A page of records stops here, well under what an assistant will take in one answer. */
export const MAX_PAGE_CHARS = 36_000

const PAGING_NOTE = ' A page holds at most about 40 KB. When page.has_more is true, call again with offset set to page.next_offset.'

export function defineTool<S extends z.ZodObject>(
  tool: Omit<AssistantTool, 'input' | 'run'> & { input: S; run(ctx: ToolContext, args: z.infer<S>): Promise<ToolResult> },
): AssistantTool {
  const paged = 'offset' in tool.input.shape
  return { ...tool, description: paged ? tool.description + PAGING_NOTE : tool.description } as unknown as AssistantTool
}

/** A refusal whose message is written for the assistant to read and act on. */
export class ToolInputError extends Error {}

/** A summary reaches any date with `from`; one request covers at most this much. */
export const MAX_SUMMARY_DAYS = 3660
export const MAX_DETAIL_DAYS = 366

const DateParam = z.string().max(10).describe('YYYY-MM-DD')

export const rangeInput = {
  from: DateParam.optional(),
  to: DateParam.optional(),
}

export const pageInput = {
  limit: z.number().int().min(1).max(1000).optional().describe('Most records to return. Each tool has its own ceiling.'),
  offset: z.number().int().min(0).max(1_000_000).optional().describe('Records to skip, from next_offset.'),
}

function day(value: string, name: string): string {
  const iso = normalizeDateParamIso(value)
  if (!iso) throw new ToolInputError(`${name} must be a real date, YYYY-MM-DD.`)
  return iso
}

export function resolveRange(
  ctx: Pick<ToolContext, 'today'>,
  args: { from?: string; to?: string },
  opts: { defaultDays: number; maxDays: number },
): { from: string; to: string } {
  const to = args.to ? day(args.to, 'to') : ctx.today
  const from = args.from ? day(args.from, 'from') : shiftDateStr(to, -(opts.defaultDays - 1))
  if (from > to) throw new ToolInputError('from must not be after to.')
  if (daysBetweenDateStrs(from, to) >= opts.maxDays) {
    throw new ToolInputError(`At most ${opts.maxDays} days in one request. Ask again with a later from, then move from and to back.`)
  }
  return { from, to }
}

const MORE = 'Repeat the call with offset set to next_offset.'

/** One page of `items`, and how to ask for the next. Callers put newest first. */
export function paginate<T>(items: readonly T[], args: { limit?: number; offset?: number }, max: number, fallback = max) {
  const offset = args.offset ?? 0
  const limit = Math.min(args.limit ?? fallback, max)
  const page = items.slice(offset, offset + limit)
  const hasMore = offset + page.length < items.length
  return {
    items: page,
    page: {
      offset,
      total: items.length,
      has_more: hasMore,
      next_offset: hasMore ? offset + page.length : undefined,
      how_to_get_more: hasMore ? MORE : undefined,
    },
  }
}

// Both sides are bounded to an address's real limits (64 and 253), so a long note cannot make the
// match backtrack across the whole string.
const EMAIL_RE = /[^\s@<>"',;:()[\]]{1,64}@[^\s@<>"',;:()[\]]{1,253}\.[A-Za-z]{2,}/g

export function withoutEmails(value: string): string {
  return value.includes('@') ? value.replace(EMAIL_RE, '[email removed]') : value
}

/**
 * Cuts a page short when its records are large, and moves `next_offset` back to match. A paged
 * answer holds one list, so that is the one cut. A single record is never dropped.
 */
export function fitPage(result: ToolResult): ToolResult {
  const page = result.data.page as ReturnType<typeof paginate>['page'] | undefined
  const listed = page && Object.entries(result.data).find(([, v]) => Array.isArray(v)) as [string, unknown[]] | undefined
  if (!listed) return result
  const [name, records] = listed
  let size = 0
  let kept = 0
  for (const record of records) {
    size += JSON.stringify(record).length + 1
    if (kept && size > MAX_PAGE_CHARS) break
    kept++
  }
  if (kept === records.length) return result
  return {
    ...result,
    rows: kept,
    data: {
      ...result.data,
      [name]: records.slice(0, kept),
      page: { ...page, has_more: true, next_offset: page.offset + kept, how_to_get_more: MORE },
    },
  }
}

/**
 * Every answer passes through here. Instants become the person's local time with its offset, a
 * value that is absent becomes `null`, an email address typed into a note or a name is removed, and
 * each null field gets a reason in `missing_reasons`. A key with no value in the page description
 * (`next_offset` on a last page) is dropped instead.
 */
export function shapeAnswer(result: ToolResult, tz: string): Record<string, unknown> {
  const missing: Record<string, string> = {}
  const walk = (value: unknown, key: string): unknown => {
    if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
      missing[key] = result.reasons?.[key] ?? 'not recorded'
      return null
    }
    if (value instanceof Date) return formatInTimeZone(value, tz, "yyyy-MM-dd'T'HH:mm:ssXXX")
    if (typeof value === 'string') return withoutEmails(value)
    if (Array.isArray(value)) return value.map(v => walk(v, key))
    if (typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]))
    }
    return value
  }
  const { page, ...data } = result.data as { page?: Record<string, unknown> } & Record<string, unknown>
  const body = walk(data, '') as Record<string, unknown>
  if (page) body.page = Object.fromEntries(Object.entries(page).filter(([, v]) => v !== undefined))
  return Object.keys(missing).length ? { ...body, missing_reasons: missing } : body
}
