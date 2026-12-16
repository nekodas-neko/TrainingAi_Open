import { z } from 'zod';
import { formatCount } from '@trainingai/shared/format/number';
import { plural } from '@trainingai/shared/format/plural';
import { PRE_SESSION_FAR_MIN, PRE_SESSION_NEAR_MIN, PRE_SESSION_WORKOUTS, type PreSessionFood, type PreSessionFoods } from '@trainingai/shared/nutrition/pre-session-foods';

/**
 * What I ate before my sessions (#4833): for the next planned program session, the foods logged 1 to 4 hours before
 * the start of its last 5 finished workouts, most often first. The phone's nutrition store cannot answer this: it
 * holds the days it has downloaded, not five sessions' worth of weeks, and its logs carry no write time, which is
 * how a meal added after the day is told from one eaten at its time. So `/api/trials/pre-session-foods` rolls the
 * foods up in the database (`preSessionFoods`, merged by `foodItemIdentityKey`) and sends totals only: no food row,
 * log or id. A meal added after the day has no eaten time, so it is left out and counted. The Trial gives no
 * target and no advice.
 */
export const PRE_SESSION_WINDOW = `${PRE_SESSION_NEAR_MIN / 60} to ${PRE_SESSION_FAR_MIN / 60} hours`;

const count = z.number().int().nonnegative();
export const preSessionFoodsSchema = z.object({
  workouts: count,
  withFood: count,
  nothing: count,
  unknown: count,
  backfilledLogs: count,
  foods: z.array(
    z.object({
      name: z.string(),
      brand: z.string().nullable(),
      workouts: count,
      minutesBefore: z.number().finite().nonnegative(),
      proteinG: z.number().finite().nonnegative(),
      carbsG: z.number().finite().nonnegative(),
    }),
  ),
});

/** The read for one program session, by its id. Held in memory only, never saved on the phone. */
export const preSessionFoodsSpec = (sessionId: string) => ({
  path: '/api/trials/pre-session-foods',
  query: { sessionId },
  ttl: 300_000,
  cache: () => false,
  schema: preSessionFoodsSchema,
});

const workoutsOf = (n: number) => plural(n, 'workout', 'workouts');
const grams = (g: number) => `${formatCount(g, { decimals: g < 10 && g !== Math.round(g) ? 1 : 0 })} g`;
const nameOf = (food: Pick<PreSessionFood, 'name' | 'brand'>) => (food.brand ? `${food.name} (${food.brand})` : food.name);

export type FoodLine = { key: string; name: string; lines: string[]; label: string };

/** One food as it shows and as TalkBack reads it: how often, how long before, and the protein and carbohydrate eaten. */
export function foodLine(food: PreSessionFood, total: number, index: number): FoodLine {
  const often = `${food.workouts} of ${total}`;
  const lines = [
    `Eaten before ${often} ${total === 1 ? 'workout' : 'workouts'}`,
    `About ${formatCount(food.minutesBefore)} min before the start`,
    `${grams(food.carbsG)} carbohydrate · ${grams(food.proteinG)} protein`,
  ];
  return {
    key: `${index}:${nameOf(food)}`,
    name: nameOf(food),
    lines,
    label: `${nameOf(food)}. ${lines[0]}. ${lines[1]}. ${grams(food.carbsG)} of carbohydrate and ${grams(food.proteinG)} of protein in the portion eaten.`,
  };
}

/** The workouts with no food in the window, or with only a meal added after the day, and the meals left out. */
export function preSessionNotes(answer: PreSessionFoods): string[] {
  const out: string[] = [];
  if (answer.nothing > 0) out.push(`Nothing logged: ${answer.nothing} of ${answer.workouts}.`);
  if (answer.unknown > 0) out.push(`Time unknown: ${answer.unknown} of ${answer.workouts}, where the only meal was added after the day.`);
  if (answer.backfilledLogs > 0) out.push(`${plural(answer.backfilledLogs, 'meal', 'meals')} left out: added after the day, so the time you ate is not known.`);
  return out;
}

export const preSessionTitle = (sessionName: string, workouts: number) => `Before ${sessionName} (last ${workouts})`;

export const PRE_SESSION_NOTE = `Foods logged ${PRE_SESSION_WINDOW} before the start of your last finished workouts of this session, at the time you ate them. A food is one food even if you saved it twice. The grams are the portion you ate. This shows what you ate, not what you should. Nothing in the app reads it.`;

export const PRE_SESSION_EMPTY = (sessionName: string) => `Once you finish a workout of ${sessionName}, the foods before it show here.`;

export { PRE_SESSION_WORKOUTS };
export const preSessionSummary = (answer: PreSessionFoods) => `${workoutsOf(answer.workouts)} looked at, ${answer.withFood} with food in the window.`;
