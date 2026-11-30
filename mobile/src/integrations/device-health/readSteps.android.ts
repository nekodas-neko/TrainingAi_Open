import { aggregateHealthConnectSteps, healthConnectAvailable, grantedHealthConnectTypes } from '../health-connect/reader';

/**
 * The steps Health Connect holds for a window, or null when it cannot say: not installed, Steps not
 * already granted (this never asks for a permission), nothing recorded, or any read failure. It uses
 * Health Connect's aggregate total, which merges the phone's and a watch's overlapping records, so a
 * step is never counted twice. A wrong total shown as fact is worse than none, so a failure is null.
 */
export async function readDeviceStepsBetween(startMs: number, endMs: number): Promise<number | null> {
  try {
    if (!(endMs > startMs) || !healthConnectAvailable()) return null;
    if (!(await grantedHealthConnectTypes()).includes('Steps')) return null;
    const total = await aggregateHealthConnectSteps(
      new Date(startMs).toISOString(),
      new Date(endMs).toISOString(),
    );
    return Number.isFinite(total) && total > 0 ? Math.round(total) : null;
  } catch {
    return null;
  }
}
