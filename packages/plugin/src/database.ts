/**
 * A plugin's private database, for a plugin Korsi runs (`runtime.database`, plugin API 1.12).
 *
 * Korsi gives each installation of such a plugin one PostgreSQL database and one role of its own,
 * beside its container, and hands them over in three variables (ADR-0137):
 *
 * - `KORSI_DATABASE_URL`: `postgresql://kp_<id>@plugin-db:5432/kp_<id>`, without the password;
 * - `KORSI_DATABASE_PASSWORD`: the role's password;
 * - `KORSI_DATABASE_QUOTA_BYTES`: the size the manifest asked for. Past it, Korsi makes the database
 *   read-only for new sessions until it is back under nine tenths of it. Do not override
 *   `default_transaction_read_only`.
 *
 * The role may hold ten connections at once; keep a small pool and connect again after a failure.
 * What Korsi, Korsyar or another plugin must see is still a record or a proposal.
 */

export const DATABASE_URL_VARIABLE = 'KORSI_DATABASE_URL';
export const DATABASE_PASSWORD_VARIABLE = 'KORSI_DATABASE_PASSWORD';
export const DATABASE_QUOTA_VARIABLE = 'KORSI_DATABASE_QUOTA_BYTES';

type Environment = Record<string, string | undefined>;

/** The installation's database URL with its password, or `null` when it has none. */
export function databaseUrl(env: Environment = process.env): string | null {
  const raw = env[DATABASE_URL_VARIABLE];
  if (!raw) return null;
  const url = new URL(raw);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname || !url.username) {
    throw new Error(`${DATABASE_URL_VARIABLE} is not a postgresql:// URL with a user and a host`);
  }
  const password = env[DATABASE_PASSWORD_VARIABLE];
  if (password) url.password = encodeURIComponent(password);
  return url.toString();
}

/** The size the installation's database may reach, or `null` when it has none. */
export function databaseQuotaBytes(env: Environment = process.env): number | null {
  const value = env[DATABASE_QUOTA_VARIABLE];
  return value && /^\d+$/.test(value) ? Number(value) : null;
}
