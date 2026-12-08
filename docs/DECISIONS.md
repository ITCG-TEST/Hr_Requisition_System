# Decision Log & Change Requests

Each entry records _what_ was decided, _why_, and _what it affects_.
Change requests (CR) are deviations from SRS v1.0 and must be reflected in the next SRS version (SRS §15.4).

---

## D-001 — Monorepo with pnpm workspaces

**Date:** 2026-11-19 · **Status:** Approved by project owner (Level 0)

One repository holds `apps/web`, `apps/api` and `packages/shared`.
**Why:** frontend and backend share validation rules and status enums from one place (`@hr/shared`), so they cannot drift apart. pnpm is fast, disk-efficient, and blocks unapproved install scripts.

## D-002 — Shared package consumed as TypeScript source ("internal package")

**Date:** 2026-11-19 · **Status:** Accepted (Level 1)

`@hr/shared` is not compiled separately; its `exports` points to `src/index.ts`. Vite (web) and tsx / the future API bundler (api) compile it as part of each app. All packages use `moduleResolution: "Bundler"`.
**Why:** no "remember to rebuild shared first" step; edits in shared are picked up instantly by both apps.

## D-003 — TypeScript pinned to 6.0.x (not 7.x)

**Date:** 2026-11-19 · **Status:** Accepted (Level 1)

TypeScript 7 (native compiler) was the latest release, but `typescript-eslint` 8.73 supports only `<6.1.0`.
**Why:** linting must work. Revisit when typescript-eslint supports TS 7.

## D-004 — Project stays inside the OneDrive folder

**Date:** 2026-11-19 · **Status:** Decided by project owner (Level 0)

**Risks:** OneDrive syncing `node_modules` (file locks, slow installs); spaces/apostrophe in the path.
**Mitigations:**

- PostgreSQL data uses a Docker _named volume_, never a folder inside OneDrive.
- Git is the source of truth for code history.
- If `pnpm install` fails with `EPERM`/`EBUSY`, pause OneDrive sync and retry.

## D-005 — Branding: ITCG Solutions Pvt Ltd

**Date:** 2026-11-19 · **Status:** Decided by project owner (Level 0)

App UI, emails and docs use **ITCG Solutions Pvt Ltd**. The SRS header/revision table still say "Trionix Technologies" and should be corrected in SRS v1.1.

---

## CR-001 — Document storage: SharePoint site library instead of Azure Blob / S3

**Date:** 2026-11-19 · **Status:** Requested by project owner — pending SRS v1.1 update
**Affected requirements:** SRS §2.5 (Files), §8.4, SEC-007, SEC-008, §15.2 (Dependencies)

_Revision 2 (2026-11-19): corrected from "OneDrive" to **SharePoint site document library** at the project owner's request. Personal OneDrive is NOT used._

**Change:** Resumes, requisition attachments and referral documents are stored in a **private SharePoint Online site document library** dedicated to HR, accessed through **Microsoft Graph**, instead of Azure Blob Storage or S3.

**Why SharePoint and not a personal OneDrive:** a site library is owned by the organization, not by one employee (no data loss when someone leaves), its permissions are managed by site membership, and the app's access can be limited to just that site.

**Design:**

- Backend uses a `StorageProvider` interface with two implementations: `local` (development, files in `.local-storage/`) and `sharepoint` (production, Graph `/sites/{site-id}/drives/{drive-id}/items`).
- Files are uploaded by the **backend app identity**, not by the user. Users never get a SharePoint link.
- **No sharing links are created.** Downloads are streamed through `GET /api/v1/.../documents/:id/download` after authorization checks, which satisfies SEC-008 ("no public URLs").
- The database stores metadata (drive item ID, stored file name, original file name, size, MIME type, uploader). The SharePoint path is never sent to the browser.
- File naming follows **D-006**.

**Client dependencies (new):**

- A SharePoint site (e.g. "HR Recruitment") with a private document library; access restricted to HR/IT site members.
- Entra app permission `Sites.Selected`, granted on that one site only (least privilege), instead of tenant-wide `Sites.ReadWrite.All` / `Files.ReadWrite.All`; admin consent required.
- Retention/backup policy for that library (relates to SRS open question 7).

**Impact:** No effect on the database design beyond the document metadata columns; the same Graph app registration serves email and storage.

## D-006 — Stored file naming: `name_designation`

**Date:** 2026-11-19 · **Status:** ✅ Confirmed by project owner 2026-11-20

Files saved in SharePoint are renamed to **`<name>_<designation>.<ext>`**, e.g. `helee_softwareengineer.pdf`.

**Normalization rules:**

- Lowercase; remove spaces and any character that is not `a–z` or `0–9` (accents are converted first, e.g. `é → e`).
  `Helee Patel` + `Software Engineer` → `heleepatel_softwareengineer.pdf`
- The original extension is kept (lowercased). The original upload name is still recorded in the database.
- **Missing designation → `fresher`**: `Helee Patel` with no designation → `heleepatel_fresher.pdf`. _(confirmed)_

**Whose name and designation:**

| Document                     | Name                    | Designation                                                   |
| ---------------------------- | ----------------------- | ------------------------------------------------------------- |
| Candidate resume / documents | Candidate name          | Candidate's current/last designation                          |
| Referral resume              | Referred candidate name | Referred candidate's current designation                      |
| Requisition attachment       | **Requester's name**    | **Requester's designation** (from user profile) _(confirmed)_ |

Consequence for the database (Level 2): the `User` record must store a **designation**.

**Avoiding overwrites** _(confirmed)_: files go into one folder per record, e.g.
`/Candidates/CAN-2026-0001/heleepatel_softwareengineer.pdf`,
`/Referrals/REF-2026-0004/...`, `/Requisitions/HR-2026-0012/...`.
If the same name already exists in that folder, a number is appended: `heleepatel_softwareengineer_2.pdf`, then `_3`, and so on. A file is **never silently overwritten**. The document type is **not** added to the name.

**Implemented at:** the file storage level (with unit tests for the naming function).

## D-007 — Currency and timezone: single now, multiple possible later

**Date:** 2026-11-20 · **Status:** ✅ Decided by project owner (answers SRS Q8)

Today the company uses **INR** and **Asia/Kolkata (IST)** only, but other currencies/countries may come later. Design consequences:

- Every money amount is `numeric(14,2)` with its own ISO 4217 currency column (default `INR`). Reports total **per currency**; no exchange-rate conversion.
- All timestamps are stored in UTC (`timestamptz`) and displayed in Asia/Kolkata; optional `time_zone` on users and locations for future offices.
- Allowed currencies and the default timezone are **settings**, not hard-coded.
- Yearly IDs (`HR-2026-0001`) use the year in the company timezone.

Details: `docs/database/DATABASE_DESIGN.md` §1.

---

## D-008 — Database design confirmations (Level 2)

