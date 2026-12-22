// One reading of a typed decimal: a point or a comma, trimmed. A number that is not finished
// ("", "0.", "1,", "abc", "1e3") is null, so a half-typed keystroke never becomes a value.
const FINISHED = /^-?(\d+|\d*[.,]\d+)$/;

// A comma followed by exactly three digits and nothing else ("1,500", "0,125") may be a thousands
// separator as much as a decimal comma. Guessing would store 1.5 for 1,500, so it is refused.
const AMBIGUOUS_COMMA = /,\d{3}$/;

// A Unicode minus (U+2212) or a dash a keyboard or paste can bring in reads as a plain "-".
const MINUS_LOOKALIKES = /^[\u2212\u2013\u2012]/;

/** The ± key on a signed box: "1.5" becomes "-1.5", "-1.5" becomes "1.5", "" becomes "-". */
export function flipSign(raw: string): string {
  const text = raw.replace(MINUS_LOOKALIKES, '-');
  return text.startsWith('-') ? text.slice(1) : `-${text}`;
}

export function parseDecimalInput(raw: string): number | null {
  const text = raw.trim().replace(MINUS_LOOKALIKES, '-');
  if (!FINISHED.test(text) || AMBIGUOUS_COMMA.test(text)) return null;
  const n = Number(text.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// A box that edits a number but must show what was typed. `parsed` is what the text read as and
// `before` the number the box held when the key was pressed. The text stands while the number is
// what that keystroke produced (or, for unfinished text, unchanged or still unset); anything else
// (a +/- press, a reset from outside) means the number should be shown instead.
export type TypedText = { text: string; parsed: number | null; before: number };

export function typedTextStands(typed: TypedText | null, value: number): boolean {
  if (!typed) return false;
  if (typed.parsed !== null) return Object.is(typed.parsed, value);
  return Object.is(typed.before, value) || Number.isNaN(value);
}

// For a field read at save time where an empty box has always meant 0 (as Number("") did) and a
// bad entry must fail validation downstream: a comma reads as a point, anything unfinished is NaN.
export function numberFromTyped(raw: string): number {
  return raw.trim() === '' ? 0 : (parseDecimalInput(raw) ?? NaN);
}
