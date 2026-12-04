import "server-only";
import { sampleClientPortalData } from "./sampleData";
import type { ClientPortalData } from "./types";

// Integration boundary for the client portal (W5).
//
// The frontend (Utsab) only reads ClientPortalData. Loading it for the
// signed-in user is the backend task (Binaya, W5 "Build client portal backend
// and data fetching"):
//
//   1. const user = await requireUser();   // features/auth/session.ts (PR #21)
//   2. query enquiries, consultation_requests, saved_resources (+ resources)
//      and profiles through the user's own Supabase session so RLS applies
//   3. map the rows to the types in ./types.ts and return source: "live"
//
// Until then this returns sample data in local development (so the pages can
// be built and reviewed) and an empty "unavailable" result everywhere else.
export async function getClientPortalData(): Promise<ClientPortalData> {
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
