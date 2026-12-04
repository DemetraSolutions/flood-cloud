import { Diagnostics } from '../diagnostics.ts';
import { parseBody, type ParsedBody } from '../blocks.ts';

/** Parses a Markdown body (as if it started at line 1) and returns it with the formatted errors. */
export function parse(
  markdown: string,
  images: readonly string[] = [],
): ParsedBody & { errors: string[] } {
  const diag = new Diagnostics();
  const body = parseBody('t.md', markdown.split('\n'), 1, new Set(images), diag);
  return { ...body, errors: diag.format() };
}

/** Parses a Markdown body that must be error free. */
export function ok(markdown: string, images: readonly string[] = []): ParsedBody {
  const result = parse(markdown, images);
  if (result.errors.length > 0) throw new Error(result.errors.join('\n'));
  return result;
}
