// #4490: a view keyed by day left one saved copy behind per day it was opened. After one is saved
// and shown, its copies for earlier dates go; what "Restore from cloud" saved stays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { shiftDateStr } from "@trainingai/shared/date-utils";
import {
  cardioWeekSpec,
  runningPlanSpec,
} from "../src/features/activities/data/models.ts";
import {
  batterySpec,
  bodyOverviewSpec,
  bodyTrendSpec,
  digestSpec,
  readinessSpec,
  sleepSpec,
  trendsSpec,
} from "../src/features/health/data/models.ts";
import { ouraStatsSpec } from "../src/features/health/data/body-models.ts";
import { walkCandidatesSpec } from "../src/features/home/data/detected-walks.ts";
import { historyDomains } from "../src/features/settings/data/history-domains.ts";
import { explanationSpec } from "../src/features/workouts/data/explanation.ts";
import { calendarSpec, daySpec } from "../src/features/workouts/data/models.ts";
import { collectionSpec } from "../src/features/collection/data/models.ts";
import {
  KEPT_VIEWS,
  RETIRED_PATHS,
  datedView,
} from "../src/features/workouts/data/SavedViewRetention.ts";
import { REMOVE_BATCH, WorkoutResources } from "../src/features/workouts/data/WorkoutResources.ts";

const P = "workout-resource.v1:";
const anyData = z.unknown();
// The real spec for its path, query and partition; the schema is relaxed so a made-up body is enough.
const open = (spec: object) => ({ ...spec, schema: anyData }) as never;

const SWEPT: [string, (date: string) => object][] = [
  ["body overview", (d) => bodyOverviewSpec(d)],
  ["body trend", (d) => bodyTrendSpec(d, 30)],
  ["readiness", (d) => readinessSpec(d)],
  ["trends", (d) => trendsSpec(d)],
  ["next session", (d) => explanationSpec(d)],
  ["cardio week", (d) => cardioWeekSpec(d)],
  ["running plan", (d) => runningPlanSpec(d)],
  ["walks", (d) => walkCandidatesSpec(d)],
  ["oura stats", (d) => ouraStatsSpec(d)],
  ["sleep sessions", (d) => sleepSpec(d)],
  ["weekly digest", (d) => digestSpec(d)],
];

function phone(scope = "one", shared = new Map<string, string>()) {
  const own = `${scope}\u0000`;
  const storage = {
    get: async (key: string) => shared.get(own + key) ?? null,
    set: async (key: string, value: string) =>
      void shared.set(own + key, value),
    remove: async (key: string) => void shared.delete(own + key),
    keys: async (prefix: string) =>
      [...shared.keys()]
        .filter((k) => k.startsWith(own + prefix))
        .map((k) => k.slice(own.length))
        .sort(),
  };
  const connection = {
    origin: "https://example.com",
    userId: scope,
    timezone: null,
    get: async () => ({ made: "up" }),
    post: async () => ({}),
  };
  let now = Date.parse("2026-12-01T10:00:00Z");
  const resources = new WorkoutResources(
    storage,
    connection as never,
    () => now,
  );
  return {
    resources,
    shared,
    storage,
    connection,
    tick: () => (now += 86_400_000),
    mine: (needle: string) =>
      [...shared.keys()].filter((k) => k.startsWith(own) && k.includes(needle)),
  };
}
const seed = (
  shared: Map<string, string>,
  key: string,
  size = 8,
  scope = "one",
) => shared.set(`${scope}\u0000${P}${key}`, "x".repeat(size));
const entry = (path: string, query: [string, string][], date?: string) =>
  JSON.stringify([path, query, ...(date === undefined ? [] : [date])]);

test("measure: a phone used daily for a year, one copy of each view per day", async () => {
  const { shared, resources } = phone();
  const days = Array.from({ length: 365 }, (_, n) =>
    shiftDateStr("2026-12-10", -n),
  );
  const bytes = 2_000; // made-up payload; the issue sizes the body view at about 5.5 KB a day
  for (const date of days) {
    for (const [, make] of SWEPT) {
      const spec = make(date) as {
        path: string;
        query?: Record<string, string>;
        partition?: string;
      };
      const key = entry(
        spec.path,
        Object.entries(spec.query ?? {}),
        spec.partition,
      );
      seed(shared, key, spec.path === "/api/body-metadata" ? 5_500 : bytes);
    }
  }
  let size = 0;
  for (const value of shared.values()) size += value.length;
  console.log(`MEASURE before: ${shared.size} saved copies, ${size} bytes`);
  assert.equal(shared.size, 365 * SWEPT.length);
  // Each view opened once more, on the next day.
  for (const [, make] of SWEPT) await resources.load(open(make("2026-12-11")));
  await resources.sweepsSettled();
  let after = 0;
  for (const value of shared.values()) after += value.length;
  console.log(
    `MEASURE after one more day: ${shared.size} saved copies, ${after} bytes`,
  );
  assert.equal(shared.size, SWEPT.length);
});

