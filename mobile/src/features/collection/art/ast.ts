import { parse } from 'react-native-svg';
import type { FaucetKey } from '@trainingai/shared/collection/summary';
import { createAstCache } from './ast-cache';
import { catArtFor } from './index';

const cache = createAstCache(parse);

/** The parsed drawing for a ladder tier; null when there is none or it will not parse. */
export const catAstFor = (faucet: FaucetKey, tier: number) => cache.get(catArtFor(faucet, tier));
