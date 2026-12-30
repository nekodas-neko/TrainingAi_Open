// #5331. Mounts the real Log Food sheet, boxes and nutrition store on a described meal. Made-up
// foods and figures.
import { here, loadDom } from './dom-harness.ts';
import { date, mealType, setup } from '../nutrition-fixture-4427.ts';

const src = (path: string) => here(`../../src/features/nutrition/${path}`);
const stubs = here('./scan-review-stubs-5331.ts');
const logger = src('components/FoodLogger.tsx');
export const dom = await loadDom([
  {
    from: logger,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../../integrations/feedback/haptics',
      '../../../integrations/nutrition/photo',
      '../../../integrations/nutrition/image-encoding',
      '../../../integrations/nutrition/camera-permission',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutDraft',
      '../../health/data/models',
      '../data/NutritionProvider',
      '../../../core/reporting/index.ts',
      './IngredientName',
      './SavedMealList',
      './FoodSearchPanel',
      './OpenSettingsButton',
      'expo-crypto',
      'react-native',
    ],
  },
  {
    from: src('components/NutritionElements.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../data/NutritionProvider'],
  },
  { from: src('components/FoodLoggerFields.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
  { from: src('components/QuantityStepper.tsx'), to: stubs, specifiers: ['../../../shared/ui/NumericStepper'] },
  { from: here('../../src/shared/ui/DecimalStepper.tsx'), to: stubs, specifiers: ['./NumericStepper'] },
  { from: here('../../src/shared/ui/AmountDisclosure.tsx'), to: stubs, specifiers: [] },
  {
    from: here('../../src/shared/ui/Disclosure.tsx'),
    to: here('./disclosure-leaf-5343.ts'),
    specifiers: ['./useReducedMotion', './layoutMotion', './Stack', 'react-native', './Pressable',
      './DisclosureIcon', './ExpanderRow', './AppText', './IconButton', '../theme/ThemeProvider', './pressFeedback'],
  },
]);
const { FoodLogger } = await import(logger);
export const { TYPED_COMMIT_MS } = await import(src('components/FoodLoggerFields.tsx'));
const { world } = await import('./scan-review-stubs-5331.ts');

export const per100 = (name: string, weightG: number, kcal: number, p: number, c: number, f: number) => ({
  name, weightG, caloriesPer100g: kcal, proteinPer100g: p, carbsPer100g: c, fatPer100g: f,
});
// The meal in the issue: reviewed at 350 kcal, logged as 272.
export const MEAL = {
  name: 'Q5331 bowl', servingSizeG: 300, calories: 350, proteinG: 6.4, carbsG: 58, fatG: 0.6,
  origin: 'text',
  ingredients: [per100('Q5331 rice', 200, 130, 2.7, 28, 0.3), per100('Q5331 sauce', 100, 90, 1, 2, 0)],
};

const win = (globalThis as any).window;
const doc = () => (globalThis as any).document;
const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
export const box = (label: string) => doc().querySelector(`input[aria-label="${label}"]`);
export const type = async (label: string, text: string) => {
  await dom.act(async () => {
    setter.call(box(label), text);
    box(label).dispatchEvent(new win.Event('input', { bubbles: true }));
    await dom.wait(TYPED_COMMIT_MS + 40);
  });
};
export const text = () => [...doc().querySelectorAll('p')].map((p: any) => p.textContent);
export const settle = () => dom.act(async () => dom.wait(30));

let opened = 0;
/** What the sheet handed the store, ids and pictures aside. */
export const sent: unknown[] = [];
let store: ReturnType<typeof setup>['store'];
/** A new day and a new sheet, then `scan` described and analysed: the review step. */
export async function review(scan: object = MEAL) {
  await dom.act(async () => dom.root.render(null));
  store?.cancel();
  const t = setup();
  await t.open();
  store = t.store;
  const logFoods = store.logFoods.bind(store);
  store.logFoods = (entries, ...rest) => {
    sent.length = 0;
    sent.push(...entries.map(({ id: _id, imageDataUri: _image, barcode: _code, ...entry }: any) =>
      JSON.parse(JSON.stringify(entry))));
    return logFoods(entries, ...rest);
  };
  Object.assign(world, { store, date, scan });
  await dom.act(async () =>
    dom.root.render(dom.h(FoodLogger, { key: ++opened, date, mealTypeId: mealType.id, onClose: () => world.closed++, onRecipes: () => {} })),
  );
  await type('What did you eat?', 'a bowl');
  await dom.click('Analyse description');
  await settle();
}
export const reviewed = () => ({
  calories: Number(box('Calories (kcal)').value),
  proteinG: Number(box('Protein (g)').value),
  carbsG: Number(box('Carbs (g)').value),
  fatG: Number(box('Fat (g)').value),
});
export async function log() {
  await dom.click('Log food');
  await settle();
  const logs = store.view(date).logs;
  return {
    rows: logs.map((l) => ({ name: l.foodItem.name, calories: l.calories, q: l.quantityMultiplier })),
    calories: logs.reduce((sum, l) => sum + l.calories, 0),
  };
}

export async function close() {
  await dom.act(async () => dom.root.render(null));
  store?.cancel();
}
