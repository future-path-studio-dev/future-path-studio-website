import { test, expect } from '@playwright/test';

test.describe('Registration Page Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/register');
  });

  test('registration page loads successfully', async ({ page }) => {
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await expect(page.locator('input[name="confirmPassword"]')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });

  test('registration form accepts user input', async ({ page }) => {
    await page.locator('input[name="email"]').fill('test@example.com');
    await page.locator('input[name="password"]').fill('TestPassword123!');
    await page.locator('input[name="confirmPassword"]').fill('TestPassword123!');

    await expect(page.locator('input[name="email"]')).toHaveValue('test@example.com');
    await expect(page.locator('input[name="password"]')).toHaveValue('TestPassword123!');
    await expect(page.locator('input[name="confirmPassword"]')).toHaveValue('TestPassword123!');
  });

  test('registration button is disabled before accepting terms', async ({ page }) => {
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
  });

  test('accepting terms enables registration button', async ({ page }) => {
    const terms = page.getByRole('checkbox', {
      name: 'I agree to the Terms and Privacy Policy.',
    });

    await terms.check();
    await expect(terms).toBeChecked();
    await expect(page.locator('button[type="submit"]')).toBeEnabled();
  });

  test('login navigation link is available', async ({ page }) => {
    await expect(
      page.locator('a[href="/login"]:visible').first()
    ).toBeVisible();
  });
});