/**
 * #4412. What a Coach chart may call a field, and what it may call the result a figure sits under.
 *
 * Every numeric field the Coach's read tools return has a plain name here, in words a person would
 * use. A field with no entry has no name: it prints nothing in a source line, and a label can only be
 * the key as the tool spelled it. A name is never made by splitting the identifier (that printed
 * "spo 2", "high", "steps" for `stepsKcal`).
 *
 * A name that two fields would share is made per parent (`daytimeStress.level`, `resilience.level`).
 */
import { tidy } from './chart-labels'

type Names = { plain: string; also?: string[] }

/** By `parent.key` first, then by `key`. The first of `plain` and `also` is what a source line prints. */
const NAMES: Record<string, Names> = {
  // getRecoveryData
  readiness: { plain: 'readiness' },
  sleepScore: { plain: 'sleep score' },
  activityScore: { plain: 'activity score' },
  tempDeviationC: { plain: 'temperature deviation', also: ['skin temperature deviation'] },
  durationHours: { plain: 'sleep duration', also: ['sleep hours', 'hours slept', 'duration'] },
  efficiencyPct: { plain: 'sleep efficiency', also: ['efficiency'] },
  overnightHrvMs: { plain: 'overnight HRV' },
  lowestHrBpm: { plain: 'lowest heart rate', also: ['lowest hr'] },
  hrvMs: { plain: 'HRV', also: ['heart rate variability'] },
  restingHrBpm: { plain: 'resting heart rate', also: ['resting hr', 'rhr'] },
  spo2Pct: { plain: 'SpO2', also: ['blood oxygen', 'oxygen saturation'] },
  steps: { plain: 'steps' },
  weightKg: { plain: 'weight', also: ['body weight'] },
  'illnessRadar.score': { plain: 'illness score' },
  'daytimeStress.level': { plain: 'stress level' },
  highMinutes: { plain: 'high-stress minutes', also: ['minutes in high stress', 'high stress minutes'] },
  'resilience.level': { plain: 'resilience level' },
  ots: { plain: 'training stress', also: ['ots'] },
  // getWorkoutsByExercise, getPersonalRecords
  estimated1rm: { plain: 'estimated 1RM', also: ['1rm', 'e1rm', 'one rep max'] },
  volumeKg: { plain: 'volume', also: ['training volume', 'total volume'] },
  // getNutritionDay, getMealPlan
  calories: { plain: 'calories', also: ['kcal'] },
  proteinG: { plain: 'protein' },
  carbsG: { plain: 'carbs', also: ['carbohydrates', 'carbohydrate'] },
  fatG: { plain: 'fat' },
  eatenKcal: { plain: 'eaten', also: ['calories eaten', 'calories in', 'intake', 'calorie intake', 'eaten calories'] },
  loggedKcal: { plain: 'logged', also: ['logged calories', 'calories logged'] },
  remainingKcal: { plain: 'remaining', also: ['calories remaining', 'calories left', 'left'] },
  // getTrendSeries (#4412): one field per metric, the same name whatever the bucket
  avgWeightKg: { plain: 'average weight', also: ['weight', 'avg weight', 'body weight', 'weekly average weight', 'monthly average weight'] },
  avgSleepHours: { plain: 'average sleep duration', also: ['sleep duration', 'average sleep', 'sleep hours', 'hours slept', 'average hours slept'] },
  avgHrvMs: { plain: 'average HRV', also: ['hrv', 'heart rate variability', 'average heart rate variability'] },
  avgRestingHrBpm: { plain: 'average resting heart rate', also: ['resting heart rate', 'resting hr', 'average resting hr', 'rhr'] },
  avgReadiness: { plain: 'average readiness', also: ['readiness'] },
  totalSteps: { plain: 'total steps', also: ['steps', 'weekly steps'] },
  totalEatenKcal: { plain: 'total calories eaten', also: ['calories eaten', 'eaten', 'calories', 'calories in', 'intake', 'calorie intake', 'weekly calories'] },
  avgProteinG: { plain: 'average protein', also: ['protein', 'daily protein'] },
  proteinSharePct: { plain: 'protein share of calories', also: ['protein share', 'share of calories from protein', 'protein % of calories', 'protein percentage'] },
  daysWithData: { plain: 'days with data' },
  // getEnergyBalance
  burnedKcal: { plain: 'burned', also: ['calories out', 'calories burned', 'burn', 'total burn', 'energy out'] },
  restingBurnKcal: { plain: 'resting burn', also: ['resting calories'] },
  movementKcal: { plain: 'movement', also: ['movement calories', 'active calories'] },
  netKcal: { plain: 'net calories', also: ['net'] },
  targetNetKcal: { plain: 'target net calories', also: ['target net'] },
  dailyBudgetKcal: { plain: 'daily budget', also: ['calorie budget', 'budget'] },
  kcalLeftToHitTarget: { plain: 'calories left to hit target', also: ['calories left'] },
  projectedWeeklyKg: { plain: 'projected weekly weight change', also: ['projected weekly change'] },
  ownTargetKcal: { plain: 'own target', also: ['own calorie target'] },
  workedOutBudgetKcal: { plain: 'worked-out budget', also: ['worked out budget'] },
  recommendedMaintenanceKcal: { plain: 'recommended maintenance', also: ['recommended maintenance calories'] },
  restingRateKcal: { plain: 'resting rate', also: ['resting metabolic rate', 'resting calories'] },
  goalDeficitKcal: { plain: 'goal deficit', also: ['deficit'] },
  dailyLivingKcal: { plain: 'daily living', also: ['daily living calories'] },
  deficitFromWeightKg: { plain: 'weight the deficit is based on', also: ['deficit weight'] },
  workoutKcal: { plain: 'workout calories', also: ['workouts'] },
  activityKcal: { plain: 'activity calories', also: ['activities'] },
  stepsKcal: { plain: 'step calories', also: ['calories from steps'] },
  kcal: { plain: 'maintenance', also: ['maintenance calories'] },
  daysLogged: { plain: 'days logged' },
  daysInWindow: { plain: 'days in the window' },
  weightRateKgPerWeek: { plain: 'weight change per week', also: ['weekly weight change'] },
  factor: { plain: 'activity factor' },
  windowDays: { plain: 'window in days' },
  currentKcal: { plain: 'current calorie target' },
  recommendedKcal: { plain: 'recommended calories' },
  // getMealPlan
  mealsPerDay: { plain: 'meals per day' },
  staleDays: { plain: 'days since the plan was reviewed' },
  // getReadinessExplanation
  score: { plain: 'score' },
  weight: { plain: 'weight in the score', also: ['weighting'] },
  consecutiveTrainingDays: { plain: 'consecutive training days' },
  ouraReadiness: { plain: 'readiness' },
  sleepTrend: { plain: 'sleep trend' },
  hrvTrend: { plain: 'HRV trend' },
  pct: { plain: 'percent recovered', also: ['recovered'] },
  hoursAgo: { plain: 'hours since trained' },
  // getRecoveryVsPerformance
  pairedDays: { plain: 'paired days' },
  hrvVsVolumeCorrelation: { plain: 'HRV and volume correlation', also: ['correlation'] },
  readinessDatesAvailable: { plain: 'days with readiness' },
  // getDayOfWeekTrends: weekday keys are the labels, the value is volume
  // getPlateauReport
  sessionsAnalyzed: { plain: 'sessions analysed', also: ['sessions analyzed'] },
  daysSinceLastPr: { plain: 'days since last PR' },
  // getProgressVsPast
  sessionCount: { plain: 'sessions', also: ['session count'] },
  totalVolumeKg: { plain: 'total volume', also: ['volume', 'training volume', 'total training volume', 'weekly volume'] },
  // getTrainingLoadRisk
  acwr: { plain: 'training load ratio', also: ['acwr'] },
  acuteLoad: { plain: 'acute load' },
  chronicLoad: { plain: 'chronic load' },
  baselineDaysRemaining: { plain: 'baseline days remaining' },
  // getWorkoutHrTrends, getHrRecoveryProfile
  sessions: { plain: 'sessions' },
  coveredSets: { plain: 'sets with heart rate', also: ['covered sets'] },
  setCount: { plain: 'sets' },
  totalSets: { plain: 'total sets' },
  avgPeakBpm: { plain: 'average peak heart rate', also: ['avg peak heart rate'] },
  maxPeakBpm: { plain: 'max peak heart rate' },
  avgBpm: { plain: 'average heart rate' },
  avgDrop30: { plain: 'average 30 s heart rate drop', also: ['average drop at 30 s'] },
  avgDrop60: { plain: 'average drop at 60 s', also: ['average 60 s heart rate drop', '60 s drop'] },
  avgDrop90: { plain: 'average 90 s heart rate drop', also: ['average drop at 90 s'] },
  avgDrop120: { plain: 'average 120 s heart rate drop', also: ['average drop at 120 s'] },
  bestDrop60: { plain: 'best drop at 60 s', also: ['best 60 s heart rate drop'] },
  avgSecToPreset: { plain: 'average seconds back to pre-set heart rate' },
  avgSecToResting: { plain: 'average seconds back to resting heart rate' },
  avgPctHrrAtRestEnd: { plain: 'average heart rate reserve recovered', also: ['average % of heart rate reserve recovered'] },
  min: { plain: 'band minimum' },
  max: { plain: 'band maximum' },
  n: { plain: 'episodes', also: ['count'] },
  medianRateBpmMin: { plain: 'recovery rate', also: ['median recovery rate', 'recovery rate (bpm/min)'] },
  medianSecToResting: { plain: 'seconds to resting heart rate', also: ['median seconds to resting'] },
  recoveredPct: { plain: 'recovered', also: ['share recovered'] },
  totalEpisodes: { plain: 'total episodes' },
  informativeShare: { plain: 'share of informative episodes' },
  // getMilestones
  totalWorkouts: { plain: 'workouts', also: ['total workouts'] },
  prCount: { plain: 'personal records', also: ['prs'] },
  prsThisYear: { plain: 'personal records this year', also: ['prs this year'] },
  // getProgramStructure
  position: { plain: 'position' },
  // getDayCheckins (the 1-5 scales; 1 is best). Morning and evening hold the same fields.
  physicalTiredness: { plain: 'physical tiredness', also: ['tiredness', 'physical fatigue'] },
  mentalDrain: { plain: 'mental drain' },
  barelyMoved: { plain: 'barely moved', also: ['movement'] },
  hydration: { plain: 'hydration' },
  lateHeavyMeal: { plain: 'late heavy meal', also: ['late meal'] },
  perceivedRecovery: { plain: 'perceived recovery', also: ['recovery feel'] },
  sleepQualityFeel: { plain: 'sleep quality feel', also: ['sleep quality'] },
  // getHrRecoveryProfile's bySource counts; getGoalsAndInjuries
  set_rest: { plain: 'set rests', also: ['rests between sets'] },
  stepsGoal: { plain: 'steps goal', also: ['step goal', 'daily steps goal'] },
  waterGoalMl: { plain: 'water goal', also: ['daily water goal'] },
}

