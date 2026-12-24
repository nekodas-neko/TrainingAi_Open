import { plural } from '@trainingai/shared/format/plural';
import { ConfirmationCard, Sheet } from '../../../shared/ui';
import { useAccountContext } from '../AccountProvider';

/**
 * #4721. Asked while a sign-in waits: another account's unsent changes, or what only this phone holds
 * for it (#4971), would be removed. Closing the
 * sheet any way is "Go back". Mounted at the app's root, since sign-in starts from several screens.
 */
export function AccountSwitchSheet() {
  const account = useAccountContext();
  const unsent = account.state.unsentSwitch;
  if (!unsent) return null;
  const { count, phoneOnly } = unsent;
  const goBack = () => account.answerAccountSwitch(false);
  return (
    <Sheet visible title="Unsent changes" onClose={goBack}>
      <ConfirmationCard
        message={[
          count > 0
            ? `${plural(count, 'change', 'changes')} from your other account ${
                count === 1 ? "hasn't" : "haven't"
              } been sent yet. Signing in here removes ${count === 1 ? 'it' : 'them'} from this phone.`
            : null,
          ...phoneOnly,
        ]
          .filter(Boolean)
          .join('\n')}
        confirmLabel="Sign in anyway"
        cancelLabel="Go back"
        danger
        onConfirm={() => account.answerAccountSwitch(true)}
        onCancel={goBack}
      />
    </Sheet>
  );
}
