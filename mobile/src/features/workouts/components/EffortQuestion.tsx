import type { Ref } from 'react';
import { View } from 'react-native';
import {
  EFFORT_VS_PLAN_VALUES,
  type EffortVsPlan,
} from '@trainingai/shared/workout/effort-vs-plan';
import { restSpacing } from '../logging/rest-layout';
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
  title,
  note,
  buttonsRef,
  value,
  onAnswer,
  disabled,
}: {
  /** Named where the screen alone does not say what is asked about. */
  name?: string;
  /** The rest screen's wording, which names the set; without the question mark. */
  title?: string;
  /** The small line under the buttons. */
  note?: string;
  /** For a caller that must know the three buttons were in view. */
  buttonsRef?: Ref<View>;
  value: EffortVsPlan | null;
  onAnswer: (value: EffortVsPlan) => void;
  disabled: boolean;
}) {
  const question = title ?? (name ? `How did ${name} feel` : 'How did it feel');
  return (
    <Stack gap={restSpacing.cardLineGap}>
      <AppText variant="label">{question}?</AppText>
      <View ref={buttonsRef} collapsable={false}>
        <ChoiceScale
          label={question}
          options={options}
          value={value ?? 0}
          onChange={(next) => onAnswer(next as EffortVsPlan)}
          disabled={disabled}
        />
      </View>
      {note && (
        <AppText variant="caption" tone="muted">
          {note}
        </AppText>
      )}
    </Stack>
  );
}
