// Supabase connection settings. Both values are public by design (the
// publishable key is safe in the browser; Row Level Security protects the data),
// so they use the NEXT_PUBLIC_ prefix and are inlined at build time.
//
// The properties are read literally (not via process.env[name]) so Next.js can
// inline them into browser bundles.
//
// When either value is missing or malformed, getSupabaseConfig() returns null
// and every caller treats authentication as unavailable: forms report
// "Account access is not available yet." and protected routes deny access.

export type SupabaseConfig = { url: string; publishableKey: string };

export function getSupabaseConfig(): SupabaseConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) return null;

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") return null;
  } catch {
    return null;
  }
  return { url, publishableKey };
}

// Optional absolute site URL used to build email links (confirmation and
// password reset). When unset, Supabase falls back to the Site URL configured
// in the dashboard. The request Host header is deliberately not used, because
// it is client-controlled.
export function getSiteUrl(): string | null {
  const value = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
