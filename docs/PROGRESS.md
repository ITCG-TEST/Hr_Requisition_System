# Project Progress

Process for every level: **Explain → Implement → Show → Verify → Wait for approval.**
A level is marked ✅ only after the project owner explicitly approves it.
Every change is also recorded in [`Change_Audit_Log.docx`](Change_Audit_Log.docx) (source: `change-log/changes.json`).

| Level | Scope                                                                     | Status                 |
| ----- | ------------------------------------------------------------------------- | ---------------------- |
| 0     | Project inspection & architecture                                         | ✅ Approved 2026-11-19 |
| 1     | System structure (monorepo, configs, Docker Compose, docs)                | ✅ Approved 2026-11-20 |
| 2     | Database design (ER diagram, entities, constraints, indexes)              | ✅ Approved 2026-11-20 |
| 3     | Database implementation (Prisma, migrations, seed)                        | ✅ Approved 2026-11-20 |
| 4     | Backend foundation & API (Express, errors, health)                        | ✅ Approved 2026-11-21 |
| 5     | Authentication (Entra + dev mode) & RBAC                                  | ✅ Approved 2026-11-23 |
| 6     | Requisition APIs                                                          | ✅ Approved 2026-11-23 |
| 7     | Employee interface                                                        | ✅ Approved 2026-11-23 |
| 8     | Manager approval workflow                                                 | ✅ Approved 2026-11-23 |
| 9     | HR approval workflow                                                      | ✅ Approved 2026-11-23 |
| 9A    | Microsoft sign-in in the browser + real test users                        | ✅ Approved 2026-11-24 |
| 10    | Recruiter assignment & vacancy tracking                                   | ✅ Approved 2026-11-24 |
| 10A   | Requester cancels until the manager decides                               | ✅ Approved 2026-11-25 |
| 11    | Email notifications (outbox + worker)                                     | ⏳                     |
| 12+   | Module 2 (D levels), Module 3 (R levels), S1: see Phase 2 below           | ⏳ in progress         |
| later | Candidate processing, Admin screens, Reports, company sign-in, deployment | ⏳                     |

---

## Level 0 — Project inspection

**Result:** Workspace was empty (greenfield). Node 24.16, pnpm 11.17, Git 2.48, Docker 29.9 installed; Docker engine was not running.
**Decisions:** D-001, D-004, D-005, CR-001 (see `DECISIONS.md`).

## Level 1 — System structure

**Built:** pnpm monorepo (`apps/web`, `apps/api`, `packages/shared`), shared TS config, ESLint + Prettier, `.env.example`, Docker Compose (PostgreSQL 17, Mailpit), docs.
**Decisions:** D-002, D-003.
**Checks run (2026-11-19):** see the "Verification results" section below.
**Issues:** TypeScript 7 incompatible with typescript-eslint → pinned 6.0.3 (D-003). pnpm blocked esbuild install script → explicitly allowed in `pnpm-workspace.yaml`.
**Review feedback (round 1):** Owner corrected storage target from OneDrive to a SharePoint site library (CR-001 rev 2) and added the `name_designation` file-naming rule (D-006). `.env.example` storage variables renamed `ONEDRIVE_*` → `SHAREPOINT_SITE_ID`, `SHAREPOINT_DRIVE_ID`, `SHAREPOINT_ROOT_FOLDER`; provider value `onedrive` → `sharepoint`.
**Review feedback (round 2):** Owner requested a Word change audit log kept updated in parallel with every change. Added `docs/Change_Audit_Log.docx`, generated from `docs/change-log/changes.json` by `pnpm changelog:build` (CHG-0016). Result: 16 entries, 5 pages (A4 landscape); docx schema validation passed; rendered through Microsoft Word and visually checked.
**Review feedback (round 3):** D-006 open questions answered: numeric suffix on name clash, requisition attachments use requester's name + designation, missing designation → `fresher`.
**Approval:** Level 1 approved by project owner on 2026-11-20. First git commit created.
**Carried forward:** Docker container check (`pnpm services:up`) not yet confirmed by owner; will be required at Level 3.

### Verification results

| Check                       | Command                            | Result                                              |
| --------------------------- | ---------------------------------- | --------------------------------------------------- |
| Install / peer dependencies | `pnpm install`, `pnpm peers check` | ✅ No peer dependency issues                        |
| Type-check (3 packages)     | `pnpm typecheck`                   | ✅ shared, api, web: Done                           |
| Lint                        | `pnpm lint`                        | ✅ 0 problems                                       |
| Formatting                  | `pnpm format:check`                | ✅ All files formatted (after `pnpm format`)        |
| API imports shared          | `pnpm --filter @hr/api start:once` | ✅ Printed roles EMPLOYEE, MANAGER, HR, ADMIN       |
| Web production build        | `pnpm --filter @hr/web build`      | ✅ 15 modules, built                                |
| Web dev server              | `pnpm dev:web` + HTTP GET          | ✅ http://localhost:5173 served the page            |
| Compose file valid          | `docker compose config --services` | ✅ postgres, mailpit                                |
| Containers running          | `pnpm services:up`                 | ⚠️ Not run: Docker engine stopped. Owner to verify. |
| Secrets ignored by git      | `git check-ignore .env`            | ✅ `.env`, `node_modules`, `dist` ignored           |

## Level 2 — Database design

**Built:** `docs/database/DATABASE_DESIGN.md` — 39 tables in 9 groups, Mermaid ER diagrams per module, all columns/types, check constraints mapped to business rules, indexes, enums, concurrency strategy (atomic ID counter, optimistic locking, row locks, outbox), data-protection classification, row-level walkthroughs, traceability.
**Decisions:** D-007 (currency/timezone: single now, multi-ready). Owner answer to SRS Q8: "not now, but possible in future".
**Checks run:** Markdown formatting (Prettier) passed; change log regenerated. No database objects created (design-only level).
**Review feedback (round 1):** Owner answered the 4 confirmation points (D-008): clarification goes back to HR only; import file naming accepted; external interviewer name + email for notifications; duplicates warn but don't block. Design document §18 updated.
**Approval:** Level 2 approved by project owner on 2026-11-20. Committed.

## Level 3 — Database implementation

**Built:** Prisma 7.10.1 schema (39 models, 22 enums) and initial migration with 39 hand-written CHECK constraints and 8 append-only triggers; `pg_trgm` extension; Prisma client module; idempotent seed (system data + clearly fake dev users); 38 Vitest database tests.
**Decisions:** D-009 (port 55432, stable Prisma 7.10.1).
**Issues found and fixed:** port 5432/5433 conflicts (D-009); Prisma build scripts needed approval in `pnpm-workspace.yaml`; seed helper not type-safe (rewritten). The Docker check carried over from Level 1 is now done.

### Verification results (2026-11-20)

| Check                     | Command                                                     | Result                                                                 |
| ------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| Services healthy          | `pnpm services:status`                                      | ✅ postgres (55432) and mailpit healthy                                |
| Schema valid              | `prisma validate`                                           | ✅                                                                     |
| Migration applied         | `prisma migrate dev`                                        | ✅ `20261120054540_init`                                               |
| No drift                  | `prisma migrate dev --create-only`                          | ✅ empty migration (removed)                                           |
| Seed                      | `pnpm db:seed` (run twice)                                  | ✅ identical counts both runs (idempotent)                             |
| DB tests                  | `pnpm test`                                                 | ✅ 38 / 38 passed                                                      |
| Tests can fail            | drop `requisitions_hr_after_manager_chk`, re-run            | ✅ exactly the BR-003 test failed; constraint restored, 38 / 38        |
| Build from empty DB       | throwaway DB: `migrate deploy` + seed + tests, then dropped | ✅ 38 / 38                                                             |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`          | ✅                                                                     |
| `migrate reset`           | `prisma migrate reset --force`                              | ⚠️ Not run: Prisma requires owner consent for this destructive command |

**UI prototype:** before Level 4 the owner reviewed a clickable prototype of the main screens (CHG-0033, CHG-0034): https://claude.ai/artifact/Je9jdtKHQPkR419VMpSnyb (sample data only, not part of the codebase).

**Approval:** Level 3 approved by project owner on 2026-11-20. Committed.

## Level 4 — Backend foundation & API

**What was built:** Express 5 server under `/api/v1` with security headers (helmet), CORS restricted to the frontend, request IDs, structured logging (pino, secrets redacted), a 1 MB JSON body limit, one response envelope, a central error handler, start-up validation of environment variables (zod), liveness and readiness health checks, and graceful shutdown. Shared response types live in `@hr/shared`.
**Decisions:** D-010.
**Issues found and fixed:** port 4000 is taken by another local project, so the API moved to 4100 (D-010). The server logged "listening" even when the port was taken (Express 5 passes the error to the `listen` callback); it now logs the error and exits with code 1.

| Check                        | How                                                     | Result                                                    |
| ---------------------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| All tests                    | `pnpm test`                                             | ✅ 69 / 69 (38 database + 31 new)                         |
| Tests can fail               | turn off helmet, re-run                                 | ✅ exactly the security-header test failed; restored      |
| Real server: health          | `pnpm dev:api`, GET `/api/v1/health`                    | ✅ 200 `{ data: { status: "ok" } }` + `X-Request-Id`      |
| Real server: ready           | GET `/api/v1/health/ready`                              | ✅ 200, database up                                       |
| Database stopped             | `docker compose stop postgres`, GET ready, then restart | ✅ 503 (no details leaked); liveness 200; ready 200 again |
| Unknown route / invalid JSON | GET `/api/v1/requisitions`, POST broken JSON            | ✅ 404 `NOT_FOUND`, 400 `INVALID_JSON` in the envelope    |
| Port already in use          | start a second copy                                     | ✅ clear error, exit code 1                               |
| Typecheck / lint / format    | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`      | ✅                                                        |

**Approval:** Level 4 approved by project owner on 2026-11-21. Committed.

## Level 5 — Authentication & RBAC

