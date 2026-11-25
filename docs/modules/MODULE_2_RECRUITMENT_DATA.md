# Module 2: Recruitment Data Management

**Status:** approved by the owner on 2026-11-25 (database changes 1–9; L: the uploader may verify; N: HR only, recorded, no salaries).

Already decided by the owner: **J** candidates are created only after HR has verified a row; **K** an old "not joined" without a reason is recorded as "Reason not recorded (old data)"; **D** candidates created by HR need no second verification; **H** Admin has no candidate access by default.

## 1. How it fits together

```mermaid
flowchart LR
  F[Excel / CSV] -->|upload, map, check| P[Preview]
  P -->|HR confirms| I[(import_records<br/>Pending verification)]
  I -->|HR approves| C[(candidates)]
  I -->|HR links: same person| C
  I -->|HR rejects| X[kept, with reason]
  REF[Referral R6] --> C
  C --> A[(candidate_requisitions)]
```

- One central `candidates` table. Historical people are not stored in a second list.
- The original row is kept exactly as it was, including columns HR did not map.
- Nothing is merged or created by itself. Until HR approves a row, it exists only in the import area (principle P8).

## 2. Difference from the brief

The brief's Step 6 creates candidates on confirmation, as "Pending Verification". With decision **J** they are created on approval instead. So pending rows appear in the **Verification** list, not in the candidate list. Everything else in the brief stays.

## 3. Who can do what

| Action                                        | Permission                                         | Who |
| --------------------------------------------- | -------------------------------------------------- | --- |
| Upload, map, confirm, import history          | `import.manage`                                    | HR  |
| Verify rows (create or link a candidate)      | `import.manage` + `candidate.manage`               | HR  |
| Search and open candidates                    | `candidate.manage`                                 | HR  |
| See salaries in candidate details and imports | `candidate.manage` + `candidate.view_confidential` | HR  |
| Export                                        | `candidate.manage` + new `candidate.export`        | HR  |

Employee and Manager: no access. Admin and Super Admin: none unless granted. Every refusal is audited. Permissions are checked in the API, not only hidden in the menu.

## 4. Screens (menu: HR → Recruitment data)

| Screen           | Contents                                                                                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Recruitment data | Six tiles, candidate table, search, filters, sorting, pages, export                                                    |
| Candidate        | Details, where the record came from, applications, referrals, imports and verification, joining, one activity timeline |
| Import wizard    | 1 Upload · 2 Map columns · 3 Check results · 4 Preview, correct, decide on duplicates · 5 Confirm                      |
| Import history   | Every file: who, when, numbers, result; open it to see each row                                                        |
| Verification     | Pending rows; compare with matches; approve, edit, reject, link; several at once (one history record each)             |

### What the tiles count

| Tile                    | Counted from                                                 |
| ----------------------- | ------------------------------------------------------------ |
| Total candidate records | all candidates                                               |
| New records             | candidates created by HR or from a referral                  |
| Historical imported     | candidates created from an import                            |
| Pending HR verification | confirmed import rows not decided yet (without skipped rows) |
| Verified records        | import rows approved                                         |
| Duplicate records       | import rows linked to an existing candidate                  |

## 5. Import rules