const lc = (s: string) => tidy(s)

/** All the names a field may be called, the printed one first. Empty for a field with no name. */
export function fieldNames(key: string, parentKey?: string | null): string[] {
  const entry = (parentKey ? NAMES[`${parentKey}.${key}`] : undefined) ?? NAMES[key]
  return entry ? [entry.plain, ...(entry.also ?? [])] : []
}

/** The name a source line prints for a field, or null when the field has no plain name. */
export function plainFieldName(key: string, parentKey?: string | null): string | null {
  return fieldNames(key, parentKey)[0] ?? null
}

/** Every plain name and synonym that contains a digit (`average drop at 60 s`), lower-cased: a number
 *  written as part of a field's own name is not a claim about the data. */
export function namesWithDigits(): string[] {
  return Object.values(NAMES).flatMap(n => [n.plain, ...(n.also ?? [])]).filter(n => /\d/.test(n)).map(lc)
}

/** A field's unit from how the tool named it (`weightKg`, `hrvMs`, `restingHrBpm`, `proteinG`). */
const KEY_UNITS: Array<[RegExp, string]> = [
  [/Kg$/, 'kg'],
  [/Kcal$/, 'kcal'],
  [/Pct$/, '%'],
  [/Ms$/, 'ms'],
  [/Bpm$/, 'bpm'],
  [/Hours$/, 'h'],
  [/Minutes$/, 'min'],
  [/Ml$/, 'ml'],
  [/(?<=[a-z])G$/, 'g'],
  [/[Tt]emp(erature)?(Deviation)?C$/, '°C'],
]