for (const [name, make] of SWEPT) {
  test(`${name}: opened on three different days, one saved copy remains`, async () => {
    const { resources, mine, shared } = phone();
    const first = make("2026-12-07") as { path: string };
    const dates = ["2026-12-07", "2026-12-08", "2026-12-09"];
    for (const date of dates) {
      await resources.load(open(make(date)));
      await resources.sweepsSettled();
    }
    assert.equal(
      mine(JSON.stringify(first.path)).length,
      1,
      [...shared.keys()].join("\n"),
    );
    assert.ok(mine(JSON.stringify(first.path))[0].includes("2026-12-09"));
  });
}

test("opening an earlier date never removes a later copy", async () => {
  const { resources, mine } = phone();
  await resources.load(open(readinessSpec("2026-12-09")));
  await resources.load(open(readinessSpec("2026-12-07")));
  await resources.sweepsSettled();
  assert.equal(mine("/api/readiness-score").length, 2);
});

test("the body trend keeps one copy per days value", async () => {
  const { resources, mine } = phone();
  for (const date of ["2026-12-07", "2026-12-08"]) {
    await resources.load(open(bodyTrendSpec(date, 30)));
    await resources.load(open(bodyTrendSpec(date, 90)));
    await resources.sweepsSettled();
  }
  const keys = mine("/api/body-metadata");
  assert.equal(keys.length, 2);
  assert.ok(keys.every((k) => k.includes("2026-12-08")));
});

test("the vial's trend, which asks for one more day each day, still leaves one copy", async () => {
  const { resources, mine, shared } = phone();
  // Neighbours on the same path that are other views: the overview, and a fixed 30-day trend from today.
  seed(shared, entry("/api/body-metadata", [["overview", "latest"]], "2026-12-01"));
  for (let i = 0; i < 5; i++) {
    await resources.load(open(bodyTrendSpec(shiftDateStr("2026-12-02", i), 41 + i)));
    await resources.sweepsSettled();
  }
  await resources.load(open(bodyTrendSpec("2026-12-06", 30)));
  await resources.sweepsSettled();
  assert.deepEqual(
    mine('"days"').map((k) => k.slice(k.indexOf("["))).sort(),
    [entry("/api/body-metadata", [["days", "30"]], "2026-12-06"), entry("/api/body-metadata", [["days", "45"]], "2026-12-06")],
  );
  assert.equal(mine('"overview"').length, 1, "a trend's sweep never takes the overview's copy");
});

test("a view refreshed many times in a day lists the store once", async () => {
  const { resources, storage } = phone();
  let listed = 0;
  const keys = storage.keys;
  storage.keys = async (prefix: string) => {
    listed += 1;
    return keys(prefix);
  };
  const spec = open(readinessSpec("2026-12-08"));
  await resources.load(spec);
  await resources.sweepsSettled();
  const first = listed;
  assert.ok(first >= 1);
  for (let i = 0; i < 12; i++) {
    await resources.load(spec, true);
    await resources.sweepsSettled();
  }
  assert.equal(listed, first, "twelve refreshes of the same day list nothing more");
  await resources.load(open(readinessSpec("2026-12-09")));
  await resources.sweepsSettled();
  assert.equal(listed, first + 1, "the next day is swept once");
});

test("a sweep that failed is tried again at the next saved copy", async () => {
  const { resources, storage, shared, mine } = phone();
  seed(shared, entry("/api/readiness-score", [], "2026-12-07"));
  const keys = storage.keys;
  let fail = true;
  storage.keys = async (prefix: string) => {
    if (fail) throw new Error("cannot list");
    return keys(prefix);
  };
  const spec = open(readinessSpec("2026-12-08"));
  await resources.load(spec);
  await resources.sweepsSettled();
  assert.equal(mine("/api/readiness-score").length, 2);
  fail = false;
  await resources.load(spec, true);
  await resources.sweepsSettled();
  assert.equal(mine("/api/readiness-score").length, 1);
});

