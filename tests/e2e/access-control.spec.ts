import { test, expect } from '@playwright/test';

test.describe('Administrator Access Control', () => {
  test('guest cannot access the administrator dashboard', async ({ page }) => {
    await page.goto('/admin');

    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);

    await expect(
      page.getByRole('heading', {
        name: 'Administration',
        exact: true,
      })
    ).toHaveCount(0);
  });
});