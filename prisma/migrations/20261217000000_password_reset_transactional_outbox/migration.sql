-- Existing OTP rows represent codes previously delivered synchronously.
-- Keep them usable during the cutover; newly issued codes are explicitly PENDING.
CREATE TYPE "PasswordResetDeliveryState" AS ENUM ('PENDING', 'DELIVERED');
CREATE TYPE "PasswordResetOutboxKind" AS ENUM ('REQUEST', 'OTP_DELIVERY');
CREATE TYPE "PasswordResetOutboxStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'CANCELLED', 'DEAD');

ALTER TABLE "password_reset_otps"
  ADD COLUMN "deliveryState" "PasswordResetDeliveryState" NOT NULL DEFAULT 'DELIVERED',
  ADD COLUMN "issuanceId" UUID;

-- The DELIVERED default above backfills pre-existing OTPs. New rows default to PENDING.
ALTER TABLE "password_reset_otps"
  ALTER COLUMN "deliveryState" SET DEFAULT 'PENDING';

CREATE UNIQUE INDEX "password_reset_otps_issuanceId_key"
  ON "password_reset_otps"("issuanceId");

CREATE TABLE "password_reset_request_cursors" (
  "email" TEXT NOT NULL,
  "lastSequence" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "password_reset_request_cursors_pkey" PRIMARY KEY ("email")
);

CREATE TABLE "password_reset_email_outbox" (
  "id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "kind" "PasswordResetOutboxKind" NOT NULL,
  "status" "PasswordResetOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "requestSequence" BIGINT NOT NULL,
  "issuanceId" UUID,
  "encryptedOtp" TEXT,
  "encryptionIv" TEXT,
  "encryptionAuthTag" TEXT,
  "encryptionKeyVersion" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "leaseToken" UUID,
  "leaseUntil" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "password_reset_email_outbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "password_reset_email_outbox_issuanceId_key"
  ON "password_reset_email_outbox"("issuanceId");
CREATE UNIQUE INDEX "password_reset_email_outbox_email_requestSequence_key"
  ON "password_reset_email_outbox"("email", "requestSequence");
CREATE INDEX "password_reset_email_outbox_status_availableAt_createdAt_idx"
  ON "password_reset_email_outbox"("status", "availableAt", "createdAt");
CREATE INDEX "password_reset_email_outbox_status_leaseUntil_idx"
  ON "password_reset_email_outbox"("status", "leaseUntil");
CREATE INDEX "password_reset_email_outbox_status_expiresAt_idx"
  ON "password_reset_email_outbox"("status", "expiresAt");
CREATE TABLE "worker_heartbeats" (
  "workerName" TEXT NOT NULL,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("workerName")
);

-- The earlier unique-email migration remains in place and runs before this one.
-- Its preflight must report no duplicate normalized email rows before deployment.