test("one copy that cannot be removed does not stop the others, and is tried again", async () => {
  const { resources, storage, shared, mine } = phone();
  for (const date of ["2026-12-04", "2026-12-05", "2026-12-06"]) seed(shared, entry("/api/readiness-score", [], date));
  const remove = storage.remove;
  let stuck = true;
  storage.remove = async (key: string) => {
    if (stuck && key.includes("2026-12-05")) throw new Error("busy");
    return remove(key);
  };
  const spec = open(readinessSpec("2026-12-08"));
  await resources.load(spec);
  await resources.sweepsSettled();
  assert.deepEqual(
    mine("/api/readiness-score").map((k) => k.slice(-12, -2)).sort(),
    ["2026-12-05", "2026-12-08"],
  );
  stuck = false;
  await resources.load(spec, true);
  await resources.sweepsSettled();
  assert.equal(mine("/api/readiness-score").length, 1);
});

test("the sweep waits for the screen: the view is published before any saved copy is listed", async () => {
  const { resources, storage } = phone();
  const spec = open(readinessSpec("2026-12-08"));
  let seen: unknown = "not listed";
  const keys = storage.keys;
  storage.keys = async (prefix: string) => {
    seen = (resources.state(spec) as { data: unknown }).data;
    return keys(prefix);
  };
  await resources.load(spec);
  await resources.sweepsSettled();
  assert.deepEqual(seen, { made: "up" });
});

test("a failed read sweeps nothing", async () => {
  const { resources, connection, shared } = phone();
  seed(shared, entry("/api/readiness-score", [], "2026-12-07"));
  connection.get = async () => {
    throw new Error("offline");
  };
  await resources.load(open(readinessSpec("2026-12-08")));
  await resources.sweepsSettled();
  assert.equal([...shared.keys()].length, 1);
});

test("a sweep that throws leaves the new copy readable", async () => {
  const { resources, storage, mine } = phone();
  storage.keys = async () => {
    throw new Error("cannot list");
  };
  const spec = open(readinessSpec("2026-12-08"));
  await resources.load(spec);
  await resources.sweepsSettled();
  assert.deepEqual((resources.state(spec) as { data: unknown }).data, {
    made: "up",
  });
  assert.equal(mine("2026-12-08").length, 1);
  assert.ok(
    await storage.get(`${P}${entry("/api/readiness-score", [], "2026-12-08")}`),
  );
});

test("a restored history is untouched by every sweep", async () => {
  const { resources, shared } = phone();
  const restored: string[] = [];
  const days = Array.from({ length: 30 }, (_, n) =>
    shiftDateStr("2026-12-10", -n),
  );
  for (const date of days) {
    const day = daySpec(date);
    restored.push(entry(day.path, Object.entries(day.query)));
    // The nutrition days are saved by their own store, under their own keys.
    shared.set(`one\u0000nutrition-day.v2:${date}`, `food ${date}`);
  }
  for (const month of [10, 11, 12]) {
    const cal = calendarSpec(2026, month);
    restored.push(entry(cal.path, Object.entries(cal.query ?? {})));
  }
  for (const key of restored) seed(shared, key, 40);
  const before = new Map(
    [...shared].filter(
      ([k]) =>
        k.includes("/api/day-log") ||
        k.includes("/api/calendar-data") ||
        k.includes("nutrition-day"),
    ),
  );
  assert.equal(before.size, 30 + 3 + 30);
  for (const date of ["2026-12-08", "2026-12-09", "2026-12-10"]) {
    for (const [, make] of SWEPT) {
      await resources.load(open(make(date)));
      await resources.sweepsSettled();
    }
  }
  for (const [key, value] of before) assert.equal(shared.get(key), value, key);
});

test('every path "Restore from cloud" saves is on the keep list', async () => {
  const downloaded: string[] = [];
  const domains = historyDomains(
    { days: 2, anchor: "2026-12-10" } as never,
    {
      resources: {
        download: async (spec: { path: string }) => (
          downloaded.push(spec.path),
          true
        ),
      },
      nutrition: null,
    } as never,
  );
  for (const domain of domains)
    for (const key of domain.keys) await domain.fetch(key);
  assert.ok(downloaded.length >= 3);
  for (const path of downloaded)
    assert.ok(path in KEPT_VIEWS, `${path} could be swept`);
});

