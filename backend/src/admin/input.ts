// Validation of what the admin sends. Anything that would make PostgreSQL raise must be caught here.
import { isHttpUrl } from '../core/import-csv.ts';
import { isValidGrade } from '../core/grades.ts';
import { parseGradeToken, type GradeRef } from '../core/list-query.ts';
import { ApiError } from '../http/errors.ts';

/** Listing ids are part of a unique index, which cannot hold arbitrarily long values. */
export const MAX_LISTING_ID_LENGTH = 200;
export const MAX_URL_LENGTH = 2000;
export const MAX_TEXT_LENGTH = 1000;

const MAX_BIGINT = 9_223_372_036_854_775_807n;

export const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= MAX_BIGINT;

/** No NUL, which text columns reject, and no lone surrogate. */
export const isStorable = (value: string): boolean => !/[\u0000\p{Cs}]/u.test(value);

export const isListingId = (value: string): boolean =>
  value !== '' && value.length <= MAX_LISTING_ID_LENGTH && !/[\p{Cc}\p{Cs}\p{White_Space}]/u.test(value) &&
  !/^\d(?:\.\d+)?E\+\d+$/i.test(value);

/** isHttpUrl, narrowed to what the CHECK constraint on url columns also accepts. */
export const isStorableUrl = (value: string): boolean =>
  value.length <= MAX_URL_LENGTH && isHttpUrl(value) && /^https?:\/\/[^/]/i.test(value) &&
  !/[\p{Cc}\p{Cs}\p{White_Space}]/u.test(value);

export function gradeFromToken(value: unknown): GradeRef | null {
  const ref = typeof value === 'string' ? parseGradeToken(value) : null;
  return ref && isValidGrade(ref.company, ref.grade) ? ref : null;
}

export function objectBody(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError('INVALID_PARAMETER', 'The body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

export interface FieldError {
  field: string;
  code: string;
  value: string | null;
}

export function fieldError(field: string, code: string, value: unknown): FieldError {
  let text: string | null = null;
  if (typeof value === 'string') text = value;
  else if (value !== undefined && value !== null) {
    // Deeply nested JSON parses but overflows the stack when written back.
    try { text = JSON.stringify(value); } catch {}
  }
  return { field, code, value: text?.slice(0, 200) ?? null };
}

export const invalid = (details: readonly unknown[]) =>
  new ApiError('VALIDATION_FAILED', 'Some fields are not valid', details);

export function optionalNote(value: unknown, errors: FieldError[]): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && value.length <= MAX_TEXT_LENGTH && isStorable(value)) return value;
  errors.push(fieldError('note', 'INVALID_ENCODING', value));
  return null;
}

// ---------- query strings ----------

export type Query = Record<string, unknown>;

const badParameter = (name: string) => new ApiError('INVALID_PARAMETER', `${name} is not valid`);

export function choice<T extends string>(query: Query, name: string, allowed: readonly T[]): T | null {
  const value = query[name];
  if (value === undefined || value === '') return null;
  if (!allowed.includes(value as T)) throw badParameter(name);
  return value as T;
}

export function idParameter(query: Query, name: string): string | null {
  const value = query[name];
  if (value === undefined || value === '') return null;
  if (!isId(value)) throw badParameter(name);
  return value;
}

export const encodeCursor = (id: string): string => Buffer.from(id).toString('base64url');

export function page(query: Query): { limit: number; after: string | null } {
  const raw = query.limit ?? '20';
  if (typeof raw !== 'string' || !/^([1-9]|[1-4]\d|50)$/.test(raw)) throw badParameter('limit');
  const { cursor } = query;
  if (cursor === undefined || cursor === '') return { limit: Number(raw), after: null };
  const after = typeof cursor === 'string' ? Buffer.from(cursor, 'base64url').toString() : '';
  if (!isId(after) || encodeCursor(after) !== cursor) throw badParameter('cursor');
  return { limit: Number(raw), after };
}
