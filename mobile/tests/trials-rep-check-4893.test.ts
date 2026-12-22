import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { discarded, gateNow, nativeFake, picker, pickedClip, reads } from './fixtures/rep-check-stubs.ts';
import { createFakePoseLandmarker, fakeAnalysis, fakeFrame } from '../src/integrations/pose-landmarker/fake.ts';
import { OTHER_LIFT, PRIVACY_NOTE, TIPS, liftChoices, clipTooLongLine } from '../src/features/trials/data/rep-check-flow.ts';
import { isPickerCopy, pickClip as realPickClip } from '../src/integrations/pose-landmarker/pick-clip.ts';

// Local midday in Sydney on a made-up day. Held for every test, and released after each (#4855, #4901).
const NOW = Date.UTC(2026, 11, 17, 2, 0, 0);
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: NOW }));
afterEach(async () => {
  // Leaving the screen ends any read it still has, before the next test's phone is put in place.
  await mockUnmount();
  mock.timers.reset();
});

test('Rep check is a Trial: in the registry with one plain sentence, off until switched on', () => {
  const trial = trialById('rep-check');
  assert.ok(trial, 'registered');
  assert.equal(trial.name, 'Rep check');
  assert.equal(trial.screen, 'more-trial-rep-check');
  assert.match(trial.sentence, /^[A-Z].*\.$/);
  assert.equal(TRIALS.filter((t) => t.id === 'rep-check').length, 1);
  assert.equal(defaultTrialState()['rep-check'].on, false);
});

test('switched off, it forgets its views (it keeps none) and says the kept numbers stay their 14 days', async () => {
  assert.deepEqual(TRIAL_VIEWS['rep-check'](), []);
  assert.equal(switchOffNoteFor('rep-check'), 'Turning this off keeps the numbers you kept until their 14 days are up.');
  let forgotten = 0;
  await forgetTrialViews({ forgetViews: async () => void (forgotten += 1) } as never, 'rep-check');
  assert.equal(forgotten, 0, 'nothing to forget, so nothing is asked of the phone');
});

