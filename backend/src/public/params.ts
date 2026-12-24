import { parseGradeToken, type GradeRef } from '../core/list-query.ts';
import { isTokyoDate } from '../core/dates.ts';
import type { StatsPeriod } from '../core/types.ts';
import { ApiError } from '../http/errors.ts';

export type Query = Readonly<Record<string, unknown>>;

const invalid = (message: string): ApiError => new ApiError('INVALID_PARAMETER', message);

/** Null when absent. A repeated parameter arrives as an array and is refused. */
export function param(query: Query, name: string): string | null {
  const value = query[name];
  if (value === undefined) return null;
  if (typeof value !== 'string') throw invalid(`${name} must be given once`);
  return value;
}

const PERIODS: readonly StatsPeriod[] = [7, 30, 90, 180, 'all'];

export function periodParam(query: Query): StatsPeriod {
  const value = param(query, 'period') ?? '180';
  const found = PERIODS.find((p) => String(p) === value);
  if (found === undefined) throw invalid('period must be one of 7, 30, 90, 180, all');
  return found;
}

export function gradeParam(query: Query, name = 'grade'): GradeRef {
  const value = param(query, name);
  const found = value === null ? null : parseGradeToken(value);
  if (!found) throw invalid(`${name} must be a grade code such as PSA-10 or ARS-10plus`);
  return found;
}

export function limitParam(query: Query, fallback: number, max: number): number {
  const value = param(query, 'limit');
  if (value === null) return fallback;
  const n = /^\d{1,3}$/.test(value) ? Number(value) : 0;
  if (n < 1 || n > max) throw invalid(`limit must be 1 to ${max}`);
  return n;
}

export interface Cursor {
  soldOn: string;
  id: string;
  grade: string;
  period: string;
}

export const encodeCursor = ({ soldOn, id, grade, period }: Cursor): string =>
  Buffer.from([soldOn, id, grade, period].join('|')).toString('base64url');

export function decodeCursor(value: string): Cursor {
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(value) ? Buffer.from(value, 'base64url').toString() : '';
  const m = /^(\d{4}-\d{2}-\d{2})\|([1-9]\d{0,18})\|([A-Za-z0-9.-]+)\|(7|30|90|180|all)$/.exec(text);
  if (!m || !isTokyoDate(m[1]!)) throw invalid('cursor is not valid');
  return { soldOn: m[1]!, id: m[2]!, grade: m[3]!, period: m[4]! };
}
