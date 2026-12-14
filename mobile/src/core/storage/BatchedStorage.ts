import type { ScopedStorage } from './LocalStorage.ts';

// Saved views persist a handful of rows at a time, each its own SQLite transaction behind the one
// storage queue. This wraps a scope so that writes started in the same turn of the event loop go out as one
// `setMany`, and reads started in the same tick as one `getMany`. Order stays what the caller
// wrote: any other kind of operation sends what is waiting first, so a read right after a write sees
// it, and a write never overtakes an earlier read. A caller's promise settles when its batch has.
// The next turn of the event loop, so reads started a few promise steps apart still go out together.
const soon = (run: () => void) =>
  typeof setImmediate === 'function' ? setImmediate(run) : setTimeout(run, 0);

// A few promise steps on, so reads asked for by callers a handful of awaits apart (a store's own
// read and the epochs a view asks for next) go out together, with no wait for the event loop.
const later = (run: () => void) => {
  let hops = 8;
  const hop = () => (--hops > 0 ? void Promise.resolve().then(hop) : run());
  void Promise.resolve().then(hop);
};

type Waiter<T> = { resolve: (value: T) => void; reject: (reason: unknown) => void };

export class BatchedStorage implements ScopedStorage {
  private writes = new Map<string, string>();
  private writeWaiters: Waiter<void>[] = [];
  private scheduled = false;
  private reads = new Map<string, Waiter<string | null>[]>();

  // `windowed` says which keys wait for the window; any other write goes straight through (after
  // the reads waiting before it), so a change that must land at once, like a typed draft, still does.
  constructor(
    private inner: ScopedStorage,
    private windowed: (key: string) => boolean = () => true,
  ) {}

  get = (key: string): Promise<string | null> => {
    const inner = this.inner;
    if (!inner.getMany) {
      this.flush();
      return inner.get(key);
    }
    this.sendWrites();
    return new Promise((resolve, reject) => {
      const waiting = this.reads.get(key);
      if (waiting) waiting.push({ resolve, reject });
      else this.reads.set(key, [{ resolve, reject }]);
      if (this.reads.size === 1 && !waiting) later(() => this.sendReads());
    });
  };

  set = (key: string, value: string): Promise<void> => {
    if (!this.inner.setMany) {
      this.flush();
      return this.inner.set(key, value);
    }
    this.sendReads();
    if (!this.windowed(key)) return this.inner.set(key, value);
    return new Promise((resolve, reject) => {
      this.writes.set(key, value);
      this.writeWaiters.push({ resolve, reject });
      this.scheduled ||= (soon(() => this.sendWrites()), true);
    });
  };

  remove = (key: string) => {
    this.flush();
    return this.inner.remove(key);
  };

  // Not part of the batching, but a caller that lists or changes many keys must see what is waiting.
  // Looked up on each use, so a method the inner storage gains or swaps later is still the one called.
  get setMany(): ScopedStorage['setMany'] {
    return this.inner.setMany && ((entries) => (this.flush(), this.inner.setMany!(entries)));
  }
  get keys(): ScopedStorage['keys'] {
    return this.inner.keys && ((prefix) => (this.flush(), this.inner.keys!(prefix)));
  }
  get getMany(): ScopedStorage['getMany'] {
    return this.inner.getMany && ((keys) => (this.flush(), this.inner.getMany!(keys)));
  }

  /** How many writes are waiting for the window. */
  waiting() {
    return this.writeWaiters.length;
  }

  /** Sends everything waiting now. Called when the app goes to the background or the owner closes. */
  flush() {
    this.sendReads();
    this.sendWrites();
  }

  private sendReads() {
    if (!this.reads.size) return;
    const reads = this.reads;
    this.reads = new Map();
    const keys = [...reads.keys()];
    const found =
      keys.length === 1
        ? this.inner.get(keys[0]).then((value) => new Map(value === null ? [] : [[keys[0], value]]))
        : this.inner.getMany!(keys);
    found.then(
      (values) => {
        for (const [key, waiters] of reads) {
          waiters.forEach((waiter) => waiter.resolve(values.get(key) ?? null));
        }
      },
      (error) => {
        for (const waiters of reads.values()) waiters.forEach((waiter) => waiter.reject(error));
      },
    );
  }

  private sendWrites() {
    this.scheduled = false;
    if (!this.writeWaiters.length) return;
    const entries = [...this.writes];
    const waiters = this.writeWaiters;
    this.writes = new Map();
    this.writeWaiters = [];
    const sent =
      entries.length === 1
        ? this.inner.set(entries[0][0], entries[0][1])
        : this.inner.setMany!(entries);
    sent.then(
      () => waiters.forEach((waiter) => waiter.resolve()),
      (error) => waiters.forEach((waiter) => waiter.reject(error)),
    );
  }
}
