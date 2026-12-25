import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// #4349 choice 5: buttons, titles and menu rows are sentence case, and each thing has one name.
const src = fileURLToPath(new URL('../src', import.meta.url));

// Names of things keep their capitals. Add here only a name (a product, a place, a day) or a phrase
// that points at a screen or section by its name. Longer entries come first.
const NAMES = [
  'TrainingAi Preview', 'TrainingAi', 'TrainingAI', 'Health Connect', 'Apple Health', 'Apple', 'Google',
  'Oura Ring', 'Oura', 'Bluetooth LE', 'Bluetooth', 'Open-Meteo', 'OpenStreetMap', 'PersonSimpleRun',
  'Phosphor', 'AI Coach', 'Coach', 'Body Battery', 'Barbell Squat', 'Beginner',
  'New Zealand', 'United States', 'United Kingdom', 'Mon', 'Fri', 'Sat', 'Sun', 'Monday', 'Sunday',
  // Screens, sections and controls named inside another label.
  'My foods', 'Pending weigh-ins', 'Back to More', 'Back to Health', 'Back to Cardio', 'Back to Workout',
  'Open Friends', 'Open Nutrition', 'Open Programs', 'Open in Programs', 'Open Trials', 'Open Training others',
  'View Nutrition', 'Refresh Health', 'Refresh Home', 'Search Trials', 'Show weather on Home', 'Home layout',
  'under More, Trials', 'as Share program sheet', 'Health › Body', 'see Energy', 'in Profile', 'in More', 'under Goals', 'under More', 'on Friends', 'from Trials',
  'these Trials', 'No Trial', 'No Trials', 'Trial switches', 'the Protein sort', 'Training tab', 'Movement balance card',
  'Opens Friends', 'Open Level and XP', 'to Level', 'Keep, Drop', 'tap Retry', 'and Leave',
];
// Whole strings that are stored, sent to the server or matched, so their words may not change.
const STORED = new Set([
  'Upper Back', 'Lower Back', // muscle group names
  'Body Metrics', 'Lift Milestones', // achievement categories
  'AI Dynamic', // phaseStructureName, sent to the server
  'Chosen from My Foods', // matchReason, saved with the meal plan
  'Rep Max', // compared with the shared 1RM label
]);

/** A short label with a capitalised word after the first, once names are set aside. */
export function titleCased(text: string): boolean {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (STORED.has(trimmed) || /\.$/.test(trimmed) || trimmed.split(' ').length > 8) return false;
  // A tick, an arrow or an emoji before the first word does not make it the second.
  let rest = trimmed.replace(/^[^\p{L}\p{N}]+/u, '');
  for (const name of NAMES) rest = rest.replace(new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'g'), 'x');
  const words = rest.split(' ');
  return words.some(
    (word, i) => i > 0 && /^[("']?[A-Z][a-z]/.test(word) && !/[.!?:·—–]$/.test(words[i - 1]),
  );
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    // #2560: a folder another test creates and deletes while this one walks.
    entry.name === '__check_fixture__'
      ? []
      : entry.isDirectory()
      ? files(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );
}

/** Every string literal, template piece and JSX text of a file: what can be read on screen. */
function strings(file: string, code: string): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const text =
      ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
        ? ts.isImportDeclaration(node.parent) ? null : node.text
        : ts.isJsxText(node) ? node.text : null;
    if (text?.trim()) found.push(text.trim());
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const titleCaseIn = (file: string, code: string) =>
  strings(file, code).filter(titleCased).map((text) => `${file}: ${text}`);

test('the check sees a Title Case button or title, and lets names through', () => {
  assert.equal(titleCaseIn('a.tsx', '<AppButton title="Start Workout" />').length, 1);
  assert.equal(titleCaseIn('a.tsx', '<AppText>New Personal Record!</AppText>').length, 1);
  assert.equal(titleCaseIn('a.tsx', '<AppButton title="Delete This Meal?" />').length, 1);
  assert.equal(titleCaseIn('a.tsx', '<AppText>\n  Trophy Case\n</AppText>').length, 1);
  assert.equal(titleCaseIn('a.ts', 'const x = { title: `Log Set ${n}` };').length, 1);
  assert.deepEqual(titleCaseIn('a.tsx', '<AppButton title="Connect Apple Health" />'), []);
  assert.deepEqual(titleCaseIn('a.tsx', '<AppButton title="Back to Health" />'), []);
});

test('no Title Case button, title or label in the native app', () => {
  assert.deepEqual(files(src).flatMap((file) => titleCaseIn(file.slice(src.length + 1), readFileSync(file, 'utf8'))), []);
});

const read = (path: string) => readFileSync(join(src, path), 'utf8');

test('the Workout tab opens a session; Start workout is the one that starts', () => {
  assert.match(read('features/workouts/components/SessionSelectionCard.tsx'), /actionLabel="Open session"/);
  assert.match(read('features/workouts/components/StartWorkoutCard.tsx'), /actionLabel \?\? 'Start workout'/);
});

test('Sign out is neutral on More, Account and About, and Edit Profile is gone', () => {
  const more = read('features/settings/screens/MoreScreen.tsx');
  // More has one way to signing out, through the Account row (#4146).
  assert.doesNotMatch(more, /signOut/);
  assert.match(read('features/account/components/AccountPanel.tsx'), /title="Sign out" variant="surface"/);
  assert.match(read('features/settings/screens/AboutScreen.tsx'), /title="Sign out"\s*variant="surface"/);
  assert.match(more, /title="Profile details"/);
  assert.doesNotMatch(more, /actions\.edit/);
});

test('one name each: Interval walk, Activity and Fitness baselines', () => {
  for (const file of files(src)) {
    for (const text of strings(file, readFileSync(file, 'utf8'))) {
      assert.doesNotMatch(text, /guided walk/i, file);
      assert.doesNotMatch(text, /^(Move|Cardio [Bb]aselines|Fitness tests)$/, file);
    }
  }
});
