// #4995: what VialSheet imports, over the friend list's plain-DOM stand-ins. One saved vial, made up.
export * from './friends-row-stubs-4995.ts';

const vials = [{ id: 'vial-1', strengthMg: 10, waterMl: 2, syringeUnitsPerMl: 100, openedOn: '2026-12-01' }];
export const useNutrition = () => ({ timezone: 'Australia/Brisbane', today: '2026-12-10' });
export const useHealthData = () => ({ today: '2026-12-10' });
export const useWorkoutResources = () => null;
export const useWorkoutResource = (spec: { path: string }) => ({ data: spec.path.endsWith('/vials') ? { vials } : null, loading: false, error: null, refresh: () => {} });
export const useWorkoutDraft = () => ({
  ready: true,
  error: null,
  setValue: () => {},
  value: { strengthMg: '', waterMl: '', syringeUnitsPerMl: '100', openedOn: '2026-12-10', mg: '' },
});
export const bodyTrendSpec = () => ({ path: '/api/body' });
export { Badge as LineChart, Badge as NumericStepper } from './friends-row-stubs-4995.ts';
