import type { NextConfig } from "next";

// Baseline security headers for every route (W5-B3). Deliberately conservative:
// they forbid framing (clickjacking on the login and reset forms), MIME
// sniffing and unused browser features, and trim the Referer sent to other
// sites. A full Content-Security-Policy (script sources, nonces) and HSTS need
// their own review; see docs/SECURITY_HARDENING.md. proxy.ts still sets
// "Referrer-Policy: no-referrer" on the two pages whose URL carries a one-time
// token, and that stricter value is the one browsers receive there.
export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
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
