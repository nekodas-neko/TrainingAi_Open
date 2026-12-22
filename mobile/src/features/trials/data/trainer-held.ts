import { HELD_RELATIONSHIPS_MAX } from '@trainingai/shared/validation/trainer';
import type { HeldRelationshipState } from '@trainingai/shared/types/trainer';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import type { WorkoutResources } from '../../workouts/data/WorkoutResources.ts';
import { TRAINER_LINKS_KEY, isLater, learnLinks, parseLinks, readHeldAnswer, type LinksState } from './trainer-links.ts';
import type { TrainerRelationshipRow } from './trainer-models.ts';
import { queueStoreWork, takeFromTrainerStores } from './trainer-stores.ts';
import { readRecord } from './sent-record.ts';
import { readNotes } from './trainer-notes.ts';

/**
 * Asks the server about every relationship the phone holds a note or a kept send for, and takes off the phone those it
 * says have ended, or were ended and accepted again since (#4943). Only a complete answer, sent just now, deletes
 * anything; a list that merely lacks a row never does. Offline, a timeout or an error leaves everything as it was, and
 * the next relationships read asks again.
 */
export type Resources = Pick<WorkoutResources, 'connection' | 'write'>;

const saveLinks = (scoped: ScopedStorage, links: LinksState) => scoped.set(TRAINER_LINKS_KEY, JSON.stringify(links));
const readLinks = async (scoped: ScopedStorage) => parseLinks(await scoped.get(TRAINER_LINKS_KEY));

export async function checkHeldRelationships(
  scoped: ScopedStorage,
  accountKey: string | null,
  resources: Resources,
  trainees: readonly TrainerRelationshipRow[],
): Promise<void> {
  let asked: { id: string; otherUserId: string | null }[] = [];
  await queueStoreWork(async () => {
    const [notes, record] = await Promise.allSettled([readNotes(scoped), readRecord(scoped)]);
    const holding = new Set([
      ...Object.keys(notes.status === 'fulfilled' ? notes.value : {}),
      ...Object.keys(record.status === 'fulfilled' ? record.value : {}),
    ]);
    const links = await readLinks(scoped);
    // A store that cannot be read may hold anything, so no link is moved or dropped.
    const readable = notes.status === 'fulfilled' && record.status === 'fulfilled';
    const next = learnLinks(links, trainees, readable ? holding : new Set([...holding, ...Object.keys(links)]));
    if (JSON.stringify(next) !== JSON.stringify(links)) await saveLinks(scoped, next);
    asked = [...holding].map((id) => ({ id, otherUserId: next[id]?.otherUserId ?? null }));
  });
  if (asked.length === 0) return;
  const answers: HeldRelationshipState[] = [];
  for (let at = 0; at < asked.length; at += HELD_RELATIONSHIPS_MAX) {
    const relationships = asked.slice(at, at + HELD_RELATIONSHIPS_MAX);
    const answer = await resources.write('POST', '/api/trainer/relationships/held', { relationships });
    answers.push(...readHeldAnswer(answer, resources.connection.userId, relationships.map((r) => r.id)));
  }
  await queueStoreWork(async () => {
    const links = await readLinks(scoped);
    const gone = new Set<string>();
    for (const { id, state, since } of answers) {
      const link = links[id];
      if (state === 'ended' || (since && link && isLater(since, link.since))) gone.add(id);
    }
    if (gone.size === 0) return;
    // A link moves on only once what it guarded is really gone, so a failed save is tried again.
    if (!(await takeFromTrainerStores(scoped, accountKey, (id) => !gone.has(id)))) return;
    for (const { id, state, since } of answers) {
      if (!gone.has(id)) continue;
      if (state === 'ended') delete links[id];
      else links[id] = { ...links[id]!, since: since! };
    }
    await saveLinks(scoped, links);
  });
}
