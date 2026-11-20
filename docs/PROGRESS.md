# Project Progress

Process for every level: **Explain → Implement → Show → Verify → Wait for approval.**
A level is marked ✅ only after the project owner explicitly approves it.
Every change is also recorded in [`Change_Audit_Log.docx`](Change_Audit_Log.docx) (source: `change-log/changes.json`).

| Level | Scope                                                                      | Status                 |
| ----- | -------------------------------------------------------------------------- | ---------------------- |
| 0     | Project inspection & architecture                                          | ✅ Approved 2026-11-19 |
| 1     | System structure (monorepo, configs, Docker Compose, docs)                 | ✅ Approved 2026-11-20 |
| 2     | Database design (ER diagram, entities, constraints, indexes)               | ✅ Approved 2026-11-20 |
| 3     | Database implementation (Prisma, migrations, seed)                         | ⏳                     |
| 4     | Backend foundation & API (Express, errors, health)                         | ⏳                     |
| 5     | Authentication (Entra + dev mode) & RBAC                                   | ⏳                     |
| 6     | Requisition APIs                                                           | ⏳                     |
| 7     | Employee interface                                                         | ⏳                     |
| 8     | Manager approval workflow                                                  | ⏳                     |
| 9     | HR approval workflow                                                       | ⏳                     |
| 10    | Recruiter assignment & vacancy tracking                                    | ⏳                     |
| 11    | Email notifications (outbox + worker)                                      | ⏳                     |
| 12+   | Candidates, Import, Referrals, Admin, Reports, Testing/Security/Deployment | ⏳                     |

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
