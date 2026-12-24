import { useTheme } from '../../../shared/theme/ThemeProvider';
import { insetFill } from '../../../shared/theme/inset-fill';
import { AppButton, AppText, Stack, TouchSurface } from '../../../shared/ui';
import { SessionGlyph } from '../../workouts/components/SessionGlyph';
import { APPLY_PRIOR_DATA_LABEL, periodizationRow } from '../data/training-view';

/**
 * One AI Periodization row: the tappable session card and, inside it under the status, the optional
 * "use prior data" link, so every row is the full width (#4394). The link is a sibling of the
 * tappable part, not inside it, so a screen reader reaches both.
 */
export function PeriodizationRow({
  session,
  phaseColors,
  busy,
  disabled,
  onOpen,
  onApplyPriorData,
}: {
  session: Parameters<typeof periodizationRow>[0] & { sessionId: string; sessionName: string; icon?: string | null };
  phaseColors: Record<string, string>;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onApplyPriorData: () => void;
}) {
  const { theme } = useTheme();
  const row = periodizationRow(session);
  return (
    <Stack
      gap="none"
      style={{ borderRadius: theme.radii.control, backgroundColor: insetFill(theme, '99') }}
    >
      <TouchSurface
        accessibilityRole="button"
        accessibilityLabel={`${session.sessionName}, ${row.label}`}
        onPress={onOpen}
      >
        <Stack
          direction="row"
          align="center"
          gap="md"
          style={{
            paddingHorizontal: theme.spacing.md,
            paddingTop: theme.spacing.sm,
            // With the link below, its own box supplies the space under the status.
            paddingBottom: row.needsBaseline ? 0 : theme.spacing.sm,
          }}
        >
          <SessionGlyph
            icon={session.icon}
            position={0}
            size={theme.sizes.iconCompact}
            color={theme.colors.muted}
          />
          <Stack gap="none" style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="label" numberOfLines={1}>
              {session.sessionName}
            </AppText>
            <AppText variant="micro" style={{ color: phaseColors[row.phase] }}>
              {row.label}
            </AppText>
          </Stack>
          {row.recency ? (
            <AppText variant="micro" tone="muted">
              {row.recency}
            </AppText>
          ) : null}
        </Stack>
      </TouchSurface>
      {row.needsBaseline && (
        // Directly under the tappable part and never over it, so a tap on the status opens the
        // session; indented to start where the status does.
        <Stack
          direction="row"
          style={{
            paddingLeft: theme.spacing.md * 2 + theme.sizes.iconCompact - theme.spacing.lg,
          }}
        >
          <AppButton
            title={APPLY_PRIOR_DATA_LABEL}
            variant="ghost"
            textVariant="finePrint"
            busy={busy}
            disabled={disabled}
            accessibilityLabel={`Use prior data for ${session.sessionName}`}
            onPress={onApplyPriorData}
          />
        </Stack>
      )}
    </Stack>
  );
}
