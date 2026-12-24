import {
  EFFORT_VS_PLAN_VALUES,
  type EffortVsPlan,
} from '@trainingai/shared/workout/effort-vs-plan';
import { AppText, ChoiceScale, Stack } from '../../../shared/ui';
import { EFFORT_ANSWER_LABELS } from '../logging/effort';

// What a screen reader adds after the label.
const descriptions = { [-1]: 'lighter than planned', 0: 'as planned', 1: 'heavier than planned' };
const options = EFFORT_VS_PLAN_VALUES.map((value) => ({
  value,
  label: EFFORT_ANSWER_LABELS[value],
  description: descriptions[value],
}));

/**
 * #3745, #4155: asked after every set, on the rest screen, and on the rest card after the last one.
 * It starts on As expected; a tap on any answer, the starting one included, records it as the
 * lifter's own.
 */
export function EffortQuestion({
  name,
  value,
  onAnswer,
  disabled,
}: {
  /** Named where the screen alone does not say what is asked about. */
  name?: string;
  value: EffortVsPlan | null;
  onAnswer: (value: EffortVsPlan) => void;
  disabled: boolean;
}) {
  const question = name ? `How did ${name} feel` : 'How did it feel';
  return (
    <Stack gap="xs">
      <AppText variant="label">{question}?</AppText>
      <ChoiceScale
        label={question}
        options={options}
        value={value ?? 0}
        onChange={(next) => onAnswer(next as EffortVsPlan)}
        disabled={disabled}
      />
    </Stack>
  );
}