**Date:** 2026-11-20 · **Status:** ✅ Decided by project owner

1. HR "clarification required" → requester updates → back to **HR only** (manager approval stands).
2. Import spreadsheets stored as `import_<yyyymmdd>_<originalname>.<ext>` in `Imports/<batch-id>/` (D-006 applies to person documents only).
3. Interviewers: system user by default; external interviewer **name + email** allowed, and the email receives notifications.
4. Duplicate email/phone: **warn HR, do not block**.

Details: `docs/database/DATABASE_DESIGN.md` §18.

---

## D-009 — Development database on host port 55432; Prisma 7.10.1 (stable)

**Date:** 2026-11-20 · **Status:** Accepted (Level 3)

- On this machine port **5432** is used by a PostgreSQL service installed directly on Windows, and **5433** by another Docker container. Connecting to `localhost:5432` reached the wrong server ("authentication failed"). The project's Docker PostgreSQL is therefore published on **55432** (`POSTGRES_PORT`, `DATABASE_URL`). Existing installations were not modified.
- The npm `latest` tag for Prisma pointed to a release candidate (8.0.0-rc). The project pins the newest **stable** release, **7.10.1**, for `prisma`, `@prisma/client` and `@prisma/adapter-pg`.
- Prisma 7 refuses destructive commands such as `migrate reset` when run by an AI agent without the owner's explicit consent. Reproducibility was instead proven on a throwaway database that was created, verified and dropped.

---

## D-010 — Backend foundation conventions (Level 4)

**Date:** 2026-11-20 · **Status:** Accepted (Level 4)

- **API port 4100.** Port 4000 is already used on this machine by another local project (`travel-expense-new`). That project was left running; this API uses `API_PORT=4100`, and the Vite dev proxy reads `API_PORT` from `.env` instead of hard-coding it.
- **All routes under `/api/v1`.** The version prefix allows a future `/api/v2` without breaking the frontend.
- **One response envelope.** Success: `{ "data": ... }`. Failure: `{ "error": { "code", "message", "requestId", "details?" } }`. The frontend switches on `code` (listed in `@hr/shared`), never on the message text.
- **Unexpected errors never reach the user.** They get "Something went wrong" plus a request ID; the full error goes only to the server log. Expected errors use `AppError` with a clear message.
- **Two health checks.** `/health` (process alive, no database) and `/health/ready` (database reachable, `503` otherwise). Hosting platforms restart on the first and stop sending traffic on the second.
- **Libraries (stable, pinned):** Express 5.3.0, helmet 8.3.0, cors 2.8.6, pino 10.4.0 / pino-http 11.0.0, zod 4.6.7; tests use supertest 7.3.2.

---

## D-011 — Sign-in and permission rules (Level 5)

**Date:** 2026-11-21 · **Status:** Accepted (Level 5)