test("a keep-listed path is never swept even if its view says it is dated", async () => {
  const { resources, shared } = phone();
  seed(shared, entry("/api/body-battery", [], "2026-12-07"));
  seed(shared, entry("/api/day-log", [["date", "2026-12-07"]]));
  await resources.load(open(batterySpec("2026-12-08")));
  await resources.load(
    open({ ...daySpec("2026-12-08"), partition: "2026-12-08" }),
  );
  await resources.sweepsSettled();
  assert.equal(
    [...shared.keys()].filter((k) => k.includes("2026-12-07")).length,
    2,
  );
});

test("the profile overview still drops its earlier dates and the year-of-rows shape", async () => {
  const { resources, shared } = phone();
  seed(shared, entry("/api/body-metadata", [["overview", "1"]], "2026-12-07"));
  seed(
    shared,
    entry("/api/body-metadata", [["overview", "latest"]], "2026-12-08"),
  );
  await resources.load(open(bodyOverviewSpec("2026-12-09")));
  await resources.sweepsSettled();
  assert.deepEqual(
    [...shared.keys()].map((k) => k.slice(k.indexOf(P) + P.length)),
    [entry("/api/body-metadata", [["overview", "latest"]], "2026-12-09")],
  );
});

test("the old collection copy, the plain body view and sleep copies are removed once", async () => {
  const { resources, shared } = phone();
  const oldCollection = entry("/api/collection", []);
  seed(shared, oldCollection);
  seed(shared, entry("/api/body-metadata", [], "2026-12-01"));
  seed(shared, entry("/api/sleep-sessions", [["to", "2026-12-01"]]));
  await resources.load(open(collectionSpec));
  await resources.sweepsSettled();
  const left = [...shared.keys()].map((k) => k.slice(k.indexOf(P) + P.length));
  assert.deepEqual(left, [entry("/api/collection", [["fields", "v2"]])]);
  assert.ok(RETIRED_PATHS.includes("/api/collection"));
});

test("one account sweeping removes nothing of another account on the same phone", async () => {
  const shared = new Map<string, string>();
  const a = phone("a", shared);
  const b = phone("b", shared);
  seed(shared, entry("/api/readiness-score", [], "2026-12-07"), 8, "b");
  seed(shared, entry("/api/collection", []), 8, "b");
  seed(shared, entry("/api/readiness-score", [], "2026-12-07"), 8, "a");
  await a.resources.load(open(readinessSpec("2026-12-08")));
  await a.resources.sweepsSettled();
  assert.equal(b.mine("").length, 2);
  assert.equal(a.mine("2026-12-07").length, 0);
});

// #4511: a request for day D that lands after D+1 was saved and swept would re-save D and the
// once-per-date guard would leave it there. It is shown, not saved. A date opened on purpose is saved.
test("a late answer for yesterday is shown but leaves no copy behind", async () => {
  const { resources, mine, connection } = phone();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const get = connection.get;
  let reads = 0;
  connection.get = async () => {
    if (reads++ === 0) await held; // only the first read waits
    return get();
  };
  const slow = resources.load(open(readinessSpec("2026-12-08")));
  await new Promise((resolve) => setTimeout(resolve, 5)); // the read is now in flight
  await resources.load(open(readinessSpec("2026-12-09")));
  await resources.sweepsSettled();
  release();
  await slow;
  await resources.sweepsSettled();
  const keys = mine("/api/readiness-score");
  assert.equal(keys.length, 1, keys.join("\n"));
  assert.ok(keys[0].includes("2026-12-09"));
  assert.deepEqual(resources.state(open(readinessSpec("2026-12-08"))).data, { made: "up" });
});

test("a past week opened on purpose after a later one was swept is saved and shown", async () => {
  const { resources, mine } = phone();
  await resources.load(open(digestSpec("2026-12-07")));
  await resources.sweepsSettled();
  await resources.load(open(digestSpec("2026-11-30")));
  await resources.sweepsSettled();
  assert.equal(mine("/api/weekly-digest").length, 2);
  assert.deepEqual(resources.state(open(digestSpec("2026-11-30"))).data, { made: "up" });
});

// #4511: only the paths on the lists are remembered as swept.
test("a view on no list is not marked swept; a listed one is", async () => {
  const { resources } = phone();
  const swept = () => (resources as unknown as { swept: Set<string> }).swept;
  await resources.load(open(daySpec("2026-12-08")));
  await resources.sweepsSettled();
  assert.equal(swept().size, 0);
  await resources.load(open(readinessSpec("2026-12-08")));
  await resources.sweepsSettled();
  assert.equal(swept().size, 1);
});

