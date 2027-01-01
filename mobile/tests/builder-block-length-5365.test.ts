// #5365: the AI program builder asks for a block length, and an AI-planned program is saved with it.
// #5366: a Phase based program's phases are fitted to the length asked for.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BuilderInputSchema,
  blockLengthOptions,
  blockPhases,
  builderSteps,
  fittedPhaseCycles,
  generateRequest,
  generatedDraft,
  type BuilderInputs,
} from '../src/features/programs/builder-model.ts';
import { programPayload } from '../src/features/programs/editor-model.ts';
import { layProgramEdit, mergeProgramEdit } from '../src/features/workouts/data/program-merge.ts';

const inputs: BuilderInputs = {
  programName: 'Plan', equipment: ['barbell'], sessionsPerWeek: 3, timePerSessionMinutes: 60, musclesToFocus: ['Chest'],
  goal: 'strength', progressionMode: 'ai', phaseStructureName: 'AI Dynamic', totalWeeks: 12, blockWeeks: 8,
  scheduleType: 'rotation', rotationRestAfterN: 3, weeklyDays: [0, 2, 4],
};
const program = {
  name: 'Plan', phaseStructureName: 'AI Dynamic', phaseSetId: '', reasoning: 'Why.', phases: [],
  sessions: [{ name: 'Push', icon: '💪', exercises: [{ name: 'Squat', exerciseRole: 'primary' as const, mainMuscles: ['quads'], secondaryMuscles: [] }] }],
};
let n = 0;
const uuid = () => `30000000-0000-4000-8000-${String(n++).padStart(12, '0')}`;

test('AI training asks for a block length last, and the other approaches do not', () => {
  assert.equal(builderSteps('ai').at(-1), 11);
  assert.ok(!builderSteps('linear').includes(11) && !builderSteps('phase').includes(11));
});

test('a draft saved before the step starts on 8 weeks', () => {
  const { blockWeeks: _, ...before } = inputs;
  assert.equal(BuilderInputSchema.parse(before).blockWeeks, 8);
  assert.equal(BuilderInputSchema.parse({ ...before, blockWeeks: null }).blockWeeks, null);
});

test('the lengths offered, and one chosen elsewhere beside them', () => {
  assert.deepEqual(blockLengthOptions(8).map((o) => o.label), ['6 weeks', '8 weeks', '10 weeks', '12 weeks', 'Automatic']);
  assert.deepEqual(blockLengthOptions(9).map((o) => o.weeks), [6, 8, 9, 10, 12, null]);
});

test('the split drawn is the one the plan is held to; automatic shows the limits', () => {
  const weeks = (n: number | null) => blockPhases(n).phases.map((p) => p.weeks);
  assert.deepEqual(weeks(8), [3, 3, 1, 1]);
  assert.deepEqual(weeks(12), [5, 4, 2, 1]);
  assert.deepEqual([blockPhases(null).total, weeks(null)], [14, [6, 5, 2, 1]]);
});

test('an AI-planned program is saved with its block length and no end, and automatic as null', () => {
  const saved = programPayload(generatedDraft(program, inputs, uuid)).program;
  assert.deepEqual([saved.phaseMode, saved.blockWeeks, saved.totalWeeks], ['ai_dynamic', 8, null]);
  assert.equal(programPayload(generatedDraft(program, { ...inputs, blockWeeks: null }, uuid)).program.blockWeeks, null);
});

test('the other approaches keep their length and send no block length', () => {
  const saved = programPayload(generatedDraft(program, { ...inputs, progressionMode: 'linear' }, uuid)).program;
  assert.equal(saved.totalWeeks, 12);
  assert.ok(!('blockWeeks' in saved));
});

test('the server is asked in the fields it knows', () => {
  const asked = generateRequest(inputs);
  assert.ok(!('blockWeeks' in asked));
  assert.equal(asked.totalWeeks, 8);
  assert.equal(generateRequest({ ...inputs, blockWeeks: null }).totalWeeks, 14);
  assert.equal(generateRequest({ ...inputs, progressionMode: 'phase' }).totalWeeks, 12);
});

test('a phase set is fitted to the length asked for', () => {
  const phases = [
    { name: 'Accumulation', durationCycles: 4, phaseType: 'normal' as const },
    { name: 'Intensification', durationCycles: 3, phaseType: 'normal' as const },
    { name: 'Peak', durationCycles: 2, phaseType: 'normal' as const },
    { name: 'Testing', durationCycles: 1, phaseType: 'testing' as const },
    { name: 'Deload', durationCycles: 1, phaseType: 'deload' as const },
  ];
  assert.deepEqual(fittedPhaseCycles(phases, 8), { 0: 3, 1: 2, 2: 1, 3: 1, 4: 1 });
  assert.deepEqual(fittedPhaseCycles(phases, 11), { 0: 4, 1: 3, 2: 2, 3: 1, 4: 1 });
});

test('going back to automatic survives a merge onto a newer program, and is no clash with it', () => {
  const stored = { name: 'Plan', phaseMode: 'ai_dynamic', sessions: [] };
  const base = { ...stored, blockWeeks: 8 };
  const merged = mergeProgramEdit(base, { ...base, blockWeeks: null }, { ...base, name: 'Renamed' }) as Record<string, unknown>;
  assert.deepEqual([merged.name, merged.blockWeeks], ['Renamed', null]);
  // The server took it and leaves the field out of its answer.
  assert.ok(mergeProgramEdit(base, { ...base, blockWeeks: null }, stored));
  assert.equal((layProgramEdit(base, base, { ...base, blockWeeks: 12 }) as Record<string, unknown>).blockWeeks, 12);
});
