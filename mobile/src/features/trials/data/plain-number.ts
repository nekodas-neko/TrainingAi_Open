/**
 * A typed plain decimal number, else null. Digits with at most two decimals, the point or a comma as the
 * decimal mark. Anything that reads two ways or is not a plain number is refused: "1,000" (one, or a
 * thousand?), "0x10", "1e3", signs and spaces inside.
 */
export function plainNumber(text: string): number | null {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return match ? Number(`${match[1]}${match[2] ? `.${match[2]}` : ''}`) : null;
}
