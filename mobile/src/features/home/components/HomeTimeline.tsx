import { useActivitySelector } from '../../activities/data/ActivityProvider';
import { leadingEmoji, mealTypeIconName } from '../../nutrition/components/meal-type-icon-names';
import { Fragment, useCallback, useMemo, useRef, useState, memo, type ComponentProps } from 'react';
import { View } from 'react-native';
import { formatTimeOfDay, shiftDateStr } from '@trainingai/shared/date-utils';
import { dayTimeInstant } from '../../health/data/manual-night';
import {
  AppButton,
  AppText,
  Sheet,
  Stack,
  StatusIndicator,
  TimelineRow,
  type IconName,
} from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useHealthClock, useHealthSleep } from '../../health/data/HealthDataProvider';
import { useJournalSelector } from '../../workouts/logging/WorkoutJournalProvider';
import { selectWorkouts } from '../../workouts/logging/journal-selectors';
import {
  useNutritionSelector,
  useNutritionStore,
  useNutritionView,
} from '../../nutrition/data/NutritionProvider';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { scaleAlpha } from '../../../shared/theme/alpha';
import { timelineHues } from '../../../shared/theme/tokens';
import {
  localTimeline,
  timelineSchema,
  withLocalDoses,
  type TimelineEvent,
} from '../data/timeline';
import { VialSheet } from '../../nutrition/components/VialSheet';
import type { Supplement } from '../../nutrition/data/models';
import { deviceHealthName } from '../../../integrations/device-health/platform';
import {
  isSleepEvent,
  timelineDestinationDate,
  timelineCardContent,
  timelineSleepNight,
  timelineTimeLabel,
  timelineTitle,
} from '../data/timeline-presentation';
import { TimelineEventDetails } from './TimelineEventDetails';
type TimelineRowData = Omit<ComponentProps<typeof TimelineRow>, 'last' | 'onPress'> & {
  event: TimelineEvent;
};
const TimelineEventRow = memo(function TimelineEventRow({
  row: { event, ...props },
  last,
  onSelect,
}: {
  row: TimelineRowData;
  last: boolean;
  onSelect: (event: TimelineEvent) => void;
}) {
  const onPress = useCallback(() => onSelect(event), [onSelect, event]);
  return <TimelineRow {...props} last={last} onPress={onPress} />;
});
function HomeTimelineImpl({
  openDay,
  openNutrition,
  openSleep,
}: {
  openDay: (date: string) => void;
  openNutrition: (date: string) => void;
  openSleep: (date: string) => void;
}) {
  // One field per store, so a publish that changes none of them leaves the timeline alone (#4777).
  const { today, timezone } = useHealthClock();
  const sleep = useHealthSleep();
  const journalWorkouts = useJournalSelector(selectWorkouts);
  const nutritionStore = useNutritionStore();
  const nutritionData = useNutritionSelector((state) => state.data);
  const nutritionOps = useNutritionSelector((state) => state.operations);
  const todayView = useNutritionView();
  const activityRows = useActivitySelector((state) => state.rows);
  const { theme } = useTheme();
  const [selected, setSelected] = useState<TimelineEvent | null>(null);
  const [closing, setClosing] = useState(false);
  const [vial, setVial] = useState<Supplement | null>(null);
  const pendingNavigation = useRef<(() => void) | null>(null);
  const state = useWorkoutResource({
    path: '/api/day-timeline',
    query: { date: today },
    schema: timelineSchema,
    ttl: 60_000,
  });
  // One list per change of its inputs, so a repaint for another reason does not rebuild it.
  const events = useMemo(() => {
    let events = localTimeline(
      state.data?.events ?? [],
      journalWorkouts,
      sleep,
      today,
      timezone,
      deviceHealthName,
    );
    for (const row of activityRows) {
      const log = row.payload;
      if (!row.pending || !log.startTime || ![today, shiftDateStr(today, -1)].includes(log.date)) {
        continue;
      }
      const timeMs = Date.parse(dayTimeInstant(log.date, log.startTime, timezone) ?? '');
      if (!Number.isFinite(timeMs)) {
        continue;
      }
      events = events.filter(
        (event) =>
          !(
            ['activity', 'cardio', 'walk'].includes(event.type) &&
            Math.abs(event.timeMs - timeMs) < 60000
          ),
      );
      events.push({
        type: 'activity',
        timeMs,
        time: formatTimeOfDay(timeMs, timezone),
        date: log.date,
        day: log.date === today ? 'today' : 'yesterday',
        title: log.title,
        durationMin: log.durationMin,
        distanceKm: log.distanceKm,
        subtitle: 'Saved on this phone',
      });
    }
    for (const date of [today, shiftDateStr(today, -1)]) {
      const operations = nutritionOps.filter((op) => op.domain === 'food_logs' && op.date === date);
      if (!operations.length || !nutritionData.days[date]) {
        continue;
      }
      const affected = new Set(
        operations.flatMap((op) =>
          [
            op.payload.mealTypeId,
            nutritionData.days[date]?.find((row) => row.id === op.payload.id)?.mealTypeId,
          ].filter((value): value is string => typeof value === 'string'),
        ),
      );
      const view = nutritionStore?.view(date);
      if (!view) {
        continue;
      }
      for (const id of affected) {
        const meal = todayView.mealTypes.find((row) => row.id === id);
        if (!meal) {
          continue;
        }
        const logs = view.logs.filter((row) => row.mealTypeId === id);
        const removePrevious = () =>
          events.filter(
            (event) =>
              !(
                event.type === 'meal' &&
                (event.date ?? (event.day === 'today' ? today : shiftDateStr(today, -1))) === date &&
                event.title.endsWith(meal.name)
              ),
          );
        if (!logs.length) {
          events = removePrevious();
          continue;
        }
        const hour = (value: number) => String(value).padStart(2, '0');
        const start = Date.parse(
          dayTimeInstant(date, `${hour(meal.timeStartHour ?? 0)}:00:00`, timezone) ?? '',
        );
        const end = Date.parse(
          dayTimeInstant(
            date,
            `${hour(meal.timeEndHour === 24 ? 23 : (meal.timeEndHour ?? 23))}:${meal.timeEndHour === 24 ? '59' : '00'}:00`,
            timezone,
          ) ?? '',
        );
        const inWindow = logs
          .map((row) => Date.parse(row.loggedAt))
          .filter((at) => at >= start && at <= end);
        const timeMs = inWindow.length ? Math.max(...inWindow) : end;
        if (!Number.isFinite(timeMs)) {
          continue;
        }
        events = removePrevious();
        events.push({
          type: 'meal',
          timeMs,
          time: formatTimeOfDay(timeMs, timezone),
          title: `${meal.emoji ?? ''} ${meal.name}`.trim(),
          day: date === today ? 'today' : 'yesterday',
          date,
          calories: Math.round(logs.reduce((sum, row) => sum + row.calories, 0)),
          subtitle: 'Saved on this phone',
        });
      }
    }
    events = withLocalDoses(events, nutritionOps, today, timezone, todayView.supplements);
    return events;
  }, [state.data?.events, journalWorkouts, sleep, today, timezone, activityRows, nutritionOps, nutritionData, nutritionStore, todayView]);
  // One props object per event, built once per change of the events or the theme, so a row's memo
  // holds while another row (or the sheet) changes (#4777).
  const rows = useMemo(() => {
    const hues = timelineHues[theme.mode];
    const iconColors = { success: hues.ready, sleep: hues.sleep };
    function appearance(event: TimelineEvent): { icon: IconName; color: string } {
      if (isSleepEvent(event))
        return { icon: event.type === 'wakeup' ? 'sunrise' : 'moon', color: hues.sleep };
      if (event.type === 'meal')
        return { icon: mealTypeIconName(leadingEmoji(event.title)), color: hues.meal };
      if (event.type === 'workout') return { icon: 'workout', color: theme.colors.brand };
      if (event.type === 'walk') return { icon: 'legs', color: hues.walk };
      if (event.type === 'cardio') return { icon: 'cardio', color: theme.tones.recovery.foreground };
      if (event.type === 'dose') return { icon: 'syringe', color: hues.sleep };
      return { icon: event.type === 'tag' ? 'info' : 'activity', color: theme.colors.muted };
    }
    return events.map((event): TimelineRowData => {
      const card = timelineCardContent(event);
      return {
        event,
        time: timelineTimeLabel(event, timezone),
        timeInline: card.titleTime,
        title: card.title,
        metrics: card.metrics.map((metric) => ({
          icon: metric.icon,
          iconColor: metric.iconTone ? iconColors[metric.iconTone] : undefined,
          text: metric.text,
          emphasis: metric.emphasis,
        })),
        savedLocally: event.subtitle === 'Saved on this phone',
        tight: card.tight,
        ...appearance(event),
      };
    });
  }, [events, timezone, theme]);
  // The same function until the day or the supplements change, so each row's onPress holds.
  const selectEvent = useCallback(
    (event: TimelineEvent) => {
      // #2185: a dose opens its supplement's vial sheet, which has the weight response.
      const supplement =
        event.type === 'dose'
          ? nutritionData.supplements.find((row) => row.id === event.supplementId)
          : undefined;
      if (supplement) {
        setVial(supplement);
        return;
      }
      pendingNavigation.current = null;
      setClosing(false);
      setSelected({
        ...event,
        date: event.date ?? (event.day === 'today' ? today : shiftDateStr(today, -1)),
      });
    },
    [nutritionData.supplements, today],
  );
  if (!events.length && !state.loading && !state.error && !selected && !vial) {
    return null;
  }
  function destination(event: TimelineEvent) {
    const date = timelineDestinationDate(event, today, sleep);
    if (event.type === 'meal') openNutrition(date);
    else if (isSleepEvent(event)) openSleep(date);
    else openDay(date);
  }
  // The current app lists the events in one run, with a rule where yesterday's begin, and only when
  // today has events above it (home-day-timeline.tsx firstYesterdayIdx).
  const firstYesterday = events.findIndex((event) => event.day === 'yesterday');
  return (
    <Stack gap="md">
      <View>
        <AppText
          variant="groupTitle"
          tone="muted"
          accessibilityRole="header"
          style={{ letterSpacing: 0.6 }}
        >
          Today's Timeline
        </AppText>
        {/* Drawn over the header's end, so the 48 px indicator never grows the 16 px title line. */}
        <View
          style={{
            position: 'absolute',
            right: 0,
            top: '50%',
            transform: [{ translateY: -theme.sizes.touchTarget / 2 }],
          }}
        >
          <StatusIndicator
            label="Timeline"
            error={state.error}
            onRetry={state.refresh}
            busy={state.loading && !state.data}
          />
        </View>
      </View>
      <Stack gap="none">
        {rows.map((row, index) => (
          <Fragment key={row.event.type + ':' + row.event.timeMs + ':' + index}>
            {index === firstYesterday && firstYesterday > 0 && (
              <Stack
                direction="row"
                align="center"
                gap="md"
                style={{ marginTop: theme.spacing.sm, marginBottom: theme.spacing.md }}
              >
                <AppText variant="groupTitle" style={{ fontWeight: '700', letterSpacing: 0.6 }}>
                  Yesterday
                </AppText>
                <View
                  style={{
                    flex: 1,
                    height: 1,
                    backgroundColor: scaleAlpha(theme.colors.border, 0.6),
                  }}
                />
              </Stack>
            )}
            <TimelineEventRow row={row} last={index === rows.length - 1} onSelect={selectEvent} />
          </Fragment>
        ))}
      </Stack>
      <Sheet
        visible={selected !== null && !closing}
        title={selected ? timelineTitle(selected) : 'Event details'}
        onClose={() => {
          pendingNavigation.current = null;
          setSelected(null);
          setClosing(false);
        }}
        onDismiss={() => {
          const navigate = pendingNavigation.current;
          pendingNavigation.current = null;
          setSelected(null);
          setClosing(false);
          navigate?.();
        }}
        footer={
          selected ? (
            <AppButton
              title={
                selected.type === 'meal'
                  ? 'View Nutrition'
                  : isSleepEvent(selected)
                    ? 'View sleep'
                    : 'View day'
              }
              onPress={() => {
                pendingNavigation.current = () => destination(selected);
                setClosing(true);
              }}
            />
          ) : undefined
        }
      >
        {selected && (
          <TimelineEventDetails
            event={selected}
            date={selected.date ?? (selected.day === 'today' ? today : shiftDateStr(today, -1))}
            night={timelineSleepNight(selected, sleep)}
            timezone={timezone}
          />
        )}
      </Sheet>
      {vial && <VialSheet supplement={vial} onClose={() => setVial(null)} />}
    </Stack>
  );
}
/** Skips a render when its props are unchanged: the Home screen hands it stable ones (#4708). */
export const HomeTimeline = memo(HomeTimelineImpl);
