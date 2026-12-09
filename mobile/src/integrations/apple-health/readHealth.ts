import type { HealthSnapshot } from '../../features/health/types';
export async function readHealthSnapshot(_timezone?: string): Promise<HealthSnapshot> {
  throw new Error('Apple Health is only available on an iPhone. You can explore sample data here.');
}
