import { useEffect, useState, type PropsWithChildren } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { openLocalStorage } from '../../core/storage/open';
import type { LocalStorage } from '../../core/storage/LocalStorage';
import { StorageUpgradeRequired } from '../../core/storage/migrations';
import { StorageProvider } from '../../core/storage/StorageProvider';
import { AppearancePreferences } from '../../features/settings/appearance';
import { AppearanceAccountSync, AppearanceProvider } from '../../features/settings/AppearanceProvider';
import { WeatherProvider } from '../../features/weather/WeatherProvider';
import { WeatherStore } from '../../features/weather/data/WeatherStore';
import { fetchWeather } from '../../features/weather/data/open-meteo';
import { weatherLocation } from '../../integrations/location/weather-location';
import { ThemeProvider, useTheme } from '../../shared/theme/ThemeProvider';
import { AppButton, AppText, LoadingIndicator, Notice, Screen } from '../../shared/ui';
import { reportError } from '../../core/reporting/index';
import { loadUpdatesRow } from '../../features/home/data/updates-row-memory';

type ReadyStorage = {
  storage: LocalStorage;
  preferences: AppearancePreferences;
  weather: WeatherStore;
};

export function StartupScreen({ error, retry }: { error: string | null; retry?: () => void }) {
  const { theme } = useTheme();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <Screen title={error ? 'Saved data unavailable' : 'Opening TrainingAi'}>
        {error ? (
          <>
            <Notice title="Could not open saved data" message={error} error />
            <AppButton title="Retry" onPress={retry} />
          </>
        ) : (
          <>
            <LoadingIndicator accessibilityLabel="Opening saved data" />
            <AppText tone="muted">Opening saved data…</AppText>
          </>
        )}
      </Screen>
    </SafeAreaView>
  );
}

export function LocalStorageProvider({ children }: PropsWithChildren) {
  const [ready, setReady] = useState<ReadyStorage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(null);
    void openLocalStorage()
      .then(async (storage) => {
        const preferences = new AppearancePreferences(storage.device());
        const weather = new WeatherStore(storage.device(), {
          locate: weatherLocation,
          forecast: fetchWeather,
        });
        // Not awaited: it is ahead of the first screen's own reads on the one storage queue.
        void loadUpdatesRow(storage.device());
        await preferences.load();
        // The weather background draws nothing until it has a scene, so the first screen does not wait
        // for it; its store publishes `ready` itself and never rejects.
        void weather.initialize();
        return { storage, preferences, weather };
      })
      .then(
        (value) => {
          if (active) {
            setReady(value);
          }
        },
        (reason: unknown) => {
          if (!active) {
            return;
          }
          // The developer detail goes to the error report; the screen says what the person can do.
          reportError(reason);
          const message =
            reason instanceof StorageUpgradeRequired
              ? reason.message
              : reason instanceof Error &&
                  /Cannot find native module.*ExpoSQLite/.test(reason.message)
                ? 'Your saved data could not be opened on this install. Update TrainingAi to the latest version. Existing data has not been cleared.'
                : 'Your saved data could not be opened. Retry after unlocking your phone. Existing data has not been cleared.';
          setError(message);
        },
      );
    return () => {
      active = false;
    };
  }, [attempt]);
  if (!ready) {
    return (
      <ThemeProvider>
        <StartupScreen error={error} retry={() => setAttempt((value) => value + 1)} />
      </ThemeProvider>
    );
  }
  return (
    <StorageProvider storage={ready.storage}>
      <AppearanceProvider preferences={ready.preferences}>
        <AppearanceAccountSync preferences={ready.preferences} />
        <WeatherProvider store={ready.weather}>{children}</WeatherProvider>
      </AppearanceProvider>
    </StorageProvider>
  );
}
