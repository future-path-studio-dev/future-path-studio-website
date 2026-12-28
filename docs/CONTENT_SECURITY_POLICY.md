# Content-Security-Policy (W6)

**Status:** LOCAL branch `feature/w6-binaya-csp`, stacked on `fix/w5-binaya-production-auth-security`. Awaiting review. Not deployed.

Prepared 29 December 2026 by Binaya.

## Policy (production)

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; frame-src 'none';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

Variations, all decided at build time in `next.config.ts`:
- `next dev` adds `'unsafe-eval'`, which React uses for debugging.
- When `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set (S1), `https://challenges.cloudflare.com` is added to `script-src` and becomes `frame-src`.
- On Vercel, `upgrade-insecure-requests` is appended.

## Why this policy and not a strict one

| Option | Result in this app | Source |
|---|---|---|
| Nonce-based (`'nonce-…' 'strict-dynamic'`) | **Not possible**: every page would have to be dynamically rendered | Next.js CSP guide (installed `node_modules/next/dist/docs`): "Partial Prerendering (PPR) is incompatible with nonce-based CSP". This app uses Cache Components |
| Strict `script-src 'self'` with experimental SRI | **190 violations across 14 pages**, from inline flight scripts and style attributes. Enforcing it would break every page | Local Chromium test, Report-Only, 29 Dec 2026 |
| **`'unsafe-inline'` for scripts and styles, everything else locked to `'self'`** | **0 violations** on 14 pages in the production build and in `next dev`. Enforced, React still hydrates: the contact form validates client-side | Same test |

**What the chosen policy still blocks:**
- scripts, frames, fonts and images from any other origin (an injected `<script src="https://evil…">` does not load);
- `fetch` and XHR to other origins, which blocks exfiltration of page data;
- plugins (`object-src 'none'`);
- `<base>` hijacking;
- form posts to other sites;
- framing of the site.

**What it does not block:** inline script injected through an XSS bug. That defence relies on React's escaping and on never using `dangerouslySetInnerHTML` with untrusted data. The app has no such use today.

**Revisit** if Next.js adds hash support for inline flight scripts with Cache Components, or if the app ever drops Partial Prerendering.

## Verification (29 December 2026, local)

- Unit: `tests/unit/security/csp.test.ts` (4): the production, development, Turnstile and Vercel variants, and exactly one CSP header.
- Chromium probe on the production build (`next start`) and on `next dev`, for these 14 pages: `/`, `/about`, `/services`, a service detail, `/resources`, a resource detail, `/contact`, `/faq`, `/book-consultation`, `/login`, `/register`, `/forgot-password`, a 404 and `/client`. Both runs: **0 `securitypolicyviolation` events**, and React hydrated.
- Full repository suite (lint, tsc, Vitest, build, Playwright desktop + mobile): see the branch report.

**Not verified:**
- a Vercel deployment (HTTPS, with `upgrade-insecure-requests`);
- Safari and Firefox;
- the Turnstile widget under the policy, which needs S1 merged and a site key. The test site key `1x00000000000000000000AA` can be used on a Preview.

## Interaction with other work

- **S1 (`feature/w6-binaya-abuse-protection`):** the Turnstile origin is added automatically when the site key is set. Merge order does not matter.
- **Any future third-party script** (analytics, maps, chat): add its origin here in the same PR, and review it.
