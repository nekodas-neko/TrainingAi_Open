/**
 * What web-screens.mjs counts as "still loading". Kept apart so a test can run it, and written
 * self-contained because the capture script hands `installLoadingProbe` to the browser as text.
 *
 * Two things count: a spinner (react-native-web draws an ActivityIndicator as a progressbar with
 * aria-valuemax and no aria-valuenow; a plain bar such as More's XP bar has neither), and the
 * first-paint placeholder that the Health views (`HealthViewReady`) and the Nutrition screen draw
 * while their reads are out (`testID="first-paint-placeholder"`, which react-native-web writes as
 * data-testid). Either one inside a screen kept alive behind the front one (aria-hidden) does not
 * count.
 */
export const DEFAULT_WAIT_MS = 45_000;

export function installLoadingProbe() {
  window.__webScreensSpinning = () =>
    [
      ...document.querySelectorAll(
        '[role="progressbar"][aria-valuemax]:not([aria-valuenow]), [data-testid="first-paint-placeholder"]',
      ),
    ].some((el) => {
      const box = el.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        el.offsetParent !== null &&
        !el.closest('[aria-hidden="true"]')
      );
    });
}

/** `--wait` takes seconds; the script works in ms. */
export function waitFromSeconds(text) {
  const seconds = Number(text);
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new Error(`--wait needs a number of seconds, got "${text}"`);
  }
  return Math.round(seconds * 1000);
}
