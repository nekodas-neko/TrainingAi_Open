// #4501 — whole Coach turns through POST /api/coach, over a real Postgres, with a scripted fake Gemini.
//
// Nothing below the route is replaced except `auth`, the rate limit and the model's `fetch`
// (lib/ai/__tests__/helpers/fake-gemini.ts). The repository, `buildChatTools`, the widget tools, the
// chart check, the step limit, the patch checks (`/api/coach/preview`, `/api/coach/apply`), the thread
// save (`/api/coach/threads`) and `ai_call_log` are the real ones. No model call is made.
//
// Runs only against a real Postgres (DATABASE_URL), like its siblings in lib/data/postgres/__tests__.
// Made-up names and numbers only. The one wrapper around the repository is the failing-once read of
// turn 2: it makes the real food tool see a read throw, and nothing else.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { gemini, text, functionCall, safetyStop } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { COACH_LOOP_STEPS, COACH_MAX_REFUSED_CHARTS, GUARD_REPLY_TEXT } from '@/lib/coach/step-limit'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal =>
  (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

// Turn 2: one repository read, by name, throws once. Every other call goes straight to the real repository.
const failOnce = vi.hoisted(() => ({ method: null as string | null, hits: 0, seen: new Set<string>() }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        failOnce.seen.add(String(name))
        if (failOnce.method === name) {
          failOnce.method = null
          failOnce.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return {
    ...actual,
    getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync()),
    getRepository: async () => wrap(await actual.getRepository()),
  }
})

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045010a1'
const PROGRAM = '00000000-0000-4000-8000-0000045010b1'
const PSESSION = '00000000-0000-4000-8000-0000045010b2'
const SEX = '00000000-0000-4000-8000-0000045010b3'
const PRESS = 'Real Turn Press 4501'
const ROW = 'Real Turn Row 4501'
const LIFT = 'Real Turn Curl 4501'

type Chunk = { type: string; [k: string]: unknown }
type Part = { type: string; state?: string; input?: unknown; output?: unknown; errorText?: string; text?: string; toolCallId?: string }

describe.skipIf(!canRun)('whole Coach turns through the real route (#4501)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data')['getRepositoryAsync']>>
  const today = todayInTz(TZ)
  // The seed is dated `today` and the route works out "today" again on every turn. The clock is held
  // at local midday of that day (only `Date` is faked; timers and the database run as normal), so a
  // run that crosses Brisbane's midnight cannot read a different day than the one it seeded.
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[PRESS, ROW, LIFT]])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `coach-real-turns-${U}@example.com`, TZ])
    await pool.query(
      `INSERT INTO exercise_library (name, muscles, equipment) VALUES
         ($1, '[{"muscle":"chest","role":"main"}]'::jsonb, ARRAY['Barbell']),
         ($2, '[{"muscle":"back","role":"main"}]'::jsonb, ARRAY['Cable']),
         ($3, '[{"muscle":"biceps","role":"main"}]'::jsonb, ARRAY['Dumbbell'])`, [PRESS, ROW, LIFT])
    const libId = (await pool.query(`SELECT id FROM exercise_library WHERE name = $1`, [LIFT])).rows[0].id as string

    // Food: one meal type, two logged items today.
    const meal = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1,'Lunch',1) RETURNING id`, [U])).rows[0].id as string
    for (const [name, kcal, protein] of [['Real Turn Rice', 410, 9], ['Real Turn Chicken', 330, 52]] as const) {
      const item = (await pool.query(
        `INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, fat_g, source) VALUES ($1,$2,$3,$4,20,5,'manual') RETURNING id`,
        [U, name, kcal, protein])).rows[0].id as string
      await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id) VALUES ($1,$2,$3,$4)`, [U, today, meal, item])
    }

    // Six weeks of volume for two muscles: one session a week, a press (chest) and a row (back).
    for (let w = 0; w < 6; w++) {
      const at = new Date(`${shiftDateStr(today, -(7 * w + 1))}T12:00:00+10:00`)
      const ws = (await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Upper',$2,$2) RETURNING id`, [U, at])).rows[0].id as string
      for (const [name, muscle, kg, reps] of [[PRESS, 'chest', 60 + w * 2.5, 8], [ROW, 'back', 50 + w * 5, 10]] as const) {
        const log = (await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, muscle_groups, logged_at, estimated_1rm) VALUES ($1,$2,$3,$4,100) RETURNING id`, [ws, name, [muscle], at])).rows[0].id as string
        for (let n = 1; n <= 3; n++) await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,$3,$4)`, [log, n, kg, reps])
      }
    }

    // A program with one session and one lift, for the change proposal.
    await pool.query(`INSERT INTO programs (id, user_id, name, phase_mode, is_active, training_goal) VALUES ($1,$2,'Real Turns','manual',true,'strength')`, [PROGRAM, U])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1,$2,'Upper',0)`, [PSESSION, PROGRAM])
    await pool.query(`INSERT INTO session_exercises (id, session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups) VALUES ($1,$2,$3,$4,0,'secondary',ARRAY['biceps'])`, [SEX, PSESSION, LIFT, libId])

    repo = await (await import('@/lib/data')).getRepositoryAsync()
  })

  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool?.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[PRESS, ROW, LIFT]])
  })

  beforeEach(async () => {
    authUser.id = U
    gemini.reset()
    failOnce.method = null
    failOnce.hits = 0
    turnsPlayed = 0
    await pool.query(`DELETE FROM ai_call_log WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM coach_threads WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM exercise_preferences WHERE user_id = $1`, [U])
    await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
  })

  // The route writes its `ai_call_log` row fire-and-forget, after the stream has ended. Every turn
  // waits here for its own row, so no write is still in flight when the next turn or test starts and a
  // late row can never land after `beforeEach` has cleared the table.
  let turnsPlayed = 0
  const logCount = async () => Number((await pool.query(`SELECT count(*)::int n FROM ai_call_log WHERE user_id = $1`, [U])).rows[0].n)
  const settleLog = () => vi.waitFor(async () => { expect(await logCount()).toBe(turnsPlayed) }, { timeout: 5000, interval: 10 })
  afterEach(async () => { await settleLog() })

  // ── helpers ────────────────────────────────────────────────────────────────

  const userMessage = (t: string) => ({ id: 'm1', role: 'user', parts: [{ type: 'text', text: t }] })

  async function chunksOf(res: Response): Promise<Chunk[]> {
    const raw = await res.text()
    return raw.split('\n\n').map(b => b.replace(/^data: /, '').trim()).filter(b => b && b !== '[DONE]').map(b => JSON.parse(b) as Chunk)
  }

  /** One turn: script the model, POST the route, read the whole stream. */
  async function play(script: ReturnType<typeof text>[], body: Record<string, unknown>) {
    gemini.reset()
    gemini.script(...script)
    const { POST } = await import('@/app/api/coach/route')
    const res = await POST(new Request('http://localhost/api/coach', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }))
    expect(res.status).toBe(200)
    const chunks = await chunksOf(res)
    turnsPlayed++
    await settleLog()
    return { chunks, requests: [...gemini.requests] }
  }

  /** The tool results the fake received in a request, in order, as the model sees them. */
  function toolResultsIn(request: { body: Record<string, unknown> }): Array<{ name: string; content: Record<string, unknown> }> {
    const contents = (request.body.contents ?? []) as Array<{ parts?: Array<{ functionResponse?: { name: string; response: { content?: unknown; name?: string } } }> }>
    return contents.flatMap(c => c.parts ?? []).flatMap(p => p.functionResponse ? [{
      name: p.functionResponse.name,
      content: ((p.functionResponse.response.content ?? p.functionResponse.response) ?? {}) as Record<string, unknown>,
    }] : [])
  }

  /** The tools a request offered the model (function declaration names), and its tool mode. */
  function toolsOffered(request: { body: Record<string, unknown> }) {
    const tools = (request.body.tools ?? []) as Array<{ functionDeclarations?: Array<{ name: string }> }>
    return tools.flatMap(t => t.functionDeclarations ?? []).map(f => f.name)
  }

  const typesOf = (chunks: Chunk[]) => chunks.map(c => c.type)
  const outputs = (chunks: Chunk[], type: string) => chunks.filter(c => c.type === type)
  const textOf = (chunks: Chunk[]) => chunks.filter(c => c.type === 'text-delta').map(c => c.delta).join('')

  /** What the app does with the stream: builds the assistant message the phone would save. */
  async function assembleAssistant(chunks: Chunk[]) {
    const { readUIMessageStream } = await import('ai')
    const stream = new ReadableStream({ start(c) { for (const ch of chunks) c.enqueue(ch); c.close() } })
    let last: { role: string; parts: Part[] } | undefined
    for await (const m of readUIMessageStream({ stream: stream as never })) last = m as never
    return last!
  }

  /** Save the thread as the phone does, load it back, and make sure a follow-up turn reads it. */
  async function saveAndReload(user: unknown, assistant: { role: string; parts: Part[] }) {
    const { POST: save, GET: load } = await import('@/app/api/coach/threads/route')
    const saved = await save(new Request('http://localhost/api/coach/threads', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: null, messages: [{ role: 'user', parts: (user as { parts: unknown[] }).parts }, { role: 'assistant', parts: assistant.parts }] }),
    }))
    expect(saved.status).toBe(200)
    const { threadId } = await saved.json() as { threadId: string }
    const back = await (await load(new Request(`http://localhost/api/coach/threads?threadId=${threadId}`))).json() as { messages: Array<{ role: string; parts: Part[] }> }
    return { threadId, back }
  }

  /** The log rows of this test's turns, oldest first. Every `play` has already waited for its own. */
  async function logRows() {
    const { rows } = await pool.query(`SELECT section, ok, model, input_tokens, output_tokens, total_tokens FROM ai_call_log WHERE user_id = $1 ORDER BY created_at, id`, [U])
    return rows as Array<{ section: string; ok: boolean; model: string; input_tokens: number; output_tokens: number; total_tokens: number }>
  }

  const countsOf = async () => {
    const q = async (sql: string) => Number((await pool.query(sql, [U])).rows[0].n)
    return {
      injuries: await q(`SELECT count(*)::int n FROM injuries WHERE user_id = $1`),
      prefs: await q(`SELECT count(*)::int n FROM exercise_preferences WHERE user_id = $1`),
      changes: await q(`SELECT count(*)::int n FROM coach_changes WHERE user_id = $1`),
      exercises: await q(`SELECT count(*)::int n FROM session_exercises se JOIN program_sessions ps ON ps.id = se.session_id JOIN programs p ON p.id = ps.program_id WHERE p.user_id = $1`),
      logs: await q(`SELECT count(*)::int n FROM food_logs WHERE user_id = $1`),
      sets: await q(`SELECT count(*)::int n FROM set_logs sl JOIN exercise_logs el ON el.id = sl.exercise_log_id JOIN workout_sessions ws ON ws.id = el.workout_session_id WHERE ws.user_id = $1`),
    }
  }

  /** The tool, run outside the Coach, with the arguments the model sent. */
  async function directTool<K extends 'getNutritionDay' | 'getTrendSeries'>(name: K, input: unknown) {
    const { buildChatTools } = await import('@/lib/ai-chat/tools')
    const tools = buildChatTools(repo, U, TZ, today)
    return JSON.parse(JSON.stringify(await (tools[name].execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: 'direct', messages: [] })))
  }

  const sameFigures = (a: unknown, b: unknown) => expect(JSON.parse(JSON.stringify(a))).toEqual(JSON.parse(JSON.stringify(b)))

  // ── 1. a food question ───────────────────────────────────────────────────────

  it('1. a food question: the model reads the day through getNutritionDay and answers in words', async () => {
    const user = userMessage('What have I eaten today?')
    const { chunks, requests } = await play(
      [functionCall('getNutritionDay', { date: null }), text('You have logged two items today.')],
      { messages: [user] },
    )

    // Steps: one read, one answer.
    expect(requests).toHaveLength(2)
    expect(requests.length).toBeLessThanOrEqual(COACH_LOOP_STEPS)
    // Parts stream by type, in order.
    const types = typesOf(chunks)
    expect(types[0]).toBe('start')
    expect(types.indexOf('tool-input-available')).toBeLessThan(types.indexOf('tool-output-available'))
    expect(types.indexOf('tool-output-available')).toBeLessThan(types.indexOf('text-delta'))
    expect(types.at(-1)).toBe('finish')
    expect(outputs(chunks, 'tool-input-available').map(c => c.toolName)).toEqual(['getNutritionDay'])
    expect(textOf(chunks)).toBe('You have logged two items today.')

    // The figures the model was handed are the read's own, outside the Coach.
    const [result] = toolResultsIn(requests[1])
    expect(result.name).toBe('getNutritionDay')
    const direct = await directTool('getNutritionDay', { date: null })
    sameFigures(result.content, direct)
    // Literal figures, by hand from the seed: rice 410 kcal / 9 g protein / 20 g carbs / 5 g fat and chicken
    // 330 / 52 / 20 / 5 give 740 kcal, 61 g protein, 40 g carbs, 10 g fat.
    expect(result.content.totals).toEqual({ calories: 740, proteinG: 61, carbsG: 40, fatG: 10 })
    expect(result.content.items).toMatchObject([{ name: 'Real Turn Rice', calories: 410, proteinG: 9 }, { name: 'Real Turn Chicken', calories: 330, proteinG: 52 }])
    const logged = await repo.listFoodLogs(U, today)
    expect(logged).toHaveLength(2)
    expect((result.content.totals as { calories: number }).calories).toBe(Math.round(logged.reduce((s, l) => s + l.calories, 0)))
    expect(result.content.loggedKcal).toBe(740)

    // ai_call_log: one row for the turn, from the real wrapper; the tokens are the sum over its steps.
    const rows = await logRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ section: 'coach', ok: true })
    expect(rows[0].model).toBeTruthy()
    expect(rows[0].input_tokens).toBe(11 * requests.length)
    expect(rows[0].output_tokens).toBe(7 * requests.length)

    // The thread saves after tool steps and reads back as the same parts; a follow-up turn is built from it.
    const assistant = await assembleAssistant(chunks)
    expect(assistant.parts.map(p => p.type).filter(t => t !== 'step-start')).toEqual(['tool-getNutritionDay', 'text'])
    const { threadId, back } = await saveAndReload(user, assistant)
    expect(back.messages.map(m => m.role)).toEqual(['user', 'assistant'])
    const savedTool = back.messages[1].parts.find(p => p.type === 'tool-getNutritionDay')!
    expect(savedTool.state).toBe('output-available')
    sameFigures(savedTool.output, direct)
    const follow = await play([text('Same as before.')], { messages: [...back.messages.map((m, i) => ({ id: `s${i}`, ...m })), { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'And protein?' }] }] })
    expect(textOf(follow.chunks)).toBe('Same as before.')
    expect(follow.requests).toHaveLength(1)
    // The earlier tool result went back to the model in the follow-up, from the saved copy.
    expect(toolResultsIn(follow.requests[0]).map(r => r.name)).toEqual(['getNutritionDay'])
    expect(threadId).toBeTruthy()
  })

  // ── 2. the same, with one read failing ───────────────────────────────────────

  it('2. a read behind the food tool fails once: the tool result says so in words, with no budget or eaten figure', async () => {
    failOnce.method = 'listPlanMealAnswers'
    const { chunks, requests } = await play(
      [functionCall('getNutritionDay', { date: null }), text('I could not read your budget just now; here is what you logged.')],
      { messages: [userMessage('How many calories do I have left?')] },
    )
    expect(failOnce.hits).toBe(1)
    expect(requests).toHaveLength(2)
    const [result] = toolResultsIn(requests[1])
    expect(result.name).toBe('getNutritionDay')
    expect(String(result.content.error)).toMatch(/Could not read the calorie budget or the eaten total just now/)
    expect(String(result.content.error)).toMatch(/do not estimate it/)
    // No budget, eaten or remaining figure to be quoted.
    for (const key of ['targets', 'eatenKcal', 'remainingKcal']) expect(result.content).not.toHaveProperty(key)
    expect(String(result.content.error)).not.toMatch(/\d/)
    // What is left is the food log itself, equal to a direct read.
    const logged = await repo.listFoodLogs(U, today)
    expect(result.content.loggedKcal).toBe(Math.round(logged.reduce((s, l) => s + l.calories, 0)))
    expect(result.content.loggedKcal).toBe(740)
    expect(textOf(chunks)).toContain('could not read your budget')
    // Next turn the same tool reads fine again (the failure was not remembered).
    const again = await play([functionCall('getNutritionDay', { date: null }), text('ok')], { messages: [userMessage('Try again')] })
    const [fresh] = toolResultsIn(again.requests[1])
    expect(fresh.content).toHaveProperty('eatenKcal')
    expect(fresh.content).not.toHaveProperty('error')
    const rows = await logRows()
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toMatchObject({ section: 'coach', ok: true })
  })

  // ── 3. a chart ───────────────────────────────────────────────────────────────

  const TREND_ARGS = { metric: 'training_volume', bucket: 'week', days: 42, fromDate: null, toDate: null, byMuscle: true }
  /** The chest rows of the real series, read outside the Coach: the chart the script draws is from these. */
  async function chestRows() {
    const series = await directTool('getTrendSeries', TREND_ARGS) as { rows: Array<{ date: string; muscleName: string; totalVolumeKg: number | null }> }
    const rows = series.rows.filter(r => r.muscleName === 'chest' && r.totalVolumeKg !== null)
    return { series, rows, labels: rows.map(r => r.date), data: rows.map(r => r.totalVolumeKg as number) }
  }
  const chartCall = (title: string, labels: string[], data: number[]) =>
    functionCall('renderChart', { kind: 'chart', chartType: 'line', title, labels, datasets: [{ label: 'Chest volume', data }] })

  it('3. a chart: a refused title is a tool error the model reads, the retitled chart is the only one shown', async () => {
    const { series, rows, labels, data } = await chestRows()
    expect(series.rows.some(r => r.muscleName === 'back')).toBe(true)
    expect(rows.length).toBeGreaterThanOrEqual(6)
    const user = userMessage('Chart my chest volume by week')
    const { chunks, requests } = await play([
      functionCall('getTrendSeries', TREND_ARGS),
      chartCall('Chest and back volume by week', labels, data),
      chartCall('Chest volume by week', labels, data),
      text('Your chest volume is drawn above.'),
    ], { messages: [user] })

    expect(requests).toHaveLength(4)
    expect(requests.length).toBeLessThanOrEqual(COACH_LOOP_STEPS)
    // The read's result, as the model got it, is the direct read's.
    const [read] = toolResultsIn(requests[1])
    expect(read.name).toBe('getTrendSeries')
    sameFigures(read.content, series)
    // Literal figures, by hand from the seed. One session a week for six weeks, w = 0 (newest) to 5, 3 sets each:
    //   chest: 3 sets x 8 reps x (60 + 2.5w) kg = 1440, 1500, 1560, 1620, 1680, 1740 kg (newest first)
    //   back:  3 sets x 10 reps x (50 + 5w) kg  = 1500, 1650, 1800, 1950, 2100, 2250 kg (newest first)
    // The series runs oldest first, so the figures read back in the opposite order. The oldest week the
    // window reaches into has no session, so its figure is null and is left out here.
    const figures = (muscle: string) => series.rows.filter(r => r.muscleName === muscle && r.totalVolumeKg !== null).map(r => r.totalVolumeKg)
    expect(figures('chest')).toEqual([1740, 1680, 1620, 1560, 1500, 1440])
    expect(figures('back')).toEqual([2250, 2100, 1950, 1800, 1650, 1500])

    // The first chart was refused by the real checker, in its own words, and the model was told so.
    const errors = outputs(chunks, 'tool-output-error')
    expect(errors).toHaveLength(1)
    const [, refused] = toolResultsIn(requests[2])
    expect(refused.name).toBe('renderChart')
    // The phone's copy of the error is masked by the stream; the model's is the checker's own sentence.
    expect(String(errors[0].errorText)).not.toMatch(/Chest and back/)
    expect(JSON.stringify(refused.content)).toMatch(/Chest and back volume by week.*names.*back/)
    // One chart reaches the UI, with the retitled input and the checker's verdict.
    const shown = outputs(chunks, 'tool-output-available').filter(c => (c.output as { status?: string })?.status === 'shown')
    expect(shown).toHaveLength(1)
    expect(shown[0].output).toMatchObject({ status: 'shown', checked: true })
    const chartInputs = outputs(chunks, 'tool-input-available').filter(c => c.toolName === 'renderChart')
    expect(chartInputs.map(c => (c.input as { title: string }).title)).toEqual(['Chest and back volume by week', 'Chest volume by week'])
    expect(shown[0].toolCallId).toBe(chartInputs[1].toolCallId)
    expect(textOf(chunks)).toBe('Your chest volume is drawn above.')

    // The thread: the refused chart is saved as an error, the shown one as an output, and it loads back.
    const assistant = await assembleAssistant(chunks)
    const charts = assistant.parts.filter(p => p.type === 'tool-renderChart')
    expect(charts.map(p => p.state)).toEqual(['output-error', 'output-available'])
    const { back } = await saveAndReload(user, assistant)
    expect(back.messages[1].parts.filter(p => p.type === 'tool-renderChart').map(p => p.state)).toEqual(['output-error', 'output-available'])

    const log = await logRows()
    expect(log).toHaveLength(1)
    expect(log[0].input_tokens).toBe(11 * requests.length)
  })

  // ── 4. three wrong charts ────────────────────────────────────────────────────

  it('4. three wrong charts in a row: the third is not attempted and the reply is words', async () => {
    const { labels, data } = await chestRows()
    const wrong = chartCall('Chest and back volume by week', labels, data)
    const { chunks, requests } = await play([
      functionCall('getTrendSeries', TREND_ARGS), wrong, wrong,
      text('I could not draw that chart, so here it is in words: your chest volume has risen week on week.'),
    ], { messages: [userMessage('Chart chest and back together')] })

    expect(COACH_MAX_REFUSED_CHARTS).toBe(2)
    // Read, chart, chart, then the writing step: four requests, and the fourth offers no tool at all.
    expect(requests).toHaveLength(4)
    expect(requests.length).toBeLessThanOrEqual(COACH_LOOP_STEPS)
    expect(toolsOffered(requests[0]).length).toBeGreaterThan(0)
    expect(toolsOffered(requests[3])).toEqual([])
    expect(outputs(chunks, 'tool-input-available').filter(c => c.toolName === 'renderChart')).toHaveLength(2)
    expect(outputs(chunks, 'tool-output-error')).toHaveLength(2)
    expect(outputs(chunks, 'tool-output-available').filter(c => (c.output as { status?: string })?.status === 'shown')).toHaveLength(0)
    expect(textOf(chunks)).toMatch(/in words/)
    expect(typesOf(chunks).at(-1)).toBe('finish')
    const assistant = await assembleAssistant(chunks)
    expect(assistant.parts.at(-1)?.type).toBe('text')
  })

  it('4b. a model that charts a third time anyway is refused without a check, and the reply ends in the fixed words', async () => {
    const { labels, data } = await chestRows()
    const wrong = chartCall('Chest and back volume by week', labels, data)
    const { chunks, requests } = await play([
      functionCall('getTrendSeries', TREND_ARGS), wrong, wrong, wrong,
    ], { messages: [userMessage('Chart chest and back together')] })
    expect(requests).toHaveLength(4)
    expect(outputs(chunks, 'tool-output-error')).toHaveLength(3)
    // The model's copy of the first two is the checker's refusal. The third never reaches a request:
    // the guard stops the loop, and the closing sentence is written only when a guard error went by,
    // which a checker refusal never is.
    expect(JSON.stringify(toolResultsIn(requests[3]).at(-1)?.content)).toMatch(/names.*back/)
    expect(toolsOffered(requests[3])).toEqual([])
    expect(textOf(chunks)).toBe(GUARD_REPLY_TEXT)
    expect(typesOf(chunks).at(-1)).toBe('finish')
  })

  // ── 4c. the step limit ───────────────────────────────────────────────────────

  it('4c. a model that reads for as long as it is allowed: seven requests, the last offers no tool, the reply ends in words', async () => {
    // One scripted reply, repeated for every request: the model calls the same read tool each time.
    const { chunks, requests } = await play([functionCall('getNutritionDay', { date: null })], { messages: [userMessage('Keep reading')] })
    // Six steps with tools (the sixth offers only a chart), then one writing step. Literal on purpose:
    // it must not be the constant the code uses.
    expect(requests).toHaveLength(7)
    for (const request of requests.slice(0, 5)) expect(toolsOffered(request)).toContain('getNutritionDay')
    expect(toolsOffered(requests[5])).toEqual(['renderChart'])
    expect(toolsOffered(requests[6])).toEqual([])
    // The seventh request's call to a read tool is refused by the guard, and the loop stops there.
    expect(outputs(chunks, 'tool-output-error').map(c => c.toolCallId)).toHaveLength(1)
    expect(textOf(chunks)).toBe(GUARD_REPLY_TEXT)
    expect(typesOf(chunks).at(-1)).toBe('finish')
    expect((await assembleAssistant(chunks)).parts.at(-1)?.type).toBe('text')
  })

  it('4d. a model that calls a tool that does not exist at every step is cut off by the cap alone: seven requests', async () => {
    // An unknown tool is not a guard error, so nothing but the step cap ends this turn.
    // The script ends in words after eight calls, so a turn with no cap fails here at nine requests
    // instead of looping on the fake's repeated last reply.
    const calls = [...Array.from({ length: 8 }, () => functionCall('getSomethingElse', {})), text('done')]
    const { requests } = await play(calls, { messages: [userMessage('Keep going')] })
    expect(requests).toHaveLength(7)
    expect(toolsOffered(requests[6])).toEqual([])
  })

  // ── 4e. a turn that fails ────────────────────────────────────────────────────

  it('4e. the model stops for safety: one ai_call_log row with ok = false, nothing saved but the log', async () => {
    const before = await countsOf()
    const { chunks, requests } = await play([safetyStop()], { messages: [userMessage('What have I eaten today?')] })
    expect(requests).toHaveLength(1)
    expect(outputs(chunks, 'text-delta')).toHaveLength(0)
    expect(outputs(chunks, 'tool-input-available')).toHaveLength(0)
    const rows = await logRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ section: 'coach', ok: false })
    expect(await countsOf()).toEqual(before)
    expect(Number((await pool.query(`SELECT count(*)::int n FROM coach_threads WHERE user_id = $1`, [U])).rows[0].n)).toBe(0)
    // The stream is an empty step and a finish: no words, no error part. The row says it failed.
    expect(typesOf(chunks)).toEqual(['start', 'start-step', 'finish-step', 'finish'])
  })

  // ── 5. change proposals ──────────────────────────────────────────────────────

  async function preview(patch: unknown) {
    const { POST } = await import('@/app/api/coach/preview/route')
    return POST(new Request('http://localhost/api/coach/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }))
  }
  async function apply(patch: unknown, accepted: string[]) {
    const { POST } = await import('@/app/api/coach/apply/route')
    return POST(new Request('http://localhost/api/coach/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ patch, acceptedChangeIds: accepted }) }))
  }

  it('5a. a change proposal for a lift: the card\'s patch passes the real checks and nothing is written until apply', async () => {
    const patch = { domain: 'lift_preference', targetId: SEX, changes: [{ id: 'c1', field: 'repRange', from: null, to: '8-10' }] }
    const before = await countsOf()
    const user = userMessage('Make my curls a bit higher reps')
    const { chunks, requests } = await play([
      functionCall('getExerciseContext', { sessionExerciseId: SEX }),
      functionCall('proposeChange', { kind: 'change_preview', title: 'Curl: 8-10 reps', patch }),
    ], { messages: [user], patchDomains: ['lift_preference'] })

    // The read ran for real; the proposal is a client-side tool, so the turn stops on it.
    expect(requests).toHaveLength(2)
    const [read] = toolResultsIn(requests[1])
    expect(read.name).toBe('getExerciseContext')
    expect(read.content).toMatchObject({ found: true })
    const proposals = outputs(chunks, 'tool-input-available').filter(c => c.toolName === 'proposeChange')
    expect(proposals).toHaveLength(1)
    expect(outputs(chunks, 'tool-output-available').map(c => c.toolCallId)).not.toContain(proposals[0].toolCallId)
    const { CoachPatchSchema } = await import('@/lib/coach/patch')
    const card = (proposals[0].input as { patch: unknown }).patch
    expect(CoachPatchSchema.safeParse(card).success).toBe(true)

    // The turn wrote only its log row: no preference, no change record, no exercise edited.
    expect(await countsOf()).toEqual(before)
    expect(await logRows()).toHaveLength(1)

    // The real preview measures the card against the person's rows.
    const shown = await preview(card)
    expect(shown.status).toBe(200)
    expect(await countsOf()).toEqual(before)
    // The thread saves with the pending proposal in it, and loads back.
    const assistant = await assembleAssistant(chunks)
    expect(assistant.parts.some(p => p.type === 'tool-proposeChange' && p.state === 'input-available')).toBe(true)
    const { back } = await saveAndReload(user, assistant)
    expect(back.messages[1].parts.some(p => p.type === 'tool-proposeChange')).toBe(true)

    // Only the apply writes.
    const applied = await apply(card, ['c1'])
    expect(applied.status).toBe(200)
    const after = await countsOf()
    expect(after.prefs).toBe(before.prefs + 1)
    expect(after.changes).toBe(before.changes + 1)
    const { rows: [pref] } = await pool.query(`SELECT rep_min, rep_max FROM exercise_preferences WHERE user_id = $1`, [U])
    expect([pref.rep_min, pref.rep_max]).toEqual([8, 10])
  })

  it('5b. a change proposal for an injury: the card passes the real checks and nothing is written until apply', async () => {
    const patch = { domain: 'injury', targetId: null, changes: [
      { id: 'c1', field: 'muscleName', from: null, to: 'Left shoulder' },
      { id: 'c2', field: 'severity', from: null, to: 'mild' },
      { id: 'c3', field: 'notes', from: null, to: 'Pinches overhead' },
    ] }
    const before = await countsOf()
    const { chunks, requests } = await play([
      functionCall('getGoalsAndInjuries', {}),
      functionCall('proposeChange', { kind: 'change_preview', title: 'Log a left shoulder injury', patch }),
    ], { messages: [userMessage('My left shoulder pinches when I press overhead')] })

    expect(requests).toHaveLength(2)
    const [read] = toolResultsIn(requests[1])
    expect(read.name).toBe('getGoalsAndInjuries')
    expect(read.content.activeInjuries).toEqual([])
    const directGoals = await repo.getUserGoals(U)
    expect((read.content.goals as { stepsGoal: number | null }).stepsGoal).toBe(directGoals.stepsGoal)
    const proposals = outputs(chunks, 'tool-input-available').filter(c => c.toolName === 'proposeChange')
    expect(proposals).toHaveLength(1)
    const { CoachPatchSchema } = await import('@/lib/coach/patch')
    const card = (proposals[0].input as { patch: unknown }).patch
    expect(CoachPatchSchema.safeParse(card).success).toBe(true)
    expect(await countsOf()).toEqual(before)
    expect((await preview(card)).status).toBe(200)
    expect(await countsOf()).toEqual(before)

    expect((await apply(card, ['c1', 'c2', 'c3'])).status).toBe(200)
    const after = await countsOf()
    expect(after.injuries).toBe(before.injuries + 1)
    const { rows: [injury] } = await pool.query(`SELECT muscle_name, severity FROM injuries WHERE user_id = $1`, [U])
    expect(injury).toMatchObject({ muscle_name: 'Left shoulder', severity: 'mild' })
    // The next turn carries the injury as its always-on line, from the row just written.
    const next = await play([text('Noted.')], { messages: [userMessage('Thanks')] })
    const system = JSON.stringify(next.requests[0].body.systemInstruction ?? next.requests[0].body)
    expect(system).toContain('Left shoulder')
  })
})
