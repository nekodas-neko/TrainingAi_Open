// Stands in for the workout resource provider and write action when useSessionPreparation is rendered
// alone: it records which view specs the hook asks for and answers nothing.
export const asked: { path: string; query?: Record<string, string>; enabled: boolean }[] = [];
export function useWorkoutResources() {
  return null;
}
export function useWorkoutResource(spec: { path: string; query?: Record<string, string> }, enabled = true) {
  asked.push({ path: spec.path, query: spec.query, enabled });
  return { data: null, loading: false, refreshing: false, saved: false, error: null, refresh() {}, connected: false, resources: null };
}
export function useWorkoutAction() {
  return { run: async () => undefined, busy: false, error: null };
}
