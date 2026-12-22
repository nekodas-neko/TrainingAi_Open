import { z } from 'zod';

/** Why an injury save was refused, as a sentence for each field the person can fix (#4961). */
export type InjuryRefusal = {
  muscle: string | null;
  date: string | null;
  notes: string | null;
  /** A refusal of nothing the form shows: said in the header status. */
  other: string | null;
};

export function injuryRefusal(cause: z.ZodError): InjuryRefusal {
  const on = (field: string) => cause.issues.some((issue) => issue.path[0] === field);
  const muscle = on('muscleName') ? 'Choose which muscle is injured, then save again.' : null;
  const date = on('startedDate') ? 'Choose the day it started from the calendar, then save again.' : null;
  const notes = on('notes') ? 'Notes can be up to 1000 characters. Shorten them, then save again.' : null;
  return {
    muscle,
    date,
    notes,
    other: muscle || date || notes ? null : 'This injury has a value that cannot be saved.',
  };
}
