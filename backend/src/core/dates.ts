import type { TokyoDate } from './types.ts';

const DAY_MS = 86_400_000;
// Japan has had no daylight saving time since 1951, so a fixed offset is exact.
const TOKYO_OFFSET_MS = 9 * 3_600_000;

export function toTokyoDate(instant: Date): TokyoDate {
  const ms = instant.getTime();
  if (Number.isNaN(ms)) throw new RangeError('Invalid clock value');
  return new Date(ms + TOKYO_OFFSET_MS).toISOString().slice(0, 10);
}

/** Returns null for dates that do not exist, such as 2026-02-30. */
export function makeDate(year: number, month: number, day: number): TokyoDate | null {
  if (year < 1000 || year > 9999) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return d.toISOString().slice(0, 10);
}

export function addDays(date: TokyoDate, days: number): TokyoDate {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: TokyoDate, to: TokyoDate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function isTokyoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m !== null && makeDate(Number(m[1]), Number(m[2]), Number(m[3])) === value;
}
