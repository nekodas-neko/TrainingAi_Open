import {
  healthConnectAvailable,
  grantedHealthConnectTypes,
  readHealthConnectPage,
} from '../health-connect/reader';
import { stepsInWindow } from '../health-connect/steps-window';
import type { HealthConnectRecord } from '@trainingai/shared/validation/health-connect-import';

/**
 * The steps Health Connect holds for a window, or null when it cannot say: not installed, Steps not
 * already granted (this never asks for a permission), or nothing recorded. Any failure is null, so
 * a read problem can only blank a field, never break the screen.
 */
export async function readDeviceStepsBetween(startMs: number, endMs: number): Promise<number | null> {
  try {
    if (!healthConnectAvailable()) return null;
    if (!(await grantedHealthConnectTypes()).includes('Steps')) return null;
    const records: HealthConnectRecord[] = [];
    let token: string | undefined;
    for (let page = 0; page < 5; page++) {
      const result = await readHealthConnectPage(
        'Steps',
        new Date(startMs).toISOString(),
        new Date(endMs).toISOString(),
        token,
      );
      records.push(...result.records);
      token = result.pageToken ?? undefined;
      if (!token) break;
    }
    return stepsInWindow(records, startMs, endMs);
  } catch {
    return null;
  }
}
