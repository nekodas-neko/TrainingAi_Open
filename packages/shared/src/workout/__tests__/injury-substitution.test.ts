import { describe, it, expect } from "vitest";
import { excludeInjuredExercises, injurySafeAlternatives } from "../injury-substitution";

const LIB = [
  { name: "Bench Press", muscles: [{ muscle: "chest", role: "main" }, { muscle: "triceps", role: "secondary" }], equipment: ["barbell"] },
  { name: "Machine Chest Press", muscles: [{ muscle: "chest", role: "main" }], equipment: ["machine"] },
  { name: "Overhead Press", muscles: [{ muscle: "shoulders", role: "main" }, { muscle: "triceps", role: "secondary" }], equipment: ["barbell"] },
  { name: "Push-Up", muscles: [{ muscle: "chest", role: "main" }, { muscle: "shoulders", role: "secondary" }], equipment: [] },
];

describe("injurySafeAlternatives", () => {
  it("offers same-main-muscle candidates that avoid the injured muscle", () => {
    const alts = injurySafeAlternatives(
      { name: "Bench Press", mainMuscles: ["chest"] },
      ["shoulders"],
      LIB,
    );
    expect(alts.map(a => a.name)).toEqual(["Machine Chest Press"]);
  });
  it("returns empty when every main muscle of the original is injured", () => {
    const alts = injurySafeAlternatives({ name: "Bench Press", mainMuscles: ["chest"] }, ["chest"], LIB);
    expect(alts).toEqual([]);
  });
  it("is case-insensitive on muscle names", () => {
    const alts = injurySafeAlternatives({ name: "Bench Press", mainMuscles: ["Chest"] }, ["SHOULDERS"], LIB);
    expect(alts.map(a => a.name)).toEqual(["Machine Chest Press"]);
  });
});

// #4426 fix round: the injured areas are matched by the one injury-area key, so a caller that hands over
// raw stored names still matches.
describe('injured areas are keyed by the injury-area key', () => {
  const library = [
    { name: 'Press', muscles: [{ muscle: 'chest', role: 'main' }], equipment: [] },
    { name: 'Row', muscles: [{ muscle: 'upper back', role: 'main' }], equipment: [] },
  ]
  it.each(['chest ', ' Chest', 'chest  ', 'chest\t', 'CHEST'])('excludeInjuredExercises drops chest work for %j', (raw) => {
    expect(excludeInjuredExercises(library, [raw]).map(e => e.name)).toEqual(['Row'])
  })
  it.each(['upper  back', 'upper back', ' Upper Back '])('injurySafeAlternatives keeps upper back work out for %j', (raw) => {
    const alts = injurySafeAlternatives({ name: 'Other', mainMuscles: ['upper back', 'chest'] }, [raw], library)
    expect(alts.map(e => e.name)).toEqual(['Press'])
  })
})
