import test from 'node:test';
import assert from 'node:assert/strict';
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai';
import { createApiClient, ApiError } from '../src/features/account/api/client.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { CoachConversation } from '../src/features/coach/data/CoachConversation.ts';
import { listedLocalThreads } from '../src/features/coach/data/archive.ts';
import { CoachActions } from '../src/features/coach/data/CoachActions.ts';
import { coachError, stripToolCitations } from '../src/features/coach/data/models.ts';
import { CoachPatchSchema } from '../src/features/coach/data/patch.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function response(text = 'Here is your answer.') {
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: id(20) },
    { type: 'text-start', id: 'text' },
    { type: 'text-delta', id: 'text', delta: text.slice(0, 5) },
    { type: 'text-delta', id: 'text', delta: text.slice(5) },
    { type: 'text-end', id: 'text' },
    { type: 'finish', finishReason: 'stop' },
  ];
  return createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(controller) {
        chunks.forEach((c) => controller.enqueue(c));
        controller.close();
      },
    }),
  });
}
function fixture() {
  const values = new Map<string, string>(),
    writes: { path: string; body: unknown }[] = [],
    requests: Record<string, unknown>[] = [];
  let fail = false,
    created = 0;
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: id(1),
    timezone: 'Australia/Brisbane',
    get: async () => {
      if (fail) throw Error('offline');
      return { threads: [], changes: [] };
    },
    coachStream: async (body) => {
      requests.push(body as Record<string, unknown>);
      if (fail) throw new ApiError(502);
      return response();
    },
    post: async (path, body) => {
      writes.push({ path, body });
      if (fail) throw new ApiError(502);
      if (path === '/api/coach/threads') {
        const previous = (body as { threadId: string | null }).threadId;
        if (!previous) created++;
        return { threadId: previous ?? id(50 + created) };
      }
      if (path === '/api/coach/apply')
        return { changeId: id(90), summary: 'Steps goal updated' };
      return { consequences: [], drift: [], target: { id: null, label: 'Goals' } };
    },
  };
  const resources = new WorkoutResources(
    {
      get: async (k) => values.get(k) ?? null,
      set: async (k, v) => {
        values.set(k, v);
      },
      remove: async (k) => {
        values.delete(k);
      },
    },
    connection,
  );
  let next = 100;
  return {
    resources,
    values,
    writes,
    requests,
    fail: (on = true) => {
      fail = on;
    },
    created: () => created,
    uuid: () => id(++next),
  };
}
test('native chat reads the actual backend stream protocol and saves one thread across turns', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.input('Analyse my training');
  await chat.send();
  await chat.saveHistory();
  await chat.checkpoint();
  assert.equal(chat.chat.messages[1].parts[0].type, 'text');
  assert.equal(
    (chat.chat.messages[1].parts[0] as { text: string }).text,
    'Here is your answer.',
  );
  await chat.send('What next?');
  await chat.saveHistory();
  await chat.checkpoint();
  assert.equal(f.created(), 1);
  assert.equal(chat.getSnapshot().threadId, id(51));
  assert.equal(f.requests[0].scope, 'general');
  assert.equal(chat.getSnapshot().input, '');
  assert.equal(chat.getSnapshot().stopped, false);
  chat.dispose();
});
test('drafts and messages survive reopening; general and nutrition are separate', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  await chat.send('Training question');
  await chat.saveHistory();
  chat.input('Unsent draft');
  await chat.checkpoint();
  const reopened = new CoachConversation(f.resources, 'general', f.uuid);
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().input, 'Unsent draft');
  assert.equal(reopened.chat.messages.length, 2);
  const nutrition = new CoachConversation(f.resources, 'nutrition', f.uuid);
  await nutrition.initialize();
  assert.equal(nutrition.chat.messages.length, 0);
  chat.dispose();
  reopened.dispose();
  nutrition.dispose();
});
test('answering a widget resumes one assistant turn without duplicating its previous content', async () => {
  const f = fixture();
  const normal = f.resources.connection.coachStream!;
  let first = true;
  f.resources.connection.coachStream = async (body, signal) => {
    if (!first) return normal(body, signal);
    first = false;
    const chunks: UIMessageChunk[] = [
      { type: 'start', messageId: id(40) },
      { type: 'start-step' },
      { type: 'text-start', id: 'before' },
      { type: 'text-delta', id: 'before', delta: 'Choose a session.' },
      { type: 'text-end', id: 'before' },
      {
        type: 'tool-input-available',
        toolName: 'renderChoiceList',
        toolCallId: 'choice',
        input: { kind: 'choice_list', prompt: 'Which session?', source: 'sessions' },
      },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'tool-calls' },
    ];
    return createUIMessageStreamResponse({
      stream: new ReadableStream({
        start(controller) {
          chunks.forEach((c) => controller.enqueue(c));
          controller.close();
        },
      }),
    });
  };
  const chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  await chat.send('Change my session');
  chat.resolve('choice', { status: 'chose', id: id(6), label: 'Upper A' });
  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (f.requests.length && !chat.busy) break;
  }
  assert.equal(f.requests.length, 1);
  assert.equal(chat.chat.messages.filter((m) => m.role === 'assistant').length, 1);
  assert.equal(chat.chat.messages[1].id, id(40));
  assert.equal(chat.chat.messages[1].parts.filter((p) => p.type === 'text').length, 2);
  chat.dispose();
});
test('failed replies keep the user message for explicit retry and never apply a change', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'nutrition', f.uuid);
  await chat.initialize();
  f.fail();
  await chat.send('Make a meal plan');
  await chat.checkpoint();
  assert.equal(chat.chat.messages.length, 1);
  assert.ok(chat.chat.error);
  assert.equal(f.requests.length, 1);
  assert.equal(f.writes.length, 0);
  assert.equal(
    coachError(chat.chat.error),
    'Could not get a reply. Check your connection and retry.',
  );
  chat.dispose();
});
test('starting another conversation offline preserves the previous one in local history', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  f.fail();
  await chat.send('Question saved offline');
  await chat.checkpoint();
  assert.equal(await chat.newConversation(), true);
  await chat.checkpoint();
  const archived = chat.getSnapshot().localThreads[0];
  assert.equal(archived.title, 'Question saved offline');
  const reopened = new CoachConversation(f.resources, 'general', f.uuid);
  await reopened.initialize();
  assert.equal(await reopened.open(archived.id), true);
  assert.equal(
    (reopened.chat.messages[0].parts[0] as { text: string }).text,
    'Question saved offline',
  );
  assert.equal(f.requests.length, 1);
  assert.equal(f.writes.length, 0);
  chat.dispose();
  reopened.dispose();
});
test('stopping a streamed reply cancels the request and retains its partial text', async () => {
  const f = fixture();
  let stopped = false;
  f.resources.connection.coachStream = async (_body, signal) =>
    createUIMessageStreamResponse({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'start', messageId: id(45) });
          controller.enqueue({ type: 'text-start', id: 'text' });
          controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Partial answer' });
          signal?.addEventListener(
            'abort',
            () => {
              stopped = true;
              controller.error(new DOMException('Stopped', 'AbortError'));
            },
            { once: true },
          );
        },
      }),
    });
  const chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  const sending = chat.send('Explain this');
  await new Promise((resolve) => setImmediate(resolve));
  chat.stop();
  await sending;
  await chat.checkpoint();
  assert.equal(stopped, true);
  assert.equal(chat.getSnapshot().stopped, true);
  const reopened = new CoachConversation(f.resources, 'general', f.uuid);
  await reopened.initialize();
  assert.equal(reopened.getSnapshot().stopped, true);
  assert.equal((reopened.chat.messages[1].parts[0] as { text: string }).text, 'Partial answer');
  chat.dispose();
  reopened.dispose();
});
test('history saves are serialized so fast consecutive writes cannot create duplicate threads', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.chat.messages = [{ id: id(5), role: 'user', parts: [{ type: 'text', text: 'Hello' }] }];
  await Promise.all([chat.saveHistory(), chat.saveHistory()]);
  assert.equal(f.created(), 1);
  assert.equal(f.writes.length, 1);
  chat.dispose();
});
test('change writes reject mixed domains and unknown accepted IDs before contacting the backend', async () => {
  const f = fixture(),
    changes: string[][] = [];
  f.resources.subscribeInvalidation((paths) => changes.push(paths));
  const actions = new CoachActions(f.resources, () => {});
  const patch = CoachPatchSchema.parse({
    domain: 'user_goals',
    targetId: null,
    changes: [{ id: 'steps', field: 'stepsGoal', from: 8000, to: 10000 }],
  });
  await assert.rejects(() => actions.apply(patch, ['missing']));
  await assert.rejects(() => actions.apply({ ...patch, domain: 'injury' }, ['steps']));
  assert.equal(f.writes.length, 0);
  assert.equal((await actions.apply(patch, ['steps']))?.summary, 'Steps goal updated');
  assert.ok(changes.flat().includes('/api/user/goals'));
});
const programmePaths = [
  '/api/workout-data',
  '/api/workout-templates',
  '/api/next-session',
  '/api/phase-sets',
  '/api/program-week',
  '/api/progression-styles',
  '/api/muscle-recovery',
  '/api/collection',
  '/api/ai-periodization/session/',
];
test('applying and undoing a swap each invalidate the programme resources', async () => {
  const f = fixture(),
    changes: string[][] = [];
  f.resources.subscribeInvalidation((paths) => changes.push(paths));
  const actions = new CoachActions(f.resources, () => {});
  const patch = CoachPatchSchema.parse({
    domain: 'session_exercise',
    targetId: id(7),
    changes: [{ id: 'swap', field: 'exerciseName', from: 'Deadlift', to: 'RDL' }],
  });
  await actions.apply(patch, ['swap']);
  const applied = changes.flat();
  for (const path of programmePaths) assert.ok(applied.some((p) => path.startsWith(p)), path);
  changes.length = 0;
  assert.equal(await actions.undo(id(90)), true);
  const undone = changes.flat();
  for (const path of programmePaths) assert.ok(undone.some((p) => path.startsWith(p)), path);
});
test('pending local target changes block a coach write without misreporting a network error', async () => {
  const f = fixture(),
    actions = new CoachActions(
      f.resources,
      () => {},
      () => true,
    );
  const patch = CoachPatchSchema.parse({
    domain: 'nutrition_targets',
    targetId: null,
    changes: [{ id: 'calories', field: 'calories', from: 2000, to: 2200 }],
  });
  await assert.rejects(
    () => actions.apply(patch, ['calories']),
    (error) => {
      assert.equal(
        coachError(error),
        'Finish uploading your saved changes before applying this suggestion.',
      );
      return true;
    },
  );
  assert.equal(f.writes.length, 0);
});
test('authenticated coach streaming uses only the backend and respects caller cancellation', async () => {
  let captured: RequestInit | undefined;
  const client = createApiClient(
    'https://example.com',
    async () => 'synthetic-token',
    async (url, init) => {
      assert.equal(String(url), 'https://example.com/api/coach');
      captured = init;
      return response();
    },
  );
  const controller = new AbortController();
  await client.coachStream({ messages: [] }, controller.signal);
  assert.equal(
    (captured?.headers as Record<string, string>).Authorization,
    'Bearer synthetic-token',
  );
  assert.equal(captured?.credentials, 'omit');
  assert.equal(captured?.signal, controller.signal);
  const signedOut = createApiClient(
    'https://example.com',
    async () => null,
    async () => {
      throw Error('Must not fetch');
    },
  );
  await assert.rejects(() => signedOut.coachStream({}), /Sign in/);
});
test('only provider tool citations are removed; ordinary brackets and Markdown links survive', () => {
  assert.equal(
    stripToolCitations('Useful answer [default_api:getProgramStructure].'),
    'Useful answer',
  );
  assert.equal(
    stripToolCitations('Read [the study](https://example.com) [training notes]'),
    'Read [the study](https://example.com) [training notes]',
  );
});
// #4404 item 1. Made-up names and numbers; the stream and the model are stubbed.
function appliedConversation() {
  return [
    { id: id(200), role: 'user', parts: [{ type: 'text', text: 'Raise my steps goal' }] },
    {
      id: id(201),
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Here is a change.' },
        {
          type: 'tool-renderChangePreview',
          toolCallId: 'card',
          state: 'output-available',
          input: { kind: 'change_preview', title: 'Steps goal' },
          output: { status: 'applied', summary: 'Steps goal updated' },
        },
      ],
    },
  ] as never;
}
test('retry after a failed follow-up keeps the applied card and continues from it', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.chat.messages = appliedConversation();
  // The follow-up is a new step, as the real model's is.
  f.resources.connection.coachStream = async (body) => {
    f.requests.push(body as Record<string, unknown>);
    const chunks: UIMessageChunk[] = [
      { type: 'start', messageId: id(20) },
      { type: 'start-step' },
      { type: 'text-start', id: 't' },
      { type: 'text-delta', id: 't', delta: 'Done.' },
      { type: 'text-end', id: 't' },
      { type: 'finish-step' },
      { type: 'finish', finishReason: 'stop' },
    ];
    return createUIMessageStreamResponse({
      stream: new ReadableStream({
        start(c) {
          chunks.forEach((x) => c.enqueue(x));
          c.close();
        },
      }),
    });
  };
  await chat.retry();
  assert.equal(f.requests.length, 1);
  const sent = f.requests[0].messages as { id: string; role: string }[];
  assert.deepEqual(sent.map((m) => m.id), [id(200), id(201)]);
  const assistant = chat.chat.messages.find((m) => m.id === id(201))!;
  assert.ok(assistant.parts.some((p) => p.type === 'tool-renderChangePreview'));
  assert.equal(f.writes.filter((w) => w.path === '/api/coach/apply').length, 0);
  chat.dispose();
});
test('retry of a reply that is only partial text still regenerates it', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.chat.messages = [
    { id: id(200), role: 'user', parts: [{ type: 'text', text: 'Hello' }] },
    { id: id(201), role: 'assistant', parts: [{ type: 'text', text: 'Half an ans' }] },
  ] as never;
  await chat.retry();
  const sent = f.requests[0].messages as { id: string }[];
  assert.deepEqual(sent.map((m) => m.id), [id(200)]);
  chat.dispose();
});
// #4404 item 4: a reply cut off by leaving says so; pressing Stop does not.
function hangingStream(f: ReturnType<typeof fixture>) {
  f.resources.connection.coachStream = async (_body, signal) =>
    createUIMessageStreamResponse({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue({ type: 'start', messageId: id(45) });
          controller.enqueue({ type: 'text-start', id: 'text' });
          controller.enqueue({ type: 'text-delta', id: 'text', delta: 'Partial' });
          signal?.addEventListener('abort', () => controller.error(new DOMException('x', 'AbortError')), {
            once: true,
          });
        },
      }),
    });
}
for (const [how, cut] of [
  ['leaving the screen', (c: CoachConversation) => c.leave()],
  ['sending the app to the background', (c: CoachConversation) => c.background(true)],
] as const) {
  test(`a reply cut off by ${how} is marked as interrupted, and a retry clears it`, async () => {
    const f = fixture(),
      chat = new CoachConversation(f.resources, 'general', f.uuid);
    hangingStream(f);
    await chat.initialize();
    const sending = chat.send('Explain this');
    await new Promise((resolve) => setImmediate(resolve));
    cut(chat);
    await sending;
    assert.equal(chat.getSnapshot().stopped, true);
    assert.equal(chat.getSnapshot().interrupted, 'left');
    chat.enter();
    chat.background(false);
    f.resources.connection.coachStream = async () => response();
    await chat.retry();
    assert.equal(chat.getSnapshot().interrupted, null);
    chat.dispose();
  });
}
test('pressing Stop is not marked as interrupted by leaving', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  hangingStream(f);
  await chat.initialize();
  const sending = chat.send('Explain this');
  await new Promise((resolve) => setImmediate(resolve));
  chat.stop();
  await sending;
  assert.equal(chat.getSnapshot().stopped, true);
  assert.equal(chat.getSnapshot().interrupted, null);
  chat.dispose();
});
function stepResponse(text: string) {
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: id(20) },
    { type: 'start-step' },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: text },
    { type: 'text-end', id: 't' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ];
  return createUIMessageStreamResponse({
    stream: new ReadableStream({
      start(c) {
        chunks.forEach((x) => c.enqueue(x));
        c.close();
      },
    }),
  });
}
// #4404 round 1, items 2 and 3: Retry judges from the last answered tool step. The seven shapes of
// a last assistant message; the stream is stubbed and no model is called.
const toolPart = (state: string, output?: unknown, n = 1) => ({
  type: 'tool-renderChangePreview',
  toolCallId: `card${n}`,
  state,
  input: { kind: 'change_preview', title: `Goal ${n}` },
  ...(output ? { output } : {}),
});
const APPLIED = { status: 'applied', summary: 'Steps goal updated' };
const textPart = (text: string) => ({ type: 'text', text });
const SHAPES: { name: string; parts: unknown[]; sent: 'regenerate' | number }[] = [
  { name: 'text only', parts: [textPart('Half an ans')], sent: 'regenerate' },
  { name: 'text and an answered tool', parts: [textPart('Here.'), toolPart('output-available', APPLIED)], sent: 2 },
  { name: 'an unanswered tool', parts: [textPart('Here.'), toolPart('input-available')], sent: 'regenerate' },
  {
    name: 'an applied change, then a second proposal cut off',
    parts: [toolPart('output-available', APPLIED), { type: 'step-start' }, toolPart('input-available', undefined, 2)],
    sent: 1,
  },
  { name: 'a dismissed change', parts: [toolPart('output-available', { status: 'cancelled' })], sent: 1 },
  { name: 'an errored tool', parts: [toolPart('output-error')], sent: 1 },
  {
    name: 'an applied change, then text cut mid-sentence',
    parts: [textPart('Here.'), toolPart('output-available', APPLIED), { type: 'step-start' }, textPart('Great, I')],
    sent: 2,
  },
];
for (const shape of SHAPES) {
  test(`retry with ${shape.name}`, async () => {
    const f = fixture(),
      chat = new CoachConversation(f.resources, 'general', f.uuid);
    await chat.initialize();
    chat.chat.messages = [
      { id: id(200), role: 'user', parts: [{ type: 'text', text: 'Raise my steps goal' }] },
      { id: id(201), role: 'assistant', parts: shape.parts },
    ] as never;
    f.resources.connection.coachStream = async (body) => {
      f.requests.push(body as Record<string, unknown>);
      return stepResponse('Done now.');
    };
    await chat.retry();
    assert.equal(f.requests.length, 1);
    const sent = f.requests[0].messages as { id: string; parts: { type: string }[] }[];
    if (shape.sent === 'regenerate') {
      assert.deepEqual(sent.map((m) => m.id), [id(200)]);
    } else {
      assert.deepEqual(sent.map((m) => m.id), [id(200), id(201)]);
      // Nothing after the last answered step goes back to the model: no open call, no cut sentence.
      assert.equal(sent[1].parts.length, shape.sent);
      assert.ok(sent[1].parts.every((p) => p.type !== 'step-start' || p !== sent[1].parts.at(-1)));
      const tools = sent[1].parts.filter((p) => p.type.startsWith('tool-')) as { state?: string }[];
      assert.ok(tools.every((p) => p.state === 'output-available' || p.state === 'output-error'));
      // The answered card is still in the conversation the person sees.
      const kept = chat.chat.messages.find((m) => m.id === id(201))!;
      assert.ok(kept.parts.some((p) => p.type === 'tool-renderChangePreview' && 'output' in p || p.type === 'tool-renderChangePreview'));
      assert.ok(!kept.parts.some((p) => 'text' in p && (p as { text: string }).text === 'Great, I'));
    }
    assert.equal(f.writes.filter((w) => w.path === '/api/coach/apply').length, 0);
    chat.dispose();
  });
}
test('an applied card is never dropped by any shape that holds an answered applied step', async () => {
  for (const shape of SHAPES.filter((s) => JSON.stringify(s.parts).includes('"applied"'))) {
    const f = fixture(),
      chat = new CoachConversation(f.resources, 'general', f.uuid);
    await chat.initialize();
    chat.chat.messages = [
      { id: id(200), role: 'user', parts: [textPart('Hi')] },
      { id: id(201), role: 'assistant', parts: shape.parts },
    ] as never;
    f.resources.connection.coachStream = async () => stepResponse('Done now.');
    await chat.retry();
    const out = chat.chat.messages.flatMap((m) => m.parts) as { output?: { status?: string } }[];
    assert.ok(out.some((p) => p.output?.status === 'applied'), shape.name);
    chat.dispose();
  }
});

