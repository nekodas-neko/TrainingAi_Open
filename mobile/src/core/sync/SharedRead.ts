import { connectionRoot } from './connection-root.ts';

type Reader = { get(path: string): Promise<unknown> };
type Slot = { at: number; value: unknown; flight: Promise<unknown> | null };
const slots = new WeakMap<object, Map<string, Slot>>();

function slotFor(reader: object, path: string) {
  const root = connectionRoot(reader);
  let paths = slots.get(root);
  if (!paths) slots.set(root, (paths = new Map()));
  let slot = paths.get(path);
  if (!slot) paths.set(path, (slot = { at: -1, value: undefined, flight: null }));
  return slot;
}

/**
 * One read of `path` shared by every caller on this connection (#4467). A request already on its way
 * is joined, never doubled. `maxAgeMs` is how old an earlier answer may be and still serve the
 * caller: 0 always asks (joining one in flight), so the owner of a view stays in charge of its own
 * freshness while a second reader of the same data borrows the answer. A failure is not kept.
 */
export function sharedGet(
  reader: Reader,
  path: string,
  maxAgeMs: number,
  now: () => number = Date.now,
): Promise<unknown> {
  const slot = slotFor(reader, path);
  const t = now();
  if (maxAgeMs > 0 && slot.at >= 0 && t >= slot.at && t - slot.at < maxAgeMs)
    return Promise.resolve(slot.value);
  if (slot.flight) return slot.flight;
  const flight = reader.get(path).then(
    (value) => {
      if (slot.flight === flight) {
        slot.value = value;
        slot.at = now();
      }
      return value;
    },
  );
  slot.flight = flight;
  const clear = () => {
    if (slot.flight === flight) slot.flight = null;
  };
  flight.then(clear, clear);
  return flight;
}

/** After a write to `path`: the kept answer and any read on its way no longer describe the server. */
export function dropSharedRead(reader: object, path: string) {
  const slot = slots.get(connectionRoot(reader))?.get(path);
  if (slot) {
    slot.at = -1;
    slot.value = undefined;
    slot.flight = null;
  }
}
