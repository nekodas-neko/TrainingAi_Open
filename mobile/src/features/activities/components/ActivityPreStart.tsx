import { View } from 'react-native';
import { AppButton, AppText, Icon, Stack, TextField } from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { activityIcon, type ActivityType } from '../data/models';

/**
 * The screen before an activity starts: its icon and name, a title field, the GPS note for a
 * distance-based type, and Start. TextField fills the height its parent gives it (`flex: 1`), so
 * here it is told not to: in a column that is as tall as its content, the field would shrink to
 * nothing and paint over the note and the Start button (#4273).
 */
export function ActivityPreStart({
  type,
  title,
  busy,
  onTitle,
  onStart,
}: {
  type: ActivityType;
  title: string;
  busy: boolean;
  onTitle: (title: string) => void;
  onStart: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Stack
      align="center"
      justify="center"
      gap="xl"
      style={{ flex: 1, paddingHorizontal: theme.spacing.xl }}
    >
      <Icon name={activityIcon(type.icon)} size={theme.sizes.icon * 2} tone="brand" />
      <AppText variant="eyebrow" tone="muted">
        {type.label}
      </AppText>
      <View style={{ width: '100%' }}>
        <TextField
          label="Title"
          value={title}
          maxLength={120}
          containerStyle={{ flex: 0 }}
          onChangeText={onTitle}
        />
      </View>
      {type.isDistanceBased && (
        <AppText variant="caption" tone="muted" style={{ textAlign: 'center' }}>
          Your route, distance and pace will be tracked using GPS while the app is open.
        </AppText>
      )}
      <AppButton title="Start" busy={busy} style={{ width: '100%' }} onPress={onStart} />
    </Stack>
  );
}