| Subject          | Rule                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files            | `.xlsx` and `.csv`, up to 10 MB and 5,000 rows (settings). Macro files and old `.xls` are refused. The content is checked, not only the name                                                                                                                                                                                        |
| Same file        | The checksum warns when the same file was uploaded before                                                                                                                                                                                                                                                                           |
| Columns          | Any names and order. HR chooses the sheet, the header row and the mapping; the previous mapping is suggested. Columns are recognised by **position**, because names repeat (see 5a)                                                                                                                                                 |
| Words            | Source, Department / Domain, Experience Band, HR Screening, Interview Result and Final Decision are **dropdown lists**. Words that equal a list entry are recognised automatically (capital letters and spaces don't matter). HR chooses from the dropdown only for an unknown word, once; the choice is remembered for later files |
| Name             | Required                                                                                                                                                                                                                                                                                                                            |
| Phone, email     | Both may be missing (row is marked for review). A wrong format must be corrected or cleared; the original stays                                                                                                                                                                                                                     |
| Dates            | Day first: `25-11-2024` (also `25/11/2024`), real Excel dates and `2024-11-25`. Anything else is corrected or cleared, never guessed                                                                                                                                                                                                |
| Request ID       | Linked only if exactly that requisition exists and HR approved it. Otherwise it is kept as text and the record is Historical; none is invented                                                                                                                                                                                      |
| Salary           | Rupees **per month**, plain numbers like `20000` (commas allowed; owner, 2026-11-25). Kept exactly as written. Below 1,000 or above 5,00,000 a month is marked for review; other text is corrected or cleared                                                                                                                       |
| Formulas         | Only the saved value is read; nothing in the file is run                                                                                                                                                                                                                                                                            |
| Duplicates       | Same phone or email as a candidate, a referral, or another row of any import. Looked up live, so several matches can be shown                                                                                                                                                                                                       |
| Bad rows         | Kept with a clear message and row number. They can be corrected or skipped; a file is never half imported                                                                                                                                                                                                                           |
| Old "joined"     | Date if known, otherwise "date unknown". Never fills a position on a live requisition                                                                                                                                                                                                                                               |
| Old "not joined" | Reason if known, otherwise "Reason not recorded (old data)"                                                                                                                                                                                                                                                                         |
| Other columns    | Columns HR does not match stay in the original row and are shown in the history                                                                                                                                                                                                                                                     |

The file is stored through the same storage as resumes (`Imports/<batch>/`), downloaded only through the API, with an audit entry.

## 5a. The company's old Excel file (35 columns, received 2026-11-25)

| Column in the file                                    | Becomes                                                       | Note                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Date                                                  | Received date                                                 | May be empty for old records                                                             |
| Candidate Name                                        | Candidate name                                                | Required                                                                                 |
| Source                                                | Source                                                        | Words matched by HR; empty = "Not recorded (old data)"                                   |
| Recruiter Name                                        | Recruiter (text)                                              | Old recruiters may not be users; kept as text                                            |
| Phone, Email, Location                                | Candidate                                                     | Phone and email also find duplicates                                                     |
| Job Role                                              | Job role of the old application (text)                        |                                                                                          |
| Department / Domain                                   | Domain                                                        | Words matched by HR                                                                      |
| Experience Band                                       | Experience band                                               | Words matched by HR; exact years stay empty                                              |
| Last/ Current Company, Designation, Qualification     | Candidate                                                     |                                                                                          |
| Current Salary, Expected Salary                       | Candidate                                                     | Only for `candidate.view_confidential`                                                   |
| Notice Period                                         | Notice period in days                                         | "30 days", "2 months", "Immediate" are understood; anything else is corrected or cleared |
| Reason for job change                                 | Candidate                                                     |                                                                                          |
| HR Screening, Screening Remarks                       | One screening record                                          | Words matched by HR                                                                      |
| Interview 1, 2, 3: Date, Interviewer, Result, Remarks | Up to three interview records                                 | Only rounds with something in them; time shown as "not recorded"                         |
| Last Contacted, Contacted by                          | One follow-up record                                          | Needs a date; otherwise kept in the original row only                                    |
| Final Decision                                        | Final decision, and joining where it says joined / not joined | Empty = "Not recorded", not "In progress"                                                |
| Resume/Linkedin                                       | LinkedIn address if it is one                                 | Other links or text stay in the original row; nothing is downloaded                      |

- **Repeated names:** `Interviewer`, `Interview Result` and `Remarks` each appear three times. The original row is therefore stored by column position with its name, so no column overwrites another.
- **No Request ID, joining date or "not joined" reason** in this file: every record is Historical; joined people get "date unknown", not joined people "Reason not recorded (old data)".
- **One person on several rows** becomes one candidate with several old applications, once HR links them.
- Old decisions are not written as if someone decided them today: they have no decision-maker or decision time.

## 5b. Lists managed by Admin and HR (step D1A, asked for on 2026-11-25)

- **Sources, Domains (Department / Domain) and Designations:** add, rename, hide, show again, reorder. Menu: **Lists**.
- **"Remove" means hide:** an option that old records use keeps its name there, but is no longer offered. Nothing is deleted.
- New permission `admin.recruitment_lists` for HR, Admin and Super Admin (24 permissions). Other lists and settings stay with Admin. Every change is audited; two people at once are handled; the same name twice is refused.
- The "not recorded (old data)" choices and `Employee Referral` (used by referrals) cannot be changed.
- Screening, interview results and final decisions are fixed lists, because the system's rules depend on them. Experience bands stay as they are for now.

## 6. Verification

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> APPROVED: new candidate
  PENDING --> DUPLICATE_LINKED: existing candidate
  PENDING --> REJECTED: reason required
```

- Approving a row with a match needs "this is a different person" (as in R6) or linking.
- Linking never changes the existing candidate. HR may copy **empty** fields only, one by one.
- Who, when, remarks, previous and new status, and every edit are kept (append-only).
- Two HR users at once: version check, and the same person lock as in R6.
- One transaction per row: status, candidate, application, joining, history, audit.

## 7. API

| Endpoint                                                    | Purpose                                                  |
| ----------------------------------------------------------- | -------------------------------------------------------- |
| `POST /imports`                                             | Upload                                                   |
| `GET /imports`, `/imports/:id`, `/imports/:id/rows`         | History, one file, its rows                              |
| `PUT /imports/:id/mapping`                                  | Sheet, header row, columns, date order; checks every row |
| `PATCH /imports/:id/rows/:rowId`                            | Correct values; create, link or skip                     |
| `POST /imports/:id/confirm`, `/cancel`                      | Confirm or cancel                                        |
| `GET /verification`, `/verification/:rowId`                 | Pending rows with live matches                           |
| `POST /verification/:rowId/decide`, `/verification/bulk`    | Approve, link, reject                                    |
| `GET /candidates`, `/candidates/:id`, `/candidates/summary` | Search, detail with history, tiles                       |
| `GET /candidates/export`                                    | Excel of the filtered list                               |

Export: at most 5,000 rows, no salaries, audited with the filters used; cells starting with `=`, `+`, `-` or `@` are made harmless.

## 8. Database changes

Today: 0 import batches, 0 import rows, 0 joinings, and no interviews, screenings or follow-ups in the development database. No data can be lost. Two migrations, because a new status value cannot be used in the migration that adds it.

| #   | Change                                                                                     | Why                                                                           |
| --- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 1   | Status and decision `DUPLICATE_LINKED`; new list `import_row_action` (CREATE, LINK, SKIP)  | The brief's "Duplicate / Linked" and HR's choice per row                      |
| 2   | `import_records`: choice, normalised phone and email, `version`, rules                     | Finding matches; two HR users; decision J enforced by the database            |
| 3   | `import_verification_history`: previous and new status                                     | Asked for in the brief; missing today                                         |
| 4   | `import_batches`: `version`; confirmed only with who and when                              | Two HR users; complete records                                                |
| 5   | `candidates`: `version`; received date may be empty **for imported candidates only**       | Two HR users; an unknown date must not be invented                            |
| 6   | `candidate_joinings`: `date_unknown`                                                       | An old "joined" without a date must not get an invented one                   |
| 7   | Old applications: recruiter as text; final decision `NOT_RECORDED` (old records only)      | Old recruiters may not be users; an empty decision is not \"in progress\"     |
| 8   | `interviews`: `is_legacy`, `time_unknown`; interviewer required only for new ones          | Old files have dates without times, and sometimes no interviewer              |
| 9   | `follow_ups`: `time_unknown`                                                               | Old files have a date only                                                    |
| 10  | `candidates`: `salary_period` (month or year), required with a salary. Approved 2026-11-25 | A monthly amount must not be read as yearly; requisition budgets are per year |

`possible_duplicate_candidate_id` becomes `link_candidate_id` (the candidate HR chose), because matches are looked up live.

New master data and settings (seed): reason "Reason not recorded (old data)" and source "Not recorded (old data)", both not selectable on new records; `import.max_upload_mb`, `import.max_rows`; permission `candidate.export` (23 permissions).

```sql
-- Migration A
ALTER TYPE "verification_status" ADD VALUE 'DUPLICATE_LINKED';
ALTER TYPE "verification_decision" ADD VALUE 'DUPLICATE_LINKED';
ALTER TYPE "final_decision" ADD VALUE 'NOT_RECORDED';
CREATE TYPE "import_row_action" AS ENUM ('CREATE', 'LINK', 'SKIP');

-- Migration B
ALTER TABLE "import_records" RENAME COLUMN "possible_duplicate_candidate_id" TO "link_candidate_id";
ALTER TABLE "import_records"
  ADD COLUMN "row_action" "import_row_action" NOT NULL DEFAULT 'CREATE',
  ADD COLUMN "email_normalized" VARCHAR(254),
  ADD COLUMN "phone_normalized" VARCHAR(20),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "import_records_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "import_records_link_chk"
    CHECK (("row_action" = 'LINK') = ("link_candidate_id" IS NOT NULL)),
  ADD CONSTRAINT "import_records_skip_chk"
    CHECK ("row_action" <> 'SKIP' OR "verification_status" = 'PENDING'),
  ADD CONSTRAINT "import_records_decided_chk"
    CHECK (("verification_status" = 'PENDING' AND "verified_by" IS NULL AND "verified_at" IS NULL)
        OR ("verification_status" <> 'PENDING' AND "verified_by" IS NOT NULL AND "verified_at" IS NOT NULL)),
  ADD CONSTRAINT "import_records_result_chk"
    CHECK (("verification_status" IN ('APPROVED', 'DUPLICATE_LINKED')) = ("resulting_candidate_id" IS NOT NULL)),
  ADD CONSTRAINT "import_records_rejected_remarks_chk"
    CHECK ("verification_status" <> 'REJECTED' OR length(trim(coalesce("verification_remarks", ''))) > 0);
CREATE INDEX "import_records_email_normalized_idx" ON "import_records"("email_normalized");
CREATE INDEX "import_records_phone_normalized_idx" ON "import_records"("phone_normalized");

ALTER TABLE "import_verification_history"
  ADD COLUMN "previous_status" "verification_status" NOT NULL,
  ADD COLUMN "new_status" "verification_status" NOT NULL;

ALTER TABLE "import_batches"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "import_batches_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "import_batches_confirmed_chk"
    CHECK (("status" = 'IMPORTED') = ("confirmed_by" IS NOT NULL AND "confirmed_at" IS NOT NULL));

ALTER TABLE "candidates"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "candidates_version_positive_chk" CHECK ("version" >= 1),
  ALTER COLUMN "received_date" DROP NOT NULL,
  ADD CONSTRAINT "candidates_received_date_chk"
    CHECK ("origin" = 'IMPORT' OR "received_date" IS NOT NULL);

ALTER TABLE "candidate_joinings" ADD COLUMN "date_unknown" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "candidate_joinings" DROP CONSTRAINT "candidate_joinings_outcome_details_chk";
ALTER TABLE "candidate_joinings" ADD CONSTRAINT "candidate_joinings_outcome_details_chk"
  CHECK (("status" = 'JOINED' AND ("joining_date" IS NOT NULL) <> "date_unknown")
      OR ("status" = 'NOT_JOINED' AND "date_unknown" = false AND "non_joining_reason_id" IS NOT NULL
          AND length(trim(coalesce("remarks", ''))) > 0));

ALTER TABLE "candidate_requisitions"
  ADD COLUMN "legacy_recruiter_name" VARCHAR(150),
  ADD CONSTRAINT "candidate_requisitions_legacy_fields_chk"
    CHECK ("is_legacy" OR ("legacy_recruiter_name" IS NULL AND "final_decision" <> 'NOT_RECORDED'));

ALTER TABLE "interviews"
  ADD COLUMN "is_legacy" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "time_unknown" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "interviews_time_unknown_chk" CHECK (NOT "time_unknown" OR ("is_legacy" AND "scheduled_at" IS NOT NULL));
ALTER TABLE "interviews" DROP CONSTRAINT "interviews_interviewer_required_chk";
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_interviewer_required_chk"
  CHECK ("is_legacy" OR "interviewer_id" IS NOT NULL
      OR length(trim(coalesce("external_interviewer_name", ''))) > 0);

ALTER TABLE "follow_ups" ADD COLUMN "time_unknown" BOOLEAN NOT NULL DEFAULT false;
```

Tried on 2026-11-25 on a throwaway copy of the test database (removed afterwards): both parts applied, and 33 of 33 accept/refuse checks behaved as intended.

Change 10 (approved 2026-11-25):

```sql
CREATE TYPE "salary_period" AS ENUM ('MONTH', 'YEAR');
ALTER TABLE "candidates"
  ADD COLUMN "salary_period" "salary_period",
  ADD CONSTRAINT "candidates_salary_period_chk"
    CHECK (("current_salary" IS NULL AND "expected_salary" IS NULL) OR "salary_period" IS NOT NULL);
```

Tried on 2026-11-25 on a temporary copy of the development database (removed afterwards): applied, and 7 of 7 checks behaved as intended.

## 9. Reading Excel safely

The most used package (`xlsx`) is not kept up to date on npm, and `exceljs` has had no regular release since 2023. Proposal: `read-excel-file` for Excel and `csv-parse` for CSV, with exact versions. Before reading, the file's unpacked size and number of entries are limited, so a small file cannot unpack into an enormous one. Both packages are checked for known problems in step D2; if one fails, this comes back for a decision.

## 10. Build steps (each for approval; API before screens, decision B)

| Step | Contents                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------- |
| D1   | Migrations, seed and database tests                                                                  |
| D1A  | Lists: Admin and HR add, rename, hide and reorder Sources, Domains and Designations (API and screen) |
| D2   | API: upload, read, map, check rows                                                                   |
| D3   | API: preview, corrections, duplicates, confirm, import history                                       |
| D4   | API: verification                                                                                    |
| D5   | Screens: import wizard and import history                                                            |
| D6   | Screens: verification                                                                                |
| D7   | API: candidate search, detail, timeline, tiles, export                                               |
| D8   | Screens: Recruitment data, candidate page                                                            |
| D9   | Integration and final check of Module 2                                                              |

**Not in Module 2:** creating candidates by hand, screening, interviews, follow-ups, decisions and joining for new recruitment (the candidate levels after this), reports (later level), reminders by email (Level 11), virus scanning, SharePoint storage.

## 11. Questions for the owner

| #   | Question                                                 | Recommendation                                                                                                                   |
| --- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| L   | May the person who uploaded a file also verify its rows? | Yes, recorded. Otherwise two HR users are always needed                                                                          |
| M   | Words, salaries and dates in the file                    | **Answered 2026-11-25:** dropdown lists (Admin and HR may add or remove options); salaries `20000` per month; dates `25-11-2024` |
| N   | Who may export?                                          | HR, through the new permission; every export recorded; no salaries                                                               |
| O   | How long are old records and uploaded files kept?        | Keep them for now; decide with your privacy or legal contact before real data is imported                                        |
