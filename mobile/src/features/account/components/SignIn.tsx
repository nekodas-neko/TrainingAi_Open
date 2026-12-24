// The sign-in controls, in one place for the Account screen and the signed-out card (#4363).
import { useState, type ReactNode } from 'react';
import { AppButton, AppleSignInButton, AppText, Card, LoadingIndicator } from '../../../shared/ui';
import { useAccountContext } from '../AccountProvider';
import { RAN_OUT_MESSAGE } from '../session';

type Account = ReturnType<typeof useAccountContext>;

export function accountStatusLabel(state: Account['state']) {
  return {
    loading: 'Loading account…',
    signedOut: 'Not signed in',
    signingIn: 'Signing in…',
    checking: 'Checking account…',
    signedIn: state.profile ? 'Signed in' : 'Session saved. Account verification needed.',
    storageError: 'Sign-in storage needs attention',
  }[state.status];
}

export function AccountProgress({ account }: { account: Account }) {
  return ['loading', 'signingIn', 'checking'].includes(account.state.status) ? (
    <LoadingIndicator accessibilityLabel="Checking account sign-in" />
  ) : null;
}

export function AccountMessage({ account }: { account: Account }) {
  return account.state.message ? (
    <AppText accessibilityRole="alert" tone="muted">
      {account.state.message}
    </AppText>
  ) : null;
}

export function SignInButtons({ account, appleFirst = false }: { account: Account; appleFirst?: boolean }) {
  const { status, attemptStale } = account.state;
  if (!(status === 'signedOut' || (status === 'signingIn' && attemptStale))) {
    return null;
  }
  const apple =
    status === 'signedOut' && account.appleAvailable ? (
      <AppleSignInButton
        onPress={() => {
          void account.signInWithApple();
        }}
      />
    ) : null;
  return (
    <>
      {appleFirst && apple}
      <AppButton
        title="Sign in with Google or email"
        onPress={() => {
          void account.signIn();
        }}
      />
      {!appleFirst && apple}
    </>
  );
}

export function CancelSignIn({ account }: { account: Account }) {
  return account.state.status === 'signingIn' ? (
    <AppButton
      title="Cancel sign-in"
      variant="ghost"
      onPress={() => {
        void account.cancel();
      }}
    />
  ) : null;
}

export function RetryClearingSignIn({ account }: { account: Account }) {
  return account.state.status === 'storageError' ? (
    <AppButton
      title="Retry clearing sign-in"
      onPress={() => {
        void account.signOut();
      }}
    />
  ) : null;
}

/**
 * What a tab shows while nobody is signed in: the sign-in buttons themselves. Every other state with
 * no data (still loading, a saved session not yet checked, a refused account) keeps the screen's own
 * card, passed as `otherwise`. A check of a sign-in that started on this card leaves it up.
 */
export function SignInCard({ otherwise }: { otherwise: ReactNode }) {
  const account = useAccountContext();
  const { status, profile, hasSession } = account.state;
  const unchecked = status === 'checking' && !profile;
  const noSignIn =
    status === 'signedOut' || status === 'signingIn' || status === 'storageError' || (unchecked && !hasSession);
  // The token is saved before the profile is read, so a fresh sign-in keeps the card it started on.
  // A saved sign-in being checked again (a launch or resume) never had it.
  const [showing, setShowing] = useState(noSignIn);
  const signedOut = noSignIn || (showing && unchecked);
  if (showing !== signedOut) setShowing(signedOut);
  if (!signedOut) {
    return <>{otherwise}</>;
  }
  return (
    <Card>
      <AppText variant="heading">Sign in to TrainingAi</AppText>
      <AppText tone="muted">
        {account.state.ranOut
          ? RAN_OUT_MESSAGE
          : 'Your training, health and nutrition in one place. Signing in opens your browser for a moment.'}
      </AppText>
      {account.reason ? (
        <AppText tone="muted">{account.reason}</AppText>
      ) : (
        <>
          {status !== 'signedOut' && <AppText variant="label">{accountStatusLabel(account.state)}</AppText>}
          <AccountProgress account={account} />
          <AccountMessage account={account} />
          <SignInButtons account={account} />
          <CancelSignIn account={account} />
          <RetryClearingSignIn account={account} />
          {status === 'signedOut' && !account.state.ranOut && (
            <AppText variant="caption" tone="muted">
              New here? Your account is checked by the owner before it opens.
            </AppText>
          )}
        </>
      )}
    </Card>
  );
}
