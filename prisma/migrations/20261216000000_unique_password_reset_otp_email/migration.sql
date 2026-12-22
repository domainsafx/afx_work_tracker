-- Enforce one active password-reset OTP record per normalized email.
-- Pre-deployment read-only duplicate check on target DB before `npx prisma migrate deploy`:
--   SELECT LOWER(TRIM("email")) AS normalized_email, COUNT(*) FROM "password_reset_otps" GROUP BY 1 HAVING COUNT(*) > 1;
--   SELECT "id" FROM "password_reset_otps" WHERE "email" <> LOWER(TRIM("email"));

-- Stop before dropping the old index if legacy casing/spacing or duplicates
-- would make the case-normalized uniqueness invariant unsafe.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "password_reset_otps"
    GROUP BY LOWER(BTRIM("email"))
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Resolve duplicate normalized password-reset OTP emails before this migration';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "password_reset_otps"
    WHERE "email" <> LOWER(BTRIM("email"))
  ) THEN
    RAISE EXCEPTION 'Normalize legacy password-reset OTP emails before this migration';
  END IF;
END $$;

-- DropIndex
DROP INDEX IF EXISTS "password_reset_otps_email_idx";

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_otps_email_key" ON "password_reset_otps"("email");
