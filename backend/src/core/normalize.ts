const DASHES = /[\u2010-\u2015\u2043\u2212\u2500\u2501\uFE58\uFE63\uFF0D]/g;
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;

/**
 * NFKC, upper case, single spaces, one kind of dash.
 * The long-vowel mark becomes a hyphen only between Latin letters or digits ("SMー51"),
 * so words such as レリーフ stay intact.
 */
export function normalizeText(input: string): string {
  return input
    // NFKC would turn "8½" into "81⁄2".
    .replace(/(?<=\d)\s*½/g, '.5')
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .toUpperCase()
    .replace(DASHES, '-')
    .replace(/(?<=[A-Z0-9])\s*ー\s*(?=[A-Z0-9])/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}
