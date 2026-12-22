/**
 * The newest release note, the only one About shows (#4992).
 *
 * Importing the whole changelog put every release note ever written into the app's JavaScript
 * (about 750 KB). The bundler swaps this module for a generated one holding that entry alone
 * (`scripts/metro/bundle-trims.cjs`); tests and the type check read this file. Keep it the one
 * place in `mobile/src` that imports `@trainingai/shared/changelog`.
 */
import { CHANGELOG } from '@trainingai/shared/changelog';

export const LATEST_CHANGELOG = CHANGELOG[0];
