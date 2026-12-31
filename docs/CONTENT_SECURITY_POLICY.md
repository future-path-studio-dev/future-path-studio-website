# Content-Security-Policy (W6)

**Status:** PR #53 (`feature/w6-binaya-csp`), stacked on PR #50 (`fix/w5-binaya-production-auth-security`). Awaiting review. Not merged, not verified on a hosted deployment.

Prepared 29 December 2026 by Binaya. Turnstile key rules and verification revised 31 December 2026.

## Policy (production)

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; frame-src 'none';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

Variations, all decided at build time in `next.config.ts`:
- `next dev` adds `'unsafe-eval'`, which React uses for debugging.
- When `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is set (S1), `https://challenges.cloudflare.com` is added to `script-src` and becomes `frame-src`.
- On Vercel (`VERCEL=1` at build time), `upgrade-insecure-requests` is appended. Vercel sets `VERCEL` only when system environment variables are exposed to the project.

The site key only opens the CSP for the widget. It does not turn protection on: the server decides that from its own configuration (PR #52).

## Why this policy and not a strict one

| Option | Result in this app | Source |
|---|---|---|
| Nonce-based (`'nonce-…' 'strict-dynamic'`) | **Not possible**: every page would have to be dynamically rendered | Next.js CSP guide (installed `node_modules/next/dist/docs`): "Partial Prerendering (PPR) is incompatible with nonce-based CSP". This app uses Cache Components |
| Strict `script-src 'self'` with experimental SRI | **190 violations across 14 pages**, from inline flight scripts and style attributes. Enforcing it would break every page | Local Chromium test, Report-Only, 29 Dec 2026 |
| **`'unsafe-inline'` for scripts and styles, everything else locked to `'self'`** | **0 violations** on 14 pages in the production build and in `next dev`. Enforced, React still hydrates: the contact form validates client-side | Same test |

**What the chosen policy still blocks:**
- scripts, frames, fonts and images from any other origin (an injected `<script src="https://evil…">` does not load);
- `fetch`, XHR and WebSocket connections to other origins;
- plugins (`object-src 'none'`);
- `<base>` hijacking;
- form posts to other sites;
- framing of the site.

**What it does not block:** inline script injected through an XSS bug, because `'unsafe-inline'` allows it. Such a script could act as the visitor on this site, and could still send data out by navigating the page to another site, which no directive here prevents. The defence against XSS is React's escaping and never using `dangerouslySetInnerHTML` with untrusted data (the app has no such use today). HttpOnly session cookies (S3) keep the tokens unreadable, but do not stop a script from acting within the page.

**Revisit** if Next.js adds hash support for inline flight scripts with Cache Components, or if the app ever drops Partial Prerendering.

## Turnstile keys by environment

PR #52 owns these rules. Its `docs/PROVIDER_CONFIGURATION.md` (on that branch until it merges) is the authority; this is a summary. This branch on its own has no widget, CAPTCHA or rate limiting, so the table describes behaviour only once PR #52 is merged with it.

| Environment | Turnstile keys | Result |
|---|---|---|
| Local development and CI | Cloudflare **test** keys, against local or fake services only | Widget and protected actions work |
| Hosted development: the approved `develop` deployment | The **real development widget**; the only deployment that receives the server-side provider configuration | Protected actions work |
| Feature-branch deployments | No server-side provider configuration | Protected actions are refused |
| Production | **Separate production credentials** (separate approval) | Out of scope here |

- **Test keys never work on Vercel.** PR #52 rejects Cloudflare test site keys and test secrets on every Vercel deployment, Previews included. The configuration becomes `misconfigured` and every protected action is refused.
- **Missing, partial or invalid server configuration never bypasses protection.** In any production build, protected actions are refused.
- **Turning on CAPTCHA in hosted Supabase** follows the checkpoint in `PROVIDER_CONFIGURATION.md` §4.1: first confirm on the `develop` deployment that the widget solves on login, register and forgot-password with no CSP violation, then enable it.
- Until PR #52 merges, `S1_S2_IMPLEMENTATION_PLAN.md` on this branch still says that Preview uses test keys (§2 and §7). That is superseded; PR #52 corrects it.

## Verification

### Current: 31 December 2026, local

**This branch** (Node 22.24.0): lint, typegen, `tsc` and build pass; Vitest 207 passed; Playwright 128 passed (Chromium desktop and mobile, `next dev`). None failed or skipped.
- `tests/unit/security/csp.test.ts` (6): the policy variants, the Turnstile origin in `script-src` and `frame-src` only, and the full header set.
- `tests/e2e/csp.spec.ts` (15 per browser project): one CSP header and no violations on 14 paths, and foreign scripts, frames and connections blocked.

**Combined with PR #52 and `develop` `42db2f5`** (disposable worktree, not pushed): Vitest 261 passed. Playwright 130 passed in Chromium (desktop and mobile) and 195 in Firefox, WebKit and mobile WebKit.

**Real widget in the combined production build.** Local HTTPS proxy, policy built with `VERCEL=1`, Cloudflare's script and test keys, and fake Supabase and Upstash services. Chromium, Firefox and WebKit, plus mobile Chromium and WebKit:
- 0 violations on 18 public and auth pages and 5 signed-in client pages; `/admin` checked in Chromium only.
- The widget issued a token on login, register, forgot-password and contact.
- Each auth token went once to (fake) Supabase and never to siteverify; each contact token was verified once by the app.
- Test keys with `VERCEL=1`, and missing configuration, were refused.

The contact form is not connected to a database on any of these branches, so the contact write used a local stand-in.

### Historic: 29 December 2026, local

Chromium only, without the widget: 0 violations on 14 pages in the production build and in `next dev`, with React hydrated. The comparison of policies above comes from this run.

### Pending: needs a hosted deployment

- The real development widget and the policy on the `develop` deployment (Vercel HTTPS, `upgrade-insecure-requests`), including that `VERCEL` is exposed to the project.
- Real Supabase Auth with CAPTCHA enabled.
- Safari itself: Playwright's WebKit is close to it, but is not the same browser.

## Interaction with other work

- **S1 and S2 (PR #52): code can merge in either order; activation cannot happen in any order.**
  - *Merging:* neither branch imports the other. Without a site key this policy keeps the Turnstile origin closed.
  - *Deploying:* the widget needs both PRs. If PR #52 is deployed with a site key but without this policy, the forms work but have only the `frame-ancestors` CSP. If this policy is deployed without PR #52, there is no CAPTCHA.
  - *Order for hosted development:* PR #50, then this PR and PR #52 with its database gate and provider configuration, then the hosted widget and CSP test on `develop`, and only then Supabase CAPTCHA.
- **Any future third-party script** (analytics, maps, chat): add its origin here in the same PR, and review it.
