import { pacedPush, UploadPacer } from '../../core/sync/UploadPacer.ts';
import type { AccountConnection } from '../account/session.ts';

/**
 * #4478. The strap and scale queues post to their own routes with their own limits, so each has a
 * pacer of its own: a failing push route says nothing about them, and they say nothing about it.
 */
export const strapPacer = new UploadPacer();
export const scalePacer = new UploadPacer();

const made = new WeakMap<UploadPacer, number>();

/**
 * `connection` for one of those outboxes: each post feeds `pacer`. Made once per account, so it
 * starts the pacer afresh, and an answer that arrives for the account before says nothing.
 */
export function pacedUploads(
  connection: Pick<AccountConnection, 'origin' | 'userId' | 'post'>,
  queue: string,
  pacer: UploadPacer,
): Pick<AccountConnection, 'origin' | 'userId' | 'post'> {
  const mine = (made.get(pacer) ?? 0) + 1;
  made.set(pacer, mine);
  pacer.reset();
  return {
    origin: connection.origin,
    userId: connection.userId,
    post: (path, body) =>
      pacer.as(queue, () =>
        pacedPush(() => connection.post(path, body), pacer, () => made.get(pacer) === mine),
      ),
  };
}
