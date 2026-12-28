import "server-only";
import { requireUser } from "@/features/auth/session";
import { sampleClientPortalData } from "./sampleData";
import type { ClientPortalData } from "./types";

// Integration boundary for the client portal (W5).
//
// Enforces requireUser() on every call so neither sample nor live portal data
// can ever be returned to an unauthenticated request.
//
// When live Supabase queries are connected (W5-U2):
//   1. const user = await requireUser();
//   2. query enquiries, consultation_requests, saved_resources (+ resources)
//      and profiles through the user's own Supabase session so RLS applies
//   3. map the rows to the types in ./types.ts and return source: "live"
//
// Until then this returns sample data in local development only (after session
// verification) and an empty "unavailable" result everywhere else.
export async function getClientPortalData(): Promise<ClientPortalData> {
  await requireUser();

  if (process.env.NODE_ENV === "development") {
    return sampleClientPortalData;
  }

  return {
    source: "unavailable",
    profile: null,
    enquiries: [],
    consultations: [],
    savedResources: [],
  };
}
