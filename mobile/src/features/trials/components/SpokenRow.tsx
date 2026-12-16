import type { ComponentProps } from 'react';
import { AppText, Stack } from '../../../shared/ui';
import { spokenRow } from '../data/spoken';

type TextProps = Omit<ComponentProps<typeof AppText>, 'children'>;

/**
 * A name on the left and its figure on the right, read by TalkBack as ONE stop, "name: figure" (#4825). Two plain texts
 * in a row were two stops with nothing joining them.
 */
export function SpokenRow({
  label,
  text,
  spoken = spokenRow(label, text),
  labelProps,
  textProps,
}: {
  label: string;
  text: string;
  /** What is read when the row says more or less than it shows. */
  spoken?: string;
  labelProps?: TextProps;
  textProps?: TextProps;
}) {
  return (
    <Stack direction="row" justify="space-between" align="center" accessible accessibilityLabel={spoken}>
      <AppText {...labelProps}>{label}</AppText>
      <AppText {...textProps}>{text}</AppText>
    </Stack>
  );
}
