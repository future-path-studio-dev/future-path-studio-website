import { test, expect } from '@playwright/test';

const clientPortalRoutes = [
  '/client',
  '/client/enquiries',
  '/client/consultations',
  '/client/saved-resources',
  '/client/profile',
] as const;

test.describe('client portal guest access denial', () => {
  for (const route of clientPortalRoutes) {
    test(`redirects unauthenticated visitors from ${route} to /login`, async ({ page }) => {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: 'Login', exact: true })).toBeVisible();
    });

    test(`never sends protected content on ${route} to guests`, async ({ request }) => {
      const response = await request.get(route, { maxRedirects: 0 });
      expect(response.status()).toBe(307);
      const location = response.headers().location;
      expect(location).toBeTruthy();
      expect(new URL(location, 'http://localhost').pathname).toBe('/login');
    });
  }
});
