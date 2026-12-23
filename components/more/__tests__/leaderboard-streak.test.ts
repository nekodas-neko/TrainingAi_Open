import { describe, expect, it } from 'vitest'
import type { LeaderboardEntry } from '@trainingai/shared/types/friends'
import { getRankValue } from '../friend-leaderboard'

describe('leaderboard streak (#5036)', () => {
  it('ranks This Week by the current day streak and All Time by the best one', () => {
    const entry = { weeklyStreak: 14, currentStreak: 6, allTimeStreak: 19 } as LeaderboardEntry
    expect(getRankValue(entry, 'weekly', 'streak')).toBe(6)
    expect(getRankValue(entry, 'alltime', 'streak')).toBe(19)
  })
})
