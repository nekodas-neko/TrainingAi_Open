import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createTheme } from '../src/shared/theme/theme';
import { batteryColor } from '../src/shared/battery-color';
import { bodyCardColors, bodyHeadingColors } from '../src/shared/theme/tokens';
import { palettes, type Brand } from '../src/shared/theme/palettes';

function luminance(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16);
  const [r, g, b] = [16, 8, 0].map((shift) => {
    const v = ((n >> shift) & 255) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const brands = Object.keys(palettes) as Brand[];

/** Every light surface a status figure is drawn on: cards, raised chips, brand and domain tints. */
function lightBackgrounds(brand: Brand) {
  const theme = createTheme('light', brand);
  return [
    theme.colors.background,
    theme.colors.surface,
    theme.colors.raised,
    theme.colors.brandSurface,
    ...Object.values(theme.tones).map((tone) => tone.background),
  ];
}

// #3019: amber and light green status text sat at 2 to 2.5:1 on pale cards in Light.
test('every status text colour in the light palette reaches 4.5:1 on every light card colour', () => {
  for (const brand of brands) {
    const theme = createTheme('light', brand);
    const text: Record<string, string> = {
      'status.success': theme.status.success,
      'status.warning': theme.status.warning,
      'status.danger': theme.status.danger,
      'status.info': theme.status.info,
      'anatomy.main': theme.anatomy.main,
      'anatomy.secondary': theme.anatomy.secondary,
      'anatomy.injured': theme.anatomy.injured,
      'anatomy.high': theme.anatomy.high,
      'colors.danger': theme.colors.danger,
      'macros.protein': theme.macros.protein,
      'macros.carbs': theme.macros.carbs,
      'macros.fat': theme.macros.fat,
      ...Object.fromEntries(Object.entries(theme.weatherColors).map(([k, v]) => [`uv.${k}`, v])),
      ...Object.fromEntries(theme.hrZoneColors.map((color, i) => [`hrZone.${i + 1}`, color])),
    };
    for (const [name, color] of Object.entries(text)) {
      for (const background of lightBackgrounds(brand)) {
        const ratio = contrast(color, background);
        assert.ok(ratio >= 4.5, `${brand} ${name} ${color} on ${background}: ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test('the light muscle map has no near-black parts and the 15+ colour differs from the good one', () => {
  const theme = createTheme('light', 'green');
  for (const part of [theme.anatomy.untrained, theme.anatomy.head]) {
    assert.ok(luminance(part) > 0.5, `${part} is too dark on a white card`);
    assert.ok(contrast(part, theme.colors.surface) >= 1.3, `${part} vanishes on the card`);
  }
  assert.notEqual(theme.anatomy.high, theme.anatomy.main);
});

test('light progress tracks, gridlines and the coach button are visible and not black', () => {
  for (const brand of brands) {
    const theme = createTheme('light', brand);
    assert.ok(contrast(theme.colors.track, theme.colors.surface) >= 1.2, `${brand} track`);
    assert.ok(contrast(theme.colors.grid, theme.colors.surface) >= 1.3, `${brand} grid`);
    assert.notEqual(theme.coachFab.background.toLowerCase(), theme.colors.text.toLowerCase());
    assert.ok(contrast(theme.coachFab.foreground, theme.coachFab.background) >= 4.5, `${brand} fab`);
  }
});

// The dark theme is the shipped look; #3019 changes Light only.
// #2148: the good / warning / bad colours are the current app's bright tokens; everything else stays.
test('dark theme colour tokens are unchanged', () => {
  const theme = createTheme('dark', 'green');
  assert.deepEqual(theme.status, {
    success: '#56ee66',
    warning: '#efaf00',
    danger: '#ff6b6e',
    info: '#60a5fa',
  });
  assert.deepEqual(theme.anatomy, {
    main: '#56ee66',
    secondary: '#efaf00',
    injured: '#ff6b6e',
    untrained: '#3f3f3f',
    head: '#bebebe',
    outline: 'rgba(128,128,128,0.3)',
    high: theme.colors.brand,
  });
  assert.deepEqual(theme.weatherColors, {
    uvLow: '#22c55e',
    uvModerate: '#eab308',
    uvHigh: '#f97316',
    uvVeryHigh: '#ef4444',
    uvExtreme: '#8b5cf6',
  });
  assert.deepEqual(theme.macros, { protein: '#22c55e', carbs: '#3b82f6', fat: '#f97316' });
  assert.deepEqual(theme.hrZoneColors, ['#3b82f6', '#22c55e', '#eab308', '#f97316', '#ef4444']);
  assert.equal(theme.colors.track, theme.colors.brandSurface);
  assert.equal(theme.colors.grid, '#ffffff18');
  assert.deepEqual(theme.coachFab, { background: '#fafafa', foreground: theme.colors.background });
  assert.equal(theme.colors.danger, theme.status.danger);
  for (const brand of brands) {
    const dark = createTheme('dark', brand);
    assert.equal(dark.colors.track, palettes[brand].dark.brandSurface);
    assert.equal(dark.anatomy.high, palettes[brand].dark.brand);
  }
});

// #2976: the Body Battery bar's "good" band is the success status colour, so it must read in both themes.
test('the Body Battery good colour reaches 4.5:1 on every card colour in both themes', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const brand of brands) {
      const theme = createTheme(mode, brand);
      const color = batteryColor('Good', theme);
      assert.equal(batteryColor('Charged', theme), color);
      const backgrounds = [
        theme.colors.background,
        theme.colors.surface,
        theme.colors.raised,
        theme.colors.brandSurface,
        ...Object.values(theme.tones).map((tone) => tone.background),
      ];
      for (const background of backgrounds) {
        const ratio = contrast(color, background);
        assert.ok(ratio >= 4.5, `${mode} ${brand} ${color} on ${background}: ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

// #2148: the shared band modules hand back the web tokens; native paints the status colours instead.
test('bandColor maps the web band tokens to the theme status colours and leaves other colours alone', async () => {
  const { bandColor, statusColors } = await import('../src/shared/theme/tokens');
  for (const mode of ['light', 'dark'] as const) {
    const s = statusColors[mode];
    assert.equal(bandColor('var(--accent-green)', s), s.success);
    assert.equal(bandColor('var(--accent-amber)', s), s.warning);
    assert.equal(bandColor('var(--destructive)', s), s.danger);
  }
  assert.equal(bandColor('#f97316', statusColors.dark), '#f97316');
  assert.equal(bandColor(undefined, statusColors.dark), undefined);
});

// #2148: GradientProgressBar hands every stop to react-native-svg, which skips a `var(--…)` colour.
test('no CSS variable survives mapping the calorie bar stops through bandColor', async () => {
  const { bandColor, statusColors } = await import('../src/shared/theme/tokens');
  const { barProgress } = await import('@trainingai/shared/nutrition/calorie-balance');
  for (const mode of ['light', 'dark'] as const) {
    for (const intakeKcal of [0, 800, 1600, 2000, 2400, 3200]) {
      const { stops } = barProgress({ intakeKcal, budgetKcal: 2000 });
      assert.ok(stops.length > 0);
      for (const stop of stops) {
        assert.ok(!bandColor(stop.color, statusColors[mode]).includes('var('), `${mode} ${stop.color}`);
      }
    }
  }
});

function blend(top: string, base: string, alpha: number) {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(top, at) * alpha + channel(base, at) * (1 - alpha)))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

// #3019: the Body Weight and Sleep headings took the accent, 1.4:1 on its own wash in Light.
// Card.tsx paints raised at 88% over the page, then the accent wash at 30% at its strong corner.
test('the Body Weight and Sleep card headings reach 4.5:1 on their washes in Light', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    const card = blend(light.colors.raised, light.colors.background, 0.88);
    for (const key of ['weight', 'sleep'] as const) {
      const wash = blend(bodyCardColors[key], card, 0.3);
      const heading = bodyHeadingColors.light[key];
      const ratio = contrast(heading, wash);
      assert.ok(ratio >= 4.5, `${brand} ${key} heading ${heading} on ${wash}: ${ratio.toFixed(2)}:1`);
      assert.ok(contrast(bodyCardColors[key], wash) < 4.5, 'the accent alone is the faint one');
    }
  }
});

test('Dark keeps the accent as the heading', () => {
  assert.deepEqual(bodyHeadingColors.dark, { weight: bodyCardColors.weight, sleep: bodyCardColors.sleep });
});

// #4353 item 8: every tone's text colour reaches 4.5:1 on the surfaces it is drawn on.
// A tone's foreground is drawn on the page, a card, a raised chip and its own tint; in Light also on
// the other tints, which a card sits beside and inside. Dark's cross-tone pairs (a heart red on the
// activity green tint) are not pairings a screen makes; they are held above a 3.5 floor instead.
describe('tone foregrounds on every surface (#4353)', () => {
  const DARK_CROSS_TONE_FLOOR = 3.5;
  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: each tone foreground reaches 4.5:1 on its surfaces, and danger on every tint`, () => {
      const failures: string[] = [];
      for (const brand of brands) {
        const theme = createTheme(mode, brand);
        const plain: Record<string, string> = {
          background: theme.colors.background,
          surface: theme.colors.surface,
          raised: theme.colors.raised,
        };
        const tints = Object.entries(theme.tones).map(([name, tone]) => [name, tone.background] as const);
        const check = (what: string, color: string, on: string, onName: string, minimum: number) => {
          const ratio = contrast(color, on);
          if (ratio < minimum)
            failures.push(`${mode} ${brand} ${what} ${color} on ${onName} ${on}: ${ratio.toFixed(2)} (< ${minimum})`);
        };
        for (const [tone, palette] of Object.entries(theme.tones)) {
          for (const [name, color] of Object.entries(plain))
            check(`tones.${tone}.foreground`, palette.foreground, color, name, 4.5);
          for (const [tint, color] of tints) {
            const minimum = mode === 'light' || tint === tone ? 4.5 : DARK_CROSS_TONE_FLOOR;
            check(`tones.${tone}.foreground`, palette.foreground, color, `tones.${tint}.background`, minimum);
          }
        }
        for (const [name, color] of Object.entries(plain)) check('colors.danger', theme.colors.danger, color, name, 4.5);
        for (const [tint, color] of tints) check('colors.danger', theme.colors.danger, color, `tones.${tint}.background`, 4.5);
      }
      assert.deepEqual(failures, []);
    });
  }
});
