import { allGrades, compareGradesDesc, isValidGrade } from './grades.ts';
import type { Grade, GradingCompany, Rarity } from './types.ts';

export type Series = 2 | 3 | 4 | 5 | 6 | 7;
export type ListSort = 'recent' | 'price-desc' | 'price-asc' | 'count';

export interface GradeRef {
  company: GradingCompany;
  grade: Grade;
}

/** Empty lists and nulls mean "no filter". */
export interface ListQuery {
  q: string;
  series: readonly Series[];
  rarity: readonly Rarity[];
  company: GradingCompany | null;
  grades: readonly GradeRef[];
  minJpy: number | null;
  maxJpy: number | null;
  sort: ListSort;
  page: number;
}

export type ListParam = 'q' | 'series' | 'rarity' | 'company' | 'grade' | 'min' | 'max' | 'sort' | 'page';

export type DropReason =
  | 'INVALID_VALUE'
  | 'MALFORMED_ENCODING'
  | 'TOO_LONG'
  /** A parameter given twice; the first one is used. */
  | 'REPEATED'
  /** A grade of the company that `company` excludes. */
  | 'OTHER_COMPANY'
  | 'MIN_ABOVE_MAX';

export interface DroppedParam {
  param: ListParam;
  value: string;
  reason: DropReason;
}

export const LIST_PAGE_SIZE = 24;
export const MAX_KEYWORD_LENGTH = 100;
const MAX_PAGE = 1_000_000;
const MAX_PRICE = 2_147_483_647; // PostgreSQL integer

const PARAMS: readonly ListParam[] = ['q', 'series', 'rarity', 'company', 'grade', 'min', 'max', 'sort', 'page'];
const SERIES: readonly Series[] = [2, 3, 4, 5, 6, 7];
const RARITIES: readonly Rarity[] = ['relief', 'holographic'];
const COMPANIES: readonly GradingCompany[] = ['PSA', 'ARS'];
const SORTS: readonly ListSort[] = ['recent', 'price-desc', 'price-asc', 'count'];

// ---------- grades ----------

/** PSA 10 -> 'PSA-10', ARS 10+ -> 'ARS-10plus': a bare '+' in a URL reads as a space. */
export function formatGradeToken({ company, grade }: GradeRef): string {
  return `${company}-${grade.replace('+', 'plus')}`;
}

export function parseGradeToken(token: string): GradeRef | null {
  const m = /^(PSA|ARS)-(\d{1,2}(?:\.5)?)(plus)?$/.exec(token);
  if (!m) return null;
  const company = m[1] as GradingCompany;
  const grade = `${m[2]}${m[3] ? '+' : ''}`;
  return isValidGrade(company, grade) ? { company, grade } : null;
}

/** Column order: PSA before ARS, then highest first. */
export function compareGradeRefs(a: GradeRef, b: GradeRef): number {
  return COMPANIES.indexOf(a.company) - COMPANIES.indexOf(b.company) || compareGradesDesc(a.grade, b.grade);
}

export interface GradeButton {
  company: GradingCompany;
  /** Several for "7.5 and below"; the button selects all of them and each keeps its own statistics. */
  grades: readonly Grade[];
  andBelow: boolean;
}

/** The grade buttons of the filter panel. */
export const GRADE_BUTTONS: readonly GradeButton[] = [
  ...gradeButtons('PSA', ['10', '9', '8.5', '8']),
  ...gradeButtons('ARS', ['10+', '10', '9', '8']),
];

function gradeButtons(company: GradingCompany, single: readonly Grade[]): GradeButton[] {
  return [
    ...single.map((grade) => ({ company, grades: [grade], andBelow: false })),
    { company, grades: allGrades(company).filter((g) => !single.includes(g)), andBelow: true },
  ];
}

const DEFAULT_COLUMNS: readonly GradeRef[] = [
  { company: 'PSA', grade: '10' },
  { company: 'ARS', grade: '10+' },
  { company: 'ARS', grade: '10' },
];

/** Grade columns of the list. Price sorting uses the first one. */
export function gradeColumns(query: ListQuery): readonly GradeRef[] {
  if (query.grades.length > 0) return query.grades;
  return DEFAULT_COLUMNS.filter((c) => query.company === null || c.company === query.company);
}

// ---------- parsing ----------

