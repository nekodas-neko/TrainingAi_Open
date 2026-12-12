import { z } from 'zod';
import { bodySchema, bodySpec } from '../../health/data/models';

/**
 * The year of body rows `/api/body-metadata?overview=1` returns, the read the server keeps for the
 * rows themselves (the phone's own Body view asks for the newest value per metric instead, #4481, so
 * the saved copy here is not swept with it). `days=30` is that route's own default for the weight
 * trend, sent so this view has a key of its own; the answer is the same.
 */
export const yearRowsSpec = (date: string) => {
  const base = bodySpec(date);
  return {
    ...base,
    query: { overview: '1', days: '30' },
    ttl: 1_800_000,
    schema: base.schema.extend({ measuredOverview: z.array(bodySchema).nullish() }),
  };
};
