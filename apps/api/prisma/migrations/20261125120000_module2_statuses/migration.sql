-- Module 2 (Recruitment Data Management), step D1. Approved by the owner on 2026-11-25.
-- See docs/modules/MODULE_2_RECRUITMENT_DATA.md section 8.
-- New values first: PostgreSQL cannot use them in the migration that adds them.
ALTER TYPE "verification_status" ADD VALUE 'DUPLICATE_LINKED';
ALTER TYPE "verification_decision" ADD VALUE 'DUPLICATE_LINKED';
CREATE TYPE "import_row_action" AS ENUM ('CREATE', 'LINK', 'SKIP');
ALTER TYPE "final_decision" ADD VALUE 'NOT_RECORDED';