// #4404 review round 2, item 2: a typed message after a card whose Apply may have written.
const openCard = (n = 1) => ({
  type: 'tool-renderChangePreview',
  toolCallId: `card${n}`,
  state: 'input-available',
  input: { kind: 'change_preview', title: `Goal ${n}` },
});
async function typedAfter(sentence: string | null) {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.chat.messages = [
    { id: id(200), role: 'user', parts: [textPart('Raise my steps goal')] },
    { id: id(201), role: 'assistant', parts: [openCard()] },
  ] as never;
  if (sentence) chat.noteOpen('card1', { status: 'stale', detail: sentence });
  f.resources.connection.coachStream = async (body) => {
    f.requests.push(body as Record<string, unknown>);
    return stepResponse('Noted.');
  };
  await chat.send('What happened?');
  const sent = f.requests[0].messages as { id: string; parts: { output?: unknown }[] }[];
  chat.dispose();
  return sent.find((m) => m.id === id(201))!.parts[0].output;
}
test('a message typed after a card whose outcome is open carries stale and its sentence, not cancelled', async () => {
  const out = await typedAfter('This change may have been applied. Check your goals.');
  assert.deepEqual(out, { status: 'stale', detail: 'This change may have been applied. Check your goals.' });
});
test('a card that was never opened with a doubt is still answered as cancelled', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  chat.chat.messages = [
    { id: id(200), role: 'user', parts: [textPart('Hi')] },
    { id: id(201), role: 'assistant', parts: [openCard()] },
  ] as never;
  chat.noteOpen('card1', { status: 'stale', detail: 'x' });
  chat.noteOpen('card1', null); // outcome settled again
  f.resources.connection.coachStream = async (body) => {
    f.requests.push(body as Record<string, unknown>);
    return stepResponse('Ok.');
  };
  await chat.send('Never mind');
  const sent = f.requests[0].messages as { id: string; parts: { state: string; output?: unknown }[] }[];
  assert.equal(sent.find((m) => m.id === id(201))!.parts[0].output, undefined);
  chat.dispose();
});
test('applying a card that sits beside a refused chart sends one follow-up request', async () => {
  const f = fixture();
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: id(60) },
    { type: 'start-step' },
    { type: 'tool-input-available', toolName: 'renderChart', toolCallId: 'chart1', input: { kind: 'chart' } },
    { type: 'tool-output-error', toolCallId: 'chart1', errorText: 'An error occurred.' },
    { type: 'tool-input-available', toolName: 'renderChangePreview', toolCallId: 'card1', input: { kind: 'change_preview', title: 'Goal' } },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'tool-calls' },
  ];
  let calls = 0;
  f.resources.connection.coachStream = async (body) => {
    f.requests.push(body as Record<string, unknown>);
    if (calls++ === 0)
      return createUIMessageStreamResponse({
        stream: new ReadableStream({
          start(c) {
            chunks.forEach((x) => c.enqueue(x));
            c.close();
          },
        }),
      });
    return response('Nice, your goal is set.');
  };
  const chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  await chat.send('Raise my steps goal and chart it');
  assert.equal(f.requests.length, 1);
  chat.resolve('card1', { status: 'applied', summary: 'Steps goal updated' });
  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (f.requests.length > 1 && !chat.busy) break;
  }
  assert.equal(f.requests.length, 2);
  chat.dispose();
});
test('opening a past conversation keeps the current one and unsent text, and unlists the opened one (#4405)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  f.fail();
  await chat.send('First question');
  await chat.newConversation();
  const first = chat.getSnapshot().localThreads[0];
  await chat.send('Second question');
  chat.input('half-typed note');
  assert.equal(await chat.open(first.id), true);
  const list = chat.getSnapshot().localThreads;
  assert.equal(list.length, 1, 'the opened entry leaves the list, the left one joins it');
  assert.equal(list[0].title, 'Second question');
  assert.equal(list[0].frame.input, 'half-typed note');
  assert.equal(list[0].frame.messages.length, 1);
  assert.equal((chat.chat.messages[0].parts[0] as { text: string }).text, 'First question');
  assert.equal(f.writes.length, 0);
  chat.dispose();
});
test('opening one while the current is empty adds nothing to the list (#4405)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  f.fail();
  await chat.send('Only question');
  await chat.newConversation();
  const first = chat.getSnapshot().localThreads[0];
  await chat.open(first.id);
  assert.equal(chat.getSnapshot().localThreads.length, 0);
  chat.dispose();
});
test('a card with an open outcome is recorded before its conversation is archived by opening another (#4405)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  await chat.initialize();
  f.fail();
  await chat.send('First question');
  await chat.newConversation();
  const first = chat.getSnapshot().localThreads[0];
  chat.chat.messages = [
    { id: id(70), role: 'user', parts: [{ type: 'text', text: 'Change my goals' }] },
    {
      id: id(71),
      role: 'assistant',
      parts: [
        {
          type: 'tool-propose_patch',
          toolCallId: 'card-1',
          state: 'input-available',
          input: {},
        },
      ],
    },
  ] as never;
  chat.noteOpen('card-1', { status: 'applied', summary: 'Steps goal updated' } as never);
  await chat.open(first.id);
  const kept = chat.getSnapshot().localThreads[0].frame.messages[1].parts[0] as {
    state: string;
    output: { status: string };
  };
  assert.equal(kept.state, 'output-available');
  assert.equal(kept.output.status, 'applied');
  chat.dispose();
});

