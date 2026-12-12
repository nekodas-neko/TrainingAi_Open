import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { metricValue } from './models.ts';

// The captions under the Clinical results. A stored date is shown as a date and a stored weight to
// one place, not as the raw ISO string and an unrounded number (#4347).
export function rmrCaption(test: { measuredOn: string; ffmKgAtTest?: number | null }): string {
  const ffm = test.ffmKgAtTest;
  return `Measured ${formatDateDisplay(test.measuredOn)}${
    ffm != null ? ` · at ${metricValue(ffm, 'kg', 1)} fat-free mass` : ''
  }`;
}

export function dexaCaption(scan: { scannedOn: string }): string {
  return `Scanned ${formatDateDisplay(scan.scannedOn)}`;
}
