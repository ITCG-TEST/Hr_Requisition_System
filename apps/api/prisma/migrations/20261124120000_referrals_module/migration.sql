-- Module 3 (Employee Referral), step R1. Approved by the owner on 2026-11-24.
-- See docs/modules/MODULE_3_REFERRALS.md §8.

-- 1. Several preferred locations per referral ------------------------------------------
CREATE TABLE "referral_preferred_locations" (
    "referral_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,

    CONSTRAINT "referral_preferred_locations_pkey" PRIMARY KEY ("referral_id", "location_id")
);
CREATE INDEX "referral_preferred_locations_location_id_idx" ON "referral_preferred_locations"("location_id");
ALTER TABLE "referral_preferred_locations"
  ADD CONSTRAINT "referral_preferred_locations_referral_id_fkey"
    FOREIGN KEY ("referral_id") REFERENCES "referrals"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "referral_preferred_locations_location_id_fkey"
    FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Replaces the single preferred location. Stops if any value would be lost ----------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "referrals" WHERE "preferred_location_id" IS NOT NULL) THEN
    RAISE EXCEPTION 'referrals.preferred_location_id is in use; move the values first';
  END IF;
END $$;
ALTER TABLE "referrals" DROP COLUMN "preferred_location_id";

-- 3. HR links a GENERAL referral to a requisition later, without rewriting what was submitted
-- 4. Optimistic locking (two HR users at once)
-- 5. The exact consent wording the employee agreed to
ALTER TABLE "referrals"
  ADD COLUMN "linked_requisition_id" UUID,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "consent_text" TEXT NOT NULL,
  ADD CONSTRAINT "referrals_linked_requisition_id_fkey"
    FOREIGN KEY ("linked_requisition_id") REFERENCES "requisitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "referrals_version_positive_chk" CHECK ("version" >= 1),
  ADD CONSTRAINT "referrals_linked_requisition_general_chk"
    CHECK ("linked_requisition_id" IS NULL OR "category" = 'GENERAL'),
  ADD CONSTRAINT "referrals_consent_text_not_blank_chk" CHECK (length(trim("consent_text")) > 0);
CREATE INDEX "referrals_linked_requisition_id_idx" ON "referrals"("linked_requisition_id");

-- 6. Question G: the requester may cancel until the manager decides.
--    Everything else in BR-004 stays: no other status before HR approval.
ALTER TABLE "requisitions" DROP CONSTRAINT "requisitions_recruitment_after_approvals_chk";
ALTER TABLE "requisitions"
  ADD CONSTRAINT "requisitions_recruitment_after_approvals_chk" CHECK (
    "recruitment_status" = 'NOT_STARTED'
    OR "hr_status" = 'APPROVED'
    OR ("recruitment_status" = 'CANCELLED'
        AND "hr_status" = 'NOT_STARTED'
        AND "manager_status" IN ('PENDING', 'CHANGES_REQUESTED')
        AND "positions_cancelled" = "vacancy_count")
  );
