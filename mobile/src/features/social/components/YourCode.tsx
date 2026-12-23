import { useState } from 'react';
import { AppButton, AppText, ConfirmationCard, Notice, Sheet } from '../../../shared/ui';
import { useWorkoutResource } from '../../workouts/data/WorkoutDataProvider';
import { profileSpec } from '../../health/data/models';
import { makeNewFriendCode, newCodeQuestion } from '../data/new-friend-code';
import { FriendCode } from './FriendCode';

/** Your code in Manage Friends: copy it, share it, or replace it after being asked. */
export function YourCode() {
  const profile = useWorkoutResource(profileSpec);
  const held = profile.data?.user?.friendCode;
  const code = typeof held === 'string' ? held : null;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function make() {
    if (!profile.resources || busy) return;
    setAsking(false);
    setProblem(null);
    setBusy(true);
    setProblem(await makeNewFriendCode(profile.resources));
    setBusy(false);
  }
  return (
    <>
      <AppText variant="eyebrow" tone="muted">
        Your code
      </AppText>
      <FriendCode code={code} spread />
      <AppButton title="Make a new code" variant="surface" disabled={!code || busy} busy={busy} onPress={() => setAsking(true)} />
      {problem && <Notice title="Your code" message={problem} />}
      <Sheet visible={asking} title="Your code" onClose={() => setAsking(false)}>
        {code && (
          <ConfirmationCard
            title="Make a new code?"
            message={newCodeQuestion(code)}
            confirmLabel="Make a new code"
            cancelLabel="Keep this one"
            onConfirm={() => void make()}
            onCancel={() => setAsking(false)}
          />
        )}
      </Sheet>
    </>
  );
}
