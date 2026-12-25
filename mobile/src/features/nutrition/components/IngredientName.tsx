import type { ComponentProps } from 'react';
import { AppText, Badge, Stack } from '../../../shared/ui';

/** An ingredient's line, with "estimate" beside it when its numbers are the model's guess (#3999).
 *  A screen reader says the two together. */
export function IngredientName({
  text,
  estimated,
  variant,
  tone,
}: {
  text: string;
  estimated?: boolean;
  variant: ComponentProps<typeof AppText>['variant'];
  tone?: ComponentProps<typeof AppText>['tone'];
}) {
  const name = (
    <AppText variant={variant} tone={tone} style={estimated ? { flexShrink: 1 } : undefined}>
      {text}
    </AppText>
  );
  if (!estimated) return name;
  return (
    <Stack direction="row" gap="xs" align="center" accessible accessibilityLabel={`${text}, estimate`}>
      {name}
      <Badge label="estimate" />
    </Stack>
  );
}
