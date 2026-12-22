import { AppButton, Notice } from '../../../shared/ui';
import { useJournalSelector } from '../logging/WorkoutJournalProvider';
import { selectController, selectMessage, selectSaveStatus } from '../logging/journal-selectors';

export function WorkoutSaveNotice() {
  const message = useJournalSelector(selectMessage);
  const saveStatus = useJournalSelector(selectSaveStatus);
  const controller = useJournalSelector(selectController);
  return (
    <>
      {message && (
        <Notice
          title={saveStatus === 'error' ? 'Save needs attention' : 'Workout'}
          message={message}
          error={saveStatus === 'error'}
        />
      )}
      {saveStatus === 'error' && (
        <AppButton
          title="Retry saving"
          variant="secondary"
          onPress={() => {
            void controller?.retrySave();
          }}
        />
      )}
    </>
  );
}
