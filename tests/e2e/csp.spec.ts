import { test, expect, type Page } from '@playwright/test';

// The Content-Security-Policy as a real browser enforces it
// (docs/CONTENT_SECURITY_POLICY.md). The directive values themselves are unit
// tested in tests/unit/security/csp.test.ts. Playwright runs `next dev` here,
// so this is the development policy ('unsafe-eval' added for React).

const pages = [
  '/',
  '/about',
  '/services',
  '/resources',
  '/contact',
  '/faq',
  '/book-consultation',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/auth/confirm',
  '/client', // redirects to /login for a guest
  '/no-such-page',
];

type ViolationWindow = Window & { cspViolations?: string[] };

async function recordViolations(page: Page) {
  await page.addInitScript(() => {
    const store = window as ViolationWindow;
    store.cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      store.cspViolations?.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
}
const violations = (page: Page) => page.evaluate(() => (window as ViolationWindow).cspViolations);

test.describe('Content-Security-Policy', () => {
  for (const path of pages) {
    test(`${path} sends one policy and causes no violations`, async ({ page }) => {
      await recordViolations(page);
      const response = await page.goto(path);
      const policies = (await response!.headersArray()).filter(({ name }) => name.toLowerCase() === 'content-security-policy');
      expect(policies).toHaveLength(1);
      await page.waitForLoadState('load');
      expect(await violations(page)).toEqual([]);
    });
  }

  test('blocks scripts, frames and connections to an origin that is not allowed', async ({ page }) => {
    await recordViolations(page);
    // Nothing leaves the machine even if the policy is broken.
    await page.route('https://blocked.example/**', (route) => route.abort());
    await page.goto('/contact');
    await page.evaluate(async () => {
      const script = document.createElement('script');
      script.src = 'https://blocked.example/x.js';
      const frame = document.createElement('iframe');
      frame.src = 'https://blocked.example/frame';
      document.body.append(script, frame);
      await fetch('https://blocked.example/data').catch(() => undefined);
    });
    await expect
      .poll(async () => (await violations(page))?.map((v) => v.split(' ')[0]).sort())
      .toEqual(['connect-src', 'frame-src', 'script-src-elem']);
  });
});
