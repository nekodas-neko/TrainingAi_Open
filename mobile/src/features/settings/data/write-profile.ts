/** The one profile save, used by Profile details and Home's timezone question (#4363). */
type Writer = {
  write(method: 'PATCH', path: string, body: unknown, invalidate: string[]): Promise<unknown>;
};
export const writeProfile = (resources: Writer, body: unknown) =>
  resources.write('PATCH', '/api/user/profile', body, [
    '/api/user/profile',
    '/api/nutrition',
    '/api/hr-profile',
    '/api/readiness',
    '/api/body-battery',
  ]);
