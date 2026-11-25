-- Module 2 (Recruitment Data Management), step D1. Approved by the owner on 2026-11-25.
-- See docs/modules/MODULE_2_RECRUITMENT_DATA.md section 8.

-- Stops if any import exists: rows from before these rules would have to be looked at first.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "import_batches") OR EXISTS (SELECT 1 FROM "import_records")
     OR EXISTS (SELECT 1 FROM "import_verification_history") THEN
    RAISE EXCEPTION 'import tables are not empty; review the rows before this migration';
  END IF;
END $$;

-- 2. Import rows: HR's choice, matching, two users at once, decision J -----------------
ALTER TABLE "import_records" RENAME COLUMN "possible_duplicate_candidate_id" TO "link_candidate_id";
ALTER TABLE "import_records"
  ADD COLUMN "row_action" "import_row_action" NOT NULL DEFAULT 'CREATE',
  ADD COLUMN "email_normalized" VARCHAR(254),
  ADD COLUMN "phone_normalized" VARCHAR(20),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "import_records_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "import_records_link_chk" CHECK (("row_action" = 'LINK') = ("link_candidate_id" IS NOT NULL)),
  ADD CONSTRAINT "import_records_skip_chk" CHECK ("row_action" <> 'SKIP' OR "verification_status" = 'PENDING'),
  ADD CONSTRAINT "import_records_decided_chk"
    CHECK (("verification_status" = 'PENDING' AND "verified_by" IS NULL AND "verified_at" IS NULL)
        OR ("verification_status" <> 'PENDING' AND "verified_by" IS NOT NULL AND "verified_at" IS NOT NULL)),
  ADD CONSTRAINT "import_records_result_chk"
    CHECK (("verification_status" IN ('APPROVED', 'DUPLICATE_LINKED')) = ("resulting_candidate_id" IS NOT NULL)),
  ADD CONSTRAINT "import_records_rejected_remarks_chk"
    CHECK ("verification_status" <> 'REJECTED' OR length(trim(coalesce("verification_remarks", ''))) > 0);
CREATE INDEX "import_records_email_normalized_idx" ON "import_records"("email_normalized");
CREATE INDEX "import_records_phone_normalized_idx" ON "import_records"("phone_normalized");

-- 3. Verification history: previous and new status --------------------------------------
ALTER TABLE "import_verification_history"
  ADD COLUMN "previous_status" "verification_status" NOT NULL,
  ADD COLUMN "new_status" "verification_status" NOT NULL;

-- 4. Import files ------------------------------------------------------------------------
ALTER TABLE "import_batches"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "import_batches_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "import_batches_confirmed_chk"
    CHECK (("status" = 'IMPORTED') = ("confirmed_by" IS NOT NULL AND "confirmed_at" IS NOT NULL));

-- 5. Candidates: an unknown received date is never invented (imports only) ---------------
ALTER TABLE "candidates"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "candidates_version_positive_chk" CHECK ("version" >= 1),
  ALTER COLUMN "received_date" DROP NOT NULL,
  ADD CONSTRAINT "candidates_received_date_chk" CHECK ("origin" = 'IMPORT' OR "received_date" IS NOT NULL);

-- 6. An old "joined" may have no date ----------------------------------------------------
ALTER TABLE "candidate_joinings" ADD COLUMN "date_unknown" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "candidate_joinings" DROP CONSTRAINT "candidate_joinings_outcome_details_chk";
ALTER TABLE "candidate_joinings" ADD CONSTRAINT "candidate_joinings_outcome_details_chk"
  CHECK (("status" = 'JOINED' AND ("joining_date" IS NOT NULL) <> "date_unknown")
      OR ("status" = 'NOT_JOINED' AND "date_unknown" = false AND "non_joining_reason_id" IS NOT NULL
          AND length(trim(coalesce("remarks", ''))) > 0));

-- 7. Old applications --------------------------------------------------------------------
ALTER TABLE "candidate_requisitions"
  ADD COLUMN "legacy_recruiter_name" VARCHAR(150),
  ADD CONSTRAINT "candidate_requisitions_legacy_fields_chk"
    CHECK ("is_legacy" OR ("legacy_recruiter_name" IS NULL AND "final_decision" <> 'NOT_RECORDED'));

-- 8. Old interviews ----------------------------------------------------------------------
ALTER TABLE "interviews"
  ADD COLUMN "is_legacy" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "time_unknown" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "interviews_time_unknown_chk" CHECK (NOT "time_unknown" OR ("is_legacy" AND "scheduled_at" IS NOT NULL));
ALTER TABLE "interviews" DROP CONSTRAINT "interviews_interviewer_required_chk";
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_interviewer_required_chk"
  CHECK ("is_legacy" OR "interviewer_id" IS NOT NULL
      OR length(trim(coalesce("external_interviewer_name", ''))) > 0);

-- 9. Old follow-ups ----------------------------------------------------------------------
ALTER TABLE "follow_ups" ADD COLUMN "time_unknown" BOOLEAN NOT NULL DEFAULT false;

-- A candidate that an import row points to cannot be deleted (rules above need it).
ALTER TABLE "import_records"
  DROP CONSTRAINT "import_records_possible_duplicate_candidate_id_fkey",
  DROP CONSTRAINT "import_records_resulting_candidate_id_fkey",
  ADD CONSTRAINT "import_records_link_candidate_id_fkey"
    FOREIGN KEY ("link_candidate_id") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "import_records_resulting_candidate_id_fkey"
    FOREIGN KEY ("resulting_candidate_id") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
