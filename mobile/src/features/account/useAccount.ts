import { useEffect, useMemo, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { AccountSession } from './session';
import type { AccountState } from './session';
import {
  authPlatform,
  nativeAuthAvailable,
  nativeAppleAuthAvailable,
} from '../../integrations/auth/platform';
import { reportError } from '../../core/reporting/index';

export function useAccount() {
  const [setup] = useState(() => {
    const origin = process.env.EXPO_PUBLIC_API_URL;
    if (!origin) {
      return {
        controller: null,
        reason: 'Account sign-in is waiting for the backend connection.',
      };
    }
    // The web build signs in only as the browser preview's development export (#3761).
    if (Platform.OS !== 'ios' && Platform.OS !== 'android' && !nativeAuthAvailable()) {
      return { controller: null, reason: 'Account sign-in is available in the native app.' };
    }
    if (!nativeAuthAvailable()) {
      reportError(new Error('Native sign-in module is missing from this install'));
      return {
        controller: null,
        reason: 'Sign-in is not available on this install. Update TrainingAi to the latest version.',
      };
    }
    try {
      return { controller: new AccountSession(origin, authPlatform), reason: null };
    } catch {
      return { controller: null, reason: 'The backend address must be a valid HTTPS origin.' };
    }
  });
  const controller = setup.controller;
  const [state, setState] = useState<AccountState>(
    controller?.state ?? {
      status: 'signedOut',
      profile: null,
      hasSession: false,
      expiresAt: null,
      message: null,
      attemptStale: false,
    },
  );
  useEffect(() => {
    if (!controller) {
      return;
    }
    let active = true;
    const unsubscribe = controller.subscribe((value) => {
      if (active) {
        setState(value);
      }
    });
    const ready = Linking.getInitialURL()
      .catch(() => null)
      .then((url) => controller.initialize(url));
    const linking = Linking.addEventListener('url', (event) => {
      if (event.url.startsWith(controller.callback.split(':')[0] + ':')) {
        void ready.then(() => {
          if (active) {
            return controller.complete(event.url);
          }
        });
      }
    });
    const appState = AppState.addEventListener('change', (value) => {
      if (
        value === 'active' &&
        controller.state.hasSession &&
        controller.state.status === 'signedIn'
      ) {
        void controller.refresh();
      } else if (value === 'active') {
        controller.returnedToForeground();
      }
    });
    return () => {
      active = false;
      unsubscribe();
      linking.remove();
      appState.remove();
    };
  }, [controller]);
  useEffect(() => {
    if (!controller || !state.expiresAt) {
      return;
    }
    const timeout = setTimeout(
      () => {
        void controller.refresh();
      },
      Math.max(0, state.expiresAt * 1000 - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [controller, state.expiresAt]);
  const dataReader = controller?.dataReader ?? null;
  // One object per change, so account readers re-render only when the account does (#4708).
  return useMemo(
    () => ({
      state,
      dataReader,
      reason: setup.reason,
      appleAvailable: nativeAppleAuthAvailable(),
      diagnostics: () =>
        controller ? { ...controller.diagnostics, displayedStatus: state.status } : null,
      signInWithApple: () => controller?.signInWithApple(),
      signIn: () => controller?.signIn(),
      cancel: () => controller?.cancel(),
      retry: () => controller?.refresh(),
      signOut: () => controller?.signOut(),
      answerAccountSwitch: (proceed: boolean) => controller?.answerAccountSwitch(proceed),
    }),
    [state, dataReader, controller, setup.reason],
  );
}
