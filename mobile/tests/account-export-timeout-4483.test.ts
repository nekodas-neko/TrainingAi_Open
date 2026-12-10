import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createApiClient } from '../src/features/account/api/client';
import {
  EXPORT_PREFIX,
  shareAccountExport,
  type ExportFile,
  type ExportPorts,
} from '../src/integrations/sharing/account-export-core';
import type { AccountConnection } from '../src/features/account/session';

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const line = new TextEncoder().encode('{"table":"t","n":1}\n');
const trailer = new TextEncoder().encode('{"_complete":true}\n');

/** A response whose body gets one chunk each time `push` runs, and ends on `end`. */
function liveBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: () => new Response(body, { headers: { 'content-type': 'application/x-ndjson' } }),
    push: (bytes: Uint8Array) => controller.enqueue(bytes),
    end: () => controller.close(),
  };
}

test('a slow export that keeps sending is not cut at 120 seconds (#4483)', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const stream = liveBody();
    const got: Uint8Array[] = [];
    const api = createApiClient('https://example.com', async () => 'token', async () => stream.response());
    const done = api.streamExport(async (bytes) => {
      got.push(bytes);
    });
    await flush();
    // A chunk every 30 s for five minutes: ten chunks, 300 s in all, over the old 120 s total.
    for (let i = 0; i < 10; i++) {
      mock.timers.tick(30_000);
      stream.push(line);
      await flush();
    }
    stream.push(trailer);
    stream.end();
    await done;
    assert.equal(got.length, 11);
  } finally {
    mock.timers.reset();
  }
});

test('an export that goes quiet for 120 seconds ends as timed out (#4483)', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const stream = liveBody();
    const api = createApiClient('https://example.com', async () => 'token', async () => stream.response());
    const done = api.streamExport(async () => {});
    const outcome = assert.rejects(done, /timed out/);
    await flush();
    stream.push(line);
    await flush();
    mock.timers.tick(119_000);
    await flush();
    mock.timers.tick(2_000);
    await outcome;
  } finally {
    mock.timers.reset();
  }
});

test('another request keeps its single fixed timer (#4483)', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const stream = liveBody();
    const api = createApiClient('https://example.com', async () => 'token', async (_i, init) => {
      init?.signal?.addEventListener('abort', () => {});
      return new Promise<Response>(() => {});
    });
    void stream;
    const outcome = assert.rejects(api.get('/api/anything'), /timed out/);
    await flush();
    mock.timers.tick(15_001);
    await outcome;
  } finally {
    mock.timers.reset();
  }
});

function fakePorts(share: () => Promise<void> = async () => {}) {
  const files = new Map<string, { file: ExportFile; bytes: number[]; deleted: boolean }>();
  const make = (name: string) => {
    const entry = { bytes: [] as number[], deleted: false } as {
      file: ExportFile;
      bytes: number[];
      deleted: boolean;
    };
    entry.file = {
      uri: `file:///cache/${name}`,
      name,
      get exists() {
        return !entry.deleted;
      },
      create() {},
      open: () => ({
        writeBytes: (b: Uint8Array) => void entry.bytes.push(...b),
        close() {},
      }),
      delete() {
        entry.deleted = true;
      },
    };
    files.set(`${name}#${files.size}`, entry);
    return entry.file;
  };
  const ports: ExportPorts = {
    createFile: make,
    listOldExports: () => [...files.values()].filter((e) => !e.deleted).map((e) => e.file),
    isSharingAvailable: async () => true,
    share,
  };
  return { ports, files, make };
}
const connection = (chunks: Uint8Array[], fail?: Error): AccountConnection =>
  ({
    streamExport: async (write: (b: Uint8Array) => Promise<void>) => {
      for (const c of chunks) await write(c);
      if (fail) throw fail;
    },
  }) as unknown as AccountConnection;

test('a finished export is not deleted while the share sheet may still be reading it (#4483)', async () => {
  const f = fakePorts();
  await shareAccountExport(connection([line, trailer]), f.ports);
  assert.equal([...f.files.values()].filter((e) => !e.deleted).length, 1);
  // The next export, or the next launch, clears it.
  await shareAccountExport(connection([line, trailer]), f.ports);
  const live = [...f.files.values()].filter((e) => !e.deleted);
  assert.equal(live.length, 1);
  assert.equal(f.files.size, 2);
});

test('a failed, cut-short or unshareable export leaves no file (#4483)', async () => {
  for (const [chunks, fail, share] of [
    [[line], new Error('timed out'), undefined],
    [[line], undefined, undefined],
    [[line, trailer], undefined, async () => { throw new Error('share failed'); }],
  ] as const) {
    const f = fakePorts(share);
    await assert.rejects(shareAccountExport(connection([...chunks], fail), f.ports));
    assert.equal([...f.files.values()].filter((e) => !e.deleted).length, 0);
  }
});

test('old export files from earlier runs are found by their prefix', () => {
  assert.equal(EXPORT_PREFIX, 'trainingai-export-');
});
