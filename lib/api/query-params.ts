/**
 * The query of a request, or null when any key is repeated (#4854). `Object.fromEntries` keeps the last of a
 * repeated key, so `?days=7&days=60` would be read as 60 and a caller could not tell which value was meant. Every
 * `/api/trials/*` route reads its query through this and answers a null with its own 400, after auth and the rate
 * limit, the way it answers any other query it refuses.
 */
export function singleValuedQuery(req: Request): Record<string, string> | null {
  const params = new URL(req.url).searchParams
  const keys = [...params.keys()]
  if (new Set(keys).size !== keys.length) return null
  return Object.fromEntries(params)
}
