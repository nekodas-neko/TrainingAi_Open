import { isAskFirstHealthConnectType } from '@trainingai/shared/validation/health-connect-import';
import { grantedHealthConnectTypes } from '../health-connect/reader';

/**
 * Whether Health Connect can give the app anything about a day's activity or sleep. Asks nothing of
 * the person. Blood oxygen or breathing rate alone does not count (#4928).
 */
export const deviceHealthGranted = async () =>
  (await grantedHealthConnectTypes()).some((type) => !isAskFirstHealthConnectType(type));
