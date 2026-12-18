import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyseClip, bindAnalyseClip, checkResult, PoseClipError } from '../src/integrations/pose-landmarker/clip.ts';
import { createFakePoseLandmarker, fakeAnalysis, fakeFrame } from '../src/integrations/pose-landmarker/fake.ts';

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof PoseClipError, `expected a PoseClipError, got ${String(e)}`);
    return e.code;
  }
  return 'resolved';
}

test('a clip analyses to the track the native module returned', async () => {
  const fake = createFakePoseLandmarker({ result: fakeAnalysis({}, 5, 500) });
  const out = await analyseClip(fake, 'content://media/1', { fps: 10 });
  assert.equal(out.track.length, 5);
  assert.equal(out.frameSize.heightPx, 1920);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual({ uri: fake.calls[0].uri, fps: fake.calls[0].fps }, { uri: 'content://media/1', fps: 10 });
});

test('fps defaults to 15 when missing or unusable', async () => {
  for (const fps of [undefined, Number.NaN, 0, -2]) {
    const fake = createFakePoseLandmarker();
    await analyseClip(fake, 'file:///clip.mp4', { fps });
    assert.equal(fake.calls[0].fps, 15, String(fps));
  }
});

test('a build without the module says so, in plain words', async () => {
  assert.equal(await codeOf(analyseClip(null, 'file:///a.mp4')), 'unavailable');
  assert.equal(await codeOf(analyseClip(createFakePoseLandmarker({ available: false }), 'file:///a.mp4')), 'unavailable');
});

test('an empty source is refused before the native module is called', async () => {
  const fake = createFakePoseLandmarker();
  assert.equal(await codeOf(analyseClip(fake, '  ')), 'unsupported_source');
  assert.equal(fake.calls.length, 0);
});

test('native failures become typed errors with readable messages, never the raw native text', async () => {
  const cases: [string, string][] = [
    ['ERR_POSE_TOO_LONG', 'too_long'],
    ['ERR_POSE_UNSUPPORTED_URI', 'unsupported_source'],
    ['ERR_POSE_UNREADABLE', 'unreadable'],
    ['ERR_POSE_CANCELLED', 'cancelled'],
    ['ERR_POSE_BUSY', 'busy'],
    ['ERR_POSE_MODEL', 'model'],
    ['ERR_SOMETHING_ELSE', 'failed'],
  ];
  for (const [native, code] of cases) {
    const fake = createFakePoseLandmarker({ reject: { code: native, message: 'Call to function PoseLandmarker.analyseClip has been rejected. Caused by: java.io.IOException' } });
    try {
      await analyseClip(fake, 'file:///a.mp4');
      assert.fail('should reject');
    } catch (e) {
      assert.ok(e instanceof PoseClipError);
      assert.equal(e.code, code);
      assert.doesNotMatch(e.message, /Call to function|java\.|Exception/);
    }
  }
});

test('the too-long message says the limit', async () => {
  const fake = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_TOO_LONG' } });
  await assert.rejects(analyseClip(fake, 'file:///a.mp4'), /30 seconds/);
});

test('aborting mid-analysis asks the native side to stop and rejects as cancelled', async () => {
  const fake = createFakePoseLandmarker({ hold: true });
  const controller = new AbortController();
  const pending = analyseClip(fake, 'file:///a.mp4', { signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  assert.equal(fake.cancelled.length, 1);
  assert.equal(fake.cancelled[0], fake.calls[0].jobId);
  fake.release();
  assert.equal(await codeOf(pending), 'cancelled');
});

test('an already-aborted signal never reaches the native module', async () => {
  const fake = createFakePoseLandmarker();
  const controller = new AbortController();
  controller.abort();
  assert.equal(await codeOf(analyseClip(fake, 'file:///a.mp4', { signal: controller.signal })), 'cancelled');
  assert.equal(fake.calls.length, 0);
});

test('each analysis gets its own job id, so one cancel cannot stop another', async () => {
  const fake = createFakePoseLandmarker();
  await analyseClip(fake, 'file:///a.mp4');
  await analyseClip(fake, 'file:///b.mp4');
  assert.notEqual(fake.calls[0].jobId, fake.calls[1].jobId);
});

test('the abort listener is removed once the analysis ends', async () => {
  const fake = createFakePoseLandmarker();
  const controller = new AbortController();
  await analyseClip(fake, 'file:///a.mp4', { signal: controller.signal });
  controller.abort();
  assert.equal(fake.cancelled.length, 0);
});

test('a track that breaks the shape is refused, not analysed', () => {
  const good = fakeAnalysis();
  assert.doesNotThrow(() => checkResult(good));
  const code = (raw: unknown) => {
    try {
      checkResult(raw);
    } catch (e) {
      return (e as PoseClipError).code;
    }
    return 'ok';
  };
  assert.equal(code(null), 'bad_result');
  assert.equal(code({ ...good, track: 'x' }), 'bad_result');
  assert.equal(code({ ...good, frameSize: { widthPx: 'a', heightPx: 1 } }), 'bad_result');
  assert.equal(code({ ...good, track: [fakeFrame(100), fakeFrame(100)], framesWithPose: 2 }), 'bad_result');
  assert.equal(code({ ...good, track: [fakeFrame(200), fakeFrame(100)], framesWithPose: 2 }), 'bad_result');
  const missing = fakeFrame(0);
  delete (missing.points as Record<string, unknown>).left_wrist;
  assert.equal(code({ ...good, track: [missing], framesWithPose: 1 }), 'bad_result');
  const nan = fakeFrame(0);
  nan.points.nose.x = Number.NaN;
  assert.equal(code({ ...good, track: [nan], framesWithPose: 1 }), 'bad_result');
  assert.equal(code({ ...good, framesWithPose: 99 }), 'bad_result');
});

test('a clip with no body found is a valid empty track, not an error', () => {
  const out = checkResult(fakeAnalysis({ track: [], framesWithPose: 0, framesRead: 30 }));
  assert.equal(out.track.length, 0);
});

test('a bad result from the native side surfaces as bad_result', async () => {
  const fake = createFakePoseLandmarker({ result: { nope: true } });
  assert.equal(await codeOf(analyseClip(fake, 'file:///a.mp4')), 'bad_result');
});

test('bindAnalyseClip gives screens one function with the native module bound', async () => {
  const fake = createFakePoseLandmarker();
  const run = bindAnalyseClip(fake);
  const out = await run('file:///a.mp4', { fps: 12 });
  assert.equal(out.track.length, 10);
  assert.equal(fake.calls[0].fps, 12);
});
