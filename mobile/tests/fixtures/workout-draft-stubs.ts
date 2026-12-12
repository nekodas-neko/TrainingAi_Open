// Stand-ins for what useWorkoutDraft imports: the resources come from `state.resources`, which a
// test swaps between renders.
export const state: { resources: unknown } = { resources: null };
export const useWorkoutResources = () => state.resources;
export const failureNotice = (notice: string) => notice;