// #4511: a trend save never takes an earlier plain body copy. The retired pass would remove that
// copy anyway, so it has to have run already for the rule itself to be what keeps it.
test("a trend save leaves an earlier plain body copy alone once the retired pass has run", async () => {
  const { resources, shared, mine } = phone();
  await resources.load(open(readinessSpec("2026-12-01"))); // runs the once-a-session retired pass
  await resources.sweepsSettled();
  const plain = entry("/api/body-metadata", [], "2026-12-01");
  seed(shared, plain);
  await resources.load(open(bodyTrendSpec("2026-12-05", 41)));
  await resources.sweepsSettled();
  assert.equal(mine(plain).length, 1);
});

// #4511: the old copies go in one transaction, and a failed one leaves nothing half-removed.
function batched() {
  const p = phone();
  const calls = { remove: 0, setMany: 0 };
  const { storage } = p;
  const remove = storage.remove;
  storage.remove = async (key: string) => (calls.remove++, remove(key));
  let fail = false;
  let failOn = 0;
  Object.assign(storage, {
    setMany: async (entries: [string, string | null][]) => {
      calls.setMany++;
      if (fail || calls.setMany === failOn) throw new Error("rolled back");
      for (const [key, value] of entries) {
        if (value === null) p.shared.delete(`one\u0000${key}`);
      }
    },
  });
  return { ...p, calls, failNext: (on: boolean) => (fail = on), failAt: (call: number) => (failOn = call) };
}

test("many old copies are removed in one statement, not one each", async () => {
  const { resources, shared, calls, mine } = batched();
  for (let day = 1; day <= 40; day++) {
    seed(shared, entry("/api/readiness-score", [], `2026-11-${String(day % 28 + 1).padStart(2, "0")}`), 8);
  }
  seed(shared, entry("/api/readiness-score", [], "2026-11-29"));
  const before = mine("/api/readiness-score").length;
  assert.ok(before > 20);
  await resources.load(open(readinessSpec("2026-12-05")));
  await resources.sweepsSettled();
  assert.equal(calls.setMany, Math.ceil((before - 1) / REMOVE_BATCH));
  assert.equal(calls.remove, 0);
  assert.equal(mine("/api/readiness-score").length, 1);
});

test("a large clean-up goes in capped batches, and a batch that fails does not undo the ones before it", async () => {
  const { resources, shared, calls, mine, failAt } = batched();
  // 250 old copies of one view: three batches at 100 a batch.
  for (let n = 0; n < 250; n++) seed(shared, entry("/api/readiness-score", [], shiftDateStr("2026-11-30", -n)));
  failAt(2);
  await resources.load(open(readinessSpec("2026-12-05")));
  await resources.sweepsSettled();
  assert.equal(calls.setMany, 3);
  // The second batch rolled back and went one by one; the first and third landed whole.
  assert.equal(calls.remove, REMOVE_BATCH);
  assert.equal(mine("/api/readiness-score").length, 1);
});

test("a transaction that fails removes nothing, and the one-by-one path finishes the job", async () => {
  const { resources, shared, failNext, mine, calls } = batched();
  for (const day of ["01", "02", "03", "04"]) seed(shared, entry("/api/readiness-score", [], `2026-11-${day}`));
  failNext(true);
  // The failed transaction rolls back (removes nothing); the one-by-one path then finishes the job.
  await resources.load(open(readinessSpec("2026-12-05")));
  await resources.sweepsSettled();
  assert.equal(calls.setMany, 1);
  assert.equal(calls.remove, 4);
  assert.equal(mine("/api/readiness-score").length, 1);
});

test("an earlier date that lands first does not stop the later date from being saved", async () => {
  const { resources, mine, connection } = phone();
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const get = connection.get;
  let reads = 0;
  connection.get = async () => {
    if (reads++ === 0) await held;
    return get();
  };
  const slow = resources.load(open(readinessSpec("2026-12-09")));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await resources.load(open(readinessSpec("2026-12-08")));
  await resources.sweepsSettled();
  release();
  await slow;
  await resources.sweepsSettled();
  const keys = mine("/api/readiness-score");
  assert.equal(keys.length, 1, keys.join("\n"));
  assert.ok(keys[0].includes("2026-12-09"));
});

test("a trend for 41 days yesterday and 42 days today is one view", () => {
  const a = datedView(bodyTrendSpec("2026-12-08", 41));
  const b = datedView(bodyTrendSpec("2026-12-09", 42));
  assert.ok(a && b);
  assert.equal(a.view, b.view);
  assert.notEqual(a.view, datedView(bodyOverviewSpec("2026-12-08"))!.view);
});
