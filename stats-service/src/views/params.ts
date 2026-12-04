import type { ErrorDetail } from '../http/errors.ts';
import type { ViewParams, ViewParamsSpec } from './registry-types.ts';

/** One parameter chosen from a closed list. */
export interface EnumParam {
  readonly values: readonly string[];
  readonly default: string;
  readonly description: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The parameters of a view, each chosen from a closed list with a default: an unknown key, a value outside the list or a `params` that is not an object is
 * refused. A view without parameters passes an empty object and accepts only `{}` or no `params`.
 *
 * @param spec The parameters by name.
 * @returns How the view reads and describes them.
 */
export function enumParams(spec: Readonly<Record<string, EnumParam>>): ViewParamsSpec {
  return {
    parse(raw: unknown, issues: ErrorDetail[]): ViewParams {
      const values: Record<string, string> = Object.fromEntries(Object.entries(spec).map(([name, param]) => [name, param.default]));
      if (raw === undefined) {
        return values;
      }
      if (!isObject(raw)) {
        issues.push({ field: 'params', issue: 'type' });
        return values;
      }
      for (const [name, value] of Object.entries(raw)) {
        const param = Object.hasOwn(spec, name) ? spec[name] : undefined;
        if (param === undefined) {
          issues.push({ field: `params.${name.slice(0, 64)}`, issue: 'unknown' });
        } else if (typeof value !== 'string' || !param.values.includes(value)) {
          issues.push({ field: `params.${name}`, issue: 'unknown' });
        } else {
          values[name] = value;
        }
      }
      return values;
    },
    jsonSchema: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(Object.entries(spec).map(([name, param]) => [name, { type: 'string', enum: [...param.values], default: param.default, description: param.description }])),
    },
  };
}
