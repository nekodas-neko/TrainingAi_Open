import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createTheme } from '../src/shared/theme/theme';
import { batteryColor } from '../src/shared/battery-color';
import { bodyCardColors, colorChoices, homeCardColors } from '../src/shared/theme/tokens';
import { accentHeadingColor, accentWash, blendHex, onCardColor } from '../src/shared/theme/accent-heading';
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

// #4399: in dark the 15+ band was the brand green, which read as the 10-14 green; the caption says Blue.
test('the 15+ muscle volume band is the info blue and differs from the 10-14 band in both themes', () => {
  for (const mode of ['light', 'dark'] as const) {
    for (const brand of brands) {
      const theme = createTheme(mode, brand);
      assert.equal(theme.anatomy.high, theme.status.info);
      assert.notEqual(theme.anatomy.high, theme.anatomy.main);
    }
  }
  const dark = createTheme('dark', 'green');
  assert.ok(contrast(dark.anatomy.high, dark.colors.surface) >= 4.5, 'blue vanishes on the dark card');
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
    high: '#60a5fa',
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
    assert.equal(dark.anatomy.high, dark.status.info);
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

// #4354: a card heading drawn in the card's accent was 1.7 to 2.3:1 on its own wash in Light.
// Every accent a card can take: the Body and Home tables, and the swatch list the owner picks from.
const cardAccents = [
  ...Object.values(bodyCardColors),
  ...Object.values(homeCardColors),
  ...colorChoices,
].filter((color) => /^#[\da-f]{6}$/i.test(color));

test('a card heading reaches 4.5:1 on its strongest wash in Light, for every accent and brand', () => {
  let faint = 0;
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const accent of cardAccents) {
      const wash = accentWash(accent, light.colors);
      const heading = accentHeadingColor(accent, light);
      const ratio = contrast(heading, wash);
      assert.ok(ratio >= 4.5, `${brand} ${accent} -> ${heading} on ${wash}: ${ratio.toFixed(2)}:1`);
      if (contrast(accent, wash) < 4.5) faint += 1;
    }
  }
  assert.ok(faint > 0, 'the raw accents are the faint ones');
});

test('a darkened heading keeps its accent when the accent already reads, and its hue otherwise', () => {
  const light = createTheme('light', 'green');
  assert.equal(accentHeadingColor('#000000', light), '#000000');
  const heading = accentHeadingColor('#00d4ff', light);
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(heading.slice(at, at + 2), 16));
  assert.ok(r < g && g <= b + 1 && b > r, `${heading} stays cyan`);
});

test('Dark keeps the accent as the heading', () => {
  const dark = createTheme('dark', 'green');
  for (const accent of [...cardAccents, 'transparent']) {
    assert.equal(accentHeadingColor(accent, dark), accent);
  }
});

test('the Body Weight and Sleep headings reach 4.5:1 without a special case', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const key of ['weight', 'sleep'] as const) {
      const wash = blendHex(bodyCardColors[key], blendHex(light.colors.raised, light.colors.background, 0.88), 0.3);
      const ratio = contrast(accentHeadingColor(bodyCardColors[key], light), wash);
      assert.ok(ratio >= 4.5, `${brand} ${key}: ${ratio.toFixed(2)}:1`);
    }
  }
});

// #4354: the sleep stage colours were the same pale set in both themes, awake at 1.4:1 on white.
test('every sleep stage fill is 3:1 on every light card colour, and each stage is its own colour', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const [stage, color] of Object.entries(light.sleepStages)) {
      for (const background of lightBackgrounds(brand)) {
        const ratio = contrast(color, background);
        assert.ok(ratio >= 3, `${brand} ${stage} ${color} on ${background}: ${ratio.toFixed(2)}:1`);
      }
    }
    assert.equal(new Set(Object.values(light.sleepStages)).size, 4);
  }
});

test('Dark keeps the shared sleep stage colours', async () => {
  const { STAGE_COLOR } = await import('@trainingai/shared/health/hypnogram');
  assert.deepEqual(createTheme('dark', 'green').sleepStages, STAGE_COLOR);
});

// #4354: an off switch, an inactive page dot and a selected tab or day were 1.0 to 1.25:1 tints in Light.
test('the off token is 3:1 on every light surface it is drawn on', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const [name, color] of Object.entries(light.off)) {
      if (!color) continue;
      for (const background of lightBackgrounds(brand)) {
        const bar = name === 'thumb' ? 0 : 3;
        assert.ok(contrast(color, background) >= bar, `${brand} off.${name} on ${background}`);
      }
    }
    assert.ok(contrast(light.off.thumb!, light.off.track) >= 3, `${brand} the thumb shows on the track`);
  }
});

test('Dark keeps what each off control always drew', () => {
  for (const brand of brands) {
    const dark = createTheme('dark', brand);
    assert.deepEqual(dark.off, {
      track: dark.colors.raised,
      dot: dark.colors.border,
      segmentEdge: dark.colors.border,
      pillEdge: 'transparent',
      dayEdge: 'transparent',
      thumb: undefined,
    });
  }
});

