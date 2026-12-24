// #4155 review 1: on the rest screen the three buttons and the timer are both above the fold at the
// owner's viewport, a set counts as asked only when the buttons were in view, and a tap adds no line.
// The heights are worked out from the theme's own sizes; nothing here measures a rendered screen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ASKING_RING,
  checkInView,
  chipLayout,
  chipsInOneRow,
  restSpacing,
  watchUntilSeen,
} from '../src/features/workouts/logging/rest-layout.ts';
import { cover, isCovered, subscribeCovers } from '../src/shared/ui/covers.ts';
import { restEffortCopy } from '../src/features/workouts/logging/effort.ts';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { sizes, spacing, typography } from '../src/shared/theme/tokens.ts';
import { headerMetrics, pageSpacing } from '../src/shared/ui/headerMetrics.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

const source = (file: string) =>
  readFileSync(new URL(`../src/features/workouts/${file}`, import.meta.url), 'utf8');

/** 832 dp of screen less 56 dp of system bars. */
const HEIGHT = 776;

function fold(sets: number, fontScale: number) {
  const line = (variant: keyof typeof typography) => typography[variant].lineHeight! * fontScale;
  const page = spacing[pageSpacing.gap];
  // The header: the title over its subtitle, never less than the Back control. The footer: one button.
  const header =
    2 * headerMetrics.barPaddingVertical +
    Math.max(headerMetrics.back.height, line('pageTitle') + line('body')) +
    1;
  const footer =
    2 * spacing[pageSpacing.footer] +
    Math.max(sizes.button, line('button') + 2 * spacing.md) +
    1;
  const viewport = HEIGHT - header - footer - 2 * page;
  const name = line('pageTitle') + 2 * line('caption');
  const { many, columns, padding } = chipLayout(sets, fontScale, true);
  const rows = many ? 1 : Math.ceil(sets / columns);
  const chip =
    2 + 2 * spacing[padding] + line('label') + spacing[restSpacing.chipLineGap] + line('body');
  const chips = rows * chip + (rows - 1) * spacing[restSpacing.chipGap];
  const top = name + page + chips + page;
  // The card: title (two lines in a superset with a long name), buttons (two lines of text at most).
  const inset = spacing[restSpacing.cardPadding] + 1;
  const lines = spacing[restSpacing.cardLineGap];
  const buttons = Math.max(sizes.touchTarget, 2 * line('label'));
  const buttonsBottom = top + inset + line('label') + lines + buttons;
  const card = buttonsBottom - top + lines + 2 * line('caption') + inset;
  const gap = spacing[restSpacing.askingGap];
  const timerBottom = top + card + gap + line('label') + gap + ASKING_RING;
  return { viewport, buttonsBottom, timerBottom };
}

test('the buttons and the timer are above the fold with 3 and 5 sets, at 100% and 130% text', () => {
  // The strap's card sits under the timer, so with or without it these are the same figures.
  for (const sets of [3, 5]) {
    for (const scale of [1, 1.3]) {
      const at = fold(sets, scale);
      assert.ok(at.buttonsBottom <= at.viewport, `buttons, ${sets} sets at ${scale}`);
      assert.ok(at.timerBottom <= at.viewport, `timer, ${sets} sets at ${scale}: ${JSON.stringify(at)}`);
    }
  }
});

test('the rest screen is set chips, question, next set, timer, then the live cards', () => {
  const screen = source('screens/GuidedWorkoutScreen.tsx');
  const at = ['<SetRecapGrid', '<EffortQuestion', 'Next: {exercise.name}', '<RestCard', '<LiveHrCard'].map(
    (x) => screen.indexOf(x),
  );
  assert.ok(at.every((x, i) => x > 0 && (i === 0 || x > at[i - 1])), String(at));
  assert.match(source('components/WorkoutClocks.tsx'), /size=\{asking \? ASKING_RING : undefined\}/);
});

