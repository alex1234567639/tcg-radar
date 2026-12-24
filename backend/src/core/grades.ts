import type { Grade, GradingCompany } from './types.ts';

const PSA: ReadonlySet<string> = new Set([
  '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '10',
]);
const ARS: ReadonlySet<string> = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '10+']);

export function isValidGrade(company: GradingCompany, grade: Grade): boolean {
  return (company === 'PSA' ? PSA : ARS).has(grade);
}

/** Highest first; ARS 10+ is above 10. */
export function compareGradesDesc(a: Grade, b: Grade): number {
  return Number.parseFloat(b) - Number.parseFloat(a) || Number(b.endsWith('+')) - Number(a.endsWith('+'));
}

/** Every valid grade of the company, highest first. */
export function allGrades(company: GradingCompany): Grade[] {
  return [...(company === 'PSA' ? PSA : ARS)].sort(compareGradesDesc);
}
