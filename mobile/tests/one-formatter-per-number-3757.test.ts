import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { stripComments } = createRequire(import.meta.url)('../../scripts/lib/strip-comments.js') as {
  stripComments: (source: string) => string;
};

// #3757: each kind of number has one formatter in `packages/shared/src/format/number.ts` (counts,
// XP, volume, water, lifetime distance), `time-ago.ts` ("5 minutes ago") and `date-utils.ts` (the
// long date). A hand-written copy of one in `mobile/src` fails here. Allowlisted files say why.
const PATTERNS: Record<string, RegExp> = {
  'thousands separators by hand (use formatCount)': /\.toLocaleString\(|Intl\.NumberFormat/,
  'a litre or tonne figure built by hand (use formatWaterMl / formatLifetimeVolume)':
    /toFixed\(1\)\}\s?(?:L|t|T|kt|kT)\b/,
  'a millilitre figure written without its space (use formatWaterMl)': /\}ml\b/,
  'a long date built by hand (use formatDateDisplay(day, "long"))': /weekday:\s*'long'/,
  'a private "N min ago" (use timeAgo)': /\bmin ago|\bh ago/,
  // #4559: energy and night temperature each have one formatter. Only `mobile/src/features` is held
  // to these two (see FEATURES_ONLY), so a platform adapter that reads a raw sample stays out.
  'a temperature written by hand (use formatTemperatureDeviation / formatTemperatureC)': /[}\d]\s?°\s?C\b|'°C'/,
  'a kcal figure written by hand (use formatKcal)': /[}\)]\s?kcal\b|\+\s*' ?kcal/,
  // #4562: a millisecond figure with the unit glued on (`64ms`), or spaced but built by hand.
  'a millisecond figure built by hand (use formatMs)': /[}\d)]ms\b(?!\w)(?=[`'"\s<])|\.toFixed\(\d\)\}\s?ms\b|\)\}\s?ms\b/,
};

const FEATURES_ONLY = new Set([
  'a temperature written by hand (use formatTemperatureDeviation / formatTemperatureC)',
]);

const ALLOWED: Record<string, { pattern: string; why: string }> = {
  'src/integrations/apple-health/readHealth.ios.ts': {
    pattern: 'thousands separators by hand (use formatCount)',
    why: 'A raw sample interval as a Date string in a diagnostic row; not a number.',
  },
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__check_fixture__') return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const root = join(import.meta.dirname, '..');
const rel = (file: string) => relative(root, file).split('\\').join('/');
const code = new Map(
  sourceFiles(join(root, 'src')).map((file) => [rel(file), stripComments(readFileSync(file, 'utf8'))]),
);

function offenders(name: string) {
  return [...code]
    .filter(([file]) => !FEATURES_ONLY.has(name) || file.startsWith('src/features/'))
    .filter(([file, text]) => PATTERNS[name].test(text) && ALLOWED[file]?.pattern !== name)
    .map(([file]) => file);
}

for (const name of Object.keys(PATTERNS)) {
  test(`no hand-written copy in Preview: ${name}`, () => {
    assert.deepEqual(offenders(name), []);
  });
}

test('the allowlist holds only files that still match its pattern', () => {
  const stale = Object.entries(ALLOWED).filter(([file, { pattern }]) => !PATTERNS[pattern].test(code.get(file) ?? ''));
  assert.deepEqual(stale, []);
});

test('the guard catches the known ad-hoc patterns', () => {
  assert.match('x.toLocaleString()', PATTERNS['thousands separators by hand (use formatCount)']);
  assert.match('`${(ml / 1000).toFixed(1)}L`', PATTERNS['a litre or tonne figure built by hand (use formatWaterMl / formatLifetimeVolume)']);
  assert.match('`${ml}ml`', PATTERNS['a millilitre figure written without its space (use formatWaterMl)']);
  assert.match("{ weekday: 'long' }", PATTERNS['a long date built by hand (use formatDateDisplay(day, "long"))']);
  assert.match("'3 h ago'", PATTERNS['a private "N min ago" (use timeAgo)']);
});

test('the kcal and temperature guards catch a hand-written line and pass the formatter', () => {
  const kcal = PATTERNS['a kcal figure written by hand (use formatKcal)'];
  assert.match('`${Math.round(x)} kcal`', kcal);
  assert.match("Math.round(x) + ' kcal'", kcal);
  assert.match('{formatCount(x)} kcal', kcal);
  assert.doesNotMatch('formatKcal(x)', kcal);
  const temp = PATTERNS['a temperature written by hand (use formatTemperatureDeviation / formatTemperatureC)'];
  assert.match('`${dev.toFixed(1)}°C`', temp);
  assert.match("metricValue(x, '°C', 1)", temp);
  assert.doesNotMatch('formatTemperatureDeviation(dev)', temp);
  assert.doesNotMatch('caption="Deviation · °C"', temp);
  assert.doesNotMatch("unit={metric === 'calories' ? 'kcal' : 'g'}", kcal);
});

// #4562: a unit passed separately from a value that was formatted by hand (`value: String(x)` with
// `unit: 'bpm'`). `metricValue(x, 'kcal', 0)` and `formatCount(x)` are the formatters, so they pass.
const UNIT_RE = /\bunit\s*[:=]\s*\{?\s*['"](kcal|°C|bpm|ms|kg)['"]/;
const HAND_VALUE_RE = /\bvalue\s*[:=]\s*\{?\s*(?:String\(|Math\.round\(|`|[^,}\n]*\.toFixed\()/;
const HAND_VALUE_LINE_RE = new RegExp(`${HAND_VALUE_RE.source}`);

function separateUnitHits(text: string): string[] {
  const lines = text.split('\n');
  return lines.flatMap((line, i) => {
    if (!UNIT_RE.test(line)) return [];
    // The value sits on the same line, or on the lines of the same object or JSX element around it.
    const near = [lines[i - 1], line, lines[i + 1]].filter((l): l is string => l !== undefined);
    const own = line.replace(/^[\s\S]*?(?=\bvalue\b)/, '');
    return HAND_VALUE_LINE_RE.test(own) || near.some((l) => l !== line && HAND_VALUE_LINE_RE.test(l) && !UNIT_RE.test(l))
      ? [line.trim()]
      : [];
  });
}

test('no unit passed separately from a hand-formatted value in Preview', () => {
  const hits = [...code].flatMap(([file, text]) => separateUnitHits(text).map((line) => `${file}: ${line}`));
  assert.deepEqual(hits, []);
});

test('the separate-unit guard catches three bad lines and passes the formatters', () => {
  assert.equal(separateUnitHits("{ label: 'Average', value: String(avg), unit: 'bpm' }").length, 1);
  assert.equal(separateUnitHits("{ label: 'Calories', value: Math.round(kcal), unit: 'kcal' }").length, 1);
  assert.equal(separateUnitHits('<MetricTile value={x.toFixed(1)}\n unit="ms" />').length, 1);
  assert.equal(separateUnitHits("{ label: 'Calories', value: formatCount(kcal), unit: 'kcal' }").length, 0);
  assert.equal(separateUnitHits("{ value: metricValue(x, 'kcal', 0), unit: 'kcal' }").length, 0);
  assert.equal(separateUnitHits("{ value: metricValue(x, '', 0), unit: 'bpm' }").length, 0);
});

test('the millisecond guard catches a glued or hand-built figure and passes formatMs', () => {
  const ms = PATTERNS['a millisecond figure built by hand (use formatMs)'];
  assert.match('`${h.ms}ms`', ms);
  assert.match('`${v.toFixed(1)} ms`', ms);
  assert.match('`${Math.round(v)} ms`', ms);
  assert.doesNotMatch('formatMs(v)', ms);
  assert.doesNotMatch('const durationMs = 5', ms);
});

test('the Health Connect active energy goes through formatKcal (#4562)', () => {
  const src = code.get('src/integrations/device-health/readHealth.android.ts') ?? '';
  assert.match(src, /formatKcal\(today\.activeCalories\)/);
  assert.doesNotMatch(src, /activeCalories\} kcal/);
});
