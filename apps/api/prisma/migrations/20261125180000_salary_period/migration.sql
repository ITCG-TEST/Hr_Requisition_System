-- Module 2, change 10. Approved by the owner on 2026-11-25.
-- A salary says whether it is per month or per year (requisition budgets are per year).
CREATE TYPE "salary_period" AS ENUM ('MONTH', 'YEAR');
ALTER TABLE "candidates"
  ADD COLUMN "salary_period" "salary_period",
  ADD CONSTRAINT "candidates_salary_period_chk"
    CHECK (("current_salary" IS NULL AND "expected_salary" IS NULL) OR "salary_period" IS NOT NULL);