let mockUnmount = async () => {};
const stubs = here('./rep-check-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const redirects = [
  {
    from: src('screens/RepCheckTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../integrations/pose-landmarker/pick-clip', '../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/InlineRetry', '../components/SaveFailedNote'],
  },
  { from: src('data/rep-check-run.ts'), to: stubs, specifiers: ['../../../integrations/pose-landmarker/platform'] },
  { from: src('data/useRepCheckKept.ts'), to: stubs, specifiers: ['../../../core/storage/StorageProvider', '../../account/AccountProvider'] },
  ...['RepCheckResultView', 'RepHeightChart', 'RepPathTrace'].map((name) => ({
    from: src(`components/${name}.tsx`),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../../shared/ui/useReducedMotion', 'react-native-svg'],
  })),
];
const dom = await loadDom(redirects);
mockUnmount = () => dom.act(async () => dom.root.render(null));
// Imported after the redirects are in place, so the screen and the pipeline both reach the test's native module.
const { RepCheckTrialScreen } = await import('../src/features/trials/screens/RepCheckTrialScreen.tsx');
const { runRepCheck } = await import('../src/features/trials/data/rep-check-run.ts');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
let mounts = 0;
const mount = () => dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: (mounts += 1), onBack: () => {} })));
beforeEach(() => {
  reads.clear();
  discarded.length = 0;
  picker.calls = 0;
  picker.next = () => Promise.resolve(null);
  nativeFake.current = createFakePoseLandmarker();
  gateNow.current = 'on';
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('opened while off it shows only the way to switch it on', async () => {
  gateNow.current = 'off';
  await mount();
  assert.match(text(), /off$/);
  assert.doesNotMatch(text(), /Film one set/);
  assert.equal(picker.calls, 0);
  assert.equal(doc().querySelector('footer'), null, 'no Pick a clip button while off');
  assert.equal(doc().querySelector('main')?.getAttribute('data-title'), 'Rep check');
});

// ---- item 2: pick a clip ----
const lib = (id: string, name: string, equipment: string[] = []) => ({ id, name, equipment, muscles: [], exerciseType: 'weighted' });
const LIBRARY = [lib('e-press', 'Test Press', ['barbell']), lib('e-squat', 'Test Squat', ['barbell']), lib('e-curl', 'Test Curl', ['dumbbell']), lib('e-old', 'Old Row', ['cable'])];
const rec = (exerciseId: string | null, exerciseName: string, achievedAt: string) => ({ exerciseId, exerciseName, estimated1rm: 100, achievedAt });
const session = (...names: string[]) => ({ isRestDay: false, session: { name: 'Day A', exercises: names.map((exerciseName, position) => ({ exerciseName, position })) } });
const setReads = (tonight: unknown, records: unknown[] = []) => {
  reads.set('/api/exercise-library', { data: { exercises: LIBRARY } });
  reads.set('/api/personal-records', { data: { records } });
  reads.set('/api/next-session', { data: tonight });
};
const stops = () => [...doc().querySelectorAll('[data-stop]')].map((n) => n.getAttribute('aria-label'));
const pickButton = () => [...doc().querySelectorAll('button')].find((b) => b.textContent === 'Pick a clip') as HTMLButtonElement;
const liftSelect = () => doc().querySelector('select[aria-label="Which lift"]') as HTMLSelectElement;
const press = () => dom.act(async () => (pickButton().click(), dom.wait(10)));

test('lift choices: today\u2019s session first, then the person\u2019s other exercises newest first, then another lift', () => {
  const choices = liftChoices(
    session('Test Press', 'Test Squat') as never,
    LIBRARY,
    [rec('e-old', 'Old Row', '2026-10-01'), rec('e-curl', 'Test Curl', '2026-12-01'), rec('e-squat', 'Test Squat', '2026-12-10')],
  );
  assert.deepEqual(choices.map((c) => [c.id, c.today]), [['e-press', true], ['e-squat', true], ['e-curl', false], ['e-old', false], ['other', false]]);
  assert.deepEqual(choices[2]!.equipment, ['dumbbell'], 'equipment comes from the library entry');
});

test('lift choices: a rest day has no today\u2019s lifts; an exercise with no library entry is not offered; nothing at all still offers another lift', () => {
  assert.deepEqual(
    liftChoices({ isRestDay: true, session: { exercises: [{ exerciseName: 'Test Press' }] } } as never, LIBRARY, []).map((c) => c.id),
    ['other'],
  );
  assert.deepEqual(liftChoices(session('Nothing Like It') as never, LIBRARY, [rec(null, 'Custom', '2026-12-01'), rec('missing', 'Gone', '2026-12-02')]).map((c) => c.id), ['other']);
  assert.deepEqual(liftChoices(null, [], []), [OTHER_LIFT]);
});

test('a clip over 30 seconds is refused in plain words; 30 seconds and the container\u2019s half-second of slack are not', () => {
  assert.equal(clipTooLongLine(30_000), null);
  assert.equal(clipTooLongLine(30_500), null);
  assert.equal(clipTooLongLine(null), null, 'a length the picker did not give is left to the reader');
  assert.equal(clipTooLongLine(41_000), 'That clip is 41 seconds long. Pick a clip of 30 seconds or less.');
});

test('pick a clip: the intro, three tips as three stops, the lift picker and the privacy note exactly as the mockup words it', async () => {
  setReads(session('Test Press'), [rec('e-curl', 'Test Curl', '2026-12-01')]);
  await mount();
  assert.match(text(), /Film one set side-on, then pick the clip here\./);
  assert.deepEqual(stops().slice(0, TIPS.length), TIPS.map((t) => t.text));
  assert.equal(stops()[TIPS.length], PRIVACY_NOTE);
  // #4986: nothing measures a plate yet, so the pick screen promises no speed in metres per second.
  assert.equal(/m\/s|plate|metres per second/i.test(text()), false);
  assert.equal(PRIVACY_NOTE, 'The video never leaves this phone and is not saved. Only the numbers are kept, for 14 days.');
  assert.equal(liftSelect().value, 'e-press', 'opens on today\u2019s first lift');
  assert.deepEqual([...liftSelect().options].map((o) => o.textContent), ['Test Press (From today\u2019s session)', 'Test Curl', 'Another lift']);
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Trial \u00b7 workouts \u00b7 stays on this phone');
});

test('a clip within the limit is taken and the picker was asked for one video', async () => {
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip('file:///cache/ImagePicker/a.mp4', 14_000));
  await mount();
  await press();
  assert.equal(picker.calls, 1);
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Test Press \u00b7 clip of 14 s');
});

test('a clip over 30 seconds is refused before anything is read, and its cached copy is removed', async () => {
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip('file:///cache/ImagePicker/long.mp4', 41_000));
  await mount();
  await press();
  assert.match(text(), /That clip is 41 seconds long\. Pick a clip of 30 seconds or less\./);
  assert.doesNotMatch(text(), /Reading the clip/);
  assert.deepEqual(discarded, ['file:///cache/ImagePicker/long.mp4']);
  assert.ok(pickButton(), 'the person can pick another');
});

