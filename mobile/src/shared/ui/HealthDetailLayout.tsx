import type { PropsWithChildren, ReactNode } from 'react';
import { ScrollView, RefreshControl, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { HealthHero, type HealthHeroKind } from './HealthHero';
import { PageGradient } from './PageGradient';
import { useAndroidBack } from './useAndroidBack';
export function HealthDetailLayout({
  title,
  kind,
  onBack,
  hero,
  actions,
  refreshing = false,
  onRefresh,
  children,
}: PropsWithChildren<{
  title: string;
  kind: HealthHeroKind;
  onBack: () => void;
  hero: ReactNode;
  actions?: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}>) {
  const { theme } = useTheme();
  useAndroidBack(onBack);
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.brand}
          />
        ) : undefined
      }
    >
      <View style={{ flexGrow: 1 }}>
        <PageGradient css={theme.healthPageGradients[kind][theme.mode]} />
        <HealthHero kind={kind} title={title} onBack={onBack} actions={actions}>
          {hero}
        </HealthHero>
        <View style={{ padding: theme.spacing.lg, gap: theme.spacing.xl }}>{children}</View>
      </View>
    </ScrollView>
  );
}
