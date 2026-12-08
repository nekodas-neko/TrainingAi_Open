import { useState } from 'react';
import { StateCard } from '../../../shared/ui';
import { recordsUnavailableCard } from '../data/nutrition-status';

/** The card for saved nutrition records that would not open. Retry shows it is working while the
 *  records reopen; records of another account get a sentence and no Retry (#4362). */
export function NutritionRecordsCard({
  error,
  reopen,
}: {
  error: string;
  reopen: () => Promise<unknown> | undefined;
}) {
  const [reopening, setReopening] = useState(false);
  return (
    <StateCard
      error
      title="Nutrition records unavailable"
      {...recordsUnavailableCard(error, reopening)}
      onAction={() => {
        setReopening(true);
        void Promise.resolve(reopen()).finally(() => setReopening(false));
      }}
    />
  );
}
