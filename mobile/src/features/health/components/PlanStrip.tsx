import { useState } from 'react';
import { View } from 'react-native';
import { AppText } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { pinOffset, type StripSegment } from '../data/plan-progress-view';

const PIN_WIDTH = 2;

/**
 * The phase strip, drawn to scale: each segment's width is its window in weeks. The current one is
 * filled to its share (the warning tone when the phase has overrun), past ones are full, and the
 * deload keeps the deload tone the Training cards use. The "you are here" pin sits on the fill's edge.
 */
export function PlanStrip({
  segments,
  pin,
  overrun = false,
  labels = true,
  height,
}: {
  segments: readonly StripSegment[];
  pin: number;
  overrun?: boolean;
  labels?: boolean;
  height?: number;
}) {
  const { theme } = useTheme();
  const barHeight = height ?? theme.spacing.md;
  const gap = theme.spacing.xxs;
  const [width, setWidth] = useState(0);
  // Segments share the width left after the gaps, so the pin counts the gaps it has crossed.
  const current = Math.max(0, segments.findIndex((s) => s.state === 'current'));
  const pinLeft = pinOffset(width, gap, segments.length, current, pin, PIN_WIDTH);
  const tone = (s: StripSegment) =>
    s.state === 'current' && overrun
      ? theme.status.warning
      : s.phase === 'deload'
        ? theme.training.phases.deload
        : theme.training.phases[s.phase];
  return (
    <View
      accessible
      accessibilityLabel={`Plan phases: ${segments.map((s) => s.label).join(', ')}`}
      style={{ gap: theme.spacing.xs }}
    >
      <View style={{ flexDirection: 'row', gap }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {segments.map((s) => (
          <View
            key={s.phase}
            style={{
              flex: s.fraction,
              height: barHeight,
              borderRadius: theme.radii.pill,
              backgroundColor: theme.colors.track,
              overflow: 'hidden',
              borderWidth: s.state === 'current' ? 1 : 0,
              borderColor: tone(s),
            }}
          >
            <View
              style={{
                width: `${s.fill * 100}%`,
                height: '100%',
                backgroundColor: tone(s),
                opacity: s.state === 'past' ? 0.55 : 1,
              }}
            />
          </View>
        ))}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -theme.spacing.xxs,
            bottom: -theme.spacing.xxs,
            left: pinLeft,
            width: PIN_WIDTH,
            borderRadius: 1,
            backgroundColor: theme.colors.text,
          }}
        />
      </View>
      {labels && (
        <View style={{ flexDirection: 'row', gap }}>
          {segments.map((s) => (
            <View key={s.phase} style={{ flex: s.fraction, minWidth: 0 }}>
              <AppText
                variant="micro"
                tone={s.state === 'current' ? 'text' : 'muted'}
                numberOfLines={2}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {s.label}
              </AppText>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
