import { describe, expect, it } from 'vitest';
import { errorSummary } from '@/lib/errorSummary';

// Logs keep the error class, a machine code and an HTTP status only.

class AuthApiError extends Error {
  constructor(message: string, public code: unknown, public status: unknown) {
    super(message);
    this.name = 'AuthApiError';
  }
}

describe('errorSummary', () => {
  it('keeps name, code and status', () => {
    expect(errorSummary(new AuthApiError('Request rate limit reached', 'over_request_rate_limit', 429))).toBe(
      'AuthApiError code=over_request_rate_limit status=429',
    );
    expect(errorSummary({ code: '42501', message: 'permission denied' })).toBe('code=42501');
    expect(errorSummary(new TypeError('fetch failed'))).toBe('TypeError');
  });

  it('never includes the message, stack, cause or other properties', () => {
    const error = Object.assign(
      new AuthApiError('User client@example.com rejected at https://abc.supabase.co/auth/v1/token', 'invalid_credentials', 400),
      { cause: new Error('refresh_token=eyJhbGciOi.secret'), body: '{"email":"client@example.com"}', access_token: 'eyJ.secret' },
    );
    const summary = errorSummary(error);
    expect(summary).toBe('AuthApiError code=invalid_credentials status=400');
    expect(summary).not.toMatch(/example\.com|supabase\.co|eyJ|secret/);
  });

  it('drops a code or name that could carry data', () => {
    const crafted = Object.assign(new Error('x'), { code: 'user client@example.com', status: 200.5 });
    crafted.name = 'Error: client@example.com';
    expect(errorSummary(crafted)).toBe('unknown');
    expect(errorSummary({ code: 'x'.repeat(65) })).toBe('unknown');
    expect(errorSummary({ status: 9999 })).toBe('unknown');
  });

  it.each([undefined, null, 'a string with client@example.com', 42, Symbol('s')])('handles %s', (value) => {
    expect(errorSummary(value)).toBe('unknown');
  });
});