export function unitForKey(key: string | null): string | null {
  if (!key) return null
  for (const [re, unit] of KEY_UNITS) if (re.test(key)) return unit
  return null
}

/** A unit written out in words, after the symbol the tools use: "Protein (grams)", "Weight in kilograms". */
const UNIT_WORDS: Record<string, string[]> = {
  g: ['grams', 'gram'], kg: ['kilograms', 'kilogram', 'kilos', 'kilo'], kcal: ['calories', 'kilocalories'],
  ms: ['milliseconds', 'millisecond'], bpm: ['beats per minute'], h: ['hours', 'hour', 'hrs', 'hr'],
  min: ['minutes', 'minute', 'mins'], '%': ['percent'], ml: ['millilitres', 'milliliters', 'millilitre', 'milliliter'],
  '°C': ['degrees', 'degrees celsius'],
}

/** Every way a unit is written on its own: the symbol the tools use and its words ("kcal", "calories"). */
export function unitSpellings(unit: string | null): string[] {
  return unit ? [unit, ...(UNIT_WORDS[unit] ?? [])].map(u => u.toLowerCase()) : []
}

/** The spellings a unit may take after a name: "Protein (g)", "Squat kg", "Weight [kg]", "Protein (grams)". */
export function stripUnit(label: string, unit: string | null): string {
  const t = tidy(label)
  if (!unit) return t
  const escape = (x: string) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\%°]/g, m => `\\${m}`)
  const u = [unit, ...(UNIT_WORDS[unit] ?? [])].map(escape).join('|')
  return t.replace(new RegExp(`\\s*[(\\[]\\s*(?:${u})\\s*[)\\]]$|\\s+(?:${u})$`), '').trim()
}

