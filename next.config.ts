import type { NextConfig } from "next";

// Baseline security headers for every route (W5-B3), plus a full
// Content-Security-Policy (W6). They forbid framing (clickjacking on the login
// and reset forms), MIME sniffing and unused browser features, trim the
// Referer sent to other sites, and restrict where scripts, styles, frames,
// connections and form posts may go. proxy.ts still sets
// "Referrer-Policy: no-referrer" on the two pages whose URL carries a one-time
// token, and that stricter value is the one browsers receive there.
//
// Why 'unsafe-inline' for scripts and styles (docs/CONTENT_SECURITY_POLICY.md):
// with Cache Components (Partial Prerendering) the static shell is built once,
// so a per-request nonce cannot be used (Next.js CSP guide: "PPR is
// incompatible with nonce-based CSP"), and Next streams inline flight scripts
// and style attributes that a hash/SRI policy cannot cover — a strict policy
// produced 190 violations across 14 pages in a local Chromium test. The policy
// still blocks scripts, frames and connections from any other origin, plugins,
// <base> hijacking, form posts to other sites and framing.
//
// The browser never talks to Supabase directly (all Supabase calls are made on
// the server), so connect-src stays 'self'. If a browser Supabase client is
// ever added, its URL must be added here.

const isDev = process.env.NODE_ENV === "development";
// Cloudflare Turnstile (S1) loads a script and an iframe from this origin; it
// is allowed only when the widget is configured.
const turnstileOrigin = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? "https://challenges.cloudflare.com" : null;

export const contentSecurityPolicy = [
  "default-src 'self'",
  // React needs eval only in development (error stack reconstruction).
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${turnstileOrigin ? ` ${turnstileOrigin}` : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  `frame-src ${turnstileOrigin ?? "'none'"}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // Only on Vercel (HTTPS); over plain http://localhost it would break assets.
  ...(process.env.VERCEL === "1" ? ["upgrade-insecure-requests"] : []),
].join("; ");

export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
] as const;

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: [...securityHeaders] }];
  },
  /* config options here */
  // Hide the on-screen dev route indicator; compile and runtime errors still surface.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
