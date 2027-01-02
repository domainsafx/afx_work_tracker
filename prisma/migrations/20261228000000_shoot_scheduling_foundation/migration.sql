-- Phase 1: Shoot Scheduling, Admin-Managed DOP Categories & Task Linkage Foundation
-- Additive, non-destructive PostgreSQL 15+ migration with Asia/Kolkata backfill.

-- 1. Admin-managed DOP Categories
CREATE TABLE "dop_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dop_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dop_categories_code_key" ON "dop_categories"("code");
CREATE INDEX "dop_categories_isActive_idx" ON "dop_categories"("isActive");

-- 2. User <-> DOP Category relational join
CREATE TABLE "user_dop_categories" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dopCategoryId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_dop_categories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_dop_categories_userId_dopCategoryId_key" ON "user_dop_categories"("userId", "dopCategoryId");
CREATE INDEX "user_dop_categories_userId_idx" ON "user_dop_categories"("userId");
CREATE INDEX "user_dop_categories_dopCategoryId_idx" ON "user_dop_categories"("dopCategoryId");

ALTER TABLE "user_dop_categories"
    ADD CONSTRAINT "user_dop_categories_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_dop_categories"
    ADD CONSTRAINT "user_dop_categories_dopCategoryId_fkey"
    FOREIGN KEY ("dopCategoryId") REFERENCES "dop_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. ShootLog half-open booking window [startAt, endAt) & cancellation fields
ALTER TABLE "shoot_logs"
    ADD COLUMN "startAt" TIMESTAMP(3),
    ADD COLUMN "endAt" TIMESTAMP(3),
    ADD COLUMN "shootDateKey" TEXT,
    ADD COLUMN "cancelledAt" TIMESTAMP(3),
    ADD COLUMN "cancelReason" TEXT;

-- Backfill existing ShootLog rows into half-open Asia/Kolkata day bounds stored in UTC
UPDATE "shoot_logs"
SET
    "shootDateKey" = to_char(("shootDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'),
    "startAt" = ((date_trunc('day', ("shootDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')) AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC',
    "endAt" = (((date_trunc('day', ("shootDate" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')) + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'UTC'
WHERE "startAt" IS NULL OR "endAt" IS NULL OR "shootDateKey" IS NULL;

ALTER TABLE "shoot_logs"
    ALTER COLUMN "startAt" SET NOT NULL,
    ALTER COLUMN "endAt" SET NOT NULL,
    ALTER COLUMN "shootDateKey" SET NOT NULL;

ALTER TABLE "shoot_logs"
    ADD CONSTRAINT "shoot_logs_interval_check" CHECK ("endAt" > "startAt");

CREATE INDEX "shoot_logs_startAt_endAt_idx" ON "shoot_logs"("startAt", "endAt");
CREATE INDEX "shoot_logs_shootDateKey_idx" ON "shoot_logs"("shootDateKey");
CREATE INDEX "shoot_logs_cancelledAt_idx" ON "shoot_logs"("cancelledAt");

-- 4. ShootLogItem partial-return quantity tracking
ALTER TABLE "shoot_log_items"
    ADD COLUMN "returnedQuantity" INTEGER;

ALTER TABLE "shoot_log_items"
    ADD CONSTRAINT "shoot_log_items_returnedQuantity_check"
    CHECK ("returnedQuantity" IS NULL OR ("returnedQuantity" >= 0 AND "returnedQuantity" <= "quantity"));

-- 5. ShootAssignment per-member DOP allocation
CREATE TABLE "shoot_assignments" (
    "id" UUID NOT NULL,
    "shootLogId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dopCategoryId" UUID NOT NULL,
    "roleNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shoot_assignments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shoot_assignments_shootLogId_userId_key" ON "shoot_assignments"("shootLogId", "userId");
CREATE INDEX "shoot_assignments_userId_idx" ON "shoot_assignments"("userId");
CREATE INDEX "shoot_assignments_dopCategoryId_idx" ON "shoot_assignments"("dopCategoryId");

ALTER TABLE "shoot_assignments"
    ADD CONSTRAINT "shoot_assignments_shootLogId_fkey"
    FOREIGN KEY ("shootLogId") REFERENCES "shoot_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "shoot_assignments"
    ADD CONSTRAINT "shoot_assignments_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "shoot_assignments"
    ADD CONSTRAINT "shoot_assignments_dopCategoryId_fkey"
    FOREIGN KEY ("dopCategoryId") REFERENCES "dop_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 6. Task nullable shoot & assignment linkage (preserving historical tasks on assignment removal)
ALTER TABLE "tasks"
    ADD COLUMN "shootLogId" UUID,
    ADD COLUMN "shootAssignmentId" UUID;

CREATE UNIQUE INDEX "tasks_shootAssignmentId_key" ON "tasks"("shootAssignmentId");
CREATE INDEX "tasks_shootLogId_idx" ON "tasks"("shootLogId");

ALTER TABLE "tasks"
    ADD CONSTRAINT "tasks_shootLogId_fkey"
    FOREIGN KEY ("shootLogId") REFERENCES "shoot_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "tasks"
    ADD CONSTRAINT "tasks_shootAssignmentId_fkey"
    FOREIGN KEY ("shootAssignmentId") REFERENCES "shoot_assignments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
