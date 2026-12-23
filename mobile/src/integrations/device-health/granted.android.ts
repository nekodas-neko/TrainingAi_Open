import { grantedHealthConnectTypes } from '../health-connect/reader';

/** Whether any Health Connect read is allowed. Asks nothing of the person. */
export const deviceHealthGranted = async () => (await grantedHealthConnectTypes()).length > 0;