test('backing out of the picker changes nothing, and a picker that fails says so in plain words', async () => {
  setReads(session('Test Press'));
  await mount();
  await press();
  assert.doesNotMatch(text(), /Reading the clip|could not be opened/);
  picker.next = () => Promise.reject(new Error('ERR_RAW_NATIVE_FAILURE'));
  await press();
  assert.match(text(), /The video picker could not be opened\. Try again\./);
  assert.doesNotMatch(text(), /ERR_RAW_NATIVE_FAILURE/);
});

test('the lift that was chosen is the one the clip is read as', async () => {
  setReads(session('Test Press'), [rec('e-curl', 'Test Curl', '2026-12-01')]);
  picker.next = () => Promise.resolve(pickedClip('file:///cache/ImagePicker/b.mp4', 9_000));
  await mount();
  await dom.act(async () => {
    liftSelect().value = 'e-curl';
    liftSelect().dispatchEvent(new (globalThis as any).window.Event('change', { bubbles: true }));
  });
  await press();
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Test Curl \u00b7 clip of 9 s');
});

test('a failed read of the lifts says so with its own named Retry, and another lift still works', async () => {
  reads.set('/api/exercise-library', { error: 'offline' });
  reads.set('/api/personal-records', { data: { records: [] } });
  reads.set('/api/next-session', { data: null });
  await mount();
  assert.match(text(), /Couldn\u2019t load your lifts\. Another lift still works\./);
  assert.ok([...doc().querySelectorAll('button')].some((b) => b.textContent === 'Retry'));
  assert.deepEqual([...liftSelect().options].map((o) => o.textContent), ['Another lift']);
});

// ---- the picker module ----
test('only a copy the picker made in its own cache folder is deleted', () => {
  assert.equal(isPickerCopy('file:///cache/ImagePicker/a.mp4', 'file:///cache/ImagePicker/'), true);
  assert.equal(isPickerCopy('file:///cache/ImagePicker/a.mp4', 'file:///cache/ImagePicker'), true);
  assert.equal(isPickerCopy('content://media/external/video/7', 'file:///cache/ImagePicker/'), false, 'the person\u2019s own video is never touched');
  assert.equal(isPickerCopy('file:///elsewhere/a.mp4', null), false);
});

test('pickClip: nothing when cancelled, the length when given, and discard removes the cache copy once and never a gallery file', async () => {
  const deleted: string[] = [];
  const deps = (asset: { uri: string; duration?: number | null } | null) => ({
    launch: async () => ({ canceled: asset === null, assets: asset ? [asset] : [] }),
    pickerCacheDir: () => 'file:///cache/ImagePicker/',
    deleteFile: (uri: string) => void deleted.push(uri),
  });
  assert.equal(await realPickClip(deps(null)), null);
  const own = await realPickClip(deps({ uri: 'file:///cache/ImagePicker/a.mp4', duration: 12_345 }));
  assert.equal(own?.durationMs, 12_345);
  own?.discard();
  own?.discard();
  assert.deepEqual(deleted, ['file:///cache/ImagePicker/a.mp4']);
  const gallery = await realPickClip(deps({ uri: 'content://media/external/video/7' }));
  assert.equal(gallery?.durationMs, null);
  gallery?.discard();
  assert.equal(deleted.length, 1, 'the gallery video is not deleted');
  const failing = await realPickClip({ ...deps({ uri: 'file:///cache/ImagePicker/b.mp4' }), deleteFile: () => { throw new Error('busy'); } });
  assert.doesNotThrow(() => failing?.discard());
});

