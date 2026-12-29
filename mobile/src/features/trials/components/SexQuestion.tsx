import { AppButton, AppText, Card } from '../../../shared/ui';
import { DOTS_GLOSS } from '../data/terms';
import type { useStrengthSex } from '../data/useStrengthSex';
import { ReadFailedCard } from './ReadFailedCard';
import { StartAgain } from './StartAgain';

/**
 * Asked when the account does not say which published standards apply: a failed read of the profile or of the
 * saved answer says so and never picks one.
 */
export function SexQuestion({
  phone,
  profile,
}: {
  phone: ReturnType<typeof useStrengthSex>;
  profile: { data: unknown; error: unknown; loading: boolean; refreshing: boolean; refresh: () => void };
}) {
  if (phone.failed || (!!profile.error && !profile.data)) {
    return (
      <>
        <ReadFailedCard failure={profile.error}
          title="Couldn’t read which table to use"
          message="Your profile or your saved answer could not be read, so no table is picked for you. Try again."
          loading={profile.refreshing}
          onRetry={() => {
            profile.refresh();
            phone.retry();
          }}
        />
        {phone.startAgain ? <StartAgain onConfirm={phone.startAgain} what="your saved answer" /> : null}
      </>
    );
  }
  if (!phone.loaded || profile.loading) return null;
  return (
    <Card>
      <AppText variant="heading">Which table should compare you?</AppText>
      <AppText tone="muted">
        {DOTS_GLOSS} Your account does not record this, and the published standards and DOTS constants differ for men and women. Your answer stays on this phone.
      </AppText>
      <AppButton title="Men’s standards" variant="surface" onPress={() => phone.answer('male')} />
      <AppButton title="Women’s standards" variant="surface" onPress={() => phone.answer('female')} />
    </Card>
  );
}
