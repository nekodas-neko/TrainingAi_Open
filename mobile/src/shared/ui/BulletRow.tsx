import { View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { AppText } from './AppText';

// One line of a list: a fixed-width marker beside the text, so a line that wraps lines up under
// the first word instead of flush under the dot (#4347).
export function BulletRow({ text }: { text: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: theme.spacing.sm }}>
      <AppText variant="caption" tone="muted" style={{ width: theme.spacing.sm }}>
        ·
      </AppText>
      <AppText variant="caption" tone="muted" style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}
