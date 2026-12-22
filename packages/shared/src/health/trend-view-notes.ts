/**
 * One-line notes under a Trends card view, for views whose x-axis needs a word of explanation.
 * One place, so the web card and the native Progress card cannot word it differently.
 *
 * `meal-timing`: `food_logs.logged_at` is the eaten time, not the tap time (#212): the time the
 * person said, kept inside the meal's usual window, or the window's midpoint when none was given.
 */
export const TREND_VIEW_NOTE: Readonly<Record<string, string>> = {
  'meal-timing': "Meal times are when you said you ate, within each meal's usual window.",
}

/**
 * What each Trends view compares, in one plain line shown under the view chips in every state, so a
 * view with no data yet still says what it would show (#4436). Keys are the view ids the
 * health-trends route takes.
 */
export const TREND_VIEW_DESCRIPTION: Readonly<Record<string, string>> = {
  'subjective-recovery': 'How recovered you said you felt, against your readiness the night before.',
  'session-rpe': 'How hard each session felt, as effort load over time.',
  'rest-adherence': 'How closely you kept to the rest times your plan asked for, against how strong your lifts were.',
  'recovery-vs-strength': 'Your overnight HRV, against how strong your lifts were that day.',
  'hrv-volume': 'Your overnight HRV, against the training volume you did that day.',
  'bedtime-sleep': 'What time you went to bed, against how long you slept.',
  'meal-timing': 'How long before bed you last ate, against how efficiently you slept.',
  'energy-balance': 'How much more or less you ate than usual, against how strong your lifts were.',
  'soreness-volume': 'How much you trained each muscle, against how sore it was the next morning.',
}
