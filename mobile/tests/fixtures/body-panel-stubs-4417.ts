// Stand-ins for everything the Body panel draws, so its headings, cards and order can be read
// from a real render (#4417). Each card prints its own name; a heading prints "# name".
import { createElement as h, Fragment, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children, accessibilityRole }: P) =>
  h('p', null, accessibilityRole === 'header' ? '# ' : null, children);
export const Disclosure = () => null;
export const Grid = ({ children }: P) => h('div', null, children);
export const FeatureRow = ({ title }: P) => h('p', null, title as string);
export const useTheme = () => ({ theme: { spacing: {} } });
export const bodyCardColors = {};
export const world = { body: null as unknown, noSource: false };
export const useNoHeartSource = () => world.noSource;
export const NoHeartSourceCard = ({ onDevices }: P) =>
  h('button', { onClick: onDevices as () => void }, 'No heart source');
export const useWorkoutResource = () => ({ data: null, loading: false, error: null, refresh() {} });
export const useHealthBody = () => world.body;
export const useHealthClock = () => ({ today: '2026-01-15', timezone: 'Europe/London' });
export const goalsSpec = {};
export const profileSpec = {};
export const progressSpec = {};
export const latestMetric = () => null;
export const useAppleImport = () => ({ completed: null });
export const HealthMetricCard = ({ title, caption, children }: P) =>
  h('div', null, h('p', null, title as string), caption ? h('small', null, caption as string) : null, children);

const card = (name: string) => () => h('p', null, name);
export const MuscleStatusCard = card('Muscle status');
export const PlanProgressEntry = card('Plan progress');
export const BodyWeightCard = card('Body weight');
export const WeightTrendCard = card('Weight trend');
export const BodyFatCard = card('Body fat');
export const LeanMassCard = card('Lean mass');
export const ScaleCompositionCard = card('Scale composition');
export const BodySleepCard = card('Sleep');
export const SleepPerformanceCard = card('Sleep vs performance');
export const HeartTiles = card('Heart tiles');
export const HrDayCard = card('Heart rate today');
export const HrvBaselineCard = card('HRV baseline');
export const TrainingLoadCard = card('Training load');
export const TimeInZoneCard = card('Time in zones');
export const HrRecoveryProfileCard = card('HR recovery profile');
export const EnergyBalanceCard = card('Energy balance');
export const StepsCard = card('Steps');
export const WaterCard = card('Water');
export const ProteinCard = card('Protein per kg');
export const ActivityTrendCharts = card('Trend charts');
export const RingCards = () => h(Fragment, null, h('p', null, 'Ring'));
export const MetricLogSheet = () => null;
export const MetricHistorySheet = () => null;
