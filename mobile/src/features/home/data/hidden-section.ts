import { reportWrite } from '../../../shared/attempt-write';

// Home's "Show <section>": put the section back, or say it could not be saved.
export function showHiddenSection(
  store: { savePreferences(patch: { homeHiddenSections: string[] }): Promise<unknown> | unknown } | null | undefined,
  hidden: readonly string[],
  id: string,
  show: (notice: string | null) => void,
): Promise<void> {
  return reportWrite(
    () => store?.savePreferences({ homeHiddenSections: hidden.filter((key) => key !== id) }),
    'Could not show this section on this phone.',
    show,
  );
}