// ---- item 3: reading the clip ----
type Native = NonNullable<typeof nativeFake.current>;
/** A native reader that waits until the test finishes it, and ends with the plain cancelled code when told to stop. */
function slowNative() {
  const log = { calls: [] as { uri: string; fps: number; jobId: string }[], cancelled: [] as string[] };
  let finish: (value: unknown) => void = () => {};
  let fail: (error: unknown) => void = () => {};
  const native: Native = {
    isAvailable: () => true,
    analyseClip: (uri, fps, jobId) => {
      log.calls.push({ uri, fps, jobId });
      return new Promise((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
    },
    cancelClip: (jobId) => {
      log.cancelled.push(jobId);
      fail(Object.assign(new Error('native'), { code: 'ERR_POSE_CANCELLED' }));
    },
  };
  return { native, log, finish: (value: unknown = fakeAnalysis()) => finish(value), fail: (error: unknown) => fail(error) };
}
const buttonWith = (label: string) => [...doc().querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const tap = (label: string) => dom.act(async () => (buttonWith(label)!.click(), dom.wait(10)));
const CLIP = 'file:///cache/ImagePicker/set.mp4';
async function startReading() {
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await mount();
  await press();
}

test('picking a clip starts reading it: a title, the note, Stop, and the wrapper is given the picked video', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  await startReading();
  assert.match(text(), /Reading the clip/);
  assert.match(text(), /On this phone only\. Keep the app open; it takes about as long as the clip\./);
  assert.ok(buttonWith('Stop'));
  assert.equal(buttonWith('Pick a clip'), undefined);
  assert.deepEqual(slow.log.calls.map((c) => [c.uri, c.fps]), [[CLIP, 15]], 'one read, of the picked video, at the default rate');
  assert.deepEqual(stops().includes(`Reading the clip. On this phone only. Keep the app open; it takes about as long as the clip.`), true, 'one stop, named as the screen says');
  assert.deepEqual(discarded, [], 'the video is kept only while it is being read');
});

test('Stop ends the read, takes the person back to choosing a clip on the lift they had, with no error and the video removed', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  setReads(session('Test Press'), [rec('e-curl', 'Test Curl', '2026-12-01')]);
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await mount();
  await dom.act(async () => {
    liftSelect().value = 'e-curl';
    liftSelect().dispatchEvent(new (globalThis as any).window.Event('change', { bubbles: true }));
  });
  await press();
  await tap('Stop');
  assert.deepEqual(slow.log.cancelled, [slow.log.calls[0]!.jobId], 'the native read was told to stop');
  assert.ok(pickButton(), 'back where a clip is picked');
  assert.equal(liftSelect().value, 'e-curl');
  assert.doesNotMatch(text(), /Reading the clip|could not|cancelled|Analysis/);
  assert.deepEqual(discarded, [CLIP]);
});

test('Back during a read stops it, removes the video, and goes back', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  let backed = 0;
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: (mounts += 1), onBack: () => void (backed += 1) })));
  await press();
  await dom.act(async () => ((doc().querySelector('button[aria-label="Back"]') as HTMLButtonElement).click(), dom.wait(10)));
  assert.equal(slow.log.cancelled.length, 1, 'the read was told to stop');
  assert.deepEqual(discarded, [CLIP]);
  assert.equal(backed, 1);
});

test('leaving the screen any other way (the Trial switched off, the app moved on) also stops the read and removes the video', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  await startReading();
  await dom.act(async () => dom.root.render(null));
  assert.equal(slow.log.cancelled.length, 1);
  assert.deepEqual(discarded, [CLIP]);
});

