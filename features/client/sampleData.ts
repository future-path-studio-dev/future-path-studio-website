import type { ClientPortalData } from "./types";

// Made-up data so the portal can be built, reviewed and screenshotted before
// the backend is connected. Only used when NODE_ENV is "development" and no
// real data source exists (see portalData.ts). Never shown in production.
export const sampleClientPortalData: ClientPortalData = {
  source: "sample",
  profile: {
    firstName: "Alex",
    lastName: "Taylor",
    email: "alex.taylor@example.com",
    organisation: "Example Training Institute",
  },
  enquiries: [
    {
      id: "sample-enquiry-1",
      source: "contact_page",
      subject: "TAS development enquiry",
      message: "We would like support reviewing and updating our Training and Assessment Strategy.",
      resourceTitle: null,
      status: "in_progress",
      createdAt: "2026-11-28T03:15:00Z",
    },
    {
      id: "sample-enquiry-2",
      source: "resource",
      subject: "Resource enquiry",
      message: "Could you tell us what is included in the starter kit for a new RTO?",
      resourceTitle: "Compliance Starter Kits for New RTOs",
      status: "new",
      createdAt: "2026-12-02T22:40:00Z",
    },
    {
      id: "sample-enquiry-3",
      source: "contact_page",
      subject: "Validation schedule question",
      message: "Do you run validation sessions for multiple qualifications at once?",
      resourceTitle: null,
      status: "resolved",
      createdAt: "2026-11-10T01:05:00Z",
    },
  ],
  consultations: [
    {
      id: "sample-consultation-1",
      serviceName: "RTO Compliance Consulting",
      preferredDate: "2026-12-16",
      message: "Preparing for an upcoming audit.",
      status: "confirmed",
      createdAt: "2026-12-01T04:00:00Z",
    },
    {
      id: "sample-consultation-2",
      serviceName: "Training & Assessment Strategy (TAS) Development",
      preferredDate: "2027-01-12",
      message: null,
      status: "pending",
      createdAt: "2026-12-03T06:20:00Z",
    },
    {
      id: "sample-consultation-3",
      serviceName: "LLND Support Resources",
      preferredDate: "2026-11-05",
      message: "Initial LLND discussion.",
      status: "completed",
      createdAt: "2026-10-28T23:00:00Z",
    },
  ],
  savedResources: [
    {
      id: "sample-saved-1",
      resourceSlug: "tas-templates",
      title: "TAS Templates",
      category: "TAS & Assessment",
      savedAt: "2026-11-30T02:00:00Z",
    },
    {
      id: "sample-saved-2",
      resourceSlug: "llnd-digital-companion-packs",
      title: "LLND Digital Companion Packs",
      category: "LLND",
      savedAt: "2026-11-21T05:30:00Z",
    },
  ],
};
