// Stand-ins for what HealthDetailScreen imports, so it renders without the native layer. Layout
// pieces pass their children through; the contributor card leaves a mark with its title.
import { createElement, type ReactNode } from 'react';

type Props = { children?: ReactNode; title?: string };
const pass = ({ children }: Props) => createElement('div', null, children);
const none = () => null;

export const state: { data: Record<string, unknown> | null; today: string; store?: object } = {
  data: null,
  today: '2026-11-08',
};

export const [AppText, Grid, Stack, HealthViewReady] = [pass, pass, pass, pass];
export const HealthDetailLayout = pass;
export const ContributorCard = ({ title }: Props) => createElement('div', null, title);
export const [Badge, IconButton, Notice, ScoreRing, StatusIndicator] = [
  none,
  none,
  none,
  none,
  none,
];
export const [HealthMetricCard, ResilienceNote, ManualNightCard, OuraStaleNote] = [
  none,
  none,
  none,
  none,
];
export const [SleepNight, HealthSyncNotice, HrDayCard, HealthInsight] = [none, none, none, none];
export const [ObservedHeartCard, ActivitySignalsCard, RememberedBedtimeCard] = [none, none, none];
export const [SleepTrendsCard, DoseVitalsCard] = [none, none];
export const [HeartFactors, HeartProgress, HeartHeroValue, HeartTrendCard, TodayTile] = [
  none,
  none,
  none,
  none,
  none,
];
export const useHealthData = () => ({
  today: state.today,
  // The same object for an account on every draw: what is open is remembered against it.
  store: state.store,
  sleep: [],
  ready: true,
});
export const useTheme = () => ({ theme: {} });
export const readinessSpec = () => 'readiness';
export const trendsSpec = () => 'trends';
export const useWorkoutResource = (spec: string) => ({
  data: spec === 'readiness' ? state.data : null,
  loading: false,
});
export const metricValue = (value: unknown) => String(value ?? '—');
export const detailRingLabel = (title: string) => title;
export const heartDetailTiles = () => ({ tiles: [], gapText: null });