**What was built:** `authenticate` middleware (dev test-user header or Microsoft Entra token), Entra token verification (jose), first-sign-in account linking by email, `requirePermission(...)` for routes, `req.audit(...)` for audit rows, `GET /api/v1/auth/me` and `GET /api/v1/auth/dev-users`, start-up checks for auth settings, the shared `PERMISSIONS` list (the seed is now type-checked against it), and an Entra setup guide for the IT administrator.
**Decisions:** D-011.
**Issues found:** Docker Desktop was not running after the machine restarted, so the database tests could not connect. Docker was started and all tests pass. No code issue.
**Not in this level:** the sign-in screen in the browser (Microsoft login button, test-user picker) is built with the frontend in Level 7. Real Entra sign-in needs the app registrations in `docs/auth/ENTRA_SETUP.md`; until then it is proven with test-signed tokens.

| Check                     | How                                                  | Result                                                    |
| ------------------------- | ---------------------------------------------------- | --------------------------------------------------------- |
| All tests                 | `pnpm test`                                          | ✅ 101 / 101 (69 earlier + 32 new)                        |
| Tests can fail            | make `requirePermission` allow everyone, re-run      | ✅ exactly the 2 "must be refused" tests failed; restored |
| Token checks              | 10 cases: wrong app/tenant/key/algorithm, expired, … | ✅ all rejected                                           |
| Real server: dev-users    | GET `/api/v1/auth/dev-users`                         | ✅ 6 dev users with roles                                 |
| Real server: me           | GET `/api/v1/auth/me` without / with `X-Dev-User`    | ✅ 401 / 200 with roles and permissions                   |
| Dev mode warning          | start-up log                                         | ✅ "AUTH_MODE=dev … Never use this in production."        |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`   | ✅                                                        |

**Approval:** Level 5 approved by project owner on 2026-11-23. Committed.
**Open:** who registers the two Microsoft Entra apps (docs/auth/ENTRA_SETUP.md), and when. Development continues in dev mode.

## Level 6 — Requisition APIs

**What was built:** `GET /requisitions/form-options`, `POST /requisitions` (raise and submit), `GET /requisitions/mine` (open/closed filter, paging) and `GET /requisitions/:id` (requester, assigned manager or HR). Request numbers `HR-YYYY-NNNN` are safe under concurrency, the year follows India time, one transaction covers number, history, email outbox and audit, and the shared validation rules can be reused by the frontend. Tests now run against a separate, auto-rebuilt test database.
**Decisions:** D-012.
**Removed during the level:** a "replacing whom?" field from the prototype. The approved database has no column for it, so it is waiting for the owner's decision.

| Check                     | How                                                        | Result                                                    |
| ------------------------- | ---------------------------------------------------------- | --------------------------------------------------------- |
| All tests                 | `pnpm test` (separate test database, rebuilt each run)     | ✅ 132 / 132 (101 earlier + 31 new)                       |
| Tests can fail            | let anyone open any requisition, re-run                    | ✅ exactly the 2 "must not see it" tests failed; restored |
| Concurrency               | 10 submissions at the same moment                          | ✅ 10 different, consecutive numbers                      |
| Nothing saved on refusal  | submit without a reporting manager                         | ✅ 422; no row; request number not used up                |
| India-time year           | 00:30 IST on 1 Jan 2027 (still 31 Dec in UTC)              | ✅ year 2027                                              |
| Real server               | raise as Dev Employee; open as Dev Manager / other manager | ✅ `HR-2026-0001` created; 200 / 404                      |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`         | ✅                                                        |

**Development database note:** the real-server check created one sample requisition, `HR-2026-0001` (Dev Employee → Dev Manager, pending).

**Approval:** Level 6 approved by project owner on 2026-11-23. Committed.
**Open:** whether to add a "replacing whom?" field for replacement hires (needs a small database change).

## Level 7 — Employee interface

**What was built:** the real web app, following the approved prototype: a sign-in page with the development test-user picker, a menu that shows only what the user may use, the employee dashboard (summary tiles, my requisitions with filter and pages), the "Raise a requisition" form (shared validation, skills chips, server errors shown per field, blockers shown up front), the requisition page (progress steps, details, activity), and not-found, no-access and error pages. Two small API additions: `GET /auth/config` and `GET /requisitions/mine/summary`.
**Decisions:** D-013.

| Check                     | How                                                         | Result                                                                  |
| ------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                 | ✅ 163 / 163 (135 API + 28 web screen tests)                            |
| Tests can fail            | show every menu item to everyone, re-run                    | ✅ exactly the "employee only sees employee menu" test failed; restored |
| Web production build      | `pnpm --filter @hr/web build`                               | ✅ built (205 kB compressed JavaScript)                                 |
| Web + API together        | `pnpm dev:api` + `pnpm dev:web`, requests through port 5173 | ✅ page, logo, deep links and API calls through the proxy               |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`          | ✅                                                                      |

**Not checked by me:** how the pages look in a real browser. I have no browser here, so the owner's visual review is the check for this.

**Approval:** Level 7 approved by project owner on 2026-11-23. Committed.

## Level 8 — Manager approval workflow

**What was built:** API `GET /requisitions/manager-queue`, `POST /requisitions/:id/manager-decision` (approve, reject, ask for changes) and `PUT /requisitions/:id` (edit and resubmit after changes were requested), plus `allowedActions` on each requisition. Web: an "Approvals" menu item with a count of what's waiting, the approvals page (waiting / decided), a decision box on the requisition page, an "asked for changes" notice with **Edit and resubmit**, and the edit page reusing the requisition form.
**Decisions:** D-014.
**Issue found and fixed:** after resubmitting, the confirmation message sometimes disappeared. The edit page redirected by itself at the same moment as the app's own redirect. The edit page now explains instead of redirecting, and a test covers it.

| Check                     | How                                                        | Result                                                     |
| ------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- |
| All tests                 | `pnpm test`                                                | ✅ 184 / 184 (148 API + 36 web)                            |
| Tests can fail            | remove the "assigned manager only" check (BR-001), re-run  | ✅ exactly the BR-001 test failed; restored                |
| Double click / race       | approve + reject + approve at the same moment              | ✅ one saved, two refused (409), one decision row          |
| Real servers              | raise → other manager tries → changes → resubmit → approve | ✅ 404 for other manager; rounds 1 and 2 kept; now with HR |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`         | ✅                                                         |

**Development database:** the real-server check created `HR-2026-0002` (approved by Dev Manager, now waiting for HR). `HR-2026-0001` is still waiting for Dev Manager, so the owner can try approving it.

**Approval:** Level 8 approved by project owner on 2026-11-23. Committed (0204b58).

## Level 9 — HR approval workflow

**What was built:** API `GET /requisitions/hr-queue` (waiting / question sent / decided) and `POST /requisitions/:id/hr-decision` (approve for recruitment, reject, ask a question). The requester's resubmission now also handles HR's question: it goes back to HR only, with an optional answer. `HR_DECIDE` was added to `allowedActions`, plus the new email template `REQ_RESUBMITTED_TO_HR`. Web: an "HR approvals" menu item with a count of what's waiting, the HR approvals page, one shared decision box for manager and HR, an "HR asked a question" notice, and an "Your answer to HR" box on the edit page.
**Decisions:** D-015 (includes the new "HR can't approve their own requisition" safeguard).
**Issues found and fixed:**

1. Screen tests failed at random on this machine, because several simulated browsers ran in parallel. Screen test files now run one after another, with longer wait limits. Three runs in a row passed.
2. A Level 8 test assumed exactly one HR user. It now checks "every active HR user", because the Level 9 tests add a second HR person.

| Check                     | How                                                                 | Result                                                    |
| ------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------- |
| All tests                 | `pnpm test`                                                         | ✅ 197 / 197 (157 API + 40 web)                           |
| Tests can fail            | remove the "not your own requisition" check, re-run                 | ✅ exactly that test failed; restored                     |
| Real servers              | raise → HR too early → manager → HR question → answer → HR approves | ✅ 409 too early; back to HR only; HR rounds 1 and 2 kept |
| Development database      | `pnpm db:seed`                                                      | ✅ new template added (17 templates)                      |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                  | ✅                                                        |

**Development database:** `HR-2026-0003` is HR-approved and ready for recruitment. `HR-2026-0002` is waiting for HR, so the owner can try the HR screen. `HR-2026-0001` is waiting for Dev Manager.

**Approval:** Level 9 approved by project owner on 2026-11-23. Committed. The "HR cannot approve their own requisition" safeguard is kept.

## Level 9A — Microsoft sign-in in the browser

**Why now:** the owner provided three Microsoft test accounts (POC 01–03) and chose to add real sign-in before Level 10.
**What was built:** a "Sign in with Microsoft" button (MSAL redirect flow); a fresh Microsoft access token attached to every API call; return to the wanted page after sign-in; sign out also at Microsoft; clear messages for "not set up in the HR system" and for missing settings. Also `pnpm users:local` with a git-ignored `local-users.json`, used to add POC 01 (Employee, reports to POC 02), POC 02 (Manager) and POC 03 (HR) to the development database. The Entra setup guide was updated.
**Decisions:** D-016.

| Check                     | How                                                | Result                                                 |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| All tests                 | `pnpm test`                                        | ✅ 207 / 207 (162 API + 45 web)                        |
| Tests can fail            | stop attaching the Microsoft token, re-run         | ✅ exactly the token test failed; restored             |
| POC users added           | `pnpm users:local`                                 | ✅ 3 saved with roles and manager; file ignored by git |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | ✅                                                     |

**Owner correction (same level):** the sign-in card was restyled to the owner's design: a teal strip across the top, "Welcome Back", a light "Sign in with Microsoft" button with an arrow, and "Need help? Contact IT Support" (e-mails `VITE_SUPPORT_EMAIL` when set). In development mode the Microsoft button is shown but switched off, with the reason, above the test-user list.

