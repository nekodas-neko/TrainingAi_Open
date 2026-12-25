import { useRef, type ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from '../../../shared/ui/Pressable';
import { guideFor, guideMeaning } from '@trainingai/shared/health/contributor-guide';
import { scoreBand } from '@trainingai/shared/health/score-band';
import { contributorNote } from '@trainingai/shared/health/score-gap-copy';
import { AppText, Card, Icon, Legend, ProgressBar, Stack } from '../../../shared/ui';
import { DisclosureIcon } from '../../../shared/ui/DisclosureIcon';
import { useHealthAnchor } from '../../../shared/ui/HealthDetailLayout';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { contributorFactors, type ContributorFactor } from '../data/contributor-factors';
import { useOpenFactors, type FactorMemory } from '../data/open-factors';
import { weakestFactor } from '../data/week-view';
import { ExplainerCard } from './ExplainerCard';
/**
 * One factor's row and, when open, its explainer directly under it (#4146). A factor with nothing to
 * explain is a plain row.
 */
export function FactorRow({
  factor: f,
  open,
  onToggle,
  accessibilityLabel = `Explain ${f.label}`,
  children,
}: {
  factor: Pick<ContributorFactor, 'key' | 'label'> & Partial<ContributorFactor>;
  open: boolean;
  onToggle: () => boolean;
  accessibilityLabel?: string;
  children: ReactNode;
}) {
  const { theme } = useTheme();
  const jump = useHealthAnchor();
  const node = useRef<View>(null);
  const guide = guideFor(f.key);
  const face = { minHeight: theme.sizes.touchTarget, justifyContent: 'center' as const };
  if (!guide) {
    return <View style={face}>{children}</View>;
  }
  return (
    <View ref={node} collapsable={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          if (onToggle()) {
            jump(node.current);
          }
        }}
        style={face}
      >
        {children}
      </Pressable>
      {open && (
        <View testID={`factor-panel-${f.key}`}>
          <ExplainerCard
            score={f.score ?? null}
            learning={f.learning}
            gauge={f.gauge}
            measures={guide.measures}
            against={guide.against}
            meaning={
              (f.provisional ? contributorNote(f) : null) ??
              guideMeaning(guide, f.key, f.score ?? null)
            }
            extra={f.extra}
            remediate={guide.remediate}
            footer={
              f.weight != null
                ? `Weighted ${Math.round(f.weight * 100)}% of your readiness score.`
                : undefined
            }
          />
        </View>
      )}
    </View>
  );
}

