/** What a screen reader says for a picker: its name, then what is chosen ("Fitness goal, Not set"). */
export function pickerSpokenLabel(label: string, chosen: string | undefined): string {
  return `${label}, ${chosen?.trim() || 'Choose'}`;
}

/** A field that holds nothing yet ("Not set", "Choose a date") is drawn muted. */
export function isUnset(shown: string): boolean {
  return shown === 'Not set' || /^Choose\b/.test(shown);
}

/**
 * An option in the picker sheet. The row draws " ✓" after the chosen title for sighted people;
 * the spoken name stays the plain title (ListRow drops the subtitle hint once a label is given, so it joins here) and the chosen state travels as `checked`.
 */
export function pickerOptionRow(option: { label: string; value: string; subtitle?: string }, value: string) {
  const checked = option.value === value;
  return { title: `${option.label}${checked ? ' ✓' : ''}`, spokenLabel: option.subtitle ? `${option.label}, ${option.subtitle}` : option.label, checked };
}
