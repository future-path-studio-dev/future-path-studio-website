import { test, expect } from '@playwright/test';

for (const width of [390, 1440]) {
  test.describe(`Public pages at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('About page links to contact', async ({ page }) => {
      await page.goto('/about');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('About The Future Path Studio');
      const hero = page.locator('section').filter({
      has: page.getByRole('heading', { level: 1, name: 'About The Future Path Studio' }),
    });
    const contactLink = hero.getByRole('link', { name: 'Contact Us', exact: true });
    await expect(contactLink).toHaveCount(1);
    await expect(contactLink).toHaveAttribute('href', '/contact');
    await contactLink.click();
      await expect(page).toHaveURL(/\/contact$/);
    });

    test('FAQ supports keyboard expansion and collapse', async ({ page }) => {
      await page.goto('/faq');
      const question = page.getByRole('button', { name: 'What services does The Future Path Studio provide?' });
      await expect(question).toHaveAttribute('aria-expanded', 'false');
      await question.focus();
      await question.press('Enter');
      await expect(question).toHaveAttribute('aria-expanded', 'true');
      await question.press('Space');
      await expect(question).toHaveAttribute('aria-expanded', 'false');
    });

    test('Contact rejects empty submission and focuses first invalid field', async ({ page }) => {
      await page.goto('/contact');
      await page.getByRole('button', { name: 'Send Message' }).click();
      const first = page.locator('#contact-firstName');
      await expect(first).toHaveAttribute('aria-invalid', 'true');
      await expect(first).toBeFocused();
      await expect(page.locator('#contact-email')).toHaveAttribute('aria-invalid', 'true');
    });
  });
}

