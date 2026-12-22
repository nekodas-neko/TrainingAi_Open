import { uploadPacer, type UploadPacer } from '../../../core/sync/UploadPacer.ts';

type Uploads = { sync(): Promise<unknown> } | null | undefined;

/**
 * The queues sent before a history download carries on. That runs by itself on every return to the
 * app, so while a queue is waiting out a failing route it is paced like the queue's own return.
 */
export function historyUploads(
  queues: { history: Uploads; training: Uploads; nutrition: Uploads },
  pacer: UploadPacer = uploadPacer,
) {
  return Object.entries(queues).map(([name, queue]) => pacer.alongside(name, () => queue?.sync()));
}
