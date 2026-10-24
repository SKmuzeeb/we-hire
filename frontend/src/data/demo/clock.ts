/** Fixed reference time so synthetic data and relative times render deterministically. */
export const DEMO_NOW = new Date('2026-10-24T10:00:00Z')

export function minutesAgo(minutes: number) {
  return new Date(DEMO_NOW.getTime() - minutes * 60_000).toISOString()
}

export function hoursFromNow(hours: number) {
  return new Date(DEMO_NOW.getTime() + hours * 3_600_000).toISOString()
}
