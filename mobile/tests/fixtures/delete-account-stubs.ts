// #4192: stand-ins for what DeleteAccountSheet imports, so its failure wording runs without React Native.
export const AppButton = null;
export const AppText = null;
export const Card = null;
export const Sheet = null;
export const StatusIndicator = null;
export const TextField = null;
export const useAccountContext = () => ({});
export const useNativeDataActions = () => ({});
export const deviceHealthName = 'Health Connect';
export const failureNotice = (notice: string, error: unknown) =>
  `${notice} (${(error as { status?: number } | null)?.status ? `HTTP ${(error as { status: number }).status}` : 'unknown error'})`;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
