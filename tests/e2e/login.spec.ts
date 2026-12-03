import { test, expect } from '@playwright/test';

test.describe('Login Page Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
  });

  test('login page loads successfully', async ({ page }) => {
    await expect(page.getByRole('button', {
      name: 'Login',
      exact: true,
    })).toBeVisible();

    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toBeVisible();
  });

  test('login form accepts user input', async ({ page }) => {
    const email = page.locator('input[name="email"]');
    const password = page.locator('input[name="password"]');

    await email.fill('test@example.com');
    await password.fill('TestPassword123!');

    await expect(email).toHaveValue('test@example.com');
    await expect(password).toHaveValue('TestPassword123!');
  });

  test('forgot password link is available', async ({ page }) => {
    await expect(page.getByRole('link', {
      name: 'Forgot password?',
    })).toHaveAttribute('href', '/forgot-password');
  });

  test('registration link is available', async ({ page }) => {
    await expect(page.getByRole('link', {
      name: 'Register',
      exact: true,
    })).toHaveAttribute('href', '/register');
  });
});