import { test, expect } from '@playwright/test';

test.describe('Contact Form Tests', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/contact');
  });

  test('contact form loads successfully', async ({ page }) => {
    await expect(page.getByLabel('First name')).toBeVisible();
    await expect(page.getByLabel('Last name')).toBeVisible();
    await expect(page.getByLabel('Email address')).toBeVisible();
    await expect(page.getByLabel('Subject')).toBeVisible();

    await expect(
      page.getByRole('textbox', { name: 'Message', exact: true })
    ).toBeVisible();
  });

  test('empty form displays individual validation errors', async ({ page }) => {
    await page.locator('form button[type="submit"]').click();

    await expect(
      page.getByText('First name is required.', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('Last name is required.', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('Please enter a valid email address.', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('Subject is required.', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByText('Please enter your message.', { exact: true })
    ).toBeVisible();
  });

  test('contact form accepts user input', async ({ page }) => {
    const message = page.getByRole('textbox', {
      name: 'Message',
      exact: true,
    });

    await page.getByLabel('First name').fill('Test');
    await page.getByLabel('Last name').fill('User');
    await page.getByLabel('Email address').fill('test@example.com');
    await page.getByLabel('Subject').fill('Website enquiry');
    await message.fill('This is an automated test message.');

    await expect(page.getByLabel('First name')).toHaveValue('Test');
    await expect(page.getByLabel('Last name')).toHaveValue('User');
    await expect(page.getByLabel('Email address')).toHaveValue('test@example.com');
    await expect(page.getByLabel('Subject')).toHaveValue('Website enquiry');
    await expect(message).toHaveValue('This is an automated test message.');
  });

  test('invalid email displays correct validation error', async ({ page }) => {
    await page.getByLabel('First name').fill('Test');
    await page.getByLabel('Last name').fill('User');
    await page.getByLabel('Email address').fill('invalid-email');
    await page.getByLabel('Subject').fill('Website enquiry');

    await page.getByRole('textbox', {
      name: 'Message',
      exact: true,
    }).fill('This is an automated test message.');

    await page.locator('form button[type="submit"]').click();

    await expect(
      page.getByText('Please enter a valid email address.', { exact: true })
    ).toBeVisible();

    await expect(
      page.getByLabel('Email address')
    ).toHaveAttribute('aria-invalid', 'true');
  });

  test('valid submission displays unavailable response without backend', async ({ page }) => {
    await page.getByLabel('First name').fill('Test');
    await page.getByLabel('Last name').fill('User');
    await page.getByLabel('Email address').fill('test@example.com');
    await page.getByLabel('Subject').fill('Website enquiry');

    await page.getByRole('textbox', {
      name: 'Message',
      exact: true,
    }).fill('This is an automated test message.');

    await page.locator('form button[type="submit"]').click();

    const status = page.locator('#contact-status');

    await expect(status).toBeVisible();

    await expect(status).toContainText(
      'Your message has not been sent.'
    );

    await expect(status).toContainText(
      'Online enquiries are not available yet.'
    );

    await expect(
      status.getByRole('link', {
        name: 'hello@futurepathstudio.com',
      })
    ).toHaveAttribute(
      'href',
      'mailto:hello@futurepathstudio.com'
    );
  });
});