/** Reads `location.search`, with or without the '?'. Never throws; unknown parameters are ignored. */
export function parseListQuery(search: string): { query: ListQuery; dropped: DroppedParam[] } {
  const dropped: DroppedParam[] = [];
  const drop = (param: ListParam, value: string, reason: DropReason): void => {
    dropped.push({ param, value, reason });
  };
  const values = readParams(search, drop);
  const get = (param: ListParam): string => values.get(param) ?? '';

  function list<T>(param: ListParam, read: (token: string) => T | null | undefined): T[] {
    const found: T[] = [];
    for (const token of get(param).split(',')) {
      if (token === '') continue;
      const value = read(token);
      if (value === null || value === undefined) drop(param, token, 'INVALID_VALUE');
      else found.push(value);
    }
    return found;
  }
  function one<T extends string>(param: ListParam, allowed: readonly T[]): T | null {
    const value = get(param);
    const found = allowed.find((a) => a === value) ?? null;
    if (value !== '' && found === null) drop(param, value, 'INVALID_VALUE');
    return found;
  }
  function integer(param: ListParam, max: number): number | null {
    const value = get(param);
    if (value === '') return null;
    const n = /^\d{1,10}$/.test(value) ? Number(value) : 0;
    if (n >= 1 && n <= max) return n;
    drop(param, value, 'INVALID_VALUE');
    return null;
  }

  let q = cleanKeyword(get('q'));
  if (q.length > MAX_KEYWORD_LENGTH) {
    drop('q', q, 'TOO_LONG');
    q = '';
  }
  const series = list('series', (t) => SERIES.find((s) => String(s) === t));
  const rarity = list('rarity', (t) => RARITIES.find((r) => r === t));
  const company = one('company', COMPANIES);
  const grades = list('grade', parseGradeToken).filter((g) => {
    const kept = company === null || g.company === company;
    if (!kept) drop('grade', formatGradeToken(g), 'OTHER_COMPANY');
    return kept;
  });
  let minJpy = integer('min', MAX_PRICE);
  let maxJpy = integer('max', MAX_PRICE);
  if (minJpy !== null && maxJpy !== null && minJpy > maxJpy) {
    drop('min', String(minJpy), 'MIN_ABOVE_MAX');
    drop('max', String(maxJpy), 'MIN_ABOVE_MAX');
    minJpy = null;
    maxJpy = null;
  }

  const query: ListQuery = {
    q,
    series: SERIES.filter((s) => series.includes(s)),
    rarity: RARITIES.filter((r) => rarity.includes(r)),
    company,
    grades: [...new Map(grades.map((g) => [formatGradeToken(g), g])).values()].sort(compareGradeRefs),
    minJpy,
    maxJpy,
    sort: one('sort', SORTS) ?? 'recent',
    page: integer('page', MAX_PAGE) ?? 1,
  };
  return { query, dropped };
}

function readParams(
  search: string,
  drop: (param: ListParam, value: string, reason: DropReason) => void,
): Map<ListParam, string> {
  const values = new Map<ListParam, string>();
  for (const pair of search.replace(/^\?/, '').replace(/#.*$/s, '').split('&')) {
    const at = pair.indexOf('=');
    const param = PARAMS.find((p) => p === (at < 0 ? pair : pair.slice(0, at)));
    if (!param) continue;
    const raw = at < 0 ? '' : pair.slice(at + 1);
    let value: string;
    try {
      value = decodeURIComponent(raw.replaceAll('+', ' '));
    } catch {
      drop(param, raw, 'MALFORMED_ENCODING');
      continue;
    }
    if (value === '') continue;
    if (values.has(param)) drop(param, value, 'REPEATED');
    else values.set(param, value);
  }
  return values;
}

// Half of a surrogate pair cannot be written in a URL.
const cleanKeyword = (q: string): string => q.replace(/\p{Cs}/gu, '').replace(/\s+/g, ' ').trim();

// ---------- serialising ----------

/**
 * Canonical query string without '?'. Defaults (sort recent, page 1) and empty values are left out,
 * and anything parseListQuery would drop is dropped here too, so parsing the result gives it back.
 */
export function serializeListQuery(query: ListQuery): string {
  return write(parseListQuery(write(query)).query);
}

function write(query: ListQuery): string {
  const values: Record<ListParam, string> = {
    q: encodeURIComponent(cleanKeyword(query.q)),
    series: query.series.join(','),
    rarity: query.rarity.join(','),
    company: query.company ?? '',
    grade: query.grades.map(formatGradeToken).join(','),
    min: query.minJpy === null ? '' : String(query.minJpy),
    max: query.maxJpy === null ? '' : String(query.maxJpy),
    sort: query.sort === 'recent' ? '' : query.sort,
    page: query.page === 1 ? '' : String(query.page),
  };
  return PARAMS.filter((p) => values[p] !== '').map((p) => `${p}=${values[p]}`).join('&');
}