const serverThread = (n: number) => ({
  messages: [
    { role: 'user', parts: [{ type: 'text', text: `Server question ${n}` }] },
    { role: 'assistant', parts: [{ type: 'text', text: `Server answer ${n}` }] },
  ],
});
function serverReads(f: ReturnType<typeof fixture>) {
  f.resources.connection.get = (async (path: string) =>
    path === '/api/coach/threads' ? serverThread(1) : { threads: [], changes: [] }) as never;
}
test('opening a server thread keeps an unsaved turn and the draft where the history screen lists them (#4405 review)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  serverReads(f);
  await chat.initialize();
  await chat.send('First question');
  await chat.saveHistory();
  const thread = chat.getSnapshot().threadId!;
  f.fail();
  await chat.send('Second question');
  chat.input('typing');
  assert.equal(chat.getSnapshot().threadId, thread);
  f.fail(false);
  assert.equal(await chat.open(id(300)), true);
  const entry = chat.getSnapshot().localThreads[0];
  assert.equal(entry.frame.threadId, thread);
  assert.equal(entry.frame.input, 'typing');
  const listed = listedLocalThreads(chat.getSnapshot().localThreads, [{ id: thread }]);
  assert.equal(listed.length, 1, 'the server has only the first turn, so the entry is listed');
  assert.equal(await chat.open(entry.id), true);
  assert.equal(chat.getSnapshot().input, 'typing');
  assert.equal(chat.chat.messages.length, 3);
  assert.equal((chat.chat.messages[2].parts[0] as { text: string }).text, 'Second question');
  chat.dispose();
});
test('opening three server threads in a row with nothing unsaved leaves no local entries (#4405 review)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  serverReads(f);
  await chat.initialize();
  await chat.send('Saved question');
  await chat.saveHistory();
  for (const n of [301, 302, 303]) assert.equal(await chat.open(id(n)), true);
  assert.equal(chat.getSnapshot().localThreads.length, 0);
  assert.equal(await chat.newConversation(), true);
  assert.equal(chat.getSnapshot().localThreads.length, 0, 'a saved conversation is not archived either');
  chat.dispose();
});
test('a conversation reloaded after a failed save is still known to be unsaved (#4405 review)', async () => {
  const f = fixture(),
    chat = new CoachConversation(f.resources, 'general', f.uuid);
  serverReads(f);
  await chat.initialize();
  await chat.send('First question');
  await chat.saveHistory();
  f.fail();
  await chat.send('Second question');
  await chat.checkpoint();
  f.fail(false);
  const reloaded = new CoachConversation(f.resources, 'general', f.uuid);
  await reloaded.initialize();
  await reloaded.open(id(304));
  assert.equal(reloaded.getSnapshot().localThreads.length, 1);
  chat.dispose();
  reloaded.dispose();
});
