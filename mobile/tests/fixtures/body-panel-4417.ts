// Renders the real Body panel over stand-ins and returns what it draws, one line per element.
import { here, loadDom } from './dom-harness.ts';

const panel = here('../../src/features/health/components/BodyPanel.tsx');
const dom = await loadDom([
  {
    from: panel,
    to: here('./body-panel-stubs-4417.ts'),
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../../shared/theme/tokens',
      '../../workouts/data/WorkoutDataProvider',
      '../data/HealthDataProvider',
      '../data/models',
      '../HealthProvider',
      './HealthMetricCard',
      './MuscleStatusCard',
      './MetricLogSheet',
      './MetricHistorySheet',
      './HrDayCard',
      './PlanProgressEntry',
      './HrRecoveryProfileCard',
      './RecordedHealthCards',
      './BodySleepCard',
      './BodyWeightCards',
      './BodyCompositionCards',
      './BodyHeartCards',
      './NoHeartSourceCard',
      '../../home/data/useNoEnergySource',
      './BodyActivityCards',
    ],
  },
]);
const { BodyPanel } = await import(panel);
export const { world } = await import('./body-panel-stubs-4417.ts');

export async function renderBodyPanel() {
  const nothing = () => {};
  await dom.act(async () => {
    dom.root.render(
      dom.h(BodyPanel, { openDetail: nothing, openPlanProgress: nothing, openDevices: nothing }),
    );
  });
  const root = document.getElementById('root')!;
  return [...root.querySelectorAll('p, small, button')].map((node) => node.textContent ?? '');
}
