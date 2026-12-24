import { useAndroidBack } from './useAndroidBack';
import type { PropsWithChildren, ReactNode, Ref } from 'react';
import { pageSpacing } from './headerMetrics';
import {
  KeyboardAvoidingView,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Stack } from './Stack';
import { keyboardAvoidingBehavior } from './keyboard-avoid';
import { PageHeader } from './PageHeader';
import { useTheme } from '../theme/ThemeProvider';
import { ReorderScrollView } from './ReorderScrollView';
import { RevealScrollView } from './RevealScrollView';
import { useKeyboardAvoidOffset } from './useKeyboardAvoidOffset';
import { NestedScrollGesture, useNestedScrollBoundary } from './NestedScrollGesture';

export function PageLayout({
  title,
  subtitle,
  detail,
  actions,
  titleAction,
  headerTrailing,
  children,
  hideHeader = false,
  scroll = false,
  footer,
  floatingAction,
  contentStyle,
  onBack,
  onSystemBack,
  backLabel,
  backIcon,
  landing = false,
  reorderable = false,
  fillBottom = false,
  bodyRef,
}: PropsWithChildren<{
  title: string;
  subtitle?: ReactNode;
  detail?: string;
  actions?: ReactNode;
  titleAction?: ReactNode;
  /** Drawn at the right end of the header, after the actions (the workout timer). */
  headerTrailing?: ReactNode;
  hideHeader?: boolean;
  scroll?: boolean;
  footer?: ReactNode;
  floatingAction?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  onBack?: () => void;
  /** Android Back, when it must differ from the header's Back icon (the workout summary, #3879). */
  onSystemBack?: () => void;
  /** Spoken for the Back icon; "Back" unless Back goes somewhere named. */
  backLabel?: string;
  backIcon?: 'back' | 'forward';
  landing?: boolean;
  reorderable?: boolean;
  fillBottom?: boolean;
  /** The area under the header and above the footer, for a caller that measures against it. */
  bodyRef?: Ref<View>;
}>) {
  const { theme } = useTheme();
  const nestedScroll = useNestedScrollBoundary();
  useAndroidBack(onSystemBack ?? onBack);
  const ContentScrollView = reorderable ? ReorderScrollView : RevealScrollView;
  const avoid = useKeyboardAvoidOffset();
  return (
    <KeyboardAvoidingView
      ref={avoid.ref}
      onLayout={avoid.onLayout}
      keyboardVerticalOffset={avoid.keyboardVerticalOffset}
      behavior={keyboardAvoidingBehavior()}
      style={{
        flex: 1,
        minHeight: 0,
        width: '100%',
        maxWidth: theme.sizes.contentWidth,
        alignSelf: 'center',
      }}
    >
      {hideHeader ? null : (
        <PageHeader
          title={title}
          subtitle={subtitle}
          detail={detail}
          actions={actions}
          titleAction={titleAction}
          trailing={headerTrailing}
          onBack={onBack}
          backLabel={backLabel}
          backIcon={backIcon}
          landing={landing}
        />
      )}
      <View
        ref={bodyRef}
        collapsable={false}
        style={{
          flex: 1,
          minHeight: 0,
          paddingTop: theme.spacing[pageSpacing.gap],
          paddingBottom: landing || fillBottom ? 0 : theme.spacing[pageSpacing.gap],
          gap: theme.spacing[pageSpacing.gap],
        }}
      >
        {scroll ? (
          <NestedScrollGesture.Provider value={nestedScroll.control}>
            <ContentScrollView
              {...(reorderable ? { trackScroll: true } : {})}
              scrollEnabled={!nestedScroll.locked}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={[
                {
                  flexGrow: 1,
                  paddingHorizontal: theme.spacing.lg,
                  paddingBottom: fillBottom ? 0 : theme.spacing[pageSpacing.gap],
                  gap: theme.spacing[pageSpacing.gap],
                },
                contentStyle,
              ]}
            >
              {children}
            </ContentScrollView>
          </NestedScrollGesture.Provider>
        ) : (
          children
        )}
      </View>
      {footer && (
        <Stack
          style={{
            padding: theme.spacing[pageSpacing.footer],
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
          }}
        >
          {footer}
        </Stack>
      )}
      {floatingAction && (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            right: theme.spacing.lg,
            bottom: theme.spacing.md,
          }}
        >
          {floatingAction}
        </View>
      )}
    </KeyboardAvoidingView>
  );
}