**Microsoft settings:** on 2026-11-23 `.env` was switched to `AUTH_MODE=entra` with an application ID the owner supplied. Sign-in failed with `AADSTS500011` (no Application ID URI), and that registration appears to belong to another app (App Hub). On 2026-11-24 the owner created a separate registration and `.env` now uses it (`b4fc21e1-36b9-4f43-bca2-7172f25f1617`, one registration for web and API). Verified: the tenant and its signing keys are reachable, the API runs in entra mode, and the web app uses the new ID. **Correction:** the earlier note that Microsoft "recognised the app and accepted the redirect" was wrong. A control test showed that check also passes for a wrong redirect and for a non-existent app, so it proves nothing. A client secret pasted into chat was not stored; it must be replaced, but only after checking whether App Hub uses it.

**Dummy logins (2026-11-24, owner request):** Microsoft permissions are not granted, so `.env` is back to `AUTH_MODE=dev`. Added the `SUPER_ADMIN` role and the Dev Super Admin login, and the sign-in page now shows five main logins, one per role (D-017). 213 / 213 tests (165 API + 48 web). Wrongly giving Super Admin HR approval failed exactly 3 tests; restored. All five logins were checked on the real server.

**Not checked yet:** a real Microsoft sign-in. It needs the two app registrations and four IDs from the owner or IT (docs/auth/ENTRA_SETUP.md). Until then the POC users can also be picked in development mode.

**Approval:** Level 9A accepted on 2026-11-24 (owner replied "continue"). Committed. Real Microsoft sign-in is still untested. Agreed order: Level 10, then Module 3 (Referrals), then Module 2 (Recruitment Data).

## Level 10 — Recruiter assignment and vacancy tracking

**What was built:** API `GET /requisitions/recruitment`, `GET /requisitions/recruiters` and `POST /requisitions/:id/recruitment-action` (assign recruiter, publish, stop publishing, hold, resume, cancel positions, close). Web: a Recruitment menu item and list for HR, and a recruitment box on the requisition page.
**Decisions:** D-018.

| Check                     | How                                           | Result                                                       |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------------ |
| All tests                 | `pnpm test`                                   | ✅ 238 / 238 (183 API + 55 web)                              |
| Tests can fail            | skip the permission check, re-run             | ✅ exactly the 4 "who may do it" tests failed; restored      |
| Race                      | publish, hold and cancel at the same moment   | ✅ one saved, two refused (409)                              |
| Real servers              | full flow on `HR-2026-0004`                   | ✅ too early 409; employee and super admin 403; flow correct |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `format:check` | ✅                                                           |

**Not checked:** how the pages look in a browser. **Not built:** filling positions (needs candidates joining), reopening, requester cancelling before approval (needs a database rule change).
**Development database:** `HR-2026-0004` is in recruitment, published, 2 of 3 positions open. `HR-2026-0003` is ready for a recruiter.

**Approval:** Level 10 accepted on 2026-11-24 (owner replied "continue"). Committed.

---

# Phase 2 — Module 2 (Recruitment Data Management) and Module 3 (Employee Referral)

Requested by the owner on 2026-11-23. The levels are numbered **M1–M10** so they don't clash with the Module 1 levels above. Same process: Explain → Plan → Implement → Show → Test → Verify → wait for approval.

| Level | Scope                                                 | Status                 |
| ----- | ----------------------------------------------------- | ---------------------- |
| M1    | Existing project inspection                           | ✅ Approved 2026-11-23 |
| M2    | Module architecture                                   | ⏳                     |
| M3    | Database changes (ERD, migrations after approval)     | ⏳                     |
| M4–M5 | Module 2 frontend and backend (order to be confirmed) | ⏳                     |
| M6–M7 | Module 3 frontend and backend (order to be confirmed) | ⏳                     |
| M8    | Integration                                           | ⏳                     |
| M9    | Testing and security                                  | ⏳                     |
| M10   | Documentation and handover                            | ⏳                     |

M2–M7 were done as the levels R1–R6 (Module 3) and D1–D7 (Module 2) below; M8–M10 are D9 and the final phase.

## M1 — Inspection findings (summary)

- **Already in the database (Level 3, approved design):** `candidates` (central, with `origin` DIRECT / REFERRAL / IMPORT and normalised email/phone indexes), `candidate_requisitions` (one candidate ↔ many requisitions, legacy rows without a requisition, `referral_id`, `import_record_id`), `import_batches`, `import_records` (original row JSON, mapped JSON, errors, possible duplicate, verification status), `import_verification_history`, `referrals` (REF numbers, both categories, consent, status, link to candidate), `referral_status_history` (with `visible_to_referrer`), `documents` (resumes, import files) and the email templates `REFERRAL_SUBMITTED`, `REFERRAL_STATUS_UPDATED`, `REMINDER_PENDING_VERIFICATION`, `REMINDER_PENDING_APPROVAL`. The permissions `candidate.manage`, `candidate.view_confidential`, `import.manage`, `referral.create`, `referral.view_own` and `referral.manage` exist.
- **Gaps (small, additive changes):** a "Duplicate / Linked" verification outcome; a verification status for candidates created outside imports (policy needed); several preferred locations on a referral (currently one); recording HR's per-row choice during import preview (link / skip / process); a candidate-number generator (`CAN-YYYY-NNNN`, prefix already planned).
- **Depends on Module 1 work not yet built:** HR approval (Level 9), recruiter assignment and publishing (Level 10), candidate / application management, the email-sending worker (Level 11), file storage (SharePoint / local).
- **Owner decisions (2026-11-23, owner replied "continue" to the recommendations):** A — keep the ITCG teal design; B — backend before screens within each module; C — finish Module 1 Levels 9–10 before M2; D — HR-created candidates need no second verification by default (Admin setting); F — reminders now, escalation later when rules are defined (SRS Q12); H — Admin has no candidate access by default, granted per role if needed. **Still open:** E — several preferred locations on a referral; G — who may cancel a requisition.

## M1 re-inspection (2026-11-24, brief sent again)

Checked against the current code and database. No code changed.

- **Built for Modules 2 and 3:** tables and database rules only. No API, screen, file reader, file storage or email sender uses them yet. Rows today: 0 candidates, 0 referrals, 0 import batches, 3 requisitions, 0 published.
- **Conflict missed in the first M1 report:** approved design P8 (and the Q13 default) keeps imported rows in `import_records` until HR verifies them; the brief's Step 6 creates candidates on confirmation, as Pending Verification. Owner decision needed (J).
- **Further gaps missed in the first report:** only one possible duplicate per row; `import_verification_history` has no previous/new status; a historical "not joined" needs a reason and remarks (database rule), which old spreadsheets may lack; every candidate needs a source and received date; upload settings do not allow .xlsx/.csv; no email templates for import completed, verification result, or candidate linked to a requisition.
- **Already matching:** consent wording, eight referral statuses, REF numbers, both referral categories, referral status history, normalised phone/email, legacy rows without an invented Request ID.
- **Not needed:** `requisition_positions` (counts live on the requisition), separate `candidate_documents` (`documents` covers it).

## M2 and M3 for Module 3 (Referrals) — proposal, 2026-11-24

[MODULE_3_REFERRALS.md](modules/MODULE_3_REFERRALS.md): architecture, permissions, screens, API, status rules, privacy and five database changes, plus an optional sixth for question G. The SQL was run on the test database in a rolled-back transaction: 10 accept/refuse checks passed and the database was unchanged. **Approved by the owner on 2026-11-24, including change 6; resume required.**

## R1 — Referrals database (Module 3) — ✅ Approved 2026-11-24

**What was built:** migration `20261124120000_referrals_module` (changes 1–6) and 15 database tests. No API or screens. **Decisions:** D-019.

| Check                     | How                                                         | Result                                         |
| ------------------------- | ----------------------------------------------------------- | ---------------------------------------------- |
| All tests                 | `pnpm test`                                                 | ✅ 253 / 253 (198 API + 55 web)                |
| Tests can fail            | weaken two new rules, re-run                                | ✅ exactly 2 matching tests failed; restored   |
| No drift                  | `prisma migrate diff` against the migrated test database    | ✅ empty                                       |
| Backup                    | `pg_dump`, then restored into a throwaway database          | ✅ 4 requisitions, 11 users; throwaway removed |
| Development database      | row counts and a checksum of requisitions, before and after | ✅ identical; status up to date                |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`          | ✅                                             |

**Note:** the database now allows a requester to cancel before the manager decides; the button and API for it are not built yet.
**Approval:** accepted 2026-11-24 (owner replied "continue"). Committed. Requester Cancel button: after Referrals. Super Admin: option A.

## R2 — Employee referral API (Module 3) — ✅ Approved 2026-11-24

**What was built:** `GET /opportunities`, `GET /referrals/form-options`, `POST /referrals` (form + resume), `GET /referrals/mine` (list, summary, one) and withdraw; local file storage behind an interface SharePoint can implement; content checks for resumes; phone and email matching. No screens yet (R3). **Decisions:** D-020.

| Check                     | How                                                    | Result                                                        |
| ------------------------- | ------------------------------------------------------ | ------------------------------------------------------------- |
| All tests                 | `pnpm test`                                            | ✅ 335 / 335 (280 API + 55 web)                               |
| Tests can fail            | four protections broken one at a time                  | ✅ each caught by exactly its own tests; restored             |
| Real servers              | opportunity, fake PDF, submit, another person opens it | ✅ no salary; fake PDF 400; `REF-2026-0001`; other person 404 |
| Storage                   | real upload                                            | ✅ outside OneDrive; nothing inside the project               |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`     | ✅                                                            |

**Not included:** virus scanning, SharePoint storage, sending the emails (Level 11).
**Development database:** one sample referral, `REF-2026-0001` (made-up person).
**Approval:** approved by owner on 2026-11-24 ("continue, approved"). Committed.

## R3 — Employee referral screens (Module 3) — ✅ Approved 2026-11-24

**What was built:** a Referrals menu for every role (Open opportunities, My referrals), the opportunity cards, the referral form with resume upload and consent, My referrals with tiles, and the detail page with status timeline and withdraw.

