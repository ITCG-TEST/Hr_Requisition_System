# Module 3: Employee Referral & Candidate Recommendation

**Status:** approved by the owner on 2026-11-24 (changes 1–6; resume required). R1 built; see PROGRESS.md.

## 1. How it fits together

```mermaid
flowchart LR
  E[Employee / Manager / HR] -->|submit| R[(referrals)]
  Q[(requisitions<br/>approved + published)] -->|open opportunities| E
  R -->|email| HR
  HR -->|review, status, remarks| R
  HR -->|link existing or create| C[(candidates)]
  C --> A[(candidate_requisitions)]
  Q --> A
  R -. keeps who referred .-> A
```

- Opportunities are read from the requisition itself. Nothing is copied to another table.
- A referral never creates a candidate by itself. HR links it to an existing candidate or creates one.
- Linking never changes the referral's submitted details or who referred the person.

## 2. Who can do what

| Action                                | Permission                             | Who                                     |
| ------------------------------------- | -------------------------------------- | --------------------------------------- |
| See open opportunities                | `vacancy.view_published`               | Everyone with the Employee role         |
| Submit a referral                     | `referral.create`                      | Everyone with the Employee role         |
| See own referrals                     | `referral.view_own` + own record       | The referrer only; anyone else gets 404 |
| See all, change status, remarks, link | `referral.manage`                      | HR                                      |
| Create a candidate / application      | `referral.manage` + `candidate.manage` | HR                                      |
| Download a resume                     | `referral.manage`                      | HR only, every download audited         |

Admin and Super Admin take part as employees only.

## 3. Screens

| Screen              | Menu                   | Contents                                                                                      |
| ------------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| Open opportunities  | Referrals              | Cards: role, domain, location, open positions, experience, skills, description, **Recommend** |
| Refer a candidate   | (from a card / button) | The 15-field form, resume upload, consent                                                     |
| My referrals        | Referrals              | Five tiles, table, detail with status timeline                                                |
| Referral management | HR → Referrals         | Search, filters, duplicates, consent, status, internal remarks, link, process                 |

Never shown to employees: salary budget, remarks, HR notes, interview feedback, resumes after upload, other people's referrals.

An opening is listed only when: manager and HR approved, `IN_PROGRESS` or `PARTIALLY_FILLED`, published, and at least one position open.

## 4. API

| Endpoint                                      | Purpose                                     |
| --------------------------------------------- | ------------------------------------------- |
| `GET /opportunities`, `/opportunities/:id`    | Open vacancies (safe fields only)           |
| `GET /referrals/form-options`                 | Lists and consent wording                   |
| `POST /referrals`                             | Submit (form + resume in one request)       |
| `GET /referrals/mine`, `/mine/summary`        | Own referrals and tiles                     |
| `GET /referrals/mine/:id`                     | Own referral, safe fields                   |
| `POST /referrals/mine/:id/withdraw`           | Referrer withdraws                          |
| `GET /referrals/manage`, `/manage/:id`        | HR list and detail with possible duplicates |
| `POST /referrals/manage/:id/status`           | HR changes status                           |
| `POST /referrals/manage/:id/notes`            | HR adds an internal note                    |
| `GET /referrals/manage/candidate-options`     | Find a candidate to link                    |
| `GET /referrals/manage/requisition-options`   | Requisitions HR can link to                 |
| `POST /referrals/manage/:id/link-candidate`   | HR links an existing candidate              |
| `POST /referrals/manage/:id/link-requisition` | HR links to an approved requisition         |
| `POST /referrals/manage/:id/process`          | HR creates the application (and candidate)  |
| `GET /referrals/manage/:id/resume`            | HR download through the API                 |

Submitting is one transaction: REF number, referral, resume record, status history, email to HR, audit. If it fails, the stored file is removed.

## 5. Status rules

```mermaid
stateDiagram-v2
  [*] --> SUBMITTED
  SUBMITTED --> HR_REVIEW
  HR_REVIEW --> SHORTLISTED
  SHORTLISTED --> INTERVIEW
  INTERVIEW --> SELECTED
  SELECTED --> JOINED
  SUBMITTED --> REJECTED
  HR_REVIEW --> REJECTED
  SHORTLISTED --> REJECTED
  INTERVIEW --> REJECTED
  SELECTED --> REJECTED
  SUBMITTED --> WITHDRAWN
  HR_REVIEW --> WITHDRAWN
```