// #4354: the muted grey was 3.6 to 4.4:1 on the strongest accent washes in Light.
test('muted text inside an accented card reaches 4.5:1 on every accent wash in Light', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const accent of [...cardAccents, light.status.success]) {
      const wash = accentWash(accent, light.colors);
      const ratio = contrast(light.colors.mutedOnAccent, wash);
      assert.ok(ratio >= 4.5, `${brand} ${accent} wash ${wash}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test('Dark keeps the muted colour inside an accented card', () => {
  const dark = createTheme('dark', 'green');
  assert.equal(dark.colors.mutedOnAccent, dark.colors.muted);
});

// #4354: the Nutrition ring word was 7 px at 40% and the card label notes 12 px at 70%.
test('Light has no fade on small text, and its colours read on every accent wash', () => {
  for (const brand of brands) {
    const light = createTheme('light', brand);
    assert.deepEqual(
      [light.fade.noteOpacity, light.fade.wordOpacity],
      [1, 1],
    );
    for (const accent of cardAccents) {
      const wash = accentWash(accent, light.colors);
      assert.ok(contrast(light.fade.wordColor, wash) >= 4.5, `${brand} ring word on ${accent}`);
    }
  }
});

test('Dark keeps its fades', () => {
  const dark = createTheme('dark', 'green');
  assert.deepEqual(dark.fade, { noteOpacity: 0.7, wordOpacity: 0.4, wordColor: dark.colors.text });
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

// #4349 choice 7: in Light, Blue and Cyan were one colour in all but name and Gold read as brown.
test('the Blue, Cyan and Gold accents are the approved ones and read as text on every light surface', () => {
  const approved = { blue: '#1f5fd0', cyan: '#007575', gold: '#8f6b00' } as const;
  for (const [brand, color] of Object.entries(approved) as [Brand, string][]) {
    const theme = createTheme('light', brand);
    assert.equal(theme.colors.brandText, color);
    assert.equal(theme.colors.brand, color);
    for (const background of lightBackgrounds(brand)) {
      const ratio = contrast(color, background);
      assert.ok(ratio >= 4.5, `${brand} ${color} on ${background}: ${ratio.toFixed(2)}:1`);
    }
    assert.ok(contrast(theme.colors.onBrand, color) >= 4.5, `${brand} text on the fill`);
  }
});

test('choice 7 leaves Dark alone', () => {
  assert.deepEqual(
    (['blue', 'cyan', 'gold'] as const).map((brand) => createTheme('dark', brand).colors.brandText),
    ['#00e4ff', '#5bedff', '#f2b200'],
  );
});

// #5130: coloured words on a tinted card were 3.1 to 4.7:1 on its strongest corner in Light.
/** Every colour a word or icon takes: the accents a card can have, and the theme's coloured tokens. */
function wordColors(theme: ReturnType<typeof createTheme>) {
  return [
    ...cardAccents,
    theme.colors.brand,
    theme.colors.brandText,
    theme.colors.danger,
    ...Object.values(theme.status),
    ...Object.values(theme.anatomy).filter((color) => /^#[\da-f]{6}$/i.test(color)),
    ...Object.values(theme.tones).map((tone) => tone.foreground),
    ...Object.values(theme.scores),
    ...Object.values(theme.progress.goals),
    theme.progress.strength,
  ];
}

test('a coloured word on a tinted card reaches 4.5:1 on its strongest wash in Light', () => {
  let faint = 0;
  for (const brand of brands) {
    const light = createTheme('light', brand);
    for (const card of [...cardAccents, light.status.success, light.progress.strength]) {
      const wash = accentWash(card, light.colors);
      for (const word of wordColors(light)) {
        // The muted grey has its own token on a tinted card, held by the muted test above.
        if (word === light.colors.muted) continue;
        const shade = onCardColor(word, card, light);
        const ratio = contrast(shade, wash);
        assert.ok(ratio >= 4.5, `${brand} ${word} -> ${shade} on ${card} ${wash}: ${ratio.toFixed(2)}:1`);
        if (contrast(word, wash) < 4.5) faint += 1;
        else assert.equal(shade, word, 'a colour that already reads is left alone');
      }
    }
  }
  assert.ok(faint > 0, 'the raw colours are the faint ones');
});

test("a word in its card's own accent takes the heading's shade", () => {
  const light = createTheme('light', 'gold');
  for (const accent of cardAccents) {
    assert.equal(onCardColor(accent, accent, light), accentHeadingColor(accent, light));
  }
});

test('words off a washed card, and neutral words on one, keep their colour', () => {
  const light = createTheme('light', 'gold');
  const card = light.homeCards.recommendedToday;
  for (const off of [false, true]) assert.equal(onCardColor(light.status.warning, off, light), light.status.warning);
  const { text, mutedOnAccent, onBrand, onPrimary, onScene, disabled, background } = light.colors;
  for (const neutral of [text, mutedOnAccent, onBrand, onPrimary, onScene, disabled, background]) {
    assert.equal(onCardColor(neutral, card, light), neutral);
  }
});

test('Dark keeps every word colour on a tinted card', () => {
  for (const brand of brands) {
    const dark = createTheme('dark', brand);
    for (const card of cardAccents) {
      for (const word of wordColors(dark)) assert.equal(onCardColor(word, card, dark), word);
    }
  }
});
