import { existsSync, readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// End-to-end checks that need no Supabase project: validation, route guards
// and the "not configured" behaviour. Flows that need a real (approved)
// development database are covered by the unit tests with a mocked client.
//
// When .env.local configures Supabase, the "not configured" assertions do not
// apply and are skipped.
const supabaseConfigured =
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) ||
  (existsSync('.env.local') && /^NEXT_PUBLIC_SUPABASE_URL=\S+/m.test(readFileSync('.env.local', 'utf8')));

const notAvailable = 'Account access is not available yet.';

test.describe('protected routes', () => {
  test('unauthenticated visitors are sent from /client to /login', async ({ page }) => {
    await page.goto('/client');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Login', exact: true })).toBeVisible();
  });

  test('unauthenticated visitors are sent from /admin to /login', async ({ page }) => {
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('protected content is never sent to guests', async ({ request }) => {
    const response = await request.get('/client', { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(new URL(response.headers().location, 'http://localhost').pathname).toBe('/login');
  });
});

test.describe('login', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
  });

  test('shows validation errors and focuses the first invalid field', async ({ page }) => {
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText('Please enter your email address.')).toBeVisible();
    await expect(page.getByText('Please enter your password.')).toBeVisible();
    await expect(page.locator('#login-email')).toBeFocused();
  });

  test('rejects an email without a top-level domain', async ({ page }) => {
    await page.locator('#login-email').fill('alex.taylor@email');
    await page.locator('#login-password').fill('whatever');
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText('Please enter a valid email address.')).toBeVisible();
  });

  test('never reports success when Supabase is not configured', async ({ page }) => {
    test.skip(supabaseConfigured, 'Supabase is configured locally');
    await page.locator('#login-email').fill('client@example.com');
    await page.locator('#login-password').fill('CorrectHorse1');
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    await expect(page.getByText(notAvailable, { exact: true })).toBeVisible();
    await expect(page.getByText('Login successful.')).toHaveCount(0);
  });
});

test.describe('registration', () => {
  test('shows the Figma validation messages', async ({ page }) => {
    await page.goto('/register');
    await page.locator('#register-first-name').fill('Alex');
    await page.locator('#register-last-name').fill('Taylor');
    await page.locator('#register-email').fill('alex.taylor@email');
    await page.locator('#register-password').fill('CorrectHorse1');
    await page.locator('#register-confirm-password').fill('Different1');
    await page.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy.' }).check();
    await page.getByRole('button', { name: 'Register' }).click();
    await expect(page.getByText('Please enter a valid email address.')).toBeVisible();
    await expect(page.getByText('Passwords do not match.')).toBeVisible();
  });

  test('does not create an account when Supabase is not configured', async ({ page }) => {
    test.skip(supabaseConfigured, 'Supabase is configured locally');
    await page.goto('/register');
    await page.locator('#register-first-name').fill('Alex');
    await page.locator('#register-last-name').fill('Taylor');
    await page.locator('#register-email').fill('alex@example.com');
    await page.locator('#register-password').fill('CorrectHorse1');
    await page.locator('#register-confirm-password').fill('CorrectHorse1');
    await page.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy.' }).check();
    await page.getByRole('button', { name: 'Register' }).click();
    await expect(page.getByText(notAvailable, { exact: true })).toBeVisible();
  });
});

test.describe('password reset', () => {
  test('forgot password validates the email', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByText('Please enter your email address.')).toBeVisible();
  });

  test('forgot password does not pretend to send a link when Supabase is not configured', async ({ page }) => {
    test.skip(supabaseConfigured, 'Supabase is configured locally');
    await page.goto('/forgot-password');
    await page.locator('#forgot-email').fill('client@example.com');
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByText(notAvailable, { exact: true })).toBeVisible();
    await expect(page.getByText('Check your email')).toHaveCount(0);
  });

  test('reset password without a recovery session explains the link has expired', async ({ page }) => {
    await page.goto('/reset-password');
    await expect(page.getByRole('heading', { name: 'Reset link expired' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request a New Link' })).toHaveAttribute('href', '/forgot-password');
  });
});

test.describe('email confirmation link', () => {
  test('an invalid or expired link shows the link error page and signs nobody in', async ({ page }) => {
    await page.goto('/auth/confirm?token_hash=invalid&type=signup');
    await expect(page).toHaveURL(/\/auth\/error$/);
    await expect(page.getByRole('heading', { name: 'Link invalid or expired' })).toBeVisible();
    await page.goto('/client');
    await expect(page).toHaveURL(/\/login$/);
  });

  test('ignores off-site redirect targets', async ({ request }) => {
    const response = await request.get('/auth/confirm?token_hash=x&type=signup&next=https://evil.example', { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).not.toContain('evil.example');
  });
});
