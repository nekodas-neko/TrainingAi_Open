import { ReorderScrollView } from './ReorderScrollView';
import { useRef, type PropsWithChildren } from 'react';
import { RefreshControl, type ScrollView } from 'react-native';
import { useScrollToTop } from './ScrollToTop';
import { useTheme } from '../theme/ThemeProvider';

export function TabPanel({
  children,
  refreshing = false,
  onRefresh,
  trackScroll = false,
}: PropsWithChildren<{
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Follow the scroll offset every frame; on while a rearrange is open. */
  trackScroll?: boolean;
}>) {
  const { theme } = useTheme();
  const view = useRef<ScrollView>(null);
  useScrollToTop(view);
  return (
    <ReorderScrollView
      scrollRef={view}
      trackScroll={trackScroll}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.brandText}
          />
        ) : undefined
      }
      contentContainerStyle={{
        paddingVertical: theme.spacing.md,
        paddingBottom: theme.spacing.xl,
        gap: theme.spacing.lg,
      }}
    >
      {children}
    </ReorderScrollView>
  );
}
