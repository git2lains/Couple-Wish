/**
 * Centralised runtime configuration helpers.
 *
 * The API used to read secrets with a "getEnv() || '<literal fallback>'" pattern
 * which silently produced a *working* server with publicly known secrets
 * (for example the JWT signing key `supersecret_jwt_key_here` or the backup
 * password `default_password`). Those fallbacks are gone: every secret is now
 * mandatory and the server must fail closed.
 *
 * The helpers below are dependency free and WebCrypto/node agnostic so they
 * can be bundled into Cloudflare Workers as well as the Node/Express server.
 */

/** Thrown when a mandatory configuration value is missing or blank. */
export class MissingConfigError extends Error {
  constructor(public readonly key: string) {
    super(`Missing required configuration: ${key}`);
    this.name = 'MissingConfigError';
  }
}

/**
 * Thrown when a configuration value is present but unusable (for example a
 * JWT signing key that is shorter than the enforced minimum).
 *
 * The message is SAFE to return to the client: it names the variable and the
 * rule it has to satisfy, but never contains the value itself. A deployment
 * that is misconfigured this way is broken anyway, and an opaque
 * "Internal server error" would leave the operator with no way to find the
 * problem.
 */
export class ConfigError extends Error {
  constructor(
    public readonly key: string,
    message: string
  ) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** `true` when the error is a (safe to display) configuration problem. */
export function isConfigError(error: any): boolean {
  return (
    error instanceof ConfigError ||
    error instanceof MissingConfigError ||
    error?.name === 'ConfigError' ||
    error?.name === 'MissingConfigError'
  );
}

/**
 * Reads a configuration value.
 *
 * Order of precedence:
 *   1. `env[key]`   - the Cloudflare Workers/Pages binding (or any plain object
 *                     holding the runtime bindings).
 *   2. `process.env[key]` - the Node.js entrypoint / local development.
 *
 * Values are trimmed; a blank value is treated as "not configured".
 */
export function readEnv(env: any, key: string): string | undefined {
  if (env) {
    const raw = env[key];
    if (typeof raw === 'string' && raw.trim() !== '') {
      return raw.trim();
    }
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw);
    }
    if (typeof raw === 'boolean') {
      return String(raw);
    }
  }

  if (
    typeof process !== 'undefined' &&
    process.env &&
    typeof process.env[key] === 'string' &&
    process.env[key]!.trim() !== ''
  ) {
    return process.env[key]!.trim();
  }

  return undefined;
}

/**
 * Like {@link readEnv} but throws {@link MissingConfigError} when the value is
 * missing or blank. Never returns a default: callers must handle the failure
 * explicitly so that a misconfigured deployment fails closed.
 */
export function requireEnv(env: any, key: string): string {
  const value = readEnv(env, key);
  if (!value) {
    throw new MissingConfigError(key);
  }
  return value;
}

/** Values that are interpreted as boolean `true`. */
const TRUTHY_VALUES = ['true', '1', 'yes', 'on', 'y'];
/** Values that are interpreted as boolean `false`. */
const FALSY_VALUES = ['false', '0', 'no', 'off', 'n'];

/**
 * Reads a boolean flag. `true` / `1` / `yes` / `on` (case insensitive) enable
 * the flag, `false` / `0` / `no` / `off` disable it. Missing or unparsable
 * values fall back to `defaultValue`.
 */
export function getEnvFlag(env: any, key: string, defaultValue = false): boolean {
  const raw = readEnv(env, key);
  if (raw === undefined) {
    return defaultValue;
  }

  const normalized = raw.toLowerCase();
  if (TRUTHY_VALUES.indexOf(normalized) !== -1) {
    return true;
  }
  if (FALSY_VALUES.indexOf(normalized) !== -1) {
    return false;
  }
  return defaultValue;
}

/**
 * Checks whether new user registration is enabled (`ALLOW_REGISTRATION`).
 *
 * Defaults to `true` when unset or blank so existing deployments continue
 * working without extra configuration. When explicitly configured, only
 * truthy values (`true` / `1` / `yes` / `on` / `y`, case-insensitive) enable
 * registration — `false`, `False`, `0`, and any unparsable value (such as
 * typos like `Flase`) fail closed to `false`.
 */
export function isRegistrationAllowed(env?: any): boolean {
  const raw = readEnv(env, 'ALLOW_REGISTRATION');
  if (raw === undefined) {
    return true;
  }
  return TRUTHY_VALUES.indexOf(raw.toLowerCase()) !== -1;
}

/**
 * Reads a numeric value. Missing or unparsable values fall back to
 * `defaultValue` (never to `0`, so a typo cannot silently disable a limit).
 * When `min`/`max` are provided the result is clamped into that range.
 */
export function getEnvNumber(
  env: any,
  key: string,
  defaultValue: number,
  min?: number,
  max?: number
): number {
  const raw = readEnv(env, key);
  let value = defaultValue;

  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      value = parsed;
    }
  }

  return clampNumber(value, min, max);
}

/** Clamps `value` into `[min, max]`; missing bounds are simply not applied. */
export function clampNumber(value: number, min?: number, max?: number): number {
  let result = value;
  if (typeof min === 'number' && Number.isFinite(min) && result < min) {
    result = min;
  }
  if (typeof max === 'number' && Number.isFinite(max) && result > max) {
    result = max;
  }
  return result;
}

/**
 * Detects a production environment.
 *
 * Looked up in the runtime bindings first and in `process.env` afterwards.
 * `NODE_ENV`, `ENVIRONMENT` and `ENV` are all accepted, as are the boolean
 * flags `PRODUCTION` / `IS_PRODUCTION`.
 */
export function isProduction(env?: any): boolean {
  for (const key of ['NODE_ENV', 'ENVIRONMENT', 'ENV']) {
    const raw = readEnv(env, key);
    if (raw !== undefined) {
      const normalized = raw.toLowerCase();
      if (normalized === 'production' || normalized === 'prod') {
        return true;
      }
      if (
        normalized === 'development' ||
        normalized === 'dev' ||
        normalized === 'test' ||
        normalized === 'staging'
      ) {
        return false;
      }
    }
  }

  if (getEnvFlag(env, 'PRODUCTION', false)) {
    return true;
  }
  if (getEnvFlag(env, 'IS_PRODUCTION', false)) {
    return true;
  }

  return false;
}
