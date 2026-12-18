import { test, expect } from '@playwright/test';

test.describe('Consultation booking page', () => {
  test('loads with the booking form', async ({ page }) => {
    await page.goto('/book-consultation');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByLabel('Service')).toBeVisible();
    await expect(page.getByLabel('Preferred date')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request Consultation' })).toBeVisible();
  });

  test('preselects the service from the URL', async ({ page }) => {
    await page.goto('/book-consultation?service=tas-development');
    await expect(page.getByLabel('Service')).toHaveValue('tas-development');
  });

  test('ignores an unknown service in the URL', async ({ page }) => {
    await page.goto('/book-consultation?service=not-a-service');
    await expect(page.getByLabel('Service')).toHaveValue('');
  });

  test('shows validation errors when submitted empty', async ({ page }) => {
    await page.goto('/book-consultation');
    await page.getByRole('button', { name: 'Request Consultation' }).click();

    await expect(page.getByText('Please select a service.')).toBeVisible();
    await expect(page.getByText('First name is required.')).toBeVisible();
    await expect(page.getByText('Please choose a preferred date.')).toBeVisible();
    await expect(page.getByLabel('Service')).toBeFocused();
  });

  test('service detail page links to the booking form', async ({ page }) => {
    await page.goto('/services/tas-development');
    await expect(page.getByRole('link', { name: 'Request a Consultation' })).toHaveAttribute(
      'href',
      '/book-consultation?service=tas-development',
    );
  });

  test('has no horizontal scroll on a phone screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/book-consultation');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
