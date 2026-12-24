import { View } from 'react-native';
import { Card } from './Card';
import { AppText } from './AppText';
import type { Tone } from '../theme/theme';
import { useTheme } from '../theme/ThemeProvider';
import { insetFill } from '../theme/inset-fill';
import { Icon, type IconName } from './Icon';
import { metricSpokenLabel } from './metric-spoken';

export function MetricTile({
  label,
  value,
  caption,
  unit,
  tone = 'brand',
  compact = false,
  icon,
  color,
  captionColor,
  stat = false,
  emphasize = false,
  figure = false,
}: {
  label: string;
  value: string | null;
  caption?: string;
  unit?: string;
  tone?: Tone;
  compact?: boolean;
  icon?: IconName;
  color?: string;
  captionColor?: string;
  // The Heart rate card's tile (observed-hr-card.tsx Stat): a dark inset with a tiny uppercase
  // label over the value over its unit, in place of a toned card with a large number.
  stat?: boolean;
  // Larger bold value for the tile that leads the row.
  emphasize?: boolean;
  // The day screen's Eaten / Burned / Net (day-sections.tsx Stat): a small bold figure over a tiny
  // uppercase label, with no tile of its own.
  figure?: boolean;
}) {
  const { theme } = useTheme();
  const spoken = { accessible: true, accessibilityLabel: metricSpokenLabel({ label, value, unit, caption }) };
  if (figure) {
    return (
      <View {...spoken} style={{ flex: 1, alignItems: 'center', gap: theme.spacing.xs }}>
        <AppText
          variant="figureValue"
          numberOfLines={1}
          adjustsFontSizeToFit
          tone={value === null ? 'muted' : 'text'}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {value ?? '—'}
        </AppText>
        <AppText variant="figureLabel" tone="muted">
          {label}
        </AppText>
      </View>
    );
  }
  if (stat) {
    return (
      <View
        {...spoken}
        style={{
          flex: 1,
          alignItems: 'center',
          padding: theme.spacing.sm,
          borderRadius: theme.radii.small,
          // bg-background/40
          backgroundColor: insetFill(theme, '66'),
        }}
      >
        {/* #4349: at 11 sp "drain / day, last 30 days" needs three lines in a third of a phone, so the
            label wraps as far as it must; growing keeps the values of a row level with each other. */}
        <AppText variant="statLabel" tone="muted" style={{ textAlign: 'center', flexGrow: 1 }}>
          {label}
        </AppText>
        <AppText
          variant={emphasize ? 'statValueStrong' : 'statValue'}
          tone={value === null ? 'muted' : 'text'}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {value ?? '—'}
        </AppText>
        {unit ? (
          <AppText variant="statUnit" tone="muted">
            {unit}
          </AppText>
        ) : null}
      </View>
    );
  }
  if (compact) {
    return (
      <Card
        {...spoken}
        tone={tone}
        style={{
          flex: 1,
          padding: theme.spacing.sm,
          alignItems: 'center',
          gap: theme.spacing.xxs,
        }}
      >
        {icon && (
          <Icon
            name={icon}
            color={color ?? theme.tones[tone].foreground}
            size={theme.sizes.iconSmall}
          />
        )}
        <AppText
          variant="heading"
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{
            color: color ?? theme.colors.text,
            textAlign: 'center',
            fontVariant: ['tabular-nums'],
          }}
        >
          {value ?? '—'}
        </AppText>
        <AppText variant="micro" tone="muted" style={{ textAlign: 'center' }}>
          {label}
          {unit ? ` · ${unit}` : ''}
        </AppText>
        {caption ? (
          <AppText
            variant="micro"
            tone="muted"
            style={captionColor ? { color: captionColor } : undefined}
          >
            {caption}
          </AppText>
        ) : null}
      </Card>
    );
  }
  return (
    <Card {...spoken} tone={tone} style={{ flex: 1 }}>
      <AppText variant="caption" tone="muted">
        {label}
      </AppText>
      <AppText
        variant="metric"
        tone={value === null ? 'muted' : 'text'}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value ?? '—'}
      </AppText>
      {unit ? (
        <AppText variant="micro" tone="muted">
          {unit}
        </AppText>
      ) : null}
      {caption ? (
        <AppText variant="caption" tone="muted">
          {caption}
        </AppText>
      ) : null}
    </Card>
  );
}
