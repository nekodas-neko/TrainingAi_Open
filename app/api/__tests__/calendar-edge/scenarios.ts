/**
 * The calendar edges #5197's fourth simulation runs: each is two to three weeks around one edge,
 * for one made-up account.
 */
export interface Scenario {
  name: string
  /** First local day of the run. */
  from: string
  days: number
  tz: string
  /** `[day index, zone]`: from that day on the account is in the zone. */
  moves?: [number, string][]
}

const newYear = (year: number, tz: string): Scenario =>
  ({ name: `New Year ${year} to ${year + 1}, ${tz}`, from: `${year}-12-25`, days: 14, tz })
const dst = (edge: string, from: string, tz: string): Scenario =>
  ({ name: `${edge}, ${tz}`, from, days: 14, tz })

export const SCENARIOS: Scenario[] = [
  newYear(2026, 'Australia/Brisbane'),
  newYear(2026, 'Australia/Sydney'),
  newYear(2026, 'America/New_York'),
  newYear(2025, 'Europe/London'),
  newYear(2027, 'Australia/Brisbane'),
  { name: '29 February in a leap year', from: '2028-02-21', days: 14, tz: 'Australia/Sydney' },
  { name: '28 February to 1 March in an ordinary year', from: '2027-02-21', days: 14, tz: 'Australia/Brisbane' },
  dst('the 25-hour day of April 2026', '2026-03-29', 'Australia/Sydney'),
  dst('the 23-hour day of October 2026', '2026-09-27', 'Australia/Sydney'),
  dst('the 23-hour day of March 2026', '2026-03-22', 'Europe/London'),
  dst('the 25-hour day of October 2026', '2026-10-18', 'Europe/London'),
  dst('the 23-hour day of March 2026', '2026-03-01', 'America/New_York'),
  dst('the 25-hour day of November 2026', '2026-10-25', 'America/New_York'),
  { name: 'a move east mid-week and back', from: '2026-05-04', days: 14, tz: 'Europe/London', moves: [[5, 'Asia/Tokyo'], [11, 'Europe/London']] },
  { name: 'a move west mid-week and back', from: '2026-05-04', days: 14, tz: 'Europe/London', moves: [[5, 'America/New_York'], [11, 'Europe/London']] },
  { name: 'across the date line and back', from: '2026-06-01', days: 14, tz: 'Australia/Brisbane', moves: [[5, 'America/Los_Angeles'], [11, 'Australia/Brisbane']] },
  { name: 'across the date line at New Year', from: '2026-12-25', days: 14, tz: 'Pacific/Auckland', moves: [[5, 'Pacific/Honolulu'], [11, 'Pacific/Auckland']] },
  newYear(2026, 'Pacific/Kiritimati'),
  newYear(2026, 'Pacific/Pago_Pago'),
  newYear(2026, 'Asia/Kolkata'),
  { name: 'a month end, far east', from: '2026-03-23', days: 14, tz: 'Pacific/Kiritimati' },
  { name: 'a month end, far west', from: '2026-03-23', days: 14, tz: 'Pacific/Pago_Pago' },
]