/** The line under a factor list. */
export function FactorTapHint() {
  return (
    <AppText variant="finePrint" tone="muted">
      Tap a factor to see what it means.
    </AppText>
  );
}
export function ContributorCard({
  title,
  contributors,
  weights,
  provisional = [],
  cases,
  extras,
  temperature,
  note,
  memory,
}: {
  /** Whose open factors these are, and for which screen and day. */
  memory?: FactorMemory;
  /** An info line about missing inputs, shown under the intro (composite readiness only). */
  note?: string | null;
  title: string;
  contributors: Record<string, number | null> | null | undefined;
  weights?: Record<string, number>;
  provisional?: string[];
  /** Per-factor `gap` and `scale`, which pick the note a provisional factor shows. */
  cases?: Record<string, { gap?: unknown; scale?: unknown }>;
  extras?: Record<string, string>;
  temperature?: number | null;
}) {
  const { theme, textScale } = useTheme();
  const factors = contributorFactors({ contributors, weights, provisional, cases, extras, temperature });
  // The factors come sorted with the lowest score first; one still learning is never opened.
  const first = factors.find((f) => !f.learning && f.score != null && guideFor(f.key));
  const { isOpen, toggle } = useOpenFactors(memory, first?.key ?? null);
  if (!factors.length) {
    return null;
  }
  const weakest = weights ? null : weakestFactor(factors);
  // A row without a score is learning (waiting fixes it) or has no data today (recording does). An
  // older answer that gives no gap reads as learning, as it always has.
  const emptyWord = (f: ContributorFactor) =>
    f.gap === undefined || f.gap === 'awaiting_baseline' ? 'learning' : 'no data';
  const emptyWords = new Set(weights ? factors.filter((f) => f.learning).map(emptyWord) : []);
  // The word "learning" needs a wider column than a score; every row takes it so the tracks line up.
  const valueWidth = factors.some((f) => f.learning) ? Math.round(52 * textScale) : 32;
  const bandColors: Record<string, string> = {
    High: theme.anatomy.main,
    Moderate: theme.anatomy.secondary,
    Low: theme.anatomy.injured,
  };
  return (
    <Card>
      <Stack direction="row" justify="space-between" align="center">
        <AppText variant="eyebrow" tone="muted" style={{ flexShrink: 1 }}>
          {title}
        </AppText>
        {weakest && (
          <AppText variant="micro" tone="muted">
            Weakest: <AppText variant="micro">{weakest}</AppText>
          </AppText>
        )}
      </Stack>
      {weights && (
        <AppText variant="caption" tone="muted">
          {factors.some((f) => f.score != null && !f.learning)
            ? 'Each factor scored against your own baselines.'
            : 'Computed from your own baselines, weighted by how much each factor moves recovery.'}
        </AppText>
      )}
      {!!note && (
        <Stack direction="row" gap="xs" align="flex-start">
          <Icon name="info" size={14} tone="muted" />
          <AppText variant="finePrint" tone="muted" style={{ flex: 1 }}>
            {note}
          </AppText>
        </Stack>
      )}
      {factors.map((f) => (
        <FactorRow
          key={f.key}
          factor={f}
          open={isOpen(f.key)}
          onToggle={() => toggle(f.key)}
          accessibilityLabel={`Explain ${f.label}${f.learning ? `, ${emptyWord(f)}` : ''}`}
        >
          <Stack direction="row" align="center" gap="sm">
            <Stack direction="row" align="center" gap="xxs" style={{ width: 128 }}>
              <AppText variant="factorLabel" style={{ flexShrink: 1 }}>
                {f.label}
              </AppText>
              {guideFor(f.key) && (
                <DisclosureIcon expanded={isOpen(f.key)} collapsed="right" size={12} />
              )}
            </Stack>
            <View style={{ flex: 1 }}>
              {f.learning ? (
                // No score yet: an empty dashed track, never a short bar that reads as a low one.
                <View
                  testID={`learning-track-${f.key}`}
                  style={{
                    height: 10,
                    borderRadius: theme.radii.pill,
                    borderWidth: 1,
                    borderStyle: 'dashed',
                    borderColor: theme.colors.muted,
                  }}
                />
              ) : (
                <ProgressBar
                  height={10}
                  value={f.score! / 100}
                  color={bandColors[scoreBand(f.score!).label]}
                />
              )}
            </View>
            <AppText
              variant={f.learning ? 'micro' : 'factorValue'}
              tone={f.learning ? 'muted' : undefined}
              style={[
                { width: valueWidth, textAlign: 'right', fontVariant: ['tabular-nums'] },
                f.learning ? null : { color: bandColors[scoreBand(f.score!).label] },
              ]}
            >
              {f.learning ? emptyWord(f) : f.score}
            </AppText>
          </Stack>
        </FactorRow>
      ))}
      <FactorTapHint />
      {!weights && (
        <Legend
          items={[
            { label: 'High 70+', color: bandColors.High },
            { label: 'Moderate 50+', color: bandColors.Moderate },
            { label: 'Low', color: bandColors.Low },
          ]}
        />
      )}
      {emptyWords.size > 0 && (
        <AppText variant="finePrint" tone="muted">
          {emptyWords.size > 1
            ? 'Rows without a number have no score yet. Tap one to see what it needs.'
            : emptyWords.has('learning')
              ? 'Learning rows have no score yet. Tap one to see what it needs.'
              : 'A row with no data has nothing recorded today. Tap it to see what it needs.'}
        </AppText>
      )}
    </Card>
  );
}
