# Week 8 — Partial Hosted Development Verification Report

Project: The Future Path Studio
Author: Prokash Mollik
Role: Database and Backend Developer
Original date: 25 December 2026
Updated: 2 January 2027

Status: PARTIAL VERIFICATION — FINAL INTEGRATION PENDING

## 1. Executive Summary

Backend implementation, branch-specific automated testing
and selected hosted development verification have been
completed.

Successful hosted checks include database connectivity,
administrator authentication, role resolution, anonymous
access restrictions and authorised administrator reads.

These results confirm partial hosted development
verification only. They do not establish full backend
readiness, production readiness or final acceptance.

## 2. Development Progress

| Week | Responsibility | Status |
|---|---|---|
| 1 | Database schema and security policies | Implemented |
| 2 | Supabase backend integration | Implemented |
| 3 | Authentication and session integration | Implemented |
| 4 | Original admin backend | Superseded by later work |
| 5 | Submission stores and admin adapters | Revisions and integration ongoing |
| 6 | Admin client listing and handover | Interim; review pending |
| 7 | Backend integration and security testing | Locally verified |
| 8 | Hosted development verification | Partially verified |

Weeks 7 and 8 describe extended integration activities,
not a newly approved project schedule.

## 3. Pull Requests and Dependencies

| PR | Description | Status |
|---|---|---|
| #17 | Initial database implementation | Merged |
| #34 | Original admin backend | Superseded; do not merge |
| #37 | Database reconciliation and shared data contract | Final approval and integration pending |
| #39 | Secure admin database adapters | Updated and pushed; final review pending |
| #40 | Submission stores | Gated submission revisions required |
| #41 | Secure admin client listing | Coordination with Shahim pending |
| #42 | Interim backend handover report | Revised and pushed; review pending |
| #43 | Week 7 integration report | Historical local verification evidence |
| #49 | Shared catalogue resolver | Integration dependency |
| #52 | Gated public submission security | Integration dependency |

PR #34 has been superseded by administrator authorisation
and database reconciliation work. Its migrations and
authentication changes must not be merged.

PR #39 revision commit: 8bd5e79.
PR #42 documentation revision: e120873.

PR #49 and PR #52 are owned by Binaya and must be
coordinated before final submission store integration.

## 4. Local Integration Testing

### Historical Week 7 results

| Verification | Result |
|---|---|
| Unit tests | 195 passed |
| Browser tests | 72 passed |
| Browser tests skipped | 8 |
| ESLint | Passed |
| TypeScript | Passed |
| Production build | Passed |
| Generated pages | 34 of 34 |

Browser tests used disabled Supabase configuration.
These results do not establish live database persistence.

### Updated PR #39 results

| Verification | Result |
|---|---|
| Admin unit tests | 38 of 38 passed |
| Full project unit tests | 216 of 216 passed |
| TypeScript | Passed |
| ESLint for changed admin files | Passed |
| Production build | Passed |
| Generated pages | 40 of 40 |

These results apply to the tested feature branch and
not to the fully integrated backend.

## 5. Hosted Development Verification

Environment: future-path-studio-dev

Verification date: 25 December 2026

### Public catalogue

| Check | Result |
|---|---|
| Supabase connection | Successful |
| Published services | 0 |
| Published resources | 7 |

The static application inventory contains six service
slugs and seven resource slugs.

Static catalogue inventory must not be confused with
published hosted database records.

Approved catalogue seeding and shared catalogue
integration remain incomplete.

### Anonymous access restrictions

| Protected operation | Result |
|---|---|
| Read profiles | Denied |
| Read enquiries | Denied |
| Read consultation requests | Denied |
| Read saved resources | Denied |
| Execute is_admin function | Denied |

All five checks returned HTTP 401 and PostgreSQL
error code 42501.

### Administrator authentication and access

| Check | Result |
|---|---|
| Website login | Successful |
| Email confirmation | True |
| Database is_admin function | True |
| Protected admin route | Accessible |
| Client profiles visible | 2 |
| Enquiries visible | 2 |
| Consultation requests visible | 0 |

These were read-only checks using an authenticated
administrator session and the publishable key.

The results confirm selected administrator permissions,
not a complete integrated administrator dashboard.

No business records, database policies, roles or schema
were modified by these verification queries.

### Earlier database verification

The initial database migration passed 96 hosted checks
on 6 December 2026, as documented in
docs/hosted-dev-verification.md.

Those historical results relate to the initial migration
and do not verify the newer gated submission architecture.

## 6. Account Recovery and SMTP Issue

The website password recovery request returned HTTP 500.

Supabase authentication logs reported SMTP error 550,
indicating the configured email provider restricted
delivery to an authorised recipient.

Access to the existing development administrator account
was restored through a separate account recovery procedure.

Successful administrator login was subsequently verified.

The exact recovery mechanism requires confirmation
before final handover documentation is approved.

No passwords, tokens, email addresses or personal
account identifiers are included in this report.

SMTP delivery and website password recovery remain
unresolved. No shared SMTP configuration was changed.

## 7. Resource Enquiry Security

Commit: 62a990d
Branch: feature/w7-prokash-resource-enquiry-security

The resource enquiry server action requires authentication
before processing the submission.

Historical verification:

- Six dedicated unit tests passed.
- Desktop and mobile guest authentication tests passed.
- Unauthenticated requests redirected to login.

The correction remains pending integration into PR #40.

## 8. Shared Submission Security Architecture

PR #52 introduces gated public submission writes.

PR #40 must integrate with:

- features/submissions/gatedWrites.ts
- Action-specific submission permits.
- Approved submission RPC functions.
- The shared catalogue resolver from PR #49.

Direct database inserts are incompatible with the new
security architecture.

The submission gate, CAPTCHA provider, rate limiter and
associated migrations are owned by Binaya.

Final integration must be coordinated with the team
before the revised public submission system is deployed.

## 9. Outstanding Integration Requirements

- Obtain approval for outstanding pull requests.
- Coordinate the administrator interface with Shahim.
- Complete PR #40 integration with PR #49 and PR #52.
- Incorporate resource enquiry authentication fix 62a990d.
- Complete approved development catalogue seeding.
- Resolve SMTP delivery and website password recovery.
- Verify public submission security.
- Verify authenticated client-to-client data isolation.
- Verify live contact, resource and consultation submissions.
- Verify administrator status updates using approved test records.
- Complete integrated regression and deployment testing.
- Obtain final team approval and acceptance.

Hosted write tests require approved fixtures and an
agreed cleanup procedure.

## 10. Security and Deployment Boundaries

- Preserve existing Row Level Security policies.
- Use session-based administrator authorisation.
- Keep credentials and personal information out of reports.
- Do not apply unauthorised database migrations.
- Do not seed or modify production data.
- Do not merge pull requests without team approval.
- Coordinate hosted changes and final acceptance.

## 11. Final Assessment

Selected hosted development connectivity, administrator
authentication and read permissions were verified.

However, SMTP delivery, public submission security,
catalogue seeding, authenticated integration testing and
outstanding pull request reviews remain incomplete.

This report confirms PARTIAL HOSTED DEVELOPMENT
VERIFICATION ONLY.

Full backend readiness, production readiness and final
client acceptance remain pending.
