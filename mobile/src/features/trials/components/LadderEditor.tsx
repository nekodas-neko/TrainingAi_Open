import { useState } from 'react';
import { AppButton, AppText, Stack, TextField } from '../../../shared/ui';
import { LADDER_RANGE_TEXT, MAX_STEPS, defaultLadder, draftsFrom, ladderFromDrafts, type Step, type StepDraft } from '../data/warmup-ladder';

/** The ladder's rows as boxes. A change is saved the moment every row reads as a whole, valid step. */
export function LadderEditor({ steps, onChange }: { steps: Step[]; onChange: (steps: Step[]) => void }) {
  const [drafts, setDrafts] = useState<StepDraft[]>(() => draftsFrom(steps));
  const apply = (next: StepDraft[]) => {
    setDrafts(next);
    const valid = ladderFromDrafts(next);
    if (valid) onChange(valid);
  };
  return (
    <Stack gap="sm">
      {drafts.map((draft, index) => (
        <Stack key={index} direction="row" gap="sm" align="flex-end">
          <TextField
            style={{ flex: 1 }}
            label={`Step ${index + 1} percent`}
            value={draft.percent}
            keyboardType="number-pad"
            onChangeText={(text) => apply(drafts.map((d, i) => (i === index ? { ...d, percent: text } : d)))}
          />
          <TextField
            style={{ flex: 1 }}
            label={`Step ${index + 1} reps`}
            value={draft.reps}
            keyboardType="number-pad"
            onChangeText={(text) => apply(drafts.map((d, i) => (i === index ? { ...d, reps: text } : d)))}
          />
          {drafts.length > 1 ? (
            <AppButton title="Remove" variant="surface" accessibilityLabel={`Remove step ${index + 1}`} onPress={() => apply(drafts.filter((_, i) => i !== index))} />
          ) : null}
        </Stack>
      ))}
      {ladderFromDrafts(drafts) === null ? <AppText tone="muted">{LADDER_RANGE_TEXT}</AppText> : null}
      <Stack direction="row" gap="sm">
        {drafts.length < MAX_STEPS ? (
          <AppButton title="Add a step" variant="surface" onPress={() => apply([...drafts, { percent: '50', reps: '5' }])} />
        ) : null}
        <AppButton
          title="Reset to default"
          variant="surface"
          onPress={() => {
            const fresh = defaultLadder();
            setDrafts(draftsFrom(fresh));
            onChange(fresh);
          }}
        />
      </Stack>
    </Stack>
  );
}
