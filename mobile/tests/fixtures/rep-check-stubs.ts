// Plain-DOM stand-ins for the UI kit and Trial providers, so the Rep check Trial renders under react-dom (#4893).
// It builds on the trainer Trials' stubs and adds the few pieces this screen uses that those do not.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export * from './trials-trainer-stubs.ts';

export const PageLayout = ({ children, title, subtitle, footer, onBack }: Props) =>
  h(
    'main',
    { 'data-title': title },
    h('button', { 'aria-label': 'Back', onClick: () => onBack?.() }, '<'),
    h('h1', null, title),
    h('p', { 'data-subtitle': 'true' }, subtitle),
    children,
    footer ? h('footer', null, footer) : null,
  );
export const ProgressBar = ({ value }: Props) => h('div', { role: 'progressbar', 'aria-valuenow': Math.round((value ?? 0) * 100) });
export const Icon = ({ name }: Props) => h('i', { 'data-icon': name });
export const Picker = ({ label, value, options, onChange }: Props) =>
  h(
    'select',
    { 'aria-label': label, value, onChange: (e: any) => onChange(e.target.value) },
    (options as { value: string; label: string; subtitle?: string }[]).map((o) =>
      h('option', { key: o.value, value: o.value }, o.subtitle ? `${o.label} (${o.subtitle})` : o.label),
    ),
  );

/** What the picker does next: a test sets it per call. Each call is counted. */
export const picker = {
  next: (): Promise<{ uri: string; durationMs: number | null; discard: () => void } | null> => Promise.resolve(null),
  calls: 0,
};
export const pickClip = () => {
  picker.calls += 1;
  return picker.next();
};
/** A picked clip whose discards are counted in `discarded`. */
export const discarded: string[] = [];
export const pickedClip = (uri: string, durationMs: number | null) => ({ uri, durationMs, discard: () => void discarded.push(uri) });

/** The phone's native pose module, as the wrapper sees it: a test sets `nativeFake.current` (null is an app build without it). */
export const nativeFake: { current: null | { isAvailable(): boolean; analyseClip(uri: string, fps: number, jobId: string): Promise<unknown>; cancelClip(jobId: string): void } } = { current: null };
export const poseLandmarker = {
  isAvailable: () => nativeFake.current?.isAvailable() ?? false,
  analyseClip: (uri: string, fps: number, jobId: string) => nativeFake.current!.analyseClip(uri, fps, jobId),
  cancelClip: (jobId: string) => nativeFake.current?.cancelClip(jobId),
};
export const LoadingIndicator = () => h('span', { 'data-ui': 'LoadingIndicator' });
// As the real one: a Retry that names what it retries for TalkBack (#4825).
export const InlineRetry = ({ message, onRetry, label = 'Retry', what }: Props) =>
  h('div', { role: 'alert' }, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, label));

// The result screen's own controls and drawing (#4906): a pressable keeps its selected state and its size readable,
// and the chart's shapes become elements a test can look at.
export const Pressable = ({ children, onPress, accessibilityLabel, accessibilityState, style }: Props) =>
  h(
    'button',
    {
      'aria-label': accessibilityLabel,
      'aria-pressed': accessibilityState?.selected,
      'data-min-height': style?.minHeight,
      'data-border': style?.borderColor,
      onClick: () => onPress?.(),
    },
    children,
  );
export const useTheme = () => ({
  theme: {
    spacing: { xs: 4, sm: 8, md: 12, lg: 16 },
    radii: { control: 12 },
    sizes: { weekVolumeChart: 100, touchTarget: 48, button: 52 },
    colors: { text: 'text', border: 'border', brand: 'brand', brandSurface: 'brand-surface', surface: 'surface', grid: 'grid' },
  },
});
export default function Svg({ children }: Props) {
  return h('svg', null, children);
}
export const Rect = ({ x, width, fill }: Props) => h('rect', { x, width, fill });
export const Line = () => h('line');
export const Polyline = ({ points, stroke }: Props) => h('polyline', { points, stroke });
export const Circle = ({ cx, cy }: Props) => h('circle', { cx, cy });
export const motion = { reduced: true };
export const useReducedMotion = () => motion.reduced;
