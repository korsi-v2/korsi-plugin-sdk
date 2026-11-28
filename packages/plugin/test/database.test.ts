import { describe, expect, it } from 'vitest';

import { databaseQuotaBytes, databaseUrl } from '../src/index.js';

const URL_ = 'postgresql://kp_0123456789ab@plugin-db:5432/kp_0123456789ab';

describe('a private database (ADR-0137)', () => {
  it('puts the password into the URL', () => {
    expect(databaseUrl({ KORSI_DATABASE_URL: URL_, KORSI_DATABASE_PASSWORD: 'a/b@c:d' })).toBe(
      'postgresql://kp_0123456789ab:a%2Fb%40c%3Ad@plugin-db:5432/kp_0123456789ab'
    );
  });

  it('is null without one', () => {
    expect(databaseUrl({})).toBeNull();
    expect(databaseQuotaBytes({})).toBeNull();
  });

  it('reads the quota', () => {
    expect(databaseQuotaBytes({ KORSI_DATABASE_QUOTA_BYTES: '1073741824' })).toBe(1024 ** 3);
  });

  it('refuses another kind of URL', () => {
    expect(() => databaseUrl({ KORSI_DATABASE_URL: 'mysql://x@y/z' })).toThrow(/postgresql/);
  });
});
