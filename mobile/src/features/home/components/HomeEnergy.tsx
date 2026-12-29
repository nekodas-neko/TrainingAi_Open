import { useState, memo } from 'react';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import { AppText, Icon, Stack, StatusIndicator, AppButton } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { batteryColor } from '../../../shared/battery-color';
import { layoutMotion } from '../../../shared/ui/layoutMotion';
import { useReducedMotion } from '../../../shared/ui/useReducedMotion';
import { useHealthClock, useHealthSleep } from '../../health/data/HealthDataProvider';
import { batterySpec, readinessSpec } from '../../health/data/models';
import { BodyBatteryDetails } from '../../health/components/BodyBatteryDetails';
import type { HealthDetail } from '../../health/screens/HealthDetailScreen';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { useWeather } from '../../weather/WeatherProvider';
import { backgroundScene } from '../../weather/data/background';
import { useHome } from '../data/HomeProvider';
import { ENERGY_WAITING_CAPTION, energyHero } from '@trainingai/shared/health/body-battery-energy';
import { energyHeroSize, type EnergyHeroSize } from '../data/energy-hero';
import { chipFigure, homePillars } from '../data/score-chips';
import { EnergyGauge } from './EnergyGauge';
import { HomeScores } from './HomeScores';
import { NoEnergySource } from './NoEnergySource';
import { useNoEnergySource } from '../data/useNoEnergySource';

// Home's hero (#2989): Energy, drawn live from Body Battery, replacing the Readiness chip and the
// Body Battery card. Sizes follow the approved mockups at 384 px: Full (D1 / R1), Compact (D3 /
// R4) and Slim (D4 / R8).
const SLIM_ICON = { sleep: 'moon', heart: 'cardio', activity: 'flame', readiness: 'power' } as const;
const GAUGE = {
  full: { size: 244, stroke: 15, number: 'energyFull' },
  compact: { size: 168, stroke: 12, number: 'energyCompact' },
  slim: { size: 112, stroke: 9, number: 'energySlim' },
} as const satisfies Record<EnergyHeroSize, { size: number; stroke: number; number: string }>;
// A lift for the white number over the dark wallpaper; the dark number in light mode needs none.
const NUMBER_SHADOW = { textShadowRadius: 12, textShadowOffset: { width: 0, height: 1 } };