- **Two modes.** `dev`: the frontend names a test user in the `X-Dev-User` header. `entra`: a Microsoft access token in `Authorization: Bearer`. The server refuses to start with `dev` when `NODE_ENV=production`, and in `entra` mode the dev header is ignored.
- **The API checks every token itself.** Signature (Microsoft's public keys), tenant (`iss` + `tid`), audience (this API), expiry (60 s clock tolerance), algorithm RS256 only, and a GUID `oid`. Only v2 tokens are accepted. No sessions or cookies, so there's no CSRF risk.
- **Users are not created automatically.** A Microsoft account is only let in if an active user with the same email exists in `users`. The first sign-in links the Microsoft account ID (`entra_object_id`), and later sign-ins match on that ID. An email already linked to a different Microsoft account is refused. Users are created by Admin (later level) or seed.
- **401 vs 403.** 401 means we don't know who you are (sign in again). 403 means we know you, but you're not set up, you're deactivated, or you lack the permission.
- **Code checks permissions, never role names.** Roles are bundles of permissions in `role_permissions`. Whether a specific record belongs to the user (e.g. "is this my direct report's requisition?") is checked per feature.
- **Audit.** Denied sign-ins, denied permissions, account linking and sign-ins are written to `audit_logs`. A successful sign-in is recorded at most once per hour per user (updates `last_login_at`), so normal API calls don't flood the log.
- **Library:** jose 6.2.18 for token verification.

---

## D-012 — Requisition API rules (Level 6)

**Date:** 2026-11-23 · **Status:** Accepted (Level 6)

- **No drafts.** The approved design has no draft status, so `POST /requisitions` raises **and** submits in one step. The number, requisition, `SUBMITTED` history, the email to the manager (outbox) and the audit row are saved in **one transaction**.
- **Server decides the sensitive fields.** Requester, department, reporting manager, dates, statuses and the request number come from the server. Anything the browser sends for them is ignored.
- **The year in `HR-2026-0001` and the requisition date follow the company time zone** (`default_time_zone` setting, Asia/Kolkata).
- **Limits:** 1–100 vacancies; experience 0–50 years in half-year steps; at most 30 skills (duplicates removed, ignoring case); currency must be in the `allowed_currencies` setting. Chosen list values must exist **and be active**.
- **422 `BUSINESS_RULE`** when the request is valid but a rule stops it, e.g. no reporting manager. The form-options endpoint warns about this in advance (`blockers`).
- **Not allowed to see it → 404, not 403**, so people can't discover which requisitions exist. The attempt is still audited (`requisition.view_denied`). The requester, the assigned manager and HR may open a requisition. Admin may not (SEC-004).
- **Editing and resubmitting** after "changes requested" (manager) or "clarification required" (HR) is built with those decisions in Levels 8 and 9.
- **Tests use their own database** (`hr_recruitment_test`, rebuilt every run). Requisition history can't be deleted by design, so tests must never write to the development database. The reset only ever drops a database whose name ends in `_test`.

---

## D-013 — Frontend foundation (Level 7)

**Date:** 2026-11-23 · **Status:** Accepted (Level 7)

- **React Router 7.18.6, not 8.** Version 8 requires React 19, and the approved stack is React 18. Version 7 has the same routing features.
- **UI components in the shadcn/ui style, written into the project** (`src/components/ui`). They are the same kind of copy-in components the shadcn CLI generates, but only the few we need, with ITCG colours. Tailwind CSS 4 with colours named by purpose in `index.css`.
- **Data:** TanStack Query for loading and caching. Forms use react-hook-form with the **shared** zod rules from `@hr/shared`, so the browser and server check the same things, and errors the server finds are shown next to the right field.
- **Sign-in in the browser:** in development the chosen test user is kept for the browser tab only (sessionStorage). When the API says 401, the app returns to sign-in with a message. The **Microsoft sign-in button** is added once the Entra app registrations exist. Until then the sign-in page says so in Entra mode.
- **The menu shows only what the user may use**, from their permissions. The API still checks every request, so the menu is convenience, not security.
- **Accessibility:** real labels, buttons and radio buttons, a visible keyboard focus, a "skip to content" link, error messages connected to their fields, and text contrast of at least 4.5:1.
- **Not in Level 7:** "Open vacancies" and "Refer a candidate" from the prototype belong to the referrals level. The bundle is 205 kB compressed; splitting it per page is left for the performance work.

---

## D-014 — Manager approval workflow (Level 8)

**Date:** 2026-11-23 · **Status:** Accepted (Level 8)

- **Only the assigned manager decides (BR-001).** Someone who can see the requisition (the requester, HR) gets **403**. Anyone else gets **404**. Both are audited as DENIED. The manager role alone is not enough: the requisition's `manager_id` must be the signed-in user.
- **Decisions:** approve (remarks optional), reject or ask for changes (remarks required, BR-017). Approving starts HR's turn (`hr_status = PENDING`, BR-003). One transaction writes the status, the decision row (stage, round), the history, the emails and the audit row.
- **Emails queued:** approved → every active HR user (`REQ_MANAGER_APPROVED`). Rejected → requester (`REQ_MANAGER_REJECTED`). Changes requested → requester (`REQ_CHANGES_REQUESTED`), each with the manager's remarks. Resubmitted → manager again (`REQ_SUBMITTED`, next round).
- **Resubmission goes back to the same manager** (SRS Q3 default: the approval stays with the original manager unless Admin reassigns). The round number increases. Earlier rounds' decisions are kept, and the history records each changed field with its old and new value.
- **Two people at once:** every action carries the `version` the person saw. If it changed meanwhile, the answer is **409** "changed by someone else, please reload", and nothing is saved. A test clicks approve, reject and approve at the same moment: exactly one is saved.
- **The web app never acts on its own.** It shows buttons from `allowedActions`, computed by the server for the viewer, and the server checks again on every action.

---

## D-015 — HR approval workflow (Level 9)

**Date:** 2026-11-23 · **Status:** Accepted (Level 9)

- **Only manager-approved requisitions reach HR (BR-003).** Deciding earlier is refused (409), and the HR queue never lists them.
- **HR decisions:** approve for recruitment (remarks optional), reject or ask the requester a question (remarks required, BR-017). Approving sets `recruitment_status = APPROVED_FOR_RECRUITMENT` (BR-004). Assigning a recruiter and publishing the vacancy are Level 10.
- **Emails queued:** approved or rejected → requester and manager (`REQ_HR_APPROVED` / `REQ_HR_REJECTED`). Question → requester (`REQ_HR_CLARIFICATION`). Answer → every active HR user (new template **`REQ_RESUBMITTED_TO_HR`**, added to the seed; 17 templates).
- **Question loop goes back to HR only (D-008):** the manager's approval stands and the HR round increases. The requester can add an answer (`responseNote`), which is kept in the requisition's history.
- **Separation of duties (new safeguard, owner may remove):** an HR user cannot decide on a requisition they raised themselves (403, audited). Another HR user must decide.
- **Single HR role (SRS Q4 default):** any user with `requisition.approve_hr` may decide. There is no separate "HR approver" yet.

---

## D-016 — Microsoft sign-in in the browser (Level 9A)

**Date:** 2026-11-23 · **Status:** Accepted (Level 9A)

- **Library:** Microsoft's official `@azure/msal-browser` 5.30.0, using the redirect flow. The user signs in on Microsoft's page; the HR system never sees passwords. Sign-in is kept per browser tab (sessionStorage).
- **Tokens:** every API call asks MSAL for a fresh access token for the HR API (renewed silently; back to Microsoft when it can't be). The API verifies it as in Level 5.
- **Redirect address:** `<site>/sign-in`. The page the user wanted travels with the sign-in and is restored afterwards (only pages inside the app).
- **Sign out** also signs out at Microsoft, so a shared computer is safe.
- **Settings:** `VITE_ENTRA_TENANT_ID`, `VITE_ENTRA_SPA_CLIENT_ID` and `VITE_ENTRA_API_SCOPE` in the browser, and `AUTH_MODE=entra` with `ENTRA_*` on the server. If the browser settings are missing, the sign-in page says Microsoft sign-in is being set up.
- **Real people before the Admin screen:** `pnpm users:local` reads `local-users.json`. The file is git-ignored, so real addresses are never committed. It's checked and saved in one transaction (all or nothing), can be re-run, and sets roles to exactly what is listed. The owner's three POC accounts are set up as: POC 01 Employee reporting to POC 02, POC 02 Manager, POC 03 HR.

---

## D-017 — Super Admin role and dummy logins (Level 9A)

**Date:** 2026-11-24 · **Status:** Requested by owner; the Super Admin rights are a default awaiting owner confirmation

- **Why:** Microsoft permissions are not granted yet, so development uses dummy logins (`AUTH_MODE=dev`). The Microsoft settings stay in `.env` for later.
- **Five main logins, one per role, no passwords:** Dev Employee, Dev Manager, Dev HR, Dev Admin, Dev Super Admin. They are listed first on the sign-in page; other test users are under "More test users". They are never created in production, and the server refuses to start in dev mode there.
- **`SUPER_ADMIN` is an addition to the SRS's four roles.** Default rights: everything Admin has plus `admin.manage_admins` (22 permissions in total). It has no approval, recruitment or candidate access (SEC-004), like Admin. The permission exists, but nothing uses it until the Admin screens are built.

---

## D-018 — Recruitment tracking (Level 10)

**Date:** 2026-11-24 · **Status:** Implemented; awaiting owner review

- **Only after both approvals (BR-004).** Assigning the first recruiter starts recruitment (`IN_PROGRESS`). Any active user with `recruitment.manage` can be a recruiter (SRS Q4 default); Admin and Super Admin cannot.
- **Publishing** needs active recruitment, an open position and `requisition.publish` (SRS Q5 default: HR). It is undone automatically when the requisition is completed, cancelled or closed. On hold keeps the flag, so resume restores it; the opportunities list (Module 3) must therefore also check that recruitment is active.
- **Hold, cancel and close need a reason**, which the requester and manager can see. Resume returns to the earlier working status.
- **Cancelling positions:** never more than are open (BR-008). Cancelling the last open position gives `COMPLETED` if some were filled, otherwise `CANCELLED`. Closing is possible only then (BR-009). It cannot be undone: there is no reopen yet.
- **Emails queued:** recruiter assigned; positions cancelled and completed (requester and manager). New template `REQ_POSITIONS_CANCELLED` (18 templates).
- **Not included: the requester cancelling before approval (question G).** BR-004's database check allows any status other than `NOT_STARTED` only when HR has approved. It needs an owner-approved change to that rule.

---

## D-019 — Referrals database (Module 3, R1)

**Date:** 2026-11-24 · **Status:** Approved by owner ("approved, approved, yes required")

- Architecture and database changes 1–6 in `modules/MODULE_3_REFERRALS.md` approved. Answers E (several preferred locations) and G (requester may cancel until the manager decides, with a reason; afterwards HR).
- **A resume is required on every referral.** Enforced when submitting (R2), because the file is stored separately from the referral row.
- Foreign keys use `ON UPDATE CASCADE` like the rest of the database; the proposal had left it out.

---

## D-020 — Employee referral API (Module 3, R2)

**Date:** 2026-11-24 · **Status:** Approved by owner 2026-11-24

- **Files are stored outside the project folder** (`.hr-recruitment-storage` in the user profile) when `LOCAL_STORAGE_DIR` is empty, because OneDrive syncs the project. Choosing `sharepoint` stops the server: it is not built yet.
- **The content decides the file type**, not its name or what the browser says: PDF, or Word without macros. 10 MB (setting). Not a virus scan.
- **All or nothing:** REF number, referral, resume, history, email and audit together. If saving fails, the stored file is removed and the number given back.
- **Duplicates:** the employee is warned (`DUPLICATE_WARNING`) only about their own earlier referral and may confirm. Other people's referrals and candidates are never hinted at.
- **Employees see** status and date; never HR remarks, who changed it, or the stored file. The notification email to HR has no contact details.
- **The consent wording** is stored with the referral; agreeing to an outdated version is refused.
- **Defaults to confirm:** current designation may be empty (fresher); at least one location and one skill; the request number on an opportunity is shown only to HR.

---

## D-021 — HR referral API (Module 3, R4)

**Date:** 2026-11-24 · **Status:** Approved by owner 2026-11-24

- **HR endpoints are under `/referrals/manage`**, so one permission check covers them all and they cannot clash with the employee's `/referrals/mine`. (The proposal said `/referrals`.)
- **One step forward at a time**, or reject (reason required) or withdraw, from any open status. Closed referrals (Joined, Rejected, Withdrawn) cannot be reopened.
- **Internal notes are never overwritten:** each is a new history row, hidden from the referrer. `hr_remarks` holds the latest.
- **Linking to a requisition** is for general referrals only, to one that is approved and still recruiting. The submitted details, the category and the referrer stay as they were; the employee does not see the link.
- **Duplicates:** rejected and withdrawn referrals are shown as matches but do not raise the flag. Candidate matches are shown only to someone with `candidate.manage`.
- **A resume that differs from the submitted file is not handed out** (checksum), and is recorded in the audit log.
- **Own referrals:** an HR user may not handle a referral they submitted; another HR user must (owner approved the recommendation). Built at the start of R5.

---

## D-022 — HR referral screens (Module 3, R5)

**Date:** 2026-11-24 · **Status:** Approved by owner 2026-11-24

- **Own referrals:** the API refuses status changes, notes and links by the person who submitted the referral (403, audited). They may open it and download the resume, but HR's notes and remarks are hidden from them, as for any referrer. At least two HR users are needed.
- **Page address** `/referrals/manage/:id`, as already used in the email to HR.
- **Every status change asks first** and takes a remark (required for Reject).
- **Resume download** goes through the API with the sign-in information; there is no direct link.

---

## D-023 — From referral to recruitment (Module 3, R6)

**Date:** 2026-11-25 · **Status:** Approved by owner 2026-11-25

- **HR decides, nothing is automatic.** A referral can be added once it is under HR review (or later) and has an approved requisition that is still recruiting. Needs `referral.manage` and `candidate.manage`; not for one's own referral.
- **Same person:** a candidate with the same phone or email causes a warning. HR uses that candidate or confirms that it is someone else. An existing candidate is never changed or merged.
- **Once only, and fixed:** afterwards the candidate and requisition links cannot change. One candidate can be on one requisition only once.
- **The referrer stays on record:** the application keeps the referral, with source Employee Referral. Received date = the day of the referral.
- **The resume is not copied;** it stays with the referral (a document has one owner).
- **The employee sees none of this;** they see the referral status only.
- **Referral and application statuses are separate.** With the candidate work, HR is asked at that moment whether rejecting or withdrawing a referral also ends its application (owner approved the recommendation).

---

## D-024 — Requester cancels a requisition (Level 10A)

**Date:** 2026-11-25 · **Status:** Approved by owner 2026-11-25

- **Who and when:** only the requester, while the manager has not decided (waiting, or asked for changes). After that HR cancels positions, as before. A reason is required; the manager and HR can see it.
- **Final:** it cannot be decided, edited or reopened; a new requisition is needed. All positions count as cancelled.
- **Lists:** it leaves "Waiting for me" and is in "Decided or cancelled". For the requester it counts as closed. It never reaches HR's queue.
- **Email:** the manager, with a new template `REQ_CANCELLED` (19 templates). Queued; sending is Level 11.

---

## D-025 — Import database (Module 2, D1)

**Date:** 2026-11-25 · **Status:** Approved by owner 2026-11-25

- Two migrations: PostgreSQL cannot use a new enum value in the migration that adds it. The second stops if the import tables are not empty.
- **Small addition to the plan:** a candidate that an import row points to cannot be deleted (`ON DELETE RESTRICT` instead of `SET NULL`); the new rules need the candidate.
- "Reason not recorded (old data)" and "Not recorded (old data)" are inactive, so new records cannot use them.
- Owner answers: L — the uploader may verify, recorded. N — only HR exports, recorded, without salaries.

---

## D-026 — Lists managed by HR and Admin (Module 2, D1A)

**Date:** 2026-11-25 · **Status:** Approved by owner 2026-11-25

- **Three lists only:** Sources, Departments / Domains, Designations. New permission `admin.recruitment_lists`; HR gets no other administration.
- **Hide, never delete.** Renaming also changes the name shown on old records. At least one option stays visible.
- "Employee Referral" can only be moved; the "not recorded (old data)" choices are not shown.
- The same name in other capitals or spacing is refused. One change per list at a time; an out-of-date screen is refused.
- The old file's salaries are monthly (owner). Stored as written with the period (database change 10, approved).

---

## D-027 — Reading and checking old files (Module 2, D2)

**Date:** 2026-11-26 · **Status:** Approved by owner 2026-11-27

- **Access:** `import.manage` **and** `candidate.view_confidential`, because the files contain salaries.
- **Files:** the content decides the type. Macro files, old `.xls` and password-protected files are refused, as are XML type declarations. Unpacking is limited (2,000 parts, 30 MB each, 50 MB in all). A file is read in a separate worker (60 s, 768 MB, two at a time). Not a virus scan.
- **The original row is kept by column position** with its heading, because headings repeat.
- **Never guessed:** day-first dates only (`25-11-2024`); plain amounts only (`20000`, `20,000`, `₹ 20,000`); "6 LPA" is an error. Unusual monthly salaries (below 1,000 or above 5,00,000) are marked for review. An empty final decision is "Not recorded".
- **Words:** matched to the lists ignoring capitals and spaces, plus common ways to write the fixed words (e.g. "Shortlisted" = Selected, "fail" = Rejected). Unknown words wait for HR; earlier choices are only suggested.
- **Checking again** replaces the earlier check, until the import is confirmed (D3).
- **Possible duplicates:** same phone or email as a candidate, a live referral, or a row of another import that is not cancelled, rejected or skipped.

---

## D-028 — Correcting, deciding, confirming (Module 2, D3)

**Date:** 2026-11-27 · **Status:** Approved by owner 2026-11-27

- **Corrections** are kept beside the original row and checked by the same rules. The verification history records each one with old and new value; the audit log records only which fields changed.
- **Decisions:** new person, link to an existing candidate (needs `candidate.manage`; the candidate is never changed), or leave out (kept for the record, not counted).
- **Confirm** needs: no row with a problem, and a decision for every possible duplicate ("new person" counts). Confirming creates no candidate (decision J).
- **Check again** after corrections only when HR says so; rows with history are updated in place, never deleted.
- **Cancel** only before confirming; the reason is in the audit log (no database column, to avoid a database change). After confirming, rows are rejected one by one in verification.
- **One change to an import at a time**, so the numbers on it stay right and nothing deadlocks.

---

## D-029 — Verification (Module 2, D4)

**Date:** 2026-11-30 · **Status:** Approved by owner 2026-11-30

- **Access:** `import.manage`, `candidate.manage` and `candidate.view_confidential` together.
- **Approve** creates the candidate (`origin` IMPORT) and one old application (`is_legacy`), with screening, interviews (old, date without time), follow-up (date only) and joining ("date unknown"; "Reason not recorded (old data)") as the row says. No decision records: nobody decided anything today. An empty source is "Not recorded (old data)".
- **A request number** is linked only to a requisition approved by manager and HR, as history: it never fills a position. Otherwise it is kept as text.
- **A candidate with the same phone or email** at that moment: approving needs "a different person", otherwise link.
- **Link:** the candidate is never changed, except empty fields HR chooses to fill (salary only together with its period). Recorded.
- **Reject** needs a reason. **Several at once:** approve or reject only; each row on its own; one operation number in the history.
- **A row with a problem** cannot be approved until corrected; it can be rejected.

## D-030 — Import screens (Module 2, D5)

**Date:** 2026-11-30 · **Status:** Approved by owner 2026-11-30

- **Who:** only users with `import.manage` (HR) see "Recruitment data → Imports".
- **Columns:** suggested from the headings; HR decides. Kept by position, because headings can repeat. A new sheet or heading row starts the suggestions again. If rows were already corrected or decided, HR is asked before that work is thrown away.
- **Words in no list:** HR chooses an option or "leave empty"; the choice is remembered for the next file.
- **Confirm** is held, with the reason on screen, while any row must be fixed, any possible duplicate still needs a choice (new person, link or leave out), or every row is left out. The server checks the same rules again.
- **Nothing becomes a candidate** on these screens: confirmed rows wait for verification (screens in D6).

## D-031 — Verification screens (Module 2, D6)

**Date:** 2026-12-01 · **Status:** Approved by owner 2026-12-02

- **Who:** the menu item and page need `import.manage`, `candidate.manage` and `candidate.view_confidential` together, like the server. Admin has none of them (decision H).
- **Nothing is chosen for HR** when a candidate has the same phone or email; approving then needs the "different person" tick. A link prepared during the import is chosen already.
- **Filling empty fields** when linking is HR's choice, field by field; the server never overwrites what the candidate has.
- **Several at once:** approve or reject only; rows that cannot be decided that way (possible duplicates, problems) are reported and stay waiting.
- **Corrections** stay on the import page; the verification page links to it.

## D-032 — Candidate API (Module 2, D7)

**Date:** 2026-12-02 · **Status:** Approved by owner 2026-12-02

- **Who:** `candidate.manage` (HR) for search, tiles and details; the export also needs `candidate.export`. Admin and Super Admin have neither (SEC-004).
- **Confidential:** salaries and every remark (screening, interviews, follow-ups, decisions, joining) only with `candidate.view_confidential`; otherwise the record says a salary exists but hides it.
- **Search:** name and CAN number (any case), email (any case), phone by at least 4 digits, spaces ignored. Newest received first; old records without a date come last.
- **Tiles** as in the Module 2 plan: "pending verification" counts only rows of confirmed files that were not left out.
- **Timeline:** everything with a date, newest first; old steps known only by day are marked "date only"; steps without any date are not invented.
- **Export:** the filtered list, at most 5,000 rows, no salaries and no remarks; phone and email included (HR's working list); recorded with the filters. Written as a plain .xlsx by the project (no spreadsheet package); text that could act as a formula is stored as text.

## D-033 — Reading the company's real old file (Module 2, D5A)

**Date:** 2026-12-02 · **Status:** Approved by owner 2026-12-02 (with the recommendations: lakhs per year, ranges empty, year from Date received)

- **Read, never hidden:** every value the system had to interpret gets a "Please look" note; the original row always keeps what the file says.
- **Salaries:** `20k` = 20000 in the file's period; lakhs (`5 lpa`, `3 lakhs`) = per year for that row; per year and per month in one row: the per-year amount is left empty, never converted; ranges, raises and words like `Fresher` or `NA` are left empty.
- **Dates without a year:** the year of Date received (the next year if the day comes before it); without Date received it stays an error.
- **Experience:** years in the band column pick the band (`min ≤ years < max`, so a boundary goes to the higher band) and fill the years.
- **Repeats inside a file:** grouped by phone or email; only groups nobody outside the file matches can be marked in one step; HR's own row decisions are never overridden; in verification each repeat is linked to the candidate made from the first row (HR's earlier "same person" choice).
- **Clear what cannot be read:** one column at a time, never the name; a correction to empty, kept in each row's history.

## D-034 — Documents in SharePoint (S1)

**Date:** 2026-12-02 · **Status:** Approved by owner 2026-12-03

- **Where:** site itcgapps, library Documents, folder `HR-Recruitment-Documents` (owner's choice), separate from the claims app's folder. Sub-folders as before (`Referrals/REF-…`, `Imports/…`).
- **Who:** a separate app registration for the HR system with `Sites.Selected` (write to this one site only), not the claims app's, and not `Sites.ReadWrite.All`.
- **Settings:** SharePoint has its own tenant, client ID and secret settings, because it may be in another tenant than sign-in; empty = the general Microsoft settings. The secret is only in `.env`.
- **Safety:** never overwrite; no SharePoint links (read through the API, audited as before); the server refuses to start if SharePoint is configured but not reachable; errors carry Microsoft's error code only.
- **Switching:** existing files on this computer are moved once with `pnpm storage:move-to-sharepoint --go`, each checked against its upload fingerprint; local copies are kept.

## D-035 — Leaving out many import rows at once (D5B)

**Date:** 2026-12-03 · **Status:** Approved by owner 2026-12-04

- **What:** leave out, or bring back, chosen rows (at most 200, each at the version HR saw) or a whole tab (only if it still has the number of rows HR saw). Not "link": each row needs its own candidate.
- **When:** only while the import is being checked; afterwards rows are decided in verification.
- **"Same as":** rows marked "same as" a row that is left out lose the mark and wait for HR again (Tidy up can group them again), so nothing points at a row that is not imported.
- **Bring back:** the row returns as a new person, not decided, so the duplicate check applies again.
- **Kept:** each row's history and one audit entry per action.

## D-036 — Referral timeline, and what Admin may see (R7)

**Date:** 2026-12-04 · **Status:** Approved by owner (plan approved 2026-12-03, "approved both")

- **Dates:** submitted = when the employee submitted; each stage = the first time HR moved the referral to it (from the status history, which cannot be changed); closed = Joined (shown as **Hired**), Not selected or Withdrawn, with the stage it was at. Notes do not count as a stage.
- **Days:** calendar days in company time (D-007) from submitted to closed, or to today while open.
- **New permission `referral.view_timeline`:** HR, Admin and Super Admin. **This relaxes SEC-004 for this one read-only view:** Admin sees referral ID, candidate name, position, referrer, status and dates, but never phone, email, resume, salary or HR's notes, cannot open a referral or change anything, and cannot export. Search: referral ID, candidate or referrer only (not phone or email).
- **Export:** HR only (`referral.manage`), filtered list, at most 5,000 rows, recorded (`referral.timeline_exported`).
- **Later (D8):** the interview rounds' own dates, once interviews are recorded for applications.

## D-037 — Office files in SharePoint keep a content fingerprint (S1A)

**Date:** 2026-12-04 · **Status:** Fix found in the R7 browser check; done under the owner's go-ahead of 2026-12-04

- **Found:** SharePoint writes its own properties into Office files (.xlsx, .docx, .pptx) on upload: `customXml/…`, `docProps/custom.xml`, `[trash]/…`, and matching relationships and content types. Sheets and text are untouched. The whole-file fingerprint then said "changed", so imported Excel files could no longer be read (and Word resumes would not open).
- **Rule:** for Office files the saved fingerprint covers the content parts only: properties parts are left out, as are relationships and content types that point at them. Any change to the content (a cell, a sheet, a relationship to anything else, a content type of a content part) is still refused. Other files (PDF, CSV): the whole file, as before. An import also keeps the whole-file fingerprint of the upload, to spot the same file uploaded twice.
- **Old records:** a whole-file fingerprint is still accepted. `pnpm storage:check-fingerprints` checks every SharePoint document; with `--go` it replaces a fingerprint only when the copy kept on this computer at the move still matches the original fingerprint and has the same content as the SharePoint copy (recorded as `document.fingerprint_updated`).
- **No database change.**

## D-038 — Candidate processing (C1–C2)

**Date:** 2026-12-04 · **Status:** Defaults chosen by Claude after the owner said "continue" without answering; the owner may change them

- **Who records:** HR (`candidate.manage`) records every step. Interviewers entering their own feedback is a later, separate step (C3), not built yet.
- **Offer:** tracked as decisions with dates (Offer released → Offer accepted / Offer declined); no offer letters.
- **Decisions, one step at a time:** In progress → Selected / On hold / Rejected / Withdrawn; On hold → In progress / Rejected / Withdrawn; Selected → Offer released / On hold / Rejected / Withdrawn; Offer released → Offer accepted / Offer declined / Withdrawn; Offer accepted → Withdrawn, or joining. Rejected, Offer declined, Withdrawn and On hold need a reason (HR only). Joined / Not joined only through the joining step.
- **Joining:** only after the offer was accepted and while the requisition is In progress or Partially filled; the joining day may not be in the future. It fills one position: the requisition becomes Partially filled, or **Completed** when it was the last open position (recorded in its history as POSITION_FILLED). **Closing** the requisition stays HR's own step (Level 10). Not joining needs a reason from the list and remarks.
- **Steps allowed** while the decision is open and the requisition is approved for recruitment, in progress, partially filled or on hold. Old-data applications are history only.
- **Interviews:** rounds numbered 1, 2, …; an interviewer who is a user, or the name of someone outside the company; a result only after the interview time; reschedule or cancel until a result is recorded.
- **Adding by hand:** phone or email required; same phone or email warns (HR confirms "different person"); salaries only by HR who may see them, with per month or per year.
- **Referrals are not changed by these steps** (BR-014: HR moves the referral itself).
- **No database change;** no emails yet (Level 11).

## D-039 — Sending emails (Level 11)

**Date:** 2026-12-05 · **Status:** Built; the sending account for real emails is the owner's choice (open)

- **How:** emails are queued in the outbox in the same step as the action (since Level 6); a worker inside the API sends them every 15 seconds. Several servers never send the same email (row locks); an email left half-done by a stopped server is picked up again after 10 minutes.
- **Ways to send:** `off` (default: nothing is sent, emails stay queued), `smtp-dev` (local Mailpit, development only), `smtp` (a mail server), `graph` (a Microsoft 365 mailbox, `GRAPH_SENDER_MAILBOX`, through the SharePoint app registration, which then needs the Graph application permission **Mail.Send**, ideally limited to that one mailbox).
- **Never a backlog:** an email queued more than 72 hours ago (`EMAIL_MAX_AGE_HOURS`) is not sent. On 2026-12-05, 67 old development emails were marked "not sent" this way.
- **Failures:** tried again after 1, 5, 30 and 120 minutes, then given up; an address refused for good is given up at once; a missing Mail.Send counts as "try again" (it can be fixed). Every attempt is in `notification_logs`; errors never contain passwords, secrets or tokens.
- **Wording:** real text for all 19 templates; names and remarks are HTML-escaped; links only into the portal. The seed replaces only templates still holding the first placeholder text, never an edited one.
- **New emails:** a candidate joined and the requisition completed (to the requester and the manager); an interview scheduled (to the interviewer when they are a user; nobody outside the company is emailed). Reminders (pending approval, pending verification) need a schedule: not built yet.

## D-040 — Sign-in page (2026-12-05)

**Status:** Asked for by the owner

- Left: what the system is for, the requisition workflow in five steps (Raise → Manager → HR → Recruit → Join) and four advantages. No invented numbers.
- Right: Sign in with Microsoft; in development only the five role logins (Employee, Manager, HR, Admin, Super Admin). Other users (the real employees) are no longer listed: they sign in with Microsoft.
- Fits one screen on a computer (1366×768 and larger); on a phone it stacks and scrolls.

## D-041 — Admin → Users (A1)

**Date:** 2026-12-05 · **Status:** Built under the owner's go-ahead

- **Who:** `admin.users` (Admin, Super Admin). HR does not manage users.
- **Sign-in:** a person signs in with Microsoft only when an account with their email exists; the first sign-in links the two. An account already linked keeps its email.
- **Roles:** everyone is an Employee; Manager and HR are given by any admin; **Admin and Super Admin only by a Super Admin** (D-017). Nobody removes their own admin role; there is always at least one active Super Admin.
- **Manager:** an active user, never the person or anyone below them; each change is kept in the manager history with an optional reason.
- **Deactivating:** never yourself; not while requisitions wait for that person's approval (they must be decided first — reassigning them is a later step).
- **Safety:** each save carries the `updatedAt` the admin saw (someone else's change is refused); every change is audited (`user.created`, `user.updated`, `user.deactivated`).
- **Note:** `pnpm users:local` (the employee list from `local-users.json`) still writes users and roles; after editing users on this screen, do not run it again without checking, or it may undo the edits.

## D-042 — Green theme (2026-12-05)

**Status:** Asked for by the owner (reference picture)

- Colours by purpose in one place (`index.css`): primary #137547 (5.8:1 with white text), page #e9f5ee, menu #0f6b42 → #0a4a2e with white text, mint #c9f1da for the current page.
- **Lighter (owner, same day):** menu #178352 → #137547 and the sign-in panel in the same greens — the lightest green on which white text still reads at 4.5:1. Small text on these greens is white; the name card and hover use #0f6640.
- Dashboard tiles: icon circles in green, orange, blue and purple (each icon 4.5:1 or more on its circle). Only real numbers; no invented trends or charts. Charts come with the Reports level, from real data.

## D-043 — ITCG brand design system (2026-12-07)

**Status:** The owner's design brief (Forest Green and Mint Green); supersedes the colours of D-042

- **Colours (one place, `apps/web/src/index.css`):** Forest Green #087A50 (buttons, links, menu, important numbers; 5.4:1 with white), Mint #CCFCF0 (current menu item, icon circles, hovers), Dark Forest #075C3D (text on mint, headings), workspace #E9F5EF, white cards, text #172B24, borders #DCE9E2, muted green #A7E8D0, table headers #F1FAF5.
- **One deviation for readability:** secondary text is slate #5A6A7E instead of #64748B, because #64748B is below 4.5:1 on the mint workspace (it is fine on white).
- **Components:** primary buttons Forest Green; secondary buttons white with Forest text and a mint border; inputs rounded with a Forest focus ring; cards 16 px radius with a soft shadow; table headers in a light mint band; dashboard tiles with mint icon circles, Forest numbers and a gentle lift on hover; status badges stay pastel by meaning (green done, blue ready, orange waiting, red rejected, grey cancelled).
- **Sign-in:** Forest Green panel with the ITCG logo, workflow and benefit cards; very light mint (#F1FCF7) behind the white sign-in card.
- **Not changed:** structure, routes, data, APIs, permissions; no invented numbers.

## D-044 — Company lists (A2)

**Date:** 2026-12-07 · **Status:** Built under the owner's go-ahead

- **Lists:** departments, locations, employment types, interview types, contact methods and reasons for not joining join Settings → Lists, with the same rules as before (add, rename, hide, show, reorder; nothing deleted; a name only once, whatever the capitals; at least one option stays visible; every change audited).
- **Who:** these are company lists, so they need `admin.master_data` (Admin, Super Admin). Sources, domains and designations stay with `admin.recruitment_lists` (HR too). Each person sees only the lists they may manage.
- **Departments are always A to Z:** the table has no order column, and adding one would be a database change while the other folder's database change is still unmerged.
- **"Domains"** is now called just that (it was "Departments / Domains" before departments had their own list).
- **Experience bands** stay as seeded: they carry year ranges the import uses, so they need their own editor (later).

## D-045 — Navy, Teal and Mint Aqua palette (2026-12-07)

**Status:** The owner's palette; replaces the colours of D-043 (the component styles of D-043 stay)

- Deep Navy #123047 (menu, sign-in panel, branding), Teal for buttons and active elements, Mint Aqua #D9F3F0 (current menu item, icon circles, highlights), Ice Blue #F1F7FA (page), white cards and forms, slate secondary text.
- **Two small adjustments for readability (WCAG 4.5:1 for normal text):** Teal is #077A87 instead of #087F8C (small teal links on Ice Blue were 4.4:1; now 4.7:1, white on Teal 5.1:1); slate is #5F6F86 instead of #64748B (4.8:1 on Ice Blue instead of 4.4:1). Both look practically the same.
- Status badges keep their meaning colours (green done, blue ready, orange waiting, red rejected, grey cancelled).

## D-046 — Company settings and email templates (A3)

**Date:** 2026-12-07 · **Status:** Built under the owner's go-ahead

- **Settings (`admin.settings`):** only known settings, each with its own rule: company time zone (a real time zone), allowed currencies (three capital letters, at least one) and the default currency (one of them), largest resume (1–25 MB) and which kinds (PDF, Word), largest import file (1–25 MB) and most rows (100–20,000), referrals on / off, the consent wording, reminder hours (1–720; used once reminders exist).
- **Consent wording:** a new wording gets a new version by itself (v1 → v2); each referral keeps the wording and version it was given with.
- **Email templates (`admin.templates`):** subject and text can change; only the values that email has (e.g. `{{requestNo}}`), sections that open and close, no HTML in the subject, and no active content (scripts, frames, forms, event attributes, javascript: or data: links). On / off per email (off: not sent). Preview with made-up values in a sealed frame. "Back to the standard wording" asks first.
- **Safety:** every save carries the version the admin saw; every change audited (`settings.changed`, `template.changed`, `template.reset`).

## D-047 — Audit log screen (A4)

**Date:** 2026-12-08 · **Status:** Built under the owner's go-ahead

- **Who:** `audit.view` (Admin, Super Admin). Read only; the log itself cannot be changed.
- **What is shown:** for every entry: when, who (or "the system"), the address it came from, what was done, on which kind of record, and the result (done, refused, failed). Filters: dates (company days), area or one action, part of a name, result; newest first; in the address.
- **Details only for admin areas** (sign-in and access, users, settings, email templates, lists). For HR's records (requisitions, referrals, candidates, applications, interviews, imports, documents) the details stay hidden — "Hidden (HR data)" — because Admin does not see that data (SEC-004).
- **No export** of the log for now (it would take the details out of the system).

## D-048 — Request limits and outside-library fixes (P1)

**Date:** 2026-12-08 · **Status:** Built under the owner's go-ahead

- **Limits:** 300 requests a minute and 30 uploads (resumes, import files) per 10 minutes, **per signed-in person**; before sign-in, per address. Per person because the whole office reaches the server from one internet address. Too many: `429 TOO_MANY_REQUESTS` with `Retry-After`, in the usual error format. The health check is never limited (monitoring). Both numbers are settings (`RATE_LIMIT_PER_MINUTE`, `RATE_LIMIT_UPLOADS_PER_10_MIN`).
- **The sign-in token is never kept** for counting: only a short fingerprint of it, in memory.
- **Counts live in memory:** fine for the one server planned; with several copies each counts on its own.
- **Outside libraries:** `pnpm audit --prod` found 25 advisories (nodemailer; cross-spawn and effect inside the Prisma CLI). Fixed: nodemailer 10.6.1; pnpm overrides cross-spawn 7.1.1 and effect 3.22.5. cross-spawn 7.1.1 is allowed although younger than the 2-week rule: it is a critical security fix and the only fixed 7.x release (reason written next to it in `pnpm-workspace.yaml`). Now: no known vulnerabilities.

## D-049 — Production build: one program serves the API and the web app (P1)

**Date:** 2026-12-08 · **Status:** Built under the owner's go-ahead

- **API build:** `pnpm --filter @hr/api build` → one file `apps/api/dist/index.js` (esbuild; the shared package and the generated database client inside, libraries from `node_modules`); `pnpm start` runs it with plain Node. `dotenv` became a runtime library (it was only a development one); `ENV_FILE` points to the settings file on a server.
- **Web app from the API (optional, `WEB_DIST_DIR`):** one address, so no cross-site settings; pages get `index.html` (never cached, a new version shows at once); fingerprinted files cached a year; a missing file is a plain 404.
- **Security policy (CSP)** on every response: own address only, plus Microsoft sign-in (`login.microsoftonline.com`) for tokens and the hidden sign-in frame; no plugins; no framing by other sites. Checked in Edge: no blocked content, the email preview still shows.
- **Deployment guide:** `docs/DEPLOYMENT.md` — server, settings, build, service, HTTPS proxy (the API trusts exactly one), backups with a monthly restore test, monitoring, updates, security checklist.

## D-050 — Reports (R1)

**Date:** 2026-12-08 · **Status:** Built under the owner's go-ahead (no SRS report list in the repository; these are proposed defaults)

- **Who:** `report.view` (HR); the Excel file also `report.export` (HR). Admin and Super Admin have neither (SEC-004).
- **Totals only:** counts, days, and the names of lists and recruiters. Never a candidate's name or contact details.
- **What counts in the period (company days, India):** requisitions raised; applications received (old imported records by their date received, and they can be left out); time to hire for people who joined in it; referrals submitted. A department narrows everything to its requisitions.
- **Parts:** headline numbers; requisitions by where they stand, positions (requested, filled, cancelled, still open) and approval days (median, average, fastest, slowest); hiring funnel (each stage counts applications that got at least that far: screened, interviewed, offered, joined); where applications stand; sources with joined; time to hire (from application, from HR approval); not-joining reasons; recruiters; referrals; departments.
- **Look:** filters in one row above everything, kept in the address; opens on this year. One colour (teal) bars on a mint track, the number always written beside them, so nothing depends on colour or hovering.
- **Excel:** one sheet per part, recorded in the audit log (`report.exported`).

## D-051 — Plain-text emails, India time zone, production settings

**Date:** 2026-12-08 · **Status:** Owner's request

- **Email templates are plain text.** An empty line starts a paragraph; a link is written as its address (`{{portalUrl}}`). HTML tags are refused with a hint. The plain-text email is exactly the text; the HTML copy escapes all of it and makes only addresses inside the portal clickable, so nothing typed (template, name, remarks) can add formatting, scripts or links. The seed converted every template still in HTML (edited ones too) to the same words; the database column keeps its first name (`body_html_template`), no migration.
- **Time zone:** the company setting was already India (`Asia/Kolkata`), but browsers list India as `Asia/Calcutta`, so the list showed the first zone (Africa/Abidjan). The list now shows "Asia/Kolkata (India, IST)" first and always includes the saved zone; the server saves `Asia/Calcutta` as `Asia/Kolkata`. `APP_TIMEZONE` / `DEFAULT_CURRENCY` in `.env` were never read: time zone and currency are company settings.
- **Production settings:** `.env.production.example` (committed, placeholders only) lists every production value; a test checks it passes the API's own rules. In production the API refuses an `http://` address (except localhost). The sign-in redirect URI is the site address + `/sign-in`, or `VITE_ENTRA_REDIRECT_URI` when IT registers another.

## D-052 — Docker image and Portainer stack

**Date:** 2026-12-08 · **Status:** Owner's request (deploy with Portainer)

- **One image** (`Dockerfile`): the API serves the built web app, so one container plus PostgreSQL. Node 22 on Debian slim (Prisma's engine needs OpenSSL), runs as the non-root `node` user, health check on `/api/v1/health/ready`.
- **Settings:** `VITE_*` are build arguments (written into the web app; the build stops when the Microsoft IDs are missing). Everything else, secrets included, is a container environment variable from Portainer; nothing secret is in the image or in git (`.dockerignore`).
- **Database changes on start:** `prisma migrate deploy` then the seed (both safe to repeat; the seed never overwrites and adds no test users in production) before the API starts. `RUN_MIGRATIONS=false` turns this off. Chosen over a separate step because the owner deploys from Portainer, where a forgotten manual step would leave the app on an old database.
- **Stack** (`docker-compose.portainer.yml`): the database has no published port; the app port is bound to 127.0.0.1 unless `APP_BIND` says otherwise (the HTTPS proxy is in front). `NODE_ENV`, `AUTH_MODE=entra` and `DATABASE_URL` are fixed by the file; required values (`WEB_ORIGIN`, the passwords and IDs) stop the deploy when missing.
- **Network that inspects HTTPS** (e.g. the antivirus on the development laptop): an optional build secret `extra_ca` with its certificate, used only for the install step and not kept in the image.

---

## Proposed defaults for SRS open questions (to be confirmed at the relevant level)

| SRS Q                            | Proposed default                                                      | Confirm at   |
| -------------------------------- | --------------------------------------------------------------------- | ------------ |
| Q3 Manager change while pending  | Approval stays with original manager unless Admin reassigns (audited) | Level 8      |
| Q4 HR role split                 | Single HR role; "recruiter" = any HR user                             | Level 5      |
| Q8 Currency / timezone           | ✅ Decided — see D-007                                                | Level 2      |
| Q13 Unverified imports in search | Only in verification queue                                            | Import level |

## SRS editorial issues to fix in v1.1

- §6.1 workflow steps numbered 11–22 and §14 acceptance criteria numbered 23–37; both should restart at 1.
- Header / revision table say "Trionix Technologies"; cover says ITCG Solutions (see D-005).
