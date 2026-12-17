/**
 * Structured logger for Lurad's Node services: one JSON object per line on stderr.
 *
 * Stdout is left to the service's machine-readable output. Values under keys that name
 * secrets are replaced before writing, at any depth, so a log call cannot leak one.
 */

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger whose records carry `fields` as well as their own. */
  child(fields: LogFields): Logger;
}

export interface LoggerOptions {
  /** Lowest level written. Default: `LURAD_LOG_LEVEL`, else `info`. */
  level?: LogLevel;
  /** Where lines go. Default: `process.stderr`. */
  write?: (line: string) => void;
  /** Clock, for tests. */
  now?: () => Date;
}

const REDACTED = '[redacted]';
const SECRET_WORDS: ReadonlySet<string> = new Set([
  'token',
  'secret',
  'password',
  'passwd',
  'authorization',
  'cookie',
  'apikey',
  'privatekey',
  'credential',
]);
const MAX_DEPTH = 8;

/**
 * True when a field named `key` must never be written: its last word, or its last two words
 * joined, name a secret (`token`, `clientSecret`, `DEEPSEEK_API_KEY`, `privateKey`, ...).
 */
export function isSecretKey(key: string): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
  const singular = (word: string) => word.replace(/s$/, '');
  const last = singular(words.at(-1) ?? '');
  const lastTwo = singular(words.slice(-2).join(''));
  return SECRET_WORDS.has(last) || SECRET_WORDS.has(lastTwo);
}

function toLogLevel(value: string | undefined): LogLevel | undefined {
  return LOG_LEVELS.find((level) => level === value);
}

function errorFields(error: Error, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = { name: error.name, message: error.message };
  if (error.stack !== undefined) out.stack = error.stack;
  const { code } = error as { code?: unknown };
  if (code !== undefined) out.code = sanitize(code, depth + 1, seen);
  if (error.cause !== undefined) out.cause = sanitize(error.cause, depth + 1, seen);
  return out;
}

/** Copy `value` into JSON-safe data with secret-named keys redacted. */
export function sanitize(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'undefined') return undefined;
  if (typeof value === 'symbol' || typeof value === 'function') return String(value);
  if (depth >= MAX_DEPTH) return '[depth limit]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  try {
    if (value instanceof Error) return errorFields(value, depth, seen);
    if (value instanceof Date) return value.toISOString();
    if (Array.isArray(value)) return value.map((item: unknown) => sanitize(item, depth + 1, seen));
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = isSecretKey(key) ? REDACTED : sanitize(item, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

class JsonLineLogger implements Logger {
  readonly #name: string;
  readonly #threshold: number;
  readonly #write: (line: string) => void;
  readonly #now: () => Date;
  readonly #fields: LogFields;

  constructor(
    name: string,
    threshold: number,
    write: (line: string) => void,
    now: () => Date,
    fields: LogFields,
  ) {
    this.#name = name;
    this.#threshold = threshold;
    this.#write = write;
    this.#now = now;
    this.#fields = fields;
  }

  debug(message: string, fields?: LogFields): void {
    this.#log('debug', message, fields);
  }

  info(message: string, fields?: LogFields): void {
    this.#log('info', message, fields);
  }

  warn(message: string, fields?: LogFields): void {
    this.#log('warn', message, fields);
  }

  error(message: string, fields?: LogFields): void {
    this.#log('error', message, fields);
  }

  child(fields: LogFields): Logger {
    return new JsonLineLogger(this.#name, this.#threshold, this.#write, this.#now, {
      ...this.#fields,
      ...fields,
    });
  }

  #log(level: LogLevel, message: string, fields: LogFields | undefined): void {
    if (LOG_LEVELS.indexOf(level) < this.#threshold) return;
    const extra = sanitize({ ...this.#fields, ...fields }) as Record<string, unknown>;
    const record = {
      ...extra,
      time: this.#now().toISOString(),
      level,
      name: this.#name,
      msg: message,
    };
    try {
      this.#write(`${JSON.stringify(record)}\n`);
    } catch {
      // A broken log sink must never take the service down with it.
    }
  }
}

/** Create the logger for one service or module. */
export function createLogger(name: string, options: LoggerOptions = {}): Logger {
  const level = options.level ?? toLogLevel(process.env.LURAD_LOG_LEVEL) ?? 'info';
  const write =
    options.write ??
    ((line: string) => {
      process.stderr.write(line);
    });
  return new JsonLineLogger(
    name,
    LOG_LEVELS.indexOf(level),
    write,
    options.now ?? (() => new Date()),
    {},
  );
}