test('a set counts as asked only with all three buttons inside the page', () => {
  const at = (y: number, height: number) => ({
    measureInWindow: (done: (x: number, y: number, w: number, h: number) => void) =>
      done(0, y, 100, height),
  });
  const seen = (target: ReturnType<typeof at> | null) => {
    let count = 0;
    checkInView(target, at(80, 600), spacing.md, () => count++);
    return count;
  };
  assert.equal(seen(at(300, 48)), 1);
  assert.equal(seen(at(650, 48)), 0, 'below the fold');
  assert.equal(seen(at(640, 48)), 0, 'partly below');
  assert.equal(seen(at(60, 48)), 0, 'scrolled under the header');
  assert.equal(seen(at(300, 0)), 0, 'not laid out');
  assert.equal(seen(null), 0);
  const screen = source('screens/GuidedWorkoutScreen.tsx');
  assert.match(screen, /onScreen && !covered \? unseenSet : null/);
  assert.equal(screen.match(/showSetEffort\(/g)?.length, 1);
});

test('the card names the set, says what is saved, and then what was said', () => {
  const f = loggingFixture();
  const workout = createWorkout(f.session, programId, null, true, Date.now(), f.uuid);
  const exercise = workout.exercises[0];
  const planned = exercise.sets[0].planned!;
  const set = { ...exercise.sets[0], weight: '72.5', reps: String(planned.reps), completedAt: 1 };
  const short = { ...set, id: exercise.sets[1].id, reps: String(planned.reps - 1) };
  assert.deepEqual(restEffortCopy({ ...exercise, sets: [set] }, set), {
    title: 'How did set 1 feel',
    note: `Stays on As expected if you do not tap. Saved with 72.5 kg × ${planned.reps}.`,
  });
  const tapped = { ...short, effort: 1 as const };
  assert.deepEqual(restEffortCopy({ ...exercise, supersetGroup: 7, sets: [tapped, { ...short, id: 'a later set' }] }, tapped), {
    title: `How did set 1 of ${exercise.name} feel`,
    note: `You said Harder. Saved with 72.5 kg × ${planned.reps - 1} (planned ${planned.reps}).`,
  });
});

// #4155 review 2.2: the injury swap sheet is opened inside InjuryControls, so every sheet says it is
// up, not only the screen's own.
test('a question behind any sheet or dialog is not in view', () => {
  let heard = 0;
  const stop = subscribeCovers(() => heard++);
  const swap = cover();
  const details = cover();
  swap();
  swap();
  assert.equal(isCovered(), true, 'one sheet is still up');
  details();
  assert.equal(isCovered(), false);
  stop();
  assert.equal(heard, 4);
  const shared = readFileSync(new URL('../src/shared/ui/Sheet.tsx', import.meta.url), 'utf8');
  assert.match(shared, /presented \? cover\(\) : undefined/);
  const screen = source('screens/GuidedWorkoutScreen.tsx');
  assert.match(screen, /onScreen && !covered && unseenEffort/);
  assert.match(source('components/InjuryControls.tsx'), /<Sheet\b/);
});

test('once found, the question is not looked for again until something changes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let inView = false;
  let looks = 0;
  let calls = 0;
  const stop = watchUntilSeen(
    (found) => {
      looks++;
      if (inView) found();
    },
    () => calls++,
    500,
  );
  t.mock.timers.tick(1_000);
  assert.deepEqual([looks, calls], [3, 0], 'below the fold it keeps looking');
  inView = true;
  t.mock.timers.tick(5_000);
  assert.deepEqual([looks, calls], [4, 1]);
  stop();
  assert.match(source('components/use-seen-in-view.ts'), /return watchUntilSeen\(/);
  assert.match(source('screens/GuidedWorkoutScreen.tsx'), /\},\s+workout,\s+\);/);
});

test('without a question the chips keep their rows at any text size', () => {
  for (const sets of [1, 3, 5, 6]) assert.equal(chipsInOneRow(sets, 1.3, false), false, `${sets}`);
  assert.equal(chipsInOneRow(7, 1, false), true, 'as before #4155');
  assert.equal(chipsInOneRow(3, 1.3, true), true);
  assert.match(source('screens/GuidedWorkoutScreen.tsx'), /asking=\{!!asked\}\s+onEdit/);
});

// #4155 review 2.5: a size changed on the screen changes the sum above with it.
test('the screen and the fold sum read the same sizes', () => {
  const chips = source('components/SetRecapGrid.tsx');
  assert.match(chips, /chipLayout\(exercise\.sets\.length, textScale, asking\)/);
  assert.match(chips, /theme\.spacing\[restSpacing\.chipGap\]/);
  assert.match(chips, /theme\.spacing\[restSpacing\.chipLineGap\]/);
  const screen = source('screens/GuidedWorkoutScreen.tsx');
  assert.match(screen, /theme\.spacing\[restSpacing\.cardPadding\]/);
  assert.match(screen, /theme\.spacing\[restSpacing\.askingGap\]/);
  assert.match(source('components/EffortQuestion.tsx'), /gap=\{restSpacing\.cardLineGap\}/);
  const page = readFileSync(new URL('../src/shared/ui/PageLayout.tsx', import.meta.url), 'utf8');
  assert.match(page, /pageSpacing\.gap/);
  assert.match(page, /pageSpacing\.footer/);
});
