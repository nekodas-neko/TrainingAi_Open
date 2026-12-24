import { View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { LoadingIndicator } from './LoadingIndicator';
import { BEING_READ_AGAIN, useRereadingAnnouncement } from './rereading';

/**
 * A small spinner beside a figure that is being read again. Its place is held while there is none,
 * so nothing moves when it appears.
 */
export function RereadingSpinner({ episode }: { episode: number | null | undefined }) {
  const { theme } = useTheme();
  useRereadingAnnouncement(episode);
  const size = theme.spacing.lg;
  return (
    <View style={{ width: size, height: size, alignSelf: 'center', marginLeft: 'auto' }}>
      {episode != null && <LoadingIndicator size={size} accessibilityLabel={BEING_READ_AGAIN} />}
    </View>
  );
}
