/** The shortest sequence behind each failure the simulation found. */
import { makeAccount, removeAccount, type Env } from './sim'

/** A typed night is removed, then an edit of it saved before the removal uploads. Is it shown? */
export async function editAfterRemovingANight(env: Env): Promise<boolean> {
  const a = await makeAccount(env)
  try {
    const id = crypto.randomUUID()
    // 23:00 to a wake at 06:00 or 07:00 on the day, Brisbane.
    const wake = (hourUtc: number) => ({ id, sleepStart: '2025-03-11T13:00:00.000Z', sleepEnd: `2025-03-11T${hourUtc}:00:00.000Z` })
    for (const step of [
      () => a.push('manual_sleep', wake(20)),
      () => a.call('DELETE', 'sleep-sessions/manual', { body: { id } }),
      () => a.push('manual_sleep', wake(21)),
    ]) {
      a.tick()
      const answer = await step()
      if (!answer.accepted) throw new Error(`refused: ${answer.status} ${answer.error}`)
    }
    const { body } = await a.call('GET', 'sleep-sessions', { query: 'days=30' })
    return JSON.stringify(body).includes(id)
  } finally {
    await removeAccount(env, a.userId)
  }
}