test('the Trial switched off while a clip is being read stops the read and removes the video', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  await startReading();
  gateNow.current = 'off';
  // The same screen, rendered again with the Trial now off (not a new one).
  await dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: mounts, onBack: () => {} })));
  assert.equal(slow.log.cancelled.length, 1);
  assert.deepEqual(discarded, [CLIP]);
  assert.match(text(), /off$/);
});

const CODES: [string, RegExp][] = [
  ['ERR_POSE_UNSUPPORTED_URI', /Pick a video that is stored on this phone\./],
  ['ERR_POSE_UNREADABLE', /That video could not be read\./],
  ['ERR_POSE_BUSY', /A clip is already being analysed\./],
  ['ERR_POSE_MODEL', /The pose model could not be loaded\./],
  ['ERR_POSE_FAILED', /The clip could not be analysed\./],
  ['ERR_SOMETHING_NEW', /The clip could not be analysed\./],
];
for (const [code, line] of CODES) {
  test(`${code} reads as a plain line with a named Try again, never the code`, async () => {
    nativeFake.current = createFakePoseLandmarker({ reject: { code, message: `raw ${code} text from the phone` } });
    await startReading();
    assert.match(text(), line);
    assert.doesNotMatch(text(), /ERR_|raw /);
    const retry = buttonWith('Retry')!;
    assert.equal(retry.getAttribute('aria-label'), 'Retry reading the clip');
    assert.ok(buttonWith('Pick another clip'));
    assert.deepEqual(discarded, [CLIP], 'the picker\u2019s copy goes as soon as the read fails');
  });
}

test('an app build without the pose module says to update the app, and a crash that is not a pose error gets the general line', async () => {
  nativeFake.current = null;
  await startReading();
  assert.match(text(), /This app build cannot analyse a video\. Update the app\./);
  nativeFake.current = { isAvailable: () => true, analyseClip: () => Promise.reject(new TypeError('undefined is not a function (stack...)')), cancelClip: () => {} };
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await tap('Retry');
  await dom.act(async () => dom.wait(10));
  assert.match(text(), /The clip could not be analysed\./);
  assert.doesNotMatch(text(), /undefined is not a function/);
});

test('Try again opens the picker again on the same lift, because the failed read already removed its copy of the video', async () => {
  nativeFake.current = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_UNREADABLE' } });
  await startReading();
  assert.match(text(), /That video could not be read\./);
  assert.deepEqual(discarded, [CLIP], 'removed the moment the read failed, before anything is tapped');
  const second = createFakePoseLandmarker({ result: fakeAnalysis({}, 7) });
  nativeFake.current = second;
  const NEXT = 'file:///cache/ImagePicker/next.mp4';
  picker.next = () => Promise.resolve(pickedClip(NEXT, 14_000));
  await tap('Retry');
  await dom.act(async () => dom.wait(10));
  assert.equal(picker.calls, 2, 'a new pick, not a read of the removed file');
  assert.deepEqual(second.calls.map((c) => c.uri), [NEXT]);
  assert.deepEqual(discarded, [CLIP, NEXT]);
  assert.doesNotMatch(text(), /could not be read/);
});

test('a read that fails removes the picker\u2019s copy at once, and a stop removes it once', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  await startReading();
  assert.deepEqual(discarded, []);
  await dom.act(async () => (slow.fail(Object.assign(new Error('native'), { code: 'ERR_POSE_UNREADABLE' })), dom.wait(10)));
  assert.match(text(), /That video could not be read\./);
  assert.deepEqual(discarded, [CLIP]);
  await tap('Pick another clip');
  assert.deepEqual(discarded, [CLIP], 'not removed twice');
});

test('Pick another clip after a failed read removes the video and goes back to choosing', async () => {
  nativeFake.current = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_UNREADABLE' } });
  await startReading();
  await tap('Pick another clip');
  assert.deepEqual(discarded, [CLIP]);
  assert.ok(pickButton());
  assert.doesNotMatch(text(), /could not be read/);
});

