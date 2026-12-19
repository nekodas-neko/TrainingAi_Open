// #4921: stand-ins for what platform.native.ts imports, so wipeOtherAccountData runs without a phone.
export const calls: string[] = [];
export const fetch = null;
export const isRunningInExpoGo = () => false;
export const requireOptionalNativeModule = () => null;
export const Platform = { OS: 'android', constants: {} };
export const MOBILE_CALLBACKS = { android: 'x', 'android-dev': 'x', 'android-preview': 'x', ios: 'x' };
export const resolveDeviceId = async () => 'device';
export const clearMapTiles = async () => void calls.push('clearMapTiles');
export const homeWidgets = { clearSnapshot: () => void calls.push('clearSnapshot') };
export const openLocalStorage = async () => ({
  clearOtherAccounts: async (_origin: string, keep: string) => void calls.push(`clearOtherAccounts:${keep}`),
  holdsOtherAccounts: async () => false,
});
export const RING_ALERT_KEY = 'ring';
export const clearRingAlertFired = () => null;
