import { AppText, Stack } from '../../../shared/ui';
import { Pressable } from '../../../shared/ui/Pressable';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { scaleAlpha } from '../../../shared/theme/alpha';
import { compactSteps, dayLabel, dayText, type CalendarDay, type CalendarMonth } from '../data/step-calendar';
import { spokenRow } from '../data/spoken';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** How strongly each band is shaded; the band is also written in the cell as its number, so the shade is never the only cue. */
const SHADE = [0.1, 0.22, 0.36, 0.5, 0.66];

/**
 * One month as seven columns, Monday first (#4867). Each day is one TalkBack stop that reads its date and what it holds,
 * "Sat, 14 Nov: 12,300 steps, Highest band". The weekday heads are hidden from TalkBack: every cell already says its date.
 * A day that is over can be tapped; the screen then says where its steps came from.
 */
export function StepCalendarGrid({ month, selected, onPick }: { month: CalendarMonth; selected: string | null; onPick: (date: string) => void }) {
  const { theme } = useTheme();
  const cells: (CalendarDay | null)[] = [...Array.from({ length: month.lead }, () => null), ...month.days];
  while (cells.length % 7 !== 0) cells.push(null);
  const rows = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  return (
    <Stack gap="xs">
      <Stack direction="row" gap="xs" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {WEEKDAYS.map((name) => (
          <AppText key={name} variant="caption" tone="muted" style={{ flex: 1, textAlign: 'center' }}>
            {name}
          </AppText>
        ))}
      </Stack>
      {rows.map((row, r) => (
        <Stack key={r} direction="row" gap="xs">
          {row.map((day, c) =>
            day === null ? (
              <Stack key={c} style={{ flex: 1 }} />
            ) : (
              <Pressable
                key={day.date}
                disabled={day.state === 'open'}
                accessibilityRole="button"
                accessibilityState={{ selected: selected === day.date, disabled: day.state === 'open' }}
                accessibilityLabel={spokenRow(dayLabel(day), dayText(day))}
                onPress={() => onPick(day.date)}
                style={{
                  flex: 1,
                  alignItems: 'center',
                  paddingVertical: theme.spacing.xs,
                  borderRadius: theme.radii.small,
                  borderWidth: theme.sizes.calendarCellBorder,
                  borderColor: selected === day.date ? theme.colors.brand : scaleAlpha(theme.colors.border, day.state === 'open' ? 0 : 1),
                  backgroundColor: day.band === null ? 'transparent' : scaleAlpha(theme.colors.brand, SHADE[day.band - 1]),
                }}
              >
                <AppText variant="caption" tone="muted">
                  {Number(day.date.slice(8))}
                </AppText>
                <AppText variant="caption" style={{ fontVariant: ['tabular-nums'] }}>
                  {day.state === 'steps' ? compactSteps(day.total!) : day.state === 'none' ? '–' : ' '}
                </AppText>
                <AppText variant="caption" tone="muted">
                  {day.band === null ? ' ' : String(day.band)}
                </AppText>
              </Pressable>
            ),
          )}
        </Stack>
      ))}
    </Stack>
  );
}