test('nothing is saved by reading: no write goes to the phone or the server', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  const { phone, writes } = await import('./fixtures/rep-check-stubs.ts');
  const before = phone.size;
  await startReading();
  await dom.act(async () => (slow.finish(), dom.wait(10)));
  assert.equal(writes.length, 0);
  assert.equal(phone.size, before);
});

// ---- item 4: the pipeline ----
/** Made-up wrists going up and down `reps` times, two seconds a rep, at 15 frames a second. */
function pressTrack(reps: number, jitter = 0) {
  const fps = 15;
  const period = 2;
  return Array.from({ length: Math.round(fps * period * reps) + 1 }, (_, i) => {
    const t = i / fps;
    const frame = fakeFrame(Math.round(t * 1000));
    const noise = jitter ? Math.sin(i * 12.9898) * jitter : 0;
    const y = 0.7 - 0.25 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period)) + noise;
    frame.points.left_wrist = { x: 0.5, y, visibility: 0.95 };
    frame.points.right_wrist = { x: 0.5, y, visibility: 0.95 };
    return frame;
  });
}
const clipOf = (reps: number) => fakeAnalysis({ track: pressTrack(reps), framesWithPose: pressTrack(reps).length });

test('the pipeline counts the reps of the track the wrapper gave, and reads the clip as the lift\u2019s own equipment', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  const barbell = await runRepCheck(CLIP, { equipment: ['barbell'] }, new AbortController().signal);
  assert.equal(barbell.reps, 5);
  assert.equal(barbell.bodyFound, true);
  assert.equal(barbell.result.profile.equipmentClass, 'barbell');
  assert.equal(barbell.result.profile.path, 'wrist_midpoint');
  const dumbbell = await runRepCheck(CLIP, { equipment: ['dumbbell'] }, new AbortController().signal);
  assert.equal(dumbbell.result.profile.equipmentClass, 'dumbbell');
  assert.equal(dumbbell.result.profile.path, 'each_wrist', 'the lift\u2019s equipment is what changes the reading');
  const other = await runRepCheck(CLIP, OTHER_LIFT, new AbortController().signal);
  assert.equal(other.result.profile.equipmentClass, 'unknown');
  assert.equal(other.result.profile.shape, 'up_down');
});

test('a clip with no body in it is its own answer, not a count of zero reps by itself', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: fakeAnalysis({ track: [], framesWithPose: 0 }) });
  const out = await runRepCheck(CLIP, { equipment: [] }, new AbortController().signal);
  assert.deepEqual([out.reps, out.bodyFound, out.result.noClearReps], [0, false, true]);
});

test('a wrapper that rejects stays a rejection: nothing is counted from it', async () => {
  nativeFake.current = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_UNREADABLE' } });
  await assert.rejects(runRepCheck(CLIP, { equipment: [] }, new AbortController().signal), { code: 'unreadable' });
});

test('a read clip with reps opens the result, not the placeholder: the lift, the count, the clip and a button per rep', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  await startReading();
  await dom.act(async () => dom.wait(20));
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Test Press \u00b7 5 reps \u00b7 clip of 14 s');
  assert.doesNotMatch(text(), /waiting for a choice|reps counted|Reading the clip/i);
  assert.equal(doc().querySelectorAll('button[aria-pressed]').length, 5);
  assert.match(text(), /Scores compare each rep with your best rep in this clip, never with a standard\./);
  assert.doesNotMatch(text(), /m\/s|good|bad/i);
  assert.deepEqual(discarded, [CLIP], 'the video is removed as soon as it has been read');
});

test('Back from the result returns to choosing a clip, and only then leaves the screen', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  let backed = 0;
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: (mounts += 1), onBack: () => void (backed += 1) })));
  await press();
  await dom.act(async () => dom.wait(20));
  const back = () => dom.act(async () => (doc().querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
  await back();
  assert.equal(backed, 0);
  assert.ok(pickButton(), 'back where a clip is picked');
  await back();
  assert.equal(backed, 1);
});

