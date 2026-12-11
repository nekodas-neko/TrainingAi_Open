// Apart from useClock so a test can load it without react-native.
export function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    : `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * A timer's right-hand text against its target: "0:05 remaining" before it, "+1:12 over" after,
 * counting up. One helper for the preparation and warm-up clocks, so neither prints "0:00 remaining"
 * for as long as it likes (#4223). `over` also tells the caller to draw the warning tone.
 */
export function targetCountdown(targetSeconds: number, elapsedSeconds: number) {
  // Overtime starts one whole second past the target, so "+0:00 over" never flashes: until then
  // the clock reads "0:00 remaining".
  const over = Math.floor(elapsedSeconds - targetSeconds) >= 1;
  const seconds = over
    ? Math.floor(elapsedSeconds - targetSeconds)
    : Math.max(0, Math.ceil(targetSeconds - elapsedSeconds));
  return {
    over,
    seconds,
    text: over ? `+${formatDuration(seconds)} over` : `${formatDuration(seconds)} remaining`,
  };
}
