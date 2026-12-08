// One reading of a typed decimal: a point or a comma, trimmed. A number that is not finished
// ("", "0.", "1,", "abc", "1e3") is null, so a half-typed keystroke never becomes a value.
const FINISHED = /^-?(\d+|\d*[.,]\d+)$/;

export function parseDecimalInput(raw: string): number | null {
  const text = raw.trim();
  if (!FINISHED.test(text)) return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
