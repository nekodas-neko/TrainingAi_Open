import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  useEffect,
  createElement as h,
  StrictMode,
  type ReactNode,
} from "react";
import { here, loadDom } from "./fixtures/dom-harness.ts";

// #4390: the start-up screen waits for the workout catalogue and the journal, so their saved-copy
// reads must be the first two on the one storage queue, ahead of every other store's.
const catalog = here("../../src/features/workouts/WorkoutProvider.tsx");
const journal = here(
  "../../src/features/workouts/logging/WorkoutJournalProvider.tsx",
);
const stubs = here("./startup-order-stubs.ts");
const dom = await loadDom([
  {
    from: catalog,
    to: stubs,
    specifiers: [
      "../account/AccountProvider",
      "../../core/storage/StorageProvider",
    ],
  },
  {
    from: journal,
    to: stubs,
    specifiers: [
      "../../../core/storage/StorageProvider",
      "../../account/AccountProvider",
      "../WorkoutProvider",
      "../data/WorkoutDataProvider",
      "expo-crypto",
    ],
  },
]);
const { WorkoutCatalogProvider } = await import(catalog);
const { WorkoutJournalStateProvider } = await import(journal);
const { WorkoutCatalogStore } =
  await import("../src/features/workouts/WorkoutCatalogStore.ts");
const { WorkoutJournalStore } =
  await import("../src/features/workouts/logging/WorkoutJournalStore.ts");

const reader = {
  origin: "https://example.test",
  userId: "user-a",
  timezone: "Australia/Brisbane",
  get: async () => {
    throw new Error("offline");
  },
  post: async () => {
    throw new Error("offline");
  },
};
function recorder(reads: string[], scope: string) {
  return {
    get: async (key: string) => {
      reads.push(`${scope}:${key}`);
      return null;
    },
    set: async () => {},
    remove: async () => {},
  };
}
// Another store, mounted below both, reading in a passive effect as the other providers do.
const other = (reads: string[], name: string) =>
  function Other({ children }: { children?: ReactNode }) {
    useEffect(() => {
      reads.push(`other:${name}`);
    }, []);
    return children ?? null;
  };
function tree(reads: string[], account: string, strict = false) {
  const scope = (name: string) => `${account}/${name}`;
  const catalogStore = new WorkoutCatalogStore(
    recorder(reads, scope("a")),
    reader,
  );
  const journalStore = new WorkoutJournalStore(
    recorder(reads, scope("b")),
    reader,
    () => "id-1",
    Date.now,
    () => {},
  );
  const One = other(reads, "one");
  const Two = other(reads, "two");
  const el = h(
    WorkoutCatalogProvider,
    { controller: catalogStore },
    h(
      One,
      null,
      h(WorkoutJournalStateProvider, { controller: journalStore }, h(Two)),
    ),
  );
  return strict ? h(StrictMode, null, el) : el;
}
// The journal provider's retry interval would keep the process alive.
after(async () => {
  await dom.act(async () => dom.root.render(null));
});
const settle = () => dom.act(async () => dom.wait(30));

test("the catalogue and the journal read their saved copies before every other store", async () => {
  const reads: string[] = [];
  await dom.act(async () => dom.root.render(tree(reads, "first")));
  await settle();
  // Layout effects run child first, so the journal's read precedes the catalogue's; the gate needs both.
  assert.deepEqual(reads.slice(0, 2).sort(), [
    "first/a:workout-catalog.v1",
    "first/b:workout-journal.v1",
  ]);
  assert.deepEqual(reads.slice(2), ["other:two", "other:one"]);
});

test("a second account reads its own storage, again catalogue and journal first", async () => {
  const reads: string[] = [];
  await dom.act(async () => dom.root.render(tree(reads, "first")));
  await settle();
  reads.length = 0;
  await dom.act(async () => dom.root.render(tree(reads, "second")));
  await settle();
  assert.ok(
    reads.every((read) => !read.startsWith("first/")),
    reads.join(),
  );
  assert.deepEqual(reads.slice(0, 2).sort(), [
    "second/a:workout-catalog.v1",
    "second/b:workout-journal.v1",
  ]);
  assert.deepEqual(reads.slice(2), ["other:two", "other:one"]);
});

test("strict mode: the double invoke reads twice per store, as before, catalogue and journal first", async () => {
  const reads: string[] = [];
  await dom.act(async () => dom.root.render(tree(reads, "third", true)));
  await settle();
  assert.deepEqual(
    reads
      .slice(0, 2)
      .map((read) => read.split("/")[1][0])
      .sort(),
    ["a", "b"],
  );
  assert.equal(reads.filter((read) => read.startsWith("third/a:")).length, 2);
  assert.equal(reads.filter((read) => read.startsWith("third/b:")).length, 2);
});

test("a failed saved read still lets the gate open: catalogue ready with a notice, journal with a message", async () => {
  const failing = {
    get: async () => {
      throw new Error("disk");
    },
    set: async () => {},
    remove: async () => {},
  };
  const catalogStore = new WorkoutCatalogStore(failing, reader);
  const journalStore = new WorkoutJournalStore(
    failing,
    reader,
    () => "id-1",
    Date.now,
    () => {},
  );
  await dom.act(async () =>
    dom.root.render(
      h(
        WorkoutCatalogProvider,
        { controller: catalogStore },
        h(WorkoutJournalStateProvider, { controller: journalStore }),
      ),
    ),
  );
  await settle();
  assert.equal(catalogStore.getSnapshot().cacheReady, true);
  assert.notEqual(catalogStore.getSnapshot().notice, null);
  assert.equal(journalStore.getSnapshot().ready, false);
  assert.notEqual(journalStore.getSnapshot().message, null);
});
