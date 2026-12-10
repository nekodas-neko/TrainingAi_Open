import { homeWritePaths } from './models.ts';

type Resources = {
  invalidate: (paths: string[]) => void;
  refreshVisible: () => unknown;
} | null;

/**
 * What the Home store's "a change is confirmed" callback does. A preference changes no figure.
 */
export function homeChanged(resources: Resources, invalidateWorkouts: () => void) {
  return (kind: 'mood' | 'rest' | 'goal-review' | 'preferences') => {
    resources?.invalidate(homeWritePaths(kind));
    if (kind === 'preferences') return;
    invalidateWorkouts();
    void resources?.refreshVisible();
  };
}
