// The multipart form shared by the two CSV imports: one `file` and a few short text fields.
import type { FastifyRequest } from 'fastify';
import { ApiError } from '../http/errors.ts';
import { fieldError, invalid, type FieldError } from './input.ts';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;

export async function readMultipart(request: FastifyRequest, textFields: readonly string[]) {
  const fields = new Map<string, string>();
  let file: { bytes: Buffer; name: string } | null = null;
  // Anything unexpected refuses the whole request: a misspelt or lost dryRun would otherwise write.
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  try {
    for await (const part of request.parts()) {
      const name = part.fieldname;
      const known = part.type === 'file' ? name === 'file' : textFields.includes(name);
      const problem = !known ? 'UNKNOWN_FIELD' : seen.has(name) ? 'DUPLICATE_FIELD' : null;
      seen.add(name);
      if (problem) {
        errors.push(fieldError(name, problem, null));
        if (part.type === 'file') part.file.resume();
      } else if (part.type === 'file') {
        file = { bytes: await part.toBuffer(), name: part.filename };
      } else if (part.valueTruncated) {
        errors.push(fieldError(name, 'TRUNCATED_VALUE', null));
      } else if (typeof part.value !== 'string') {
        errors.push(fieldError(name, 'INVALID_VALUE', null));
      } else {
        fields.set(name, part.value);
      }
    }
  } catch (error) {
    if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new ApiError('FILE_TOO_LARGE', `The CSV is larger than ${MAX_CSV_BYTES} bytes`);
    }
    throw new ApiError('INVALID_PARAMETER', 'Malformed multipart request');
  }
  if (errors.length > 0) throw invalid(errors);

  /** A 'true' or 'false' field; anything else is added to `errors`, which the caller throws. */
  const flag = (name: string, fallback: string | null) => {
    const value = fields.get(name) ?? fallback;
    if (value !== 'true' && value !== 'false') {
      errors.push(fieldError(name, 'MISSING_VALUE', value));
    }
    return value === 'true';
  };
  if (!file) errors.push(fieldError('file', 'MISSING_VALUE', null));
  return {
    flag,
    value: (name: string) => fields.get(name) ?? null,
    errors,
    // Bytes that are not UTF-8 become U+FFFD, which the importers report as INVALID_ENCODING for that
    // row. NUL, which PostgreSQL cannot store, is treated the same way.
    text: () => new TextDecoder().decode(file!.bytes).replaceAll('\0', '\uFFFD'),
    fileName: () => file!.name.replace(/[\p{Cc}\p{Cs}]/gu, '').slice(0, 255) || null,
  };
}
