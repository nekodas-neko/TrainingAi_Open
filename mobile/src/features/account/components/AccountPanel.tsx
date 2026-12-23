import { deviceHealthName } from '../../../integrations/device-health/platform';
import {
  AppText,
  AppButton,
  Card,
  LoadingIndicator,
  AppleSignInButton,
} from '../../../shared/ui';
import { useState } from 'react';
import { useAccountContext } from '../AccountProvider';
import { canRetryAccountCheck } from '../session';
import { SignOutSheet } from '../../settings/components/SignOutSheet';
import { ChangePasswordSheet } from './ChangePasswordSheet';

/** What stands where "Change password" would, for an account that has no password (#4573). */
function noPasswordLine(providers: readonly ('apple' | 'google')[]) {
  const provider = providers.includes('google') ? 'Google' : providers.includes('apple') ? 'Apple' : null;
  const where = 'A password can be set on the website.';
  return provider ? `You sign in with ${provider}. ${where}` : where;
}

export function AccountPanel() {
  const account = useAccountContext();
  const [signingOut, setSigningOut] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const accountStatus = {
    loading: 'Loading account…',
    signedOut: 'Not signed in',
    signingIn: 'Signing in…',
    checking: 'Checking account…',
    signedIn: account.state.profile
      ? 'Signed in'
      : 'Session saved. Account verification needed.',
    storageError: 'Sign-in storage needs attention',
  }[account.state.status];
  return (
    <Card>
      <AppText variant="heading">TrainingAi account</AppText>
      {account.reason ? (
        <AppText tone="muted">{account.reason}</AppText>
      ) : (
        <>
          <AppText variant="label">{accountStatus}</AppText>
          {['loading', 'signingIn', 'checking'].includes(account.state.status) && (
            <LoadingIndicator accessibilityLabel="Checking account sign-in" />
          )}
          {account.state.profile && (
            <>
              <AppText variant="label">
                {account.state.profile.name ?? account.state.profile.email}
              </AppText>
              <AppText tone="muted">{account.state.profile.email}</AppText>
              {account.state.profile.timezone && (
                <AppText variant="caption" tone="muted">
                  {account.state.profile.timezone}
                </AppText>
              )}
            </>
          )}
          {account.state.message && (
            <AppText accessibilityRole="alert" tone="muted">
              {account.state.message}
            </AppText>
          )}
          {(account.state.status === 'signedOut' ||
            (account.state.status === 'signingIn' && account.state.attemptStale)) && (
            <>
              {account.state.status === 'signedOut' && account.appleAvailable && (
                <AppleSignInButton
                  onPress={() => {
                    void account.signInWithApple();
                  }}
                />
              )}
              <AppButton
                title="Sign in with Google or email"
                onPress={() => {
                  void account.signIn();
                }}
              />
            </>
          )}
          {account.state.status === 'signedIn' &&
            account.state.profile &&
            !account.state.profile.signInProviders.includes('apple') &&
            account.appleAvailable && (
              <>
                <AppText variant="caption" tone="muted">
                  Connect Apple to this account
                </AppText>
                <AppleSignInButton
                  connecting
                  onPress={() => {
                    void account.signInWithApple();
                  }}
                />
              </>
            )}
          {account.state.profile?.signInProviders.includes('apple') && (
            <AppText variant="caption" tone="muted">
              Apple connected
            </AppText>
          )}
          {account.state.status === 'signingIn' && (
            <AppButton
              title="Cancel sign-in"
              variant="ghost"
              onPress={() => {
                void account.cancel();
              }}
            />
          )}
          {account.state.status === 'storageError' && (
            <AppButton
              title="Retry clearing sign-in"
              onPress={() => {
                void account.signOut();
              }}
            />
          )}
          {canRetryAccountCheck(account.state) && (
            <AppButton
              title="Retry account check"
              variant="secondary"
              disabled={account.state.status === 'checking'}
              onPress={() => {
                void account.retry();
              }}
            />
          )}
          {account.state.status === 'signedIn' &&
            account.dataReader?.patch &&
            (account.state.profile?.hasPassword === false ? (
              <AppText tone="muted">{noPasswordLine(account.state.profile.signInProviders)}</AppText>
            ) : (
              <AppButton
                title="Change password"
                variant="secondary"
                onPress={() => setChangingPassword(true)}
              />
            ))}
          {account.state.hasSession && (
            <AppButton title="Sign out" variant="surface" onPress={() => setSigningOut(true)} />
          )}
          <AppText variant="caption" tone="muted">
            Manage health-data syncing separately in More → {deviceHealthName}.
          </AppText>
        </>
      )}
      {signingOut && <SignOutSheet onClose={() => setSigningOut(false)} />}
      {changingPassword && <ChangePasswordSheet onClose={() => setChangingPassword(false)} />}
    </Card>
  );
}
