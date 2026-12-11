// #4407: a Coach conversation on an in-memory phone store and a stubbed stream. No model is called;
// the transport answers with one fixed short reply.
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai';
import { WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';
import { CoachConversation } from '../../src/features/coach/data/CoachConversation.ts';
import type { AccountConnection } from '../../src/features/account/session.ts';

export const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const PREFIX = 'workout-draft.v1:coach-conversation.v1:general';

function reply() {
  const chunks: UIMessageChunk[] = [
    { type: 'start', messageId: id(20) },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Noted.' },
    { type: 'text-end', id: 't' },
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
export function coachStore() {
  const values = new Map<string, string>(),
    writes: { key: string; value: string }[] = [],
    requests: Record<string, unknown>[] = [];
  let created = 0;
  const connection: AccountConnection = {
    origin: 'https://example.com',
    userId: id(1),
    timezone: 'Australia/Brisbane',
    get: async () => ({ threads: [], changes: [] }),
    coachStream: async (body) => {
      requests.push(body as Record<string, unknown>);
      return reply();
    },
    post: async (path, body) => {
      if (path === '/api/coach/threads') {
        const previous = (body as { threadId: string | null }).threadId;
        if (!previous) created++;
        return { threadId: previous ?? id(50 + created) };
      }
      return {};
    },
  };
  const resources = new WorkoutResources(
    {
      get: async (k) => values.get(k) ?? null,
      set: async (k, v) => {
        writes.push({ key: k, value: v });
        values.set(k, v);
      },
      remove: async (k) => {
        values.delete(k);
      },
    },
    connection,
  );
  let next = 100;
  const uuid = () => id(++next);
  return {
    resources,
    values,
    writes,
    requests,
    uuid,
    open: () => new CoachConversation(resources, 'general', uuid),
  };
}