/** Does a label (with an optional trailing unit) name this field: its plain name, a synonym, or the key as spelled? */
export function labelNamesField(label: string, key: string, parentKey: string | null, unit: string | null): boolean {
  const raw = lc(label)
  const t = stripUnit(label, unit ?? unitForKey(key))
  const names = fieldNames(key, parentKey)
  return names.some(n => lc(n) === t || lc(n) === raw) || lc(key) === t || lc(key) === raw
}

/**
 * The plain word for the object a figure sits under, when the same field exists under more than one
 * object of a result: `totals.proteinG` is what was eaten, `targets.proteinG` the target. The first is
 * the one a source line prints. A parent with no entry has no word.
 */
const PARENT_WORDS: Record<string, string[]> = {
  totals: ['eaten', 'total', 'totals', 'logged'],
  targets: ['target', 'targets', 'goal'],
  current: ['current', 'now', 'this period'],
  past: ['past', 'previous', 'before', 'last period'],
  budgetBreakdown: ['budget', 'budget breakdown'],
  morning: ['morning'],
  evening: ['evening'],
}

/** The words for the period a result names itself (`period: 'month'`): "this month", "last month". */
const PERIOD_WORDS: Record<string, (period: string) => string[]> = {
  current: p => [`this ${p}`, `current ${p}`],
  past: p => [`last ${p}`, `previous ${p}`, `past ${p}`],
}

/**
 * The words for the object a figure sits under. `period` is the period the result names (`getProgressVsPast`
 * returns `period: 'month'`): "this month" and "last month" are the words for `current` and `past` only when
 * the result is of months, and "this week" only when it is of weeks.
 */
export function parentWords(parentKey: string | null, period: string | null = null): string[] {
  if (!parentKey || !Object.hasOwn(PARENT_WORDS, parentKey)) return []
  const base = PARENT_WORDS[parentKey]
  const more = period && /^[a-z]+$/.test(period) && Object.hasOwn(PERIOD_WORDS, parentKey) ? PERIOD_WORDS[parentKey](period) : []
  return [...base, ...more]
}

/** The words for a row of a result that is told apart by its day type (`variants[]` of the meal plan). */
export function dayTypeWords(dayType: string): string[] {
  const t = lc(dayType)
  return t === 'all' || t === '' ? [] : [`${t} day`, t]
}

/** Does `text` contain `word` as a whole word or phrase? */
export function hasWord(text: string, word: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(text)
}
