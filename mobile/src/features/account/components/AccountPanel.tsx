import { deviceHealthName } from '../../../integrations/device-health/platform';
import { AppText, AppButton, Card, AppleSignInButton } from '../../../shared/ui';
import { useState } from 'react';
import { useAccountContext } from '../AccountProvider';
import { canRetryAccountCheck, RAN_OUT_MESSAGE } from '../session';
import { SignOutSheet } from '../../settings/components/SignOutSheet';
import { ChangePasswordSheet } from './ChangePasswordSheet';
import {
  AccountMessage,
  AccountProgress,
  CancelSignIn,
  RetryClearingSignIn,
  SignInButtons,
  accountStatusLabel,
} from './SignIn';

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
  return (
    <Card>
      <AppText variant="heading">TrainingAi account</AppText>
      {account.reason ? (
        <AppText tone="muted">{account.reason}</AppText>
      ) : (
        <>
          <AppText variant="label">{accountStatusLabel(account.state)}</AppText>
          <AccountProgress account={account} />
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
          {account.state.ranOut && account.state.status === 'signedOut' && (
            <AppText tone="muted">{RAN_OUT_MESSAGE}</AppText>
          )}
          <AccountMessage account={account} />
          <SignInButtons account={account} appleFirst />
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
          <CancelSignIn account={account} />
          <RetryClearingSignIn account={account} />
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
