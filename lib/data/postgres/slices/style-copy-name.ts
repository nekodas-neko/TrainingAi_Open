// The name a progression style takes when a trainer's program brings it into a trainee's account and
// the trainee already has a different style of that name. It holds the trainer's display name, so
// whatever must not give out another person's name reads it back through `withoutTrainerName`.

export function styleCopyName(name: string, trainerLabel: string, n: number): string {
  return n === 0 ? name : n === 1 ? `${name} (from ${trainerLabel})` : `${name} (from ${trainerLabel} ${n})`
}

/** `name` without the " (from <trainer>)" ending `styleCopyName` adds. */
export function withoutTrainerName(name: string): string {
  const at = name.indexOf(' (from ')
  return at > 0 && name.endsWith(')') ? name.slice(0, at) : name
}
