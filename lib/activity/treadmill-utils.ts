import { strideLengthM } from '@trainingai/shared/health/stride'

export function calculateSteps(distanceKm: number, heightCm: number): number {
  if (distanceKm === 0) return 0
  return Math.round((distanceKm * 1000) / strideLengthM(heightCm)!)
}
