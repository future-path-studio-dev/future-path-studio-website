# Client portal frontend handoff

The original allocation assigned client portal UI to Shahim. The revised Week 4–6 allocation assigns dashboard, enquiries, consultations, saved resources and profile UI to Utsab, with backend integration assigned to Binaya. Avoid duplicate routes.

## Integration checklist for review with Utsab
- Dashboard: verify navigation, empty/loading/error states and mobile layout.
- Enquiries and consultations: confirm status values with backend before mapping to badges; ensure details are accessible only to the owning client.
- Saved resources: verify empty state, removal and failed requests.
- Profile: labelled fields, validation, pending and error states.
- Reuse shared UI components where appropriate after Week 1 PR merges.
- Verify unauthenticated access is blocked by server-side authentication and database permissions; UI hiding alone is not access control.

The develop snapshot has an empty app/client directory. The remote client portal branch was not inspected. This is a proposed handoff checklist, not evidence of implemented or tested client portal functionality.