- The referrer may withdraw while `SUBMITTED` or `HR_REVIEW`. HR may record a withdrawal at any open status.
- A rejection needs an internal remark. The referrer sees the status and date, **never the remark**.
- Until the candidate features exist, HR sets `INTERVIEW`, `SELECTED` and `JOINED` by hand.

## 6. Duplicates and privacy

- Phone (digits with country code, default +91) and email (lower case) are compared with candidates and other referrals.
- **Only HR sees matches.** Telling an employee "this person already exists" would reveal that someone applied to ITCG. The employee is warned only about their **own** earlier referral of the same person.
- A duplicate never blocks submission, and nothing is merged automatically.

## 7. Resume files

- PDF or DOCX, up to 10 MB (settings). The content is checked as well as the file name.
- Stored as `name_designation` with `_2` on a clash (D-006): local folder in development, SharePoint later, through one storage interface.
- Never served by a direct link: HR downloads go through the API.
- **Not included:** virus scanning. Uploads come from employees, so this should be decided before production.

## 8. Database changes (M3)

Today: 0 referrals and 0 documents, so no data can be lost. One new migration.

| #   | Change                                   | Why                                                                                                                                                          |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | New table `referral_preferred_locations` | Several preferred locations (question E)                                                                                                                     |
| 2   | Remove `referrals.preferred_location_id` | Replaced by 1; stops if any row uses it                                                                                                                      |
| 3   | New `referrals.linked_requisition_id`    | HR must be able to link a **general** referral later. Today the BR-014 check forbids it, and changing the category would rewrite what the employee submitted |
| 4   | New `referrals.version`                  | Two HR users at once (as on requisitions); missing today                                                                                                     |
| 5   | New `referrals.consent_text`             | Only a version label is stored today; if the wording setting changes, the agreed text would be lost                                                          |

Optional, for Module 1 (question G):

| #   | Change                                               | Why                                                                        |
| --- | ---------------------------------------------------- | -------------------------------------------------------------------------- |
| 6   | Relax `requisitions_recruitment_after_approvals_chk` | Lets a requester cancel before the manager decides; every other rule stays |

```sql
-- 1
CREATE TABLE "referral_preferred_locations" (
  "referral_id" UUID NOT NULL REFERENCES "referrals"("id") ON DELETE CASCADE,
  "location_id" UUID NOT NULL REFERENCES "locations"("id") ON DELETE RESTRICT,
  PRIMARY KEY ("referral_id", "location_id")
);
CREATE INDEX "referral_preferred_locations_location_id_idx" ON "referral_preferred_locations"("location_id");

-- 2 (stops if a value would be lost)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "referrals" WHERE "preferred_location_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'referrals.preferred_location_id is in use; move the values first';
  END IF;
END $$;
ALTER TABLE "referrals" DROP COLUMN "preferred_location_id";

-- 3, 4, 5
ALTER TABLE "referrals"
  ADD COLUMN "linked_requisition_id" UUID REFERENCES "requisitions"("id") ON DELETE RESTRICT,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "consent_text" TEXT NOT NULL,
  ADD CONSTRAINT "referrals_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "referrals_linked_requisition_general_chk"
    CHECK ("linked_requisition_id" IS NULL OR "category" = 'GENERAL'),
  ADD CONSTRAINT "referrals_consent_text_not_blank_chk" CHECK (length(trim("consent_text")) > 0);
CREATE INDEX "referrals_linked_requisition_id_idx" ON "referrals"("linked_requisition_id");

-- 6 (optional, question G)
ALTER TABLE "requisitions" DROP CONSTRAINT "requisitions_recruitment_after_approvals_chk";
ALTER TABLE "requisitions" ADD CONSTRAINT "requisitions_recruitment_after_approvals_chk" CHECK (
  "recruitment_status" = 'NOT_STARTED'
  OR "hr_status" = 'APPROVED'
  OR ("recruitment_status" = 'CANCELLED' AND "hr_status" = 'NOT_STARTED'
      AND "manager_status" IN ('PENDING', 'CHANGES_REQUESTED')
      AND "positions_cancelled" = "vacancy_count")
);
```

"Linked only to an HR-approved requisition" spans two tables, so the service checks it (as with BR-005).

## 9. Build steps (each for approval)

| Step | Contents                                                       |
| ---- | -------------------------------------------------------------- |
| R1   | Migration and database tests                                   |
| R2   | Storage, opportunities, submit, my referrals (API)             |
| R3   | Employee screens                                               |
| R4   | HR referral API                                                |
| R5   | HR screens                                                     |
| R6   | Link and process into candidates and applications; integration |
