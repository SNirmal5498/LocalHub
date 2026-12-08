export interface ValidationIssue {
  field: string;
  code: string;
  message: string;
}

export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: ValidationIssue[] };

export interface SchemaType<T> {
  parse(value: unknown, path?: string): ParseResult<T>;
  optional(): SchemaType<T | undefined>;
  nullable(): SchemaType<T | null>;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+]?[0-9\s\-().]{10,15}$/;

function createSchema<T>(parser: (value: unknown, path: string) => ParseResult<T>): SchemaType<T> {
  return {
    parse(value: unknown, path = 'value') {
      return parser(value, path);
    },
    optional() {
      return createSchema<T | undefined>((value, path) => {
        if (value === undefined) return { ok: true, data: undefined };
        return parser(value, path);
      });
    },
    nullable() {
      return createSchema<T | null>((value, path) => {
        if (value === null) return { ok: true, data: null };
        return parser(value, path);
      });
    },
  };
}

export const s = {
  string(opts?: {
    min?: number;
    max?: number;
    trim?: boolean;
    allowEmpty?: boolean;
    pattern?: RegExp;
    patternMessage?: string;
    label?: string;
  }): SchemaType<string> {
    const label = opts?.label || 'Field';
    return createSchema<string>((value, path) => {
      if (typeof value !== 'string') {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_TYPE', message: `${label} must be a text string.` }],
        };
      }
      const processed = opts?.trim !== false ? value.trim() : value;
      if (!opts?.allowEmpty && processed.length === 0) {
        return {
          ok: false,
          issues: [{ field: path, code: 'REQUIRED', message: `${label} is required.` }],
        };
      }
      if (opts?.min !== undefined && processed.length < opts.min) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'TOO_SHORT',
              message: `${label} must be at least ${opts.min} characters.`,
            },
          ],
        };
      }
      if (opts?.max !== undefined && processed.length > opts.max) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'TOO_LONG',
              message: `${label} cannot exceed ${opts.max} characters.`,
            },
          ],
        };
      }
      if (opts?.pattern && !opts.pattern.test(processed)) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'INVALID_FORMAT',
              message: opts.patternMessage || `${label} format is invalid.`,
            },
          ],
        };
      }
      return { ok: true, data: processed };
    });
  },

  email(label = 'Email address'): SchemaType<string> {
    return createSchema<string>((value, path) => {
      if (typeof value !== 'string') {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_EMAIL', message: `Please enter a valid email address.` }],
        };
      }
      const clean = value.trim().toLowerCase();
      if (!clean || clean.length > 254 || !EMAIL_RE.test(clean)) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_EMAIL', message: `Please enter a valid ${label.toLowerCase()}.` }],
        };
      }
      return { ok: true, data: clean };
    });
  },

  phone(opts?: { allowEmpty?: boolean; label?: string }): SchemaType<string> {
    const label = opts?.label || 'Phone number';
    return createSchema<string>((value, path) => {
      if (typeof value !== 'string') {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_PHONE', message: `${label} must be a string.` }],
        };
      }
      const clean = value.trim();
      if (!clean) {
        if (opts?.allowEmpty) return { ok: true, data: '' };
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_PHONE', message: `${label} is required.` }],
        };
      }
      const digits = clean.replace(/\D/g, '').length;
      if (!PHONE_RE.test(clean) || digits < 10 || digits > 15) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'INVALID_PHONE',
              message: `Please provide a valid ${label.toLowerCase()} (10-15 digits).`,
            },
          ],
        };
      }
      return { ok: true, data: clean };
    });
  },

  id(label = 'Identifier'): SchemaType<string> {
    return createSchema<string>((value, path) => {
      if (typeof value !== 'string' || !VALID_ID_RE.test(value.trim())) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_ID', message: `Invalid ${label}.` }],
        };
      }
      return { ok: true, data: value.trim() };
    });
  },

  number(opts?: {
    min?: number;
    max?: number;
    integer?: boolean;
    coerce?: boolean;
    label?: string;
  }): SchemaType<number> {
    const label = opts?.label || 'Number';
    return createSchema<number>((value, path) => {
      if (
        typeof value === 'boolean' ||
        value === null ||
        value === undefined ||
        typeof value === 'object' ||
        (typeof value === 'string' && value.trim() === '')
      ) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_NUMBER', message: `${label} must be a valid number.` }],
        };
      }
      const num =
        typeof value === 'number'
          ? value
          : opts?.coerce
            ? Number(String(value).trim())
            : NaN;
      if (!Number.isFinite(num)) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_NUMBER', message: `${label} must be a finite number.` }],
        };
      }
      if (opts?.integer && !Number.isInteger(num)) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_INTEGER', message: `${label} must be a whole integer.` }],
        };
      }
      if (opts?.min !== undefined && num < opts.min) {
        return {
          ok: false,
          issues: [{ field: path, code: 'OUT_OF_RANGE', message: `${label} must be at least ${opts.min}.` }],
        };
      }
      if (opts?.max !== undefined && num > opts.max) {
        return {
          ok: false,
          issues: [{ field: path, code: 'OUT_OF_RANGE', message: `${label} cannot exceed ${opts.max}.` }],
        };
      }
      return { ok: true, data: num };
    });
  },

  boolean(opts?: { coerce?: boolean; label?: string }): SchemaType<boolean> {
    const label = opts?.label || 'Flag';
    return createSchema<boolean>((value, path) => {
      if (typeof value === 'boolean') return { ok: true, data: value };
      if (opts?.coerce && typeof value === 'string') {
        const lower = value.trim().toLowerCase();
        if (lower === 'true' || lower === '1') return { ok: true, data: true };
        if (lower === 'false' || lower === '0') return { ok: true, data: false };
      }
      return {
        ok: false,
        issues: [{ field: path, code: 'INVALID_BOOLEAN', message: `${label} must be a boolean.` }],
      };
    });
  },

  enum<const T extends readonly string[]>(values: T, label = 'Value'): SchemaType<T[number]> {
    const allowed = new Set<string>(values);
    return createSchema<T[number]>((value, path) => {
      if (typeof value !== 'string' || !allowed.has(value.trim())) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'INVALID_ENUM',
              message: `${label} must be one of: ${values.join(', ')}.`,
            },
          ],
        };
      }
      return { ok: true, data: value.trim() as T[number] };
    });
  },

  isoDate(label = 'Date'): SchemaType<string> {
    return createSchema<string>((value, path) => {
      if (typeof value !== 'string' || !value.trim()) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_DATE', message: `${label} must be a valid date string.` }],
        };
      }
      const d = new Date(value.trim());
      if (Number.isNaN(d.getTime())) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_DATE', message: `${label} is not a valid date.` }],
        };
      }
      return { ok: true, data: value.trim() };
    });
  },

  array<T>(
    itemSchema: SchemaType<T>,
    opts?: { min?: number; max?: number; label?: string }
  ): SchemaType<T[]> {
    const label = opts?.label || 'List';
    return createSchema<T[]>((value, path) => {
      if (!Array.isArray(value)) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_ARRAY', message: `${label} must be an array.` }],
        };
      }
      if (opts?.min !== undefined && value.length < opts.min) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'ARRAY_TOO_SMALL',
              message: `${label} must contain at least ${opts.min} item(s).`,
            },
          ],
        };
      }
      if (opts?.max !== undefined && value.length > opts.max) {
        return {
          ok: false,
          issues: [
            {
              field: path,
              code: 'ARRAY_TOO_LARGE',
              message: `${label} cannot exceed ${opts.max} item(s).`,
            },
          ],
        };
      }

      const items: T[] = [];
      const issues: ValidationIssue[] = [];
      value.forEach((rawItem, idx) => {
        const res = itemSchema.parse(rawItem, `${path}[${idx}]`);
        if (res.ok) items.push(res.data);
        else issues.push(...res.issues);
      });
      if (issues.length > 0) return { ok: false, issues };
      return { ok: true, data: items };
    });
  },

  union<T>(
    variants: SchemaType<any>[],
    opts?: { code?: string; message?: string; label?: string }
  ): SchemaType<T> {
    return createSchema<T>((value, path) => {
      let firstIssues: ValidationIssue[] | null = null;
      for (const variant of variants) {
        const res = variant.parse(value, path);
        if (res.ok) return { ok: true, data: res.data as T };
        if (!firstIssues) firstIssues = res.issues;
      }
      if (opts?.message) {
        return {
          ok: false,
          issues: [{ field: path, code: opts.code || 'INVALID_TYPE', message: opts.message }],
        };
      }
      return {
        ok: false,
        issues: firstIssues || [{ field: path, code: 'INVALID_TYPE', message: `${opts?.label || 'Field'} has an invalid format.` }],
      };
    });
  },

  object<Shape extends Record<string, SchemaType<any>>>(
    shape: Shape,
    opts?: { unknownKeys?: 'allow' | 'reject' | 'strip'; label?: string }
  ): SchemaType<{ [K in keyof Shape]: Shape[K] extends SchemaType<infer U> ? U : never }> {
    const unknownPolicy = opts?.unknownKeys || 'allow';
    const label = opts?.label || 'Payload';

    return createSchema((value, path) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {
          ok: false,
          issues: [{ field: path, code: 'INVALID_OBJECT', message: `${label} must be a JSON object.` }],
        };
      }

      const input = value as Record<string, unknown>;
      const issues: ValidationIssue[] = [];
      const parsed: Record<string, unknown> = {};

      if (unknownPolicy === 'reject') {
        const unexpected = Object.keys(input).filter(k => !Object.prototype.hasOwnProperty.call(shape, k));
        if (unexpected.length > 0) {
          return {
            ok: false,
            issues: [
              {
                field: `${path}.${unexpected[0]}`,
                code: 'UNEXPECTED_FIELD',
                message: `Unexpected or disallowed field(s): ${unexpected.join(', ')}.`,
              },
            ],
          };
        }
      } else if (unknownPolicy === 'allow') {
        for (const k of Object.keys(input)) {
          if (!Object.prototype.hasOwnProperty.call(shape, k)) {
            parsed[k] = input[k];
          }
        }
      }

      for (const key of Object.keys(shape)) {
        const res = shape[key].parse(input[key], path ? `${path}.${key}` : key);
        if (res.ok) {
          if (res.data !== undefined) {
            parsed[key] = res.data;
          }
        } else {
          issues.push(...res.issues);
        }
      }

      if (issues.length > 0) {
        return { ok: false, issues };
      }

      return { ok: true, data: parsed as any };
    });
  },
};