| Check                    | How                                                                          | Result                                                    |
| ------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------------- |
| All tests                | `pnpm test`                                                                  | ✅ 355 / 355 (280 API + 75 web)                           |
| Tests can fail           | send the wrong upload type; skip the file check                              | ✅ exactly the 1 and 3 matching tests failed; restored    |
| Real browser (Edge)      | full flow: fake PDF refused, submit, list, withdraw; desktop and phone sizes | ✅ works; no sideways scrolling                           |
| Roles                    | menu and access checked for all five logins                                  | ✅ everyone has Referrals; other people's referral is 404 |
| Typecheck / lint / build | `pnpm typecheck`, `pnpm lint`, web build                                     | ✅                                                        |

**Found by looking at the real screens, and fixed:** dropdowns looked disabled (since Level 7); "Last updated" was cut off; the job description did not look clickable; the side menu could not scroll on short screens.
**Correction:** earlier levels said a real browser was not available for checking. Edge was available; it is used from R3 on.
**Development database:** sample referral `REF-2026-0002` (withdrawn), from the browser check.
**Approval:** approved by owner. Committed.

### Check of the earlier screens (after R3)

14 pages in Edge at desktop and phone width, plus the decision boxes; nothing was saved. No accessibility violations found (axe, WCAG A/AA; a deliberately faulty page was detected, so the check works).
**Fixed:** the Recruitment table was 36 px too wide; the dashboard tile "Hiring in progress" also counted "Ready to recruit" and is now "In recruitment"; a gap above the recruiter's Change button on phones.

## R4 — HR referral API (Module 3) — ✅ Approved 2026-11-24

**What was built:** HR's list (search, filters, pages), detail with possible duplicates, status changes, internal notes, linking a general referral to a requisition, and resume download. No screens yet (R5). No database change. **Decisions:** D-021.

| Check                     | How                                                            | Result                                                                                           |
| ------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| All tests                 | `pnpm test`                                                    | ✅ 391 / 391 (316 API + 75 web)                                                                  |
| Tests can fail            | 19 protections broken one at a time                            | ✅ 18 caught. The other (early version check) is backed up by the database lock, which is tested |
| Real server               | list as Employee, Admin, Super Admin, HR; HR detail and resume | ✅ 403 for the first three; HR list, detail and resume work                                      |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`             | ✅                                                                                               |

**Found and fixed:** the first "two HR users at the same moment" test did not force a real collision and would have missed a removed lock. It now does, for status, notes and links.
**Not included:** linking to candidates and processing into recruitment (R6); sending the emails (Level 11); virus scanning.
**Development database:** one audit row for a test download of `REF-2026-0001`'s resume. No referral was changed.
**Approval:** approved by owner on 2026-11-24. Committed. Own referrals: an HR user may not handle them (added in R5).

## R5 — HR referral screens (Module 3) — ✅ Approved 2026-11-24

**What was built:** HR → Manage referrals (search, filters, pages, possible-duplicate flag, number of new referrals in the menu) and the referral page (details, consent, resume download, possible duplicates, status, internal notes, link to a requisition, history). The own-referral rule (D-021) is in the API and the screens. No database change. **Decisions:** D-022.

| Check                     | How                                                                                       | Result                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                                               | ✅ 414 / 414 (318 API + 96 web)                                  |
| Tests can fail            | 14 protections broken one at a time                                                       | ✅ all 14 caught; restored                                       |
| Real browser (Edge)       | full flow on a new made-up referral: search, download, review, note, link, unlink, reject | ✅ works; the employee saw the status but not the note or reason |
| Looks and accessibility   | list, reject form, duplicates, own, closed; desktop and phone                             | ✅ no sideways scrolling; no WCAG A/AA violations (axe)          |
| Roles                     | Employee, Manager, Admin, Super Admin open the page                                       | ✅ no menu item, no access                                       |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                                        | ✅                                                               |

**Found by looking, and fixed:** the search hint was cut off; "Back to all referrals" lost the filters.
**Not included:** linking to candidates and processing into recruitment (R6); sending the emails (Level 11); virus scanning.
**Development database:** sample referral `REF-2026-0003` (made-up person, rejected), from the browser check.
**Approval:** approved by owner on 2026-11-24 ("continue"). Committed.

## R6 — From referral to recruitment (Module 3) — ✅ Approved 2026-11-25

**What was built:** HR links a referral to an existing candidate (matches or search), or lets the system make a new candidate, and adds that person to the requisition as one application. A Recruitment box on the referral page. No database change. **Decisions:** D-023.

| Check                     | How                                                                                                                | Result                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| All tests                 | `pnpm test`                                                                                                        | ✅ 452 / 452 (347 API + 105 web)                          |
| Tests can fail            | 26 protections broken one at a time                                                                                | ✅ all 26 caught; restored                                |
| Same moment               | four real collisions (same referral, same new person, same candidate and requisition, requisition being cancelled) | ✅ never two applications or an unwanted second candidate |
| Real browser (Edge)       | refer, review, link, search, add to recruitment                                                                    | ✅ works; the employee saw no candidate or request number |
| Looks and accessibility   | match, search, linked, not possible yet, added; desktop and phone                                                  | ✅ no sideways scrolling; no WCAG A/AA violations (axe)   |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                                                                 | ✅                                                        |

**Found and fixed:** a same-moment test passed for the wrong reason (the duplicate warning, not the lock).
**Not included:** candidate pages, interviews and decisions; filled positions when someone joins (they come with the candidate work).
**Development database:** `REF-2026-0004` and candidate `CAN-2026-0001` on HR-2026-0004 (made-up person), from the browser check.
**Approval:** approved by owner on 2026-11-25 ("continue"). Committed. **Module 3 is complete.** Next: the requester's Cancel button.

## 10A — Requester cancels (Module 1) — ✅ Approved 2026-11-25

**What was built:** `POST /requisitions/:id/cancel` and a **Cancel this requisition** button, with a reason, until the manager decides. The database rule was approved and added in R1. **Decisions:** D-024.

| Check                     | How                                                                        | Result                                                                 |
| ------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                                | ✅ 473 / 473 (362 API + 111 web)                                       |
| Tests can fail            | 19 protections broken one at a time                                        | ✅ all 19 caught (3 only after the tests were made stronger); restored |
| Same moment               | cancel just before and just after the manager approves or asks for changes | ✅ only the first counts                                               |
| Real browser (Edge)       | raise, cancel, manager acting on an old screen; desktop and phone          | ✅ works; no sideways scrolling; no WCAG A/AA violations (axe)         |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                         | ✅                                                                     |

**Found and fixed:** when someone else acted first, the manager/HR decision box disappeared together with its explanation (since Level 8).
**Existing tests changed:** three expectations in `manager-workflow.test.ts`, because the requester now has the Cancel action.
**Development database:** one new email template (`REQ_CANCELLED`) and two made-up cancelled requisitions, `HR-2026-0005` and `HR-2026-0006`.
**Approval:** approved by owner on 2026-11-25 ("continue, approved"). Committed. **Owner answers for Module 2:** candidates are created only after HR has verified a row (J1); an old "not joined" without a reason is recorded as "Reason not recorded (old data)" (K).

## Module 2 — plan (architecture and database proposal) — ✅ Approved 2026-11-25

[MODULE_2_RECRUITMENT_DATA.md](modules/MODULE_2_RECRUITMENT_DATA.md): permissions, screens, import and verification rules, API, nine database changes, build steps D1–D9 and questions L–O. No code. The SQL was tried on a throwaway copy of the test database (removed afterwards): 33 of 33 accept/refuse checks behaved as intended. Revised on 2026-11-25 after the owner sent the headers of the old Excel file (35 columns): interviews, screening, follow-up and final decision now become records.
**Approval:** approved by owner on 2026-11-25 ("approved and continue"), with the recommendations for L and N.

## D1 — Import database (Module 2) — ✅ Approved 2026-11-25

**What was built:** migrations `20261125120000_module2_statuses` and `20261125120100_module2_import` (changes 1–9), the two "not recorded (old data)" choices (inactive), two settings, permission `candidate.export` (HR only; 23 permissions). No API or screens. **Decisions:** D-025.

| Check                     | How                                                        | Result                                                                    |
| ------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                | ✅ 519 / 519 (408 API + 111 web)                                          |
| Tests can fail            | 18 rules weakened one at a time                            | ✅ all 18 caught; restored                                                |
| No drift                  | `prisma migrate diff` against the migrated test database   | ✅ no difference                                                          |
| Backup                    | `pg_dump`, restored into a throwaway database and compared | ✅ identical; throwaway removed; backup kept outside the project          |
| Development database      | fingerprint of every table before and after                | ✅ no existing row changed by the migration; seed added only the new rows |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`         | ✅                                                                        |

**Backup:** `.hr-recruitment-backups` in the user profile (`hr_recruitment_before_D1_2026-11-25.dump`).
**Review feedback (2026-11-25):** options instead of matching words. Added now: sources WhatsApp, Indeed and Facebook; domains Sales, Engineering, Finance, Human Resources, Operations; designations Executive, Senior Executive, Manager, Senior Manager, Director. Salaries are written `600000`, dates `25-11-2024`. Admin and HR managing the lists is planned as **D1A**.
**Approval:** approved by owner on 2026-11-25. Committed. Salaries in the old file are monthly. The five names are not added as company departments for now.

## D1A — Lists managed by HR and Admin (Module 2) — ✅ Approved 2026-11-25

**What was built:** a **Lists** page (Settings menu) and API for Sources, Departments / Domains and Designations: add, rename, hide, show, reorder. Permission `admin.recruitment_lists` for HR, Admin and Super Admin (24 permissions). No database structure change. **Decisions:** D-026.

| Check                     | How                                                                | Result                                                         |
| ------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                        | ✅ 563 / 563 (442 API + 121 web)                               |
| Tests can fail            | 22 protections broken one at a time                                | ✅ all 22 caught; restored                                     |
| Same moment               | same name twice, rename against hide, two reorders                 | ✅ only the first counts                                       |
| Real browser (Edge)       | add a duplicate, move, hide, show, rename form; put back as before | ✅ works; no sideways scrolling; no WCAG A/AA violations (axe) |
| Roles                     | all five logins                                                    | ✅ HR, Admin, Super Admin only                                 |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                 | ✅                                                             |

