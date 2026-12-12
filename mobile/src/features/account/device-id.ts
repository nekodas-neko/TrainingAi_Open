/**
 * The random id that names this install to the server's device list. It lives under its own key:
 * the device record (device-record.ts) keeps `fitnessai.device.v1`, and an id written there would
 * overwrite the record, so every sign-in would look like a phone with no record.
 */
export const DEVICE_ID_KEY = 'fitnessai.device-id.v1';
/** The key an earlier build kept the id under, shared with the record. Read once, never written. */
export const LEGACY_DEVICE_ID_KEY = 'fitnessai.device.v1';
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type DeviceIdDeps = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  random(): Promise<string>;
};

/**
 * The stored id, else the old key's value when it is a well-formed id (an install that never got a
 * record), else a new one. Only the new key is ever written; the record is never touched here.
 */
export async function resolveDeviceId(deps: DeviceIdDeps): Promise<string> {
  const current = await deps.get(DEVICE_ID_KEY).catch(() => null);
  if (current && DEVICE_ID_RE.test(current)) return current;
  const legacy = await deps.get(LEGACY_DEVICE_ID_KEY).catch(() => null);
  const id = legacy && DEVICE_ID_RE.test(legacy) ? legacy : await deps.random();
  await deps.set(DEVICE_ID_KEY, id).catch(() => undefined);
  return id;
}