export function validateStrictPagination(
  query: Record<string, any>,
  opts: { maxLimit?: number; defaultLimit?: number; maxPage?: number } = {}
): { ok: true; page: number; limit: number } | { ok: false; message: string; code: string } {
  const maxLimit = opts.maxLimit ?? 100;
  const defaultLimit = opts.defaultLimit ?? 12;
  const maxPage = opts.maxPage ?? 10_000;

  let page = 1;
  if (query.page !== undefined && String(query.page).trim() !== '') {
    const rawPage = String(query.page).trim();
    if (!/^\d+$/.test(rawPage)) {
      return { ok: false, code: 'INVALID_PAGINATION', message: 'page must be a positive whole integer.' };
    }
    const num = Number(rawPage);
    if (!Number.isSafeInteger(num) || num < 1 || num > maxPage) {
      return {
        ok: false,
        code: 'INVALID_PAGINATION',
        message: `page must be between 1 and ${maxPage}.`,
      };
    }
    page = num;
  }

  let limit = defaultLimit;
  if (query.limit !== undefined && String(query.limit).trim() !== '') {
    const rawLimit = String(query.limit).trim();
    if (!/^\d+$/.test(rawLimit)) {
      return { ok: false, code: 'INVALID_PAGINATION', message: 'limit must be a positive whole integer.' };
    }
    const num = Number(rawLimit);
    if (!Number.isSafeInteger(num) || num < 1 || num > maxLimit) {
      return {
        ok: false,
        code: 'INVALID_PAGINATION',
        message: `limit must be between 1 and ${maxLimit}.`,
      };
    }
    limit = num;
  }

  return { ok: true, page, limit };
}
