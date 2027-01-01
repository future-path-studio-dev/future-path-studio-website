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

  test('direct admin requests redirect unauthenticated users', async ({ request }) => {
    const response = await request.get('/admin', {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(307);

    const location = response.headers().location;
    expect(location).toBeTruthy();

    expect(
      new URL(location, 'http://localhost').pathname
    ).toBe('/login');
  });
});