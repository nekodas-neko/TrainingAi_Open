import { describe, it, expect } from 'vitest'
import { listFoodLogsSummary, computeLogMacros, rowToFoodItem } from '../slices/nutrition'

// Made-up food and quantities. Each log is 0.5 kcal over a whole number once scaled.
const item = {
  id: 'f1', userId: 'u1', name: 'Sample food', brand: null, servingSizeG: 100,
  calories: 101, proteinG: 3.33, carbsG: 7.77, fatG: 1.11,
  fiberG: null, sugarG: null, sodiumMg: null, satFatG: null,
  source: 'manual', barcode: null, region: 'AU', imageDataUri: null,
  createdAt: new Date('2026-01-01T00:00:00Z'), deletedAt: null,
}
const qtys = [0.5, 0.5, 0.5, 0.5, 0.5]

function fakeDb(rows: unknown[]) {
  const chain: Record<string, unknown> = {}
  for (const k of ['from', 'innerJoin', 'where']) chain[k] = () => chain
  chain.orderBy = async () => rows
  return { select: () => chain } as never
}

describe('listFoodLogsSummary rounds per log, like the day card (#4951)', () => {
  it('matches the sum of computeLogMacros for the day', async () => {
    const macros = { calories: item.calories, proteinG: item.proteinG, carbsG: item.carbsG, fatG: item.fatG }
    const rows = qtys.map(qty => ({ date: '2026-03-02', qty, ...macros }))
    const card = qtys.map(q => computeLogMacros(rowToFoodItem(item as never), q))
    const cardTotal = {
      calories: card.reduce((a, m) => a + m.calories, 0),
      proteinG: Math.round(card.reduce((a, m) => a + m.proteinG, 0) * 10) / 10,
      carbsG: Math.round(card.reduce((a, m) => a + m.carbsG, 0) * 10) / 10,
      fatG: Math.round(card.reduce((a, m) => a + m.fatG, 0) * 10) / 10,
    }
    // The old once-a-day rounding gave Math.round(252.5) = 253; per-log is 5 × 51 = 255.
    expect(Math.round(qtys.reduce((a, q) => a + item.calories * q, 0))).not.toBe(cardTotal.calories)
    const out = await listFoodLogsSummary(fakeDb(rows), 'u1', '2026-03-02', '2026-03-02')
    expect(out).toEqual([{ date: '2026-03-02', ...cardTotal }])
  })

  it('keeps days separate and in date order', async () => {
    const rows = [
      { date: '2026-03-03', qty: 1, calories: item.calories, proteinG: item.proteinG, carbsG: item.carbsG, fatG: item.fatG },
      { date: '2026-03-02', qty: 2, calories: item.calories, proteinG: item.proteinG, carbsG: item.carbsG, fatG: item.fatG },
    ]
    const out = await listFoodLogsSummary(fakeDb(rows), 'u1', '2026-03-02', '2026-03-03')
    expect(out.map(d => [d.date, d.calories])).toEqual([['2026-03-02', 202], ['2026-03-03', 101]])
  })
})