**Found and fixed:** a new option could get a code the system itself uses, and then disappear or be locked.
**Development database:** one permission and three role links added; lists and requisitions unchanged by the seed. Audit rows from the browser check.
**Review feedback (2026-11-25):** salaries are plain numbers such as `20000`, per month. Database change 10 (salary period) proposed and tried on a temporary copy: 7 of 7 checks.
**Approval:** D1A and database change 10 approved by owner on 2026-11-25 ("approved"). Committed.

## D2 — Reading and checking old files (Module 2) — ✅ Approved 2026-11-27

**What was built (API only):** upload one `.xlsx` or `.csv` file; the sheets, the heading row and all 35 columns of the company's file are suggested; HR chooses; every row is checked and kept with its problems; possible duplicates are found; HR's choice for an unknown word is remembered for later files. Database change 10 (salary per month or year). Nothing becomes a candidate. **Decisions:** D-027.

| Check                     | How                                                         | Result                                                                 |
| ------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                 | ✅ 676 / 676 (555 API + 121 web)                                       |
| Tests can fail            | 35 protections broken one at a time                         | ✅ all 35 caught (7 only after the tests were made stronger); restored |
| 5,000 rows                | check, then every list                                      | ✅ checked in seconds; each list under half a second                   |
| Other people don't wait   | a full file is read in a separate worker                    | ✅ the server was never blocked for long (was 1–3 s)                   |
| Real server               | a made-up file with title rows, hidden sheet and mistakes   | ✅ heading row and 35 columns found; problems named; employee refused  |
| Development database      | backup restored and compared; fingerprints before and after | ✅ no existing row changed                                             |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`          | ✅                                                                     |

**Found and fixed:** reading a file blocked the whole server for 1–3 seconds; listing rows of a large file took up to 20 seconds (the duplicate check ran for every row of every page); referrals with the same submission moment were listed inconsistently with "oldest first" (from R4).
**Test environment:** on this computer a local connection is now and then lost for 19 seconds under heavy load (Norton AntiVirus is active; little free memory). The code itself answered in milliseconds every time. The 5,000-row test therefore calls the service directly; tests now share one server per file on 127.0.0.1; the same-moment test helper reads PostgreSQL's live lock list (the old one could wait forever). Nothing in your security settings or other projects was changed.
**New packages (exact versions):** `read-excel-file` 9.3.14, `csv-parse` 7.0.3, `fflate` 0.8.3. `pnpm audit` reports no problem in them; it reports one known problem inside Prisma's own command-line tool (`effect`, through `prisma`), which was there before.
**Development database:** change 10 applied; one made-up import (`Old recruitment data (made up).xlsx`, 3 rows) from the server check. Backup `hr_recruitment_before_D2_2026-11-26.dump` in `.hr-recruitment-backups`.
**Approval:** approved by owner on 2026-11-27 ("continue"). Committed.

## D3 — Correcting, deciding, confirming (Module 2) — ✅ Approved 2026-11-27

**What was built (API only):** one row with its possible duplicates; corrections (checked again by the same rules; the original row is never changed; every correction kept with old and new value); new / link to an existing candidate / leave out; confirm (refused while a row has a problem or a possible duplicate has no decision; rows then wait for verification, no candidate is created); cancel (reason in the audit log); history of imports; download of the original file (audited). No database change. **Decisions:** D-028.

| Check                     | How                                                         | Result                                                                                    |
| ------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                 | ✅ 709 / 709 (588 API + 121 web)                                                          |
| Tests can fail            | 28 protections broken one at a time                         | ✅ all caught (one only after a new test); restored                                       |
| Same moment               | same row, different rows, confirm while correcting          | ✅ one wins / both saved / never confirmed with a problem left                            |
| Real server               | the made-up import: correct one row, leave one out, confirm | ✅ confirmed with 2 rows waiting for verification; employee refused; no candidate created |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`          | ✅                                                                                        |

**Found and fixed:** "check again" crashed once a row had corrections (its history can never be deleted): such rows are now updated in place. Two people correcting rows of one import at the same moment could **deadlock** (one got an error): changes to one import now take turns.
**Development database:** the made-up import is confirmed (2 rows waiting for verification, 1 left out). No candidate was created.
**Approval:** approved by owner on 2026-11-27 ("continue, approved"). Committed.

## D4 — Verification (Module 2) — ✅ Approved 2026-11-30

**What was built (API only):** the list of rows waiting for verification (search, other statuses); approve (a new candidate with the old application, screening, interviews, follow-up and joining from the row), link to an existing candidate (never changed, except empty fields HR chooses to fill), reject (reason required); several rows at once, each on its own with one history entry each. A waiting row can still be corrected; its decision is made in verification. No database change. **Decisions:** D-029.

| Check                     | How                                                                  | Result                                                                                                  |
| ------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                          | ✅ 741 / 741 (620 API + 121 web)                                                                        |
| Tests can fail            | 30 protections broken one at a time                                  | ✅ 29 caught; the remaining one (save-time version check) is backed up by the row lock, which is tested |
| Same moment               | same row twice, both confirming a new person; two rows of one person | ✅ one decision; never two candidates by accident                                                       |
| Real server               | the made-up import: approve one row, reject the other                | ✅ `CAN-2026-0002` created; rejection needed a reason; employee refused                                 |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                   | ✅                                                                                                      |

**Found and fixed:** two HR users approving the same row at the same moment, both confirming "different person", gave the second one a server error (nothing wrong was saved): the row is now locked first, so the second is told it is already verified.
**Development database:** one made-up candidate `CAN-2026-0002` (Made Up One) from the import; the other row is rejected.
**Approval:** approved by owner on 2026-11-30 ("continue, approved"). Committed. The server side of importing (D2–D4) is complete.

## D5 — Import screens (Module 2) — ✅ Approved 2026-11-30

**What was built (screens):** menu "Recruitment data → Imports" for HR only. **Imports page:** upload an Excel or CSV file and the list of earlier imports. **One import:** the original file to download, a warning when the same file was uploaded before, then the steps: choose the sheet, heading row, salary period and what each column becomes (suggested from the headings, HR decides; every problem listed at once) → words that are in no list (choose an option, remembered for next time) → the rows (filters, 50 per page, row details with problems, corrections, possible matches and the decision) → confirm or cancel. Confirming is held, with the reason shown, while rows must be fixed or possible duplicates still need a choice. Changing the columns after rows were corrected asks before throwing that work away. **Server additions:** `GET /imports/options` (the list options for words), the last column choices and the count of undecided possible duplicates on each import. No database change. **Decisions:** D-030.

| Check                     | How                                                                       | Result                                                                     |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                               | ✅ 762 / 762 (620 API + 142 web; 21 new screen tests)                      |
| Tests can fail            | 5 protections broken one at a time (3 screen, 2 server)                   | ✅ 5 caught                                                                |
| Real browser (Edge)       | made-up file: columns, a word, correct row 5, leave out row 7, link row 4 | ✅ confirm held until row 4 was decided, then 2 rows wait for verification |
| Accessibility and phones  | axe (WCAG 2 A/AA) on every step; widths 1366 and 390                      | ✅ no problems; nothing scrolls sideways                                   |
| Who sees it               | Employee, Admin and Super Admin test users                                | ✅ no menu item; the page says they have no access                         |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                        | ✅                                                                         |

**Found and fixed:** the column step loaded twice; remembered word choices showed empty until the options arrived; only the first column problem was shown; the page said "ready" while an undecided possible duplicate made the server refuse (now held and explained); after linking, a screen reader still heard "Link to candidate" (now "Linked to candidate").
**Development database:** a second made-up import of the same file is confirmed: row 4 linked to `CAN-2026-0002`, row 5 corrected, row 7 left out; 2 rows wait for verification. No candidate was created.
**Approval:** approved by owner on 2026-11-30 ("continue"). Committed.

## D6 — Verification screens (Module 2) — ✅ Approved 2026-12-02