test('Keep the numbers writes only when pressed, says so once kept, and says when it could not', async () => {
  const { phone, control } = await import('./fixtures/rep-check-stubs.ts');
  phone.clear();
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  await startReading();
  await dom.act(async () => dom.wait(20));
  assert.equal(phone.size, 0, 'nothing is kept until asked');
  control.failSets = true;
  await tap('Keep the numbers');
  assert.match(text(), /SAVE FAILED/);
  assert.equal(phone.size, 0);
  control.failSets = false;
  await tap('Keep the numbers');
  assert.equal(JSON.parse(phone.get('trials.rep-check.v1')!)[0].reps.length, 5);
  assert.ok(buttonWith('Numbers kept')?.disabled);
  assert.doesNotMatch(text(), /SAVE FAILED/);
  phone.clear();
});

test('Play the path is offered when the track gives a path, and Hide the path puts the chart back', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  await startReading();
  await dom.act(async () => dom.wait(20));
  await tap('Play the path');
  assert.match(text(), /Bar path, rep/);
  await tap('Hide the path');
  assert.match(text(), /Bar height/);
});

test('a rep with no path to draw offers Play the path, greyed, even while another rep\u2019s path was showing', async () => {
  // The wrists are out of sight for a stretch, so one of the reps found has no score and no path.
  const track = pressTrack(5);
  for (const frame of track.slice(66, 86)) {
    frame.points.left_wrist!.visibility = 0.1;
    frame.points.right_wrist!.visibility = 0.1;
  }
  nativeFake.current = createFakePoseLandmarker({ result: fakeAnalysis({ track, framesWithPose: track.length }) });
  await startReading();
  await dom.act(async () => dom.wait(20));
  await tap('Play the path');
  assert.match(text(), /Bar path, rep/);
  const reps = [...doc().querySelectorAll('button[aria-pressed]')] as HTMLButtonElement[];
  const unread = reps.find((button) => /^Rep \d$/.test(button.textContent ?? ''))!;
  assert.ok(unread, 'one rep has no score');
  await dom.act(async () => (unread.click(), dom.wait(10)));
  assert.match(text(), /Bar height/);
  // Compared to a boolean: a failed assert on an element prints the whole page and runs out of memory.
  assert.equal(buttonWith('Hide the path') === undefined, true, 'Hide the path is not offered');
  assert.equal(buttonWith('Play the path')?.disabled, true);
});

test('a lift whose path is the machine\u2019s offers no Play the path', async () => {
  setReads(session('Old Row'));
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  picker.next = () => Promise.resolve(pickedClip(CLIP, 14_000));
  await mount();
  await press();
  await dom.act(async () => dom.wait(20));
  assert.equal(buttonWith('Play the path') === undefined, true, 'Play the path is not offered');
  assert.ok(buttonWith('Keep the numbers'));
});

test('one rep reads as "1 rep"; a body with no clear reps and a clip with no body each get one plain line', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(1) });
  await startReading();
  await dom.act(async () => dom.wait(20));
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Test Press \u00b7 1 rep \u00b7 clip of 14 s');
  await dom.act(async () => (doc().querySelector('button[aria-label="Back"]') as HTMLButtonElement).click());
  nativeFake.current = createFakePoseLandmarker({ result: fakeAnalysis() });
  await press();
  await dom.act(async () => dom.wait(20));
  assert.match(text(), /0 reps counted/);
  assert.match(text(), /No clear reps were found in the clip\./);
  await tap('Pick another clip');
  nativeFake.current = createFakePoseLandmarker({ result: fakeAnalysis({ track: [], framesWithPose: 0 }) });
  await press();
  await dom.act(async () => dom.wait(20));
  assert.match(text(), /0 reps counted/);
  assert.match(text(), /No body was found in the clip\. Film side-on with your whole body in the picture\./);
});

