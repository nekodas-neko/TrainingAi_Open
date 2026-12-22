import { useEffect, useState } from 'react';
import { Circle, Polyline } from 'react-native-svg';
import type { WristPath } from '@trainingai/shared/workout/rep-check/angles';
import { useReducedMotion } from '../../../shared/ui/useReducedMotion';
import { useTheme } from '../../../shared/theme/ThemeProvider';

const PAD = 8;
const STEP_MS = 66;

/**
 * One rep's path traced at the pace it was lifted, side to side and up and down at the same scale so its shape is
 * true. With reduced motion the whole path is shown at once. Drawn inside the chart's own picture.
 */
export function RepPathTrace({ paths, width, height }: { paths: readonly WristPath[]; width: number; height: number }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const all = paths.flatMap((path) => path.points);
  const start = Math.min(...all.map((point) => point.tMs));
  const total = Math.max(...all.map((point) => point.tMs)) - start;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (reduced) return;
    let played = 0;
    const timer = setInterval(() => {
      played += STEP_MS;
      setElapsed(played);
      if (played >= total) clearInterval(timer);
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [reduced, total]);

  const xs = all.map((point) => point.x);
  const ys = all.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const wide = Math.max(...xs) - left;
  const tall = Math.max(...ys) - top;
  const scale = Math.min(wide > 0 ? (width - 2 * PAD) / wide : Infinity, tall > 0 ? (height - 2 * PAD) / tall : Infinity);
  const fit = Number.isFinite(scale) ? scale : 1;
  const place = (point: { x: number; y: number }) => ({
    x: (width - wide * fit) / 2 + (point.x - left) * fit,
    y: (height - tall * fit) / 2 + (point.y - top) * fit,
  });
  const upTo = reduced ? total : elapsed;
  return (
    <>
      {paths.map((path, index) => {
        const drawn = path.points.filter((point) => point.tMs - start <= upTo).map(place);
        const tip = drawn.at(-1);
        return tip ? <Trace key={index} points={drawn} tip={tip} color={theme.colors.text} /> : null;
      })}
    </>
  );
}

function Trace({ points, tip, color }: { points: { x: number; y: number }[]; tip: { x: number; y: number }; color: string }) {
  return (
    <>
      <Polyline points={points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" />
      <Circle cx={tip.x} cy={tip.y} r={4} fill={color} />
    </>
  );
}