function HomeEnergyImpl({
  onOpen,
  openDevices,
  openData,
}: {
  onOpen: (detail: HealthDetail) => void;
  openDevices: () => void;
  openData: () => void;
}) {
  const { theme } = useTheme();
  const { today } = useHealthClock();
  const healthSleep = useHealthSleep();
  const home = useHome();
  const weather = useWeather();
  const reduced = useReducedMotion();
  const state = useWorkoutResource(batterySpec(today));
  const readiness = useWorkoutResource(readinessSpec(today));
  const [expanded, setExpanded] = useState(false);
  const size = energyHeroSize(home.preferences.energyHeroSize);
  // The dial sits over the wallpaper; with it off, the tide sits on the plain page.
  const onWallpaper = backgroundScene(weather.settings, 'home', null, null) !== null;
  const hero = energyHero(state.data, { waitingForRing: true });
  const geometry = GAUGE[size];
  // Never while the figure itself is unread or failed: the card must not flash at a ring wearer.
  const unconnected = useNoEnergySource() && !hero.hasData && !!state.data && !state.error;
  // Behind the band and sub-text in Full: the wallpaper's glass over the dial; over the tide's water
  // the page colour at 90%, which keeps the muted text above 4.5:1 on every accent in light.
  const glass = theme.colors.glass;
  const backing = onWallpaper ? glass : `${theme.colors.background}e6`;
  const color = hero.hasData
    ? batteryColor(hero.label, {
        colors: theme.colors,
        status: theme.status,
      })
    : theme.colors.muted;
  const showStatus = (state.loading && !state.data) || !!state.error;
  const number = hero.hasData ? String(hero.level) : '—';
  const sub = hero.hasData
    ? hero.sub
    : state.data
      ? 'No data yet'
      : 'Waiting for readings';
  const pillars = homePillars(readiness.data, healthSleep, today);
  const eyebrow = (
    <Stack direction="row" align="center" gap="xs">
      <Icon
        name="power"
        size={theme.sizes.iconCompact}
        color={theme.colors.brand}
        // The status indicator sits over the icon while it loads or errors; as the old card did.
        style={{ opacity: showStatus ? 0 : 1 }}
      />
      <AppText variant="eyebrow" style={{ color: theme.colors.brand }}>
        Energy
      </AppText>
    </Stack>
  );
  const band = hero.hasData ? (
    <View
      style={
        size === 'full'
          ? { alignSelf: 'center' }
          : {
              alignSelf: 'flex-start',
              paddingHorizontal: theme.spacing.sm,
              paddingVertical: theme.spacing.xxs,
              borderRadius: theme.radii.pill,
              backgroundColor: onWallpaper ? glass : `${theme.colors.background}b8`,
            }
      }
    >
      <AppText variant="energyBand" style={{ color }}>
        {hero.label}
      </AppText>
    </View>
  ) : null;
  const waiting = hero.hasData && hero.waiting;
  // One quiet line under "woke at N" until the ring's first reading arrives (#3502).
  const subText = (
    <>
      <AppText variant="micro" tone="muted">
        {sub}
      </AppText>
      {waiting && (
        <AppText variant="finePrint" tone="muted" style={{ textAlign: 'center' }}>
          {ENERGY_WAITING_CAPTION}
        </AppText>
      )}
    </>
  );
  const bigNumber = (
    <AppText
      variant={geometry.number}
      style={[
        { fontVariant: ['tabular-nums'], color: theme.colors.text },
        theme.mode === 'dark' && { ...NUMBER_SHADOW, textShadowColor: theme.colors.scrim },
      ]}
    >
      {number}
    </AppText>
  );
  const gauge = (
    <EnergyGauge
      shape={onWallpaper ? 'dial' : 'tide'}
      size={geometry.size}
      stroke={geometry.stroke}
      level={hero.hasData ? hero.level : null}
      morning={hero.hasData ? hero.morning : null}
      crop={size === 'full'}
    >
      {bigNumber}
      {size === 'full' && (
        <View
          style={{
            alignItems: 'center',
            gap: theme.spacing.xxs,
            marginTop: theme.spacing.xs,
            paddingHorizontal: theme.spacing.sm,
            paddingVertical: theme.spacing.xs,
            borderRadius: theme.radii.card,
            backgroundColor: backing,
          }}
        >
          {band}
          {subText}
        </View>
      )}
    </EnergyGauge>
  );
  const toggle = () => {
    layoutMotion(reduced);
    setExpanded((value) => !value);
  };
  // Pressable props shared by every part of the hero that opens the details. Compact keeps its
  // pillars out of these: a chip is a button, and a button inside a button does not work.
  const press = {
    accessibilityRole: 'button' as const,
    accessibilityLabel: 'Energy',
    accessibilityValue: {
      text: hero.hasData
        ? `${hero.level}, ${hero.label}, ${hero.sub}${waiting ? `, ${ENERGY_WAITING_CAPTION}` : ''}`
        : sub,
    },
    accessibilityHint: expanded ? 'Collapse details' : 'Expand details',
    accessibilityState: { expanded },
    onPress: toggle,
  };
  const limited = hero.hasData && hero.limited && (
    <AppText variant="finePrint" tone="muted">
      Limited data
    </AppText>
  );
  const body =
    size === 'full' ? (
      <Pressable {...press}>
        <View style={{ alignItems: 'center', gap: theme.spacing.xs }}>
          <Stack direction="row" align="center" justify="space-between" style={{ alignSelf: 'stretch' }}>
            {eyebrow}
            {hero.hasData && (
              <AppText variant="finePrint" tone="muted">
                {hero.origin}
              </AppText>
            )}
          </Stack>
          {gauge}
        </View>
      </Pressable>
    ) : size === 'compact' ? (
      // R4: the dial on the left, the headline and a 2 x 2 pillar block on the right.
      <Stack direction="row" align="center" gap="md">
        <Pressable {...press}>{gauge}</Pressable>
        <Stack gap="xs" style={{ flex: 1, minWidth: 0 }}>
          <Pressable {...press}>
            <Stack gap="xs">
              {eyebrow}
              {band}
              {subText}
              {limited}
            </Stack>
          </Pressable>
          <HomeScores onOpen={onOpen} grid />
        </Stack>
      </Stack>
    ) : (
      <Pressable {...press}>
        <Stack direction="row" align="center" gap="md">
          {gauge}
          <Stack gap="xs" style={{ flex: 1 }}>
            <AppText variant="eyebrow" style={{ color: theme.colors.brand }}>
              Energy{hero.hasData ? ` · ` : ''}
              {hero.hasData && <AppText variant="eyebrow" style={{ color }}>{hero.label}</AppText>}
            </AppText>
            {subText}
            {limited}
            <Stack direction="row" gap="md">
              {pillars.map((chip) => {
                const figure = chipFigure(chip);
                return (
                  <Stack key={chip.key} direction="row" align="center" gap="xxs">
                    <Icon
                      name={SLIM_ICON[chip.key]}
                      size={theme.sizes.iconCompact}
                      color={theme.scores[chip.key as 'sleep' | 'heart' | 'activity']}
                    />
                    <AppText variant="label">{figure.text}</AppText>
                    {figure.unit && (
                      <AppText variant="micro" tone="muted">
                        {figure.unit}
                      </AppText>
                    )}
                  </Stack>
                );
              })}
            </Stack>
          </Stack>
        </Stack>
      </Pressable>
    );
  if (unconnected) {
    return (
      <View style={{ gap: theme.spacing.sm }}>
        <NoEnergySource openDevices={openDevices} openData={openData} />
        <HomeScores onOpen={onOpen} />
      </View>
    );
  }
  const framed = size !== 'full';
  return (
    <View style={{ gap: theme.spacing.sm }}>
      <View
        style={
          framed
            ? {
                borderRadius: theme.radii.card,
                borderWidth: 1,
                borderColor: onWallpaper ? theme.colors.glassBorder : theme.colors.border,
                backgroundColor: onWallpaper ? glass : theme.colors.raised,
                padding: theme.spacing.sm,
              }
            : undefined
        }
      >
        {body}
        {showStatus && (
          // Beside the Pressable, never inside it: a button inside a button.
          <View style={{ position: 'absolute', left: 0, top: 0 }}>
            <StatusIndicator
              label="Energy"
              busy={state.loading && !state.data}
              error={state.error}
              onRetry={state.refresh}
            />
          </View>
        )}
        {expanded && (
          <View style={{ marginTop: theme.spacing.sm, gap: theme.spacing.sm }}>
            {hero.hasData && hero.limited && size === 'full' && (
              <AppText variant="caption" tone="muted">
                Limited data: today's heart-rate readings are sparse, so treat the number as a
                rough guide.
              </AppText>
            )}
            <BodyBatteryDetails data={state.data} />
            <AppButton
              title="Readiness details"
              variant="surface"
              onPress={() => onOpen('readiness')}
            />
          </View>
        )}
      </View>
      {size === 'full' && <HomeScores onOpen={onOpen} />}
    </View>
  );
}
/** Skips a render when its props are unchanged: the Home screen hands it stable ones (#4708). */
export const HomeEnergy = memo(HomeEnergyImpl);
