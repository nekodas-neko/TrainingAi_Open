import { View } from 'react-native';
import { AppButton, AppText, Badge, Card, Icon, ProgressBar, Stack } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import {
  walkingTodayModel,
  walkingWeekModel,
  type Bar,
  type WalkDayCircle,
  type WalkingBlock,
} from '../data/cardio-plan-view';

function BarBlock({ bar }: { bar: Bar }) {
  return (
    <Stack gap="xs">
      <Stack direction="row" align="baseline" gap="xs">
        <AppText variant="title">{bar.figure}</AppText>
        <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
          {bar.caption}
        </AppText>
      </Stack>
      <ProgressBar value={bar.value} complete={bar.complete} />
    </Stack>
  );
}

function DayCircle({ day }: { day: WalkDayCircle }) {
  const { theme } = useTheme();
  const size = theme.sizes.control - theme.spacing.sm;
  const filled = day.state === 'done';
  const part = day.state === 'part';
  const leftOut = day.state === 'left-out';
  const dot = theme.spacing.xs;
  const label = `${day.letter}${day.today ? ', today' : ''}: ${
    filled ? 'done' : part ? 'part way' : leftOut ? 'left out' : 'nothing yet'
  }`;
  // Each state has its own shape, so none differs from another by colour alone (#4576): a tick,
  // a half-filled circle, a dash, an empty ring; today is the dot under its letter.
  return (
    <Stack align="center" gap="xxs" accessible accessibilityLabel={label}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: theme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          backgroundColor: filled ? theme.colors.brand : 'transparent',
          borderWidth: filled ? 0 : 2,
          borderColor: part ? theme.colors.brand : theme.colors.border,
          opacity: leftOut ? 0.5 : 1,
        }}
      >
        {filled && <Icon name="check" size={theme.sizes.iconSmall} color={theme.colors.background} />}
        {part && (
          <View
            testID="half"
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%', backgroundColor: theme.colors.brand }}
          />
        )}
        {leftOut && (
          <View testID="dash" style={{ width: theme.spacing.md, height: 2, backgroundColor: theme.colors.text }} />
        )}
      </View>
      <AppText variant="micro" tone={day.today ? undefined : 'muted'}>
        {day.letter}
      </AppText>
      {/* Every day keeps the dot's space, so today's does not push the row out of line. */}
      <View
        testID={day.today ? 'today' : undefined}
        style={{ width: dot, height: dot, borderRadius: theme.radii.pill, backgroundColor: day.today ? theme.colors.brand : 'transparent' }}
      />
    </Stack>
  );
}

/** Walking plan, card 1: the two bars and the week's days (#3779, 2A). */
export function WalkingWeekCard({ walking }: { walking: WalkingBlock }) {
  const model = walkingWeekModel(walking);
  return (
    <Card>
      <Stack direction="row" align="center" justify="space-between" gap="sm">
        <AppText variant="eyebrow" tone="muted" style={{ flex: 1 }}>
          Walking and heart health · this week
        </AppText>
        {model.status && <Badge label={model.status.label} tone={model.status.tone} />}
      </Stack>
      {model.behindLine && (
        <AppText variant="caption" tone="muted">
          {model.behindLine}
        </AppText>
      )}
      <BarBlock bar={model.steps} />
      <BarBlock bar={model.minutes} />
      <Stack direction="row" justify="space-between">
        {model.days.map((day) => (
          <DayCircle key={day.date} day={day} />
        ))}
      </Stack>
      <AppText variant="micro" tone="muted">
        {model.daysCaption}
      </AppText>
      {model.basisNote && (
        <AppText variant="finePrint" tone="muted">
          {model.basisNote}
        </AppText>
      )}
    </Card>
  );
}

/** Walking plan, card 2: what finishes today, and the ways to walk it. */
export function WalkingTodayCard({
  walking,
  onGuidedWalk,
  onTreadmill,
  onOther,
  busy,
}: {
  walking: WalkingBlock;
  onGuidedWalk: () => void;
  onTreadmill: () => void;
  onOther: () => void;
  busy: boolean;
}) {
  const model = walkingTodayModel(walking);
  return (
    <Card>
      <AppText variant="eyebrow" tone="muted">
        Today
      </AppText>
      <AppText variant="heading">{model.headline}</AppText>
      <AppText variant="caption" tone="muted">
        {model.detail}
      </AppText>
      <AppButton title="Start an interval walk" onPress={onGuidedWalk} />
      <Stack direction="row" gap="sm">
        <AppButton
          style={{ flex: 1 }}
          title="Treadmill walk"
          variant="surface"
          disabled={busy}
          onPress={onTreadmill}
        />
        <AppButton
          style={{ flex: 1 }}
          title="Log another activity"
          variant="surface"
          disabled={busy}
          onPress={onOther}
        />
      </Stack>
    </Card>
  );
}