test('the result is held in memory only: leaving the screen drops it, and nothing was written', async () => {
  nativeFake.current = createFakePoseLandmarker({ result: clipOf(5) });
  const { phone, writes } = await import('./fixtures/rep-check-stubs.ts');
  const before = phone.size;
  await startReading();
  await dom.act(async () => dom.wait(20));
  assert.match(text(), /Bar height/);
  await dom.act(async () => dom.root.render(null));
  await mount();
  assert.doesNotMatch(text(), /Bar height/);
  assert.ok(pickButton(), 'the next visit starts at choosing a clip');
  assert.equal(writes.length, 0);
  assert.equal(phone.size, before);
});

test('one read at a time: a second Pick a clip while one is being read is not offered', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  await startReading();
  assert.equal(pickButton(), undefined);
  assert.equal(slow.log.calls.length, 1);
});

// The promises of this step, held as checks over our own source: this reads only the JavaScript we wrote.
test('the Rep check\u2019s own code opens no camera, makes no request and writes no file', async () => {
  const { readFileSync } = await import('node:fs');
  const files = [
    '../src/features/trials/screens/RepCheckTrialScreen.tsx',
    '../src/features/trials/data/rep-check-run.ts',
    '../src/features/trials/data/rep-check-flow.ts',
    '../src/integrations/pose-landmarker/pick-clip.ts',
    '../src/features/trials/components/RepCheckResultView.tsx',
    '../src/features/trials/components/RepHeightChart.tsx',
    '../src/features/trials/components/RepPathTrace.tsx',
  ];
  const forbidden = /launchCameraAsync|requestCameraPermissions|expo-camera|fetch\(|XMLHttpRequest|WebSocket|writeAsStringAsync|\.write\(|createFile|copyAsync|moveAsync|saveToLibrary|useLocalStorage|resources\.write|AsyncStorage|\.set\(/;
  for (const file of files) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('/*'))
      .join('\n');
    assert.doesNotMatch(code, forbidden, file);
  }
});

// ---- fix round 1, item 1: a clip with no known length that the reader refuses as too long ----
test('a clip of unknown length the reader refuses as too long gets the up-front line and Pick another clip, never a Try again', async () => {
  nativeFake.current = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_TOO_LONG' } });
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, null));
  await mount();
  await press();
  assert.match(text(), /That clip is longer than 30 seconds\. Pick a clip of 30 seconds or less\./);
  assert.equal(buttonWith('Retry'), undefined, 'a retry of the same clip cannot work');
  assert.ok(buttonWith('Pick another clip'));
  assert.deepEqual(discarded, [CLIP]);
});

test('a clip whose length is known and refused as too long by the reader says how long it is', async () => {
  nativeFake.current = createFakePoseLandmarker({ reject: { code: 'ERR_POSE_TOO_LONG' } });
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, 30_000));
  await mount();
  await press();
  assert.match(text(), /That clip is 30 seconds long\. Pick a clip of 30 seconds or less\./);
  assert.equal(buttonWith('Retry'), undefined);
});

// ---- fix round 1, item 2: no length is invented ----
test('a clip whose length is not known has no length in the subtitle', async () => {
  nativeFake.current = slowNative().native;
  setReads(session('Test Press'));
  picker.next = () => Promise.resolve(pickedClip(CLIP, null));
  await mount();
  await press();
  assert.equal(doc().querySelector('[data-subtitle]')?.textContent, 'Test Press');
});

// ---- fix round 1, item 3: switched off while the picker is open ----
test('the Trial switched off while the system picker is open: the chosen clip is never read and its copy goes', async () => {
  const slow = slowNative();
  nativeFake.current = slow.native;
  setReads(session('Test Press'));
  let choose: (clip: ReturnType<typeof pickedClip>) => void = () => {};
  picker.next = () => new Promise((resolve) => (choose = resolve));
  await mount();
  await press();
  gateNow.current = 'off';
  await dom.act(async () => dom.root.render(dom.h(RepCheckTrialScreen, { key: mounts, onBack: () => {} })));
  await dom.act(async () => (choose(pickedClip(CLIP, 14_000)), dom.wait(10)));
  assert.equal(slow.log.calls.length, 0, 'no read was started');
  assert.deepEqual(discarded, [CLIP]);
  assert.match(text(), /off$/);
  assert.doesNotMatch(text(), /Reading the clip/);
});