**What was built (screens only):** menu "Recruitment data → Verification" with the number of rows waiting, for HR only (import, candidate and confidential rights together, as the server asks). **List:** Waiting, Approved, Linked and Rejected; search by name, phone or email; rows of one file (from the import page's new "Verify these rows" link); 20 per page. **One row:** what the file says in words (lists, salaries per month, interviews), problems, possibly the same person, and the decision: approve (a new candidate; "a different person" must be ticked when someone has the same phone or email), link (the candidate HR prepared is already chosen; empty fields can be filled, nothing the candidate has is changed) or reject (reason required). A row with problems can only be rejected until it is corrected on its import page. **Several at once:** choose rows, approve or reject (reason required); each row is decided on its own and those that could not be are listed with the reason. No server or database change. **Decisions:** D-031.

| Check                     | How                                                                  | Result                                                                    |
| ------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                          | ✅ 777 / 777 (620 API + 157 web; 15 new screen tests)                     |
| Tests can fail            | 15 protections broken one at a time                                  | ✅ 15 caught                                                              |
| Real browser (Edge)       | the made-up import: link row 4, approve row 5 with "several at once" | ✅ row 4 linked to `CAN-2026-0002`; `CAN-2026-0003` created; none waiting |
| Accessibility and phones  | axe (WCAG 2 A/AA) on list, row and bulk; widths 1366 and 390         | ✅ no problems; nothing scrolls sideways                                  |
| Who sees it               | Employee, Admin and Super Admin test users                           | ✅ no menu item; the page says they have no access                        |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                   | ✅                                                                        |

**Found and fixed:** an interrupted break-it run left one deliberate break in the row panel (no reload after "already verified"); it was found by checking every protection, restored, and the check was rerun with backups.
**Development database:** made-up candidate `CAN-2026-0003` (Made Up Two) created; row 4 of the second made-up import linked to `CAN-2026-0002`. Nothing waits for verification.
**Approval:** approved by owner on 2026-12-02 ("Continue with D6"). Committed.

## D7 — Candidate API (Module 2) — ✅ Approved 2026-12-02

**What was built (API only):** `GET /candidates` (search by name, CAN number, email or phone digits; filters for origin, source, domain, experience band, final decision and received dates; sorting; pages), `GET /candidates/summary` (the six tiles), `GET /candidates/:id` (details, every application with screening, interviews, follow-ups, decisions and joining, linked referrals, verified import rows, and one timeline, newest first), `GET /candidates/export` (Excel of the filtered list). Salaries and all remarks need `candidate.view_confidential`; the export never has them, needs `candidate.export`, is limited to 5,000 rows and is recorded with its filters. The Excel file is written by the project itself (no new package); text starting with = + - @ is marked as text. No database change. **Decisions:** D-032.

| Check                     | How                                                | Result                                                                               |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| All tests                 | `pnpm test`                                        | ✅ 792 / 792 (635 API + 157 web; 13 new API tests)                                   |
| Tests can fail            | 20 protections broken one at a time                | ✅ 20 caught                                                                         |
| Real Excel                | the exported file opened in Microsoft Excel        | ✅ opens; values exact; formula-like text stays text; bold frozen header with filter |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | ✅                                                                                   |

**Found and fixed while testing:** the first Excel writer left the sheet out of the file (caught by lint before any test); two weak checks in the new tests were strengthened before the break-it check. A full test run had 5 tests time out: the web and API suites ran at the same time on a machine with little free memory, and a test left 5,001 rows behind. `pnpm test` now runs the suites one after the other, and the export-limit test uses a limit of 2 instead of 5,001 rows.
**Approval:** approved by owner on 2026-12-02 ("approved"). Committed.

## D5A — Reading the company's real old file (Module 2) — ✅ Approved 2026-12-02

**Why:** the company's real file (1,816 rows) could not be confirmed: 1,784 rows had a "must be fixed" problem, and 302 rows were the same person on several rows of the file.

**What was built:** reading rules for how the file writes things, always with a "Please look" note and the original row kept: `20k` (20000 per month), `5 lpa` / `3 lakhs` (per year, for that row; a per-year and a per-month salary in one row: the per-year one is left empty, never converted), `Fresher` / `NA` / `Internship` (no salary), ranges and raises (`20-25k`, `30% hike`: left empty), `3 years` / `Fresher` / `6 months` in the experience column (band and years; on a boundary the higher band), `12th March` (the year of Date received, or the next year), month names with a year (`25 Nov 2024`), `60 days negotiable` / `30-60 days` (the first) / `Fresher` / `NA` (0 days), two phone numbers in one cell (the first is used), and words that differ only in spaces or punctuation (`V2 Recruit` = `v2recruit`). **Tidy up this file:** mark the repeats inside a file as one person each in one step (only groups nobody outside the file matches; rows HR decided on stay as they are), and empty what cannot be read in one column (never the name). In verification a repeat is added to the candidate made from its first row; several rows at once are decided in file order. No database change. **Decisions:** D-033.

| Check                     | How                                                               | Result                                                                                 |
| ------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| All tests                 | `pnpm test`                                                       | ✅ 811 / 811 (650 API + 161 web)                                                       |
| Tests can fail            | 25 protections broken one at a time                               | ✅ 25 caught                                                                           |
| The real file (dry run)   | every row checked again in memory, counts only                    | ✅ rows blocked 1,784 → 741; the rest are word choices and a few columns               |
| Real browser (Edge)       | a made-up file: repeats, `20k`, `5 lpa`, two phones, `12th March` | ✅ repeats marked, unreadable salaries emptied, all 5 rows ready; cancelled afterwards |
| Accessibility and phones  | axe on the new panel and row; widths 1366 and 390                 | ✅ no problems; nothing scrolls sideways                                               |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                | ✅                                                                                     |

**To finish the real import:** add the real sources in Settings → Lists; on the import, "change the columns" → "Check the rows" (applies the new rules); choose the remaining words; Tidy up: mark the repeats, empty what cannot be read; confirm.
**Approval:** approved by owner on 2026-12-02 ("approved, use HR-Recruitment-Documents folder"). Committed.

## S1 — Documents in SharePoint — ✅ Approved and switched on 2026-12-03

**What was built:** documents (referral resumes, imported files, later candidate documents) can be kept in SharePoint: `itcgapps → Documents → HR-Recruitment-Documents`, through Microsoft Graph with the server's own app registration (client credentials). Names are never overwritten (`_2`, D-006); files above 4 MB go in pieces; busy moments are retried (Retry-After); errors never show the secret or the token; nobody gets a SharePoint link (files are read through the API only). The server checks the site and the folder before accepting requests and creates the folder if needed; it warns about documents still on this computer. `pnpm storage:move-to-sharepoint` lists them, `--go` moves them (checked against the fingerprint saved at upload; recorded). SharePoint may be in another tenant than sign-in (`SHAREPOINT_TENANT_ID`, `SHAREPOINT_CLIENT_ID`, `SHAREPOINT_CLIENT_SECRET`; empty = the general Microsoft settings). No database change. **Decisions:** D-034.

| Check                     | How                                                       | Result                                   |
| ------------------------- | --------------------------------------------------------- | ---------------------------------------- |
| All tests                 | `pnpm test`                                               | ✅ 828 / 828 (667 API + 161 web)         |
| Tests can fail            | 20 protections broken one at a time                       | ✅ 20 caught                             |
| Against a fake Graph      | sign-in, small and large files, names taken, busy, errors | ✅                                       |
| Real SharePoint           | upload, read back, delete a test file                     | ✅ 2026-12-03, after the site permission |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`        | ✅                                       |

**Still needed:** an app registration for the HR system with the Graph application permission `Sites.Selected`, write access to the itcgapps site only; its client ID and secret in `.env` (set by the owner, never in the repository). Then the live check, `STORAGE_PROVIDER=sharepoint`, and moving the test files.
**Found:** the sign-in tenant in `.env` (POC accounts) is not the company tenant; real employees will need sign-in in the company tenant (a later step).
**Approval:** approved by owner on 2026-12-03 ("i approved it"). Committed. **Live check 2026-12-03:** after the admin gave the app write on itcgapps: signed in, library "Documents", folder `HR-Recruitment-Documents` created, a test file uploaded, read back identical and deleted. `pnpm storage:move-to-sharepoint --go` moved 9 of 9 documents. `STORAGE_PROVIDER=sharepoint` in `.env`.

## D5B — Choosing many import rows at once (Module 2) — ✅ Approved 2026-12-04

**Why:** deciding the real file's rows one at a time was too slow (314 possible duplicates).

**What was built:** checkboxes on the import rows list (a row, the page, or "all rows in this tab"); **Leave out** on every tab and **Bring back** on "Left out", after asking; a hint to use Tidy up for possible duplicates; a count on "Please look". API `POST /imports/:id/rows/decide`. No database change. **Decisions:** D-035.

| Check                     | How                                     | Result                                                                            |
| ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| Tests                     | `pnpm test`, then the slow file alone   | ✅ web 165 / 165; API 665 + the import tidy-up file 10 / 10 alone (see below)     |
| Tests can fail            | 17 protections broken one at a time     | ✅ 17 caught                                                                      |
| Real browser              | —                                       | ⏳ not done: the servers on this computer run from "Hr_Requisition_System - Copy" |
| Typecheck / lint / format | `tsc`, `pnpm lint`, `pnpm format:check` | ✅                                                                                |

**Found:** a second folder, `Hr_Requisition_System - Copy`, with uncommitted work from another session (word suggestions, Jobs, migration `20261203071347_job_postings`, already applied to the development database). The owner chose this folder as the real project; that work is to be brought here when the other session finishes. Until then: no `prisma migrate` from this folder. In the full test run 6 tests of one file timed out (low memory, test database shared with the other session); the file passes alone.
**Approval:** approved by owner on 2026-12-04 ("Approved complete all phases as per your suggestion go ahead"). Committed.
**Next:** words screen collapsed behind "Check the words in detail?" (after the merge), R7 referral timeline (approved), D8.

## R7 — Referral timeline (Module 3) — ✅ Approved 2026-12-04 (plan approved 2026-12-03)

**Why:** HR and Admin want to see when each referral was submitted, when it moved to each stage, and when it closed (hired, not selected, withdrawn).

**What was built:** a **Referral timeline** page (menu: HR → Referral timeline; HR's "Manage referrals" has a "Timeline view" button): referral ID and status, candidate, position, referrer, the date of each stage (Applied, HR review, Shortlisted, Interview, Selected), the closed date with Hired / Not selected / Withdrawn, and the days taken (or open for). Filters: search, open or closed, result, closed between two dates, order; kept in the address. HR exports the filtered list to Excel (recorded). The HR referral page shows the same timeline at the top. Admin and Super Admin see the page read-only, without contact details, links, export or referral management (new permission `referral.view_timeline`, D-036). API `GET /referrals/timeline`, `GET /referrals/timeline/export`. No database change (the seed adds the permission; run `pnpm db:seed`, done on the development database).

| Check                     | How                                                        | Result                                                                     |
| ------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| All tests                 | `pnpm --filter @hr/web test`, `pnpm --filter @hr/api test` | ✅ 852 / 852 (682 API + 170 web)                                           |
| Tests can fail            | 16 protections broken one at a time                        | ✅ 16 caught                                                               |
| Real browser (Edge)       | HR list, filters, referral page; Admin's view              | ✅ dates right for the 6 development referrals; Admin: no links, no export |
| Accessibility and phones  | axe; widths 1366 and 390                                   | ✅ no problems after two fixes (see below); nothing scrolls sideways       |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`         | ✅                                                                         |

**Found by looking, and fixed:** Admin's table could not be scrolled with the keyboard (no links in it): the scroll area is now focusable; the "Days" column was cut off at 1366 px: the days are now under the closed date.

## S1A — Office files in SharePoint (fix) — ✅ 2026-12-04

**Found:** in the browser check for D5B, an uploaded Excel file could not be read back: "This file was changed after it was uploaded". SharePoint writes its own properties into Office files on upload (checked on all 12 stored documents: every .xlsx changed, every PDF identical; the sheets themselves unchanged).

**What was built:** Office files get a fingerprint of their content parts, which SharePoint's properties do not change; any change to the content is still refused (D-037). `pnpm storage:check-fingerprints [--go]` checks every SharePoint document and repairs old fingerprints only where the copy kept on this computer proves the content is unchanged. No database change.

| Check           | How                                                | Result                                                                                                                                                              |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tests           | new `test/storage/office-files.test.ts`, all tests | ✅ (in the totals above)                                                                                                                                            |
| Tests can fail  | 10 protections broken one at a time                | ✅ 10 caught (1 after adding a test)                                                                                                                                |
| Real SharePoint | `pnpm storage:check-fingerprints --go`             | ✅ 12 documents: 6 unchanged, 4 repaired (incl. the real Compiled Candidate Database file), 2 made-up test files cannot be proven (uploaded straight to SharePoint) |
| Real browser    | upload, check rows, leave out, bring back          | ✅ works; the made-up imports were cancelled                                                                                                                        |

**Also done:** the last document still on this computer (a referral resume uploaded on 03-Dec) was moved to SharePoint (`Moved 1 of 1`).
**Still open:** the made-up import `import_20261126_oldrecruitmentdatamadeup.xlsx` uploaded on 03-Dec 13:06 (from the other folder's session) cannot be read: cancel it or upload it again.

## D5B — browser check (added 2026-12-04)

Real browser (Edge), a made-up file: tab counts including "Please look", every row on the page chosen, the question with the Tidy-up hint, 4 rows left out, 1 brought back; axe at 1366 and 390: no problems, nothing scrolls sideways. Found and fixed: the finished message lost its "Chosen rows" label (screen readers).

## D8 — Recruitment data screens (Module 2) — ✅ 2026-12-04 (owner's go-ahead for all phases)

**What was built:** menu **Recruitment data → Recruitment data** (HR, `candidate.manage`): the six tiles (all candidates, new records, from old data, waiting for verification, verified, linked as duplicates); every candidate with search (name, candidate ID, email, phone), filters (came from, source, domain, experience, decision, received between), order and pages, all kept in the address; Excel export for HR with `candidate.export`. The **candidate page**: details, salary (or "recorded; only HR with access to salaries sees it"), every application with screening, interviews (old records without a made-up time), follow-ups, decisions and joining, referrals (link for HR), old-data rows (link to the import), and the timeline. API: `GET /candidates/options` for the filters (hidden list entries marked). No database change.

| Check                     | How                                                | Result                                                     |
| ------------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| All tests                 | web and API suites                                 | ✅ 860 / 860 (683 API + 177 web)                           |
| Tests can fail            | 7 protections broken one at a time                 | ✅ 7 caught                                                |
| Real browser (Edge)       | development data: tiles, list, filter, a candidate | ✅ 3 candidates, 1,569 rows waiting; Back keeps the filter |
| Accessibility and phones  | axe; widths 1366 and 390                           | ✅ no problems; nothing scrolls sideways                   |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | ✅                                                         |

**Note:** only 3 candidates exist so far: the real file's 1,569 rows become candidates when HR verifies them (Verification).

## D9 — Module 2 final check — ✅ 2026-12-04 (owner's go-ahead for all phases)

**What was done:** an end-to-end test of Module 2 on the test database: an old file (made-up people) is uploaded, checked with the suggested columns, the repeats marked as one person, a test row left out (D5B), confirmed, all waiting rows verified at once; then the two people appear in Recruitment data (the repeat as a second application of the first person, the left-out row never), the tiles go up by two, the candidate page has both applications, both rows of the file, the screening and the timeline, the import shows where every row went, and the export contains them. One access table for Modules 2 and 3: Admin, manager and employee are refused everywhere except the read-only referral timeline (Admin). `System_Workflow.docx` updated to version 1.2 (referral timeline, choosing many rows, Recruitment data, Office files in SharePoint). No new screens or database change.

| Check             | How                                      | Result                                 |
| ----------------- | ---------------------------------------- | -------------------------------------- |
| End to end        | `test/integration/module2-flow.test.ts`  | ✅ 1 flow + 9 access checks            |
| All API tests     | `pnpm --filter @hr/api test`             | ✅ 693 / 693 (web 177 / 177 unchanged) |
| Workflow document | rebuilt; opened in Word, exported to PDF | ✅ 13 pages, new sections checked      |
| Lint / format     | `pnpm lint`, `pnpm format:check`         | ✅                                     |

**Module 2 is complete** (D1–D9, D1A, D5A, D5B). What remains is HR's own work on the real file: 1,569 rows wait in Verification.

## C1 — Candidate processing API — ✅ 2026-12-04 (owner's go-ahead; defaults in D-038)

**What was built:** `POST /candidates` (add by hand, optionally straight onto a requisition), `POST /candidates/:id/applications`, and on an application: screening, interviews (schedule round 1, 2 …; result, reschedule, cancel), follow-ups, decisions in order, joining or not joining. Joining fills a position of the requisition (Partially filled / Completed). `GET /applications/options` for the forms. The candidate record now says for each application what may be recorded (`canRecord`, `nextDecisions`, `canRecordJoining`). No database change. **Decisions:** D-038.

| Check                     | How                                   | Result                              |
| ------------------------- | ------------------------------------- | ----------------------------------- |
| All tests                 | web and API suites                    | ✅ 877 / 877 (700 API + 177 web)    |
| Tests can fail            | 12 protections broken one at a time   | ✅ 12 caught (after adding 3 tests) |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, format | ✅                                  |

**Next:** C2, the screens for these steps (candidate page, "Add candidate"). Done below.

## C2 — Candidate processing screens — ✅ 2026-12-04 (owner's go-ahead; defaults in D-038)

**What was built:** **Add candidate** (Recruitment data → Add candidate): the person, salary (HR who may see salaries), source, received date, optionally straight onto a recruiting requisition; same phone or email warns, with "This is a different person" and a link to find the existing candidate; all problems shown together. On the **candidate page**, each open application has buttons for Screening, Schedule interview, Follow-up, Decision (only the decisions possible now) and Joining (only after the offer was accepted; "this fills one position"); each open interview round has Result, Reschedule and Cancel. **Add to a requisition** lists the requisitions that are recruiting. Every form is checked with the same rules as the server, sends the application's version, and shows the server's answer.

| Check                     | How                                                                       | Result                                                         |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| All tests                 | web and API suites                                                        | ✅ 883 / 883 (700 API + 183 web)                               |
| Tests can fail            | 8 protections broken one at a time                                        | ✅ 8 caught (1 after adding a check)                           |
| Real browser (Edge)       | add a made-up candidate onto HR-2026-0009, screening, interview, decision | ✅ all recorded; joining not recorded (no requisition changed) |
| Accessibility and phones  | axe on Add candidate (with errors) and the candidate page; 1366 and 390   | ✅ no problems; nothing scrolls sideways                       |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`                        | ✅                                                             |

**Found and fixed:** the name rule gave a general message when the name was empty; the phone-or-email rule only appeared once everything else was right (now shown together); a slow save could close a form opened meanwhile (the step buttons now wait); two fields were both labelled "Interviewer…" ("Who interviews" now).
**Development database:** made-up candidate "Browser Check C2" on HR-2026-0009 (screening, interview round 1 on 10-Dec, decision Selected).

## Level 11 — Sending emails — ✅ Built 2026-12-05 (owner's go-ahead; sending account still to choose)

**What was built:** the email worker inside the API (every 15 s; several servers never send twice; stuck emails picked up after 10 minutes; tried again after 1, 5, 30 and 120 minutes; never older than 72 hours), sending by SMTP (Mailpit in development) or from a Microsoft 365 mailbox through Graph; real wording for all 19 templates (escaped values, links only into the portal); new emails when a candidate joins, a requisition completes, and an interview is scheduled (to the interviewer). Settings `EMAIL_PROVIDER` (`off` by default), `SMTP_*`, `EMAIL_FROM`, `GRAPH_SENDER_MAILBOX`, `EMAIL_MAX_AGE_HOURS`, `EMAIL_POLL_SECONDS`. No database change. **Decisions:** D-039.

| Check                     | How                                                | Result                                                                                                                              |
| ------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Tests                     | new `test/notifications/emails.test.ts`, all tests | ✅ see the commit (all suites)                                                                                                      |
| Tests can fail            | 14 protections broken one at a time                | ✅ 13 caught; 1 not testable (SKIP LOCKED only avoids waiting; row locks prevent double sending)                                    |
| Live (Mailpit)            | the development outbox                             | ✅ 17 recent emails delivered with the new wording; 67 older than 72 h not sent; 40 left half-done by restarts were picked up again |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | ✅                                                                                                                                  |

**To send real emails:** choose the account (a Microsoft 365 mailbox such as hr-noreply@itcgindia.com with Mail.Send for the App Biz registration, or the company SMTP server), then set `EMAIL_PROVIDER` and its settings in `.env`.

## Sign-in page redesign — ✅ 2026-12-05 (owner's request)

Left: the headline, the requisition workflow in five steps and four advantage cards (the subtitle sentence removed at the owner's request); right: Sign in with Microsoft and, in development, only the five role logins (the 99 other users are real employees who sign in with Microsoft). Fits one screen at 1920×920 and 1366×768; stacks on a phone. axe: no problems at 1920, 1366 and 390. **Decisions:** D-040.

## A1 — Admin → Users — ✅ 2026-12-05 (owner's go-ahead)

**What was built:** **Settings → Users** for Admin and Super Admin: everyone who may sign in, with search (name, employee code, email) and filters (role, department, active / deactivated) in the address; **Add user** and the user page (details, department, designation, location, reporting manager with a reason kept in the manager history, roles, may sign in). API `/admin/users` (list, options, one, add, change). No database change. **Decisions:** D-041.

| Check                     | How                                                             | Result                                                              |
| ------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| All tests                 | web and API suites                                              | ✅ 907 / 907 (718 API + 189 web)                                    |
| Tests can fail            | 13 API and 7 screen protections broken one at a time            | ✅ 20 caught (1 after making a test check the exact message)        |
| Real browser (Edge)       | as Dev Admin: list (104 users), filter, a user, new user errors | ✅ Admin and Super Admin boxes locked for an Admin; no data changed |
| Accessibility and phones  | axe; widths 1366 and 390                                        | ✅ no problems; nothing scrolls sideways                            |
| Typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check`              | ✅                                                                  |

**Found and fixed:** a circular import in the shared package (the user rules loaded the package index while it loaded them); the form showed the last problem of a field instead of the first; the user page said "not signed in yet" next to a last sign-in (now: "Microsoft account not linked yet").
**Next:** A2 — other lists (departments, locations, employment types, interview types, contact methods, non-joining reasons, experience bands).

## Green theme — ✅ 2026-12-05 (owner's request, with a reference picture)

The whole app now uses a green palette (colours defined once in `apps/web/src/index.css`): a dark green menu with a mint pill for the current page and the person's initials at the bottom, a mint page background, rounded white cards with a soft shadow, and on the dashboard a greeting ("Welcome back, …!") and coloured icon circles on the five tiles. The sign-in page uses the same greens. Only real numbers are shown (the picture's made-up trends and income charts were not copied). Checked: all web tests 189 / 189; axe at 1440 and 390 on the dashboard, Manage referrals, Recruitment data and sign-in: no contrast or other problems.

## Brand design system — ✅ 2026-12-07 (owner's design brief)

Forest Green #087A50 and Mint #CCFCF0 applied through the shared colours and components, so every page follows: menu, buttons, inputs, cards, table headers, dashboard tiles and the sign-in page (logo on the Forest panel, light mint behind the card). Checked: web tests 189 / 189; axe with no problems on the dashboard (1440 and 390), Raise requisition, Recruitment data, Manage referrals and sign-in (1440, 1366 and 390); sign-in fits one screen on a computer. **Decisions:** D-043.

## A2 — Company lists — ✅ 2026-12-07 (owner's go-ahead)

**What was built:** Settings → Lists now also has departments (always A to Z), locations, employment types, interview types, contact methods and reasons for not joining, for Admin and Super Admin (`admin.master_data`); HR sees only sources, domains and designations. No database change. **Decisions:** D-044.

| Check                    | How                                             | Result                                          |
| ------------------------ | ----------------------------------------------- | ----------------------------------------------- |
| All tests                | web and API suites                              | ✅ 918 / 918 (727 API + 191 web)                |
| Tests can fail           | 4 protections broken one at a time              | ✅ 4 caught                                     |
| Real browser (Edge)      | Admin: departments, reasons for not joining; HR | ✅ 9 lists for Admin, 3 for HR; no changes made |
| Accessibility and phones | axe; widths 1440 and 390                        | ✅ no problems                                  |

**Next:** A3 — settings and email templates.

## Navy, Teal and Mint Aqua palette — ✅ 2026-12-07 (owner's palette)

Deep Navy menu and sign-in panel, Teal buttons and links, Mint Aqua current item and icon circles, Ice Blue page, white cards. Teal #077A87 and slate #5F6F86 are a touch deeper than given, so small text stays readable (D-045). Checked: axe with no problems on the dashboard, Raise requisition, Recruitment data, Manage referrals, Lists and sign-in (1440, 1366 and 390); web tests pass.

## A3 — Company settings and email templates — ✅ 2026-12-07 (owner's go-ahead)

**What was built:** **Settings → Company settings** (time zone, currencies, file limits, import limits, referrals and consent wording, reminder hours) and **Settings → Email templates** (all 19 emails; edit subject and text with the values each can use, on / off, preview with made-up values, back to the standard wording). API `/admin/settings`, `/admin/templates`. No database change. **Decisions:** D-046.

| Check                    | How                                                          | Result                                        |
| ------------------------ | ------------------------------------------------------------ | --------------------------------------------- |
| All tests                | web and API suites                                           | ✅ 932 / 932 (734 API + 198 web)              |
| Tests can fail           | 8 protections broken one at a time                           | ✅ 8 caught                                   |
| Real browser (Edge)      | as Dev Admin: settings, templates, one template with preview | ✅ nothing saved; preview sealed (no scripts) |
| Accessibility and phones | axe; widths 1440 and 390                                     | ✅ no problems                                |

**Next:** A4 — the audit log screen.

## Email test mode — ✅ 2026-12-07

`EMAIL_ONLY_TO` (comma-separated addresses): only these receive emails; every other email is marked "not sent (test mode)". For testing real sign-in and real emails while 94 real employees are in the system. Tests pass; breaking the check is caught.

## A4 — Audit log — ✅ 2026-12-08 (owner's go-ahead) — Admin screens complete

**What was built:** **Settings → Audit log** for Admin and Super Admin: every recorded action, newest first, with filters (dates, area or action, who, result); details shown for admin areas and hidden for HR's records (D-047). API `/admin/audit`, `/admin/audit/options`. No database change.

| Check                    | How                                        | Result                                                            |
| ------------------------ | ------------------------------------------ | ----------------------------------------------------------------- |
| All tests                | web and API suites                         | ✅ 941 / 941 (740 API + 201 web; one test made robust, see below) |
| Tests can fail           | 5 protections broken one at a time         | ✅ 5 caught                                                       |
| Real browser (Edge)      | as Dev Admin, all entries and refused ones | ✅                                                                |
| Accessibility and phones | axe; widths 1440 and 390                   | ✅ no problems                                                    |

**Found:** the A3 templates test counted exactly 19 templates and failed when the email test's throw-away `TEST_` template existed (test order); it now counts only real templates.
**Admin screens A1–A4 are complete.**

## P1 — Production readiness — ✅ 2026-12-08 (owner's go-ahead)

**What was built:** request limits (D-048), fixes for every known weakness in outside libraries (D-048), a production build of the API, the API serving the web app with a security policy that allows Microsoft sign-in (D-049), and `docs/DEPLOYMENT.md` for IT. No database change.

| Check                     | How                                                                      | Result                                      |
| ------------------------- | ------------------------------------------------------------------------ | ------------------------------------------- |
| Outside libraries         | `pnpm audit --prod`                                                      | ✅ 25 advisories → no known vulnerabilities |
| All tests                 | web and API suites                                                       | ✅ 954 / 954 (753 API + 201 web; 14 new)    |
| Tests can fail            | 9 protections broken one at a time                                       | ✅ 9 caught                                 |
| The built program         | `dist/index.js` on a spare port: database, SharePoint, pages, caching    | ✅                                          |
| Real browser (Edge)       | the built web app from the API: sign-in, dashboard, lists, email preview | ✅ no blocked content, no console errors    |
| Emails with nodemailer 10 | a real send to Mailpit                                                   | ✅                                          |

**Found and fixed:** a missing `/assets/…` file answered 500 instead of 404; `dotenv` was only a development library but the API needs it to start.
**Still needed for go-live (not code):** the company app registrations, the sender mailbox with Mail.Send, a server with HTTPS, nightly backups, named Admins — see `docs/DEPLOYMENT.md`.

## R1 — Reports — ✅ 2026-12-08 (owner's go-ahead; defaults in D-050)

**What was built:** **Recruitment data → Reports** for HR: headline numbers, requisitions, hiring funnel, where applications stand, sources, time to hire, not-joining reasons, recruiters, referrals and departments for a period (presets or dates), a department and with or without old imported records; Excel with one sheet per part. API `GET /reports`, `GET /reports/export`. The Excel writer can now write several sheets. No database change.

| Check                    | How                                                                       | Result                                 |
| ------------------------ | ------------------------------------------------------------------------- | -------------------------------------- |
| All tests                | web and API suites                                                        | ✅ 983 / 983 (774 API + 209 web)       |
| Tests can fail           | 14 protections broken one at a time                                       | ✅ 14 caught (2 gaps found and closed) |
| Company day boundary     | a requisition at 01:30 on 1 April in India (31 March UTC) counts in April | ✅                                     |
| Real browser (Edge)      | as Dev HR on development data                                             | ✅ no console errors                   |
| Accessibility and phones | axe; widths 1440 and 390                                                  | ✅ no problems, no sideways scrolling  |

**Found and fixed:** a date like 30 February was accepted (JavaScript rolls it over); the report test's own sources changed the counts of the list tests (it now uses the seeded lists).

## Plain-text emails, India time zone, production settings — ✅ 2026-12-08 (owner's request; D-051)

Email templates are plain text (editor, rules, seed conversion of all 19 templates, none marked edited); the company time zone shows India correctly; `.env.production.example`, an HTTPS check in production and an optional redirect URI setting. Tests: 983 / 983; 8 protections broken, 8 caught; Edge and axe at 1440 and 390: no problems. The development `.env` got the new settings appended (backup kept outside the project); no existing value changed.

## Docker image and Portainer stack — ✅ 2026-12-08 (owner's request; D-052)

`Dockerfile`, `docker-entrypoint.sh`, `.dockerignore`, `docker-compose.portainer.yml`; deployment guide section 12. Trial on the development laptop (separate stack, removed afterwards; the development database was not touched): the image builds (1.17 GB); on start, all migrations and the seed ran (no test users); `/api/v1/health/ready` = ready, container healthy; the web app and `/sign-in` served; API without sign-in = 401; security headers present; runs as `node`; no `.env`, `local-users.json`, recording or docs in the image; Microsoft IDs written into the web app; a restart applied nothing new; the first admin added with `docker exec`. Refused as expected: an `http://` address, `AUTH_MODE=dev`, a stack without `WEB_ORIGIN`, a build without the Microsoft IDs.
