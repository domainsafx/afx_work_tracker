-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "AvailabilityStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "AvailabilityType" AS ENUM ('AVAILABLE', 'ON_LEAVE', 'WFH', 'HALF_DAY', 'INACTIVE');

-- CreateEnum
CREATE TYPE "HolidayType" AS ENUM ('PUBLIC', 'OPTIONAL');

-- CreateEnum
CREATE TYPE "EquipmentCategory" AS ENUM ('CAMERA', 'LENS', 'AUDIO', 'LIGHTING', 'GRIP', 'DRONE', 'STORAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "ShootLogStatus" AS ENUM ('OUT', 'RETURNED');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('OK', 'DAMAGED', 'MISSING');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'NOTICED', 'IN_PROGRESS', 'COMPLETED', 'ISSUE', 'DELAYED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskStage" AS ENUM ('CHECKLIST', 'WIP', 'WAITING_FOR_APPROVAL', 'CHANGES_TO_BE_MADE', 'SENT_TO_CLIENT', 'FINALIZED', 'CLOSED');

-- CreateEnum
CREATE TYPE "DelayStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WorkLogStatus" AS ENUM ('WORKING', 'COMPLETED', 'DELAYED', 'ON_HOLD');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ConversationType" AS ENUM ('DIRECT', 'GROUP');

-- CreateEnum
CREATE TYPE "CallType" AS ENUM ('DIRECT', 'MEETING');

-- CreateEnum
CREATE TYPE "CallMediaType" AS ENUM ('AUDIO', 'VIDEO');

-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('RINGING', 'ACTIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "CallParticipantStatus" AS ENUM ('RINGING', 'JOINED', 'DECLINED', 'LEFT');

-- CreateEnum
CREATE TYPE "SignalType" AS ENUM ('OFFER', 'ANSWER', 'ICE_CANDIDATE');

-- CreateEnum
CREATE TYPE "MeetingType" AS ENUM ('IN_APP', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "MeetingStatus" AS ENUM ('SCHEDULED', 'ONGOING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('TASK_ASSIGNED', 'DEADLINE_APPROACHING', 'TASK_COMPLETED', 'TASK_ISSUE', 'DELAY_SUBMITTED', 'DELAY_REVIEWED', 'MEETING_SCHEDULED', 'MEETING_CANCELLED', 'TASK_UPDATE_REQUESTED', 'TASK_UPDATE_REVIEWED', 'LEAVE_REQUESTED', 'LEAVE_REVIEWED', 'LEAVE_WITHDRAWN', 'HOLIDAY_ADDED', 'AUTO_LEAVE_MARKED', 'WORKLOG_CORRECTION_SUBMITTED', 'WORKLOG_CORRECTION_APPROVED', 'WORKLOG_CORRECTION_REJECTED', 'GENERAL');

-- CreateEnum
CREATE TYPE "WorkLogSource" AS ENUM ('MANUAL', 'CORRECTION_REQUEST');

-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('PRESENT', 'LEAVE');

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('WORKLOG_SUBMISSION', 'AUTO_WORKLOG_MISSING', 'APPROVED_LEAVE_REQUEST', 'CORRECTION_APPROVAL');

-- CreateEnum
CREATE TYPE "AttendanceActorRole" AS ENUM ('SYSTEM', 'SUPER_ADMIN', 'ADMIN', 'EMPLOYEE');

-- CreateEnum
CREATE TYPE "AttendanceAuditAction" AS ENUM ('AUTO_MARKED_LEAVE', 'WORKLOG_PRESENT', 'LEAVE_APPROVED', 'CORRECTION_APPROVED', 'CORRECTION_REJECTED');

-- CreateEnum
CREATE TYPE "CorrectionRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeviceType" AS ENUM ('desktop', 'mobile', 'tablet', 'unknown');

-- CreateEnum
CREATE TYPE "LoginStatus" AS ENUM ('SUCCESS');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "employeeId" TEXT,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'EMPLOYEE',
    "department" TEXT,
    "designation" TEXT,
    "joiningDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "availabilityStatus" "AvailabilityStatus" NOT NULL DEFAULT 'ACTIVE',
    "availability" "AvailabilityType" NOT NULL DEFAULT 'AVAILABLE',
    "leaveFrom" TIMESTAMP(3),
    "leaveTo" TIMESTAMP(3),
    "leaveReason" TEXT,
    "phone" TEXT,
    "whatsappOptIn" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'global',
    "leaveApproverId" UUID,
    "leaveApproverName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT,
    "type" "HolidayType" NOT NULL DEFAULT 'PUBLIC',
    "createdById" UUID NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_locks" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "lockedBy" TEXT NOT NULL,
    "lockedAt" TIMESTAMP(3) NOT NULL,
    "lockedUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_locks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_otps" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "otpHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "resetTokenHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_otps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deckLink" TEXT,
    "deliverablesLink" TEXT,
    "contentLink" TEXT,
    "mouLink" TEXT,
    "createdById" UUID NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_events" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT,
    "createdById" UUID NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL DEFAULT 'OTHER',
    "code" TEXT,
    "notes" TEXT,
    "totalQuantity" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shoot_logs" (
    "id" UUID NOT NULL,
    "shootTitle" TEXT NOT NULL,
    "shootDate" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "takenById" UUID NOT NULL,
    "takenByName" TEXT NOT NULL,
    "takenByRole" "UserRole" NOT NULL,
    "status" "ShootLogStatus" NOT NULL DEFAULT 'OUT',
    "checkedOutAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "returnNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shoot_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shoot_log_items" (
    "id" UUID NOT NULL,
    "shootLogId" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "equipmentName" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL DEFAULT 'OTHER',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "takeNote" TEXT,
    "returnCondition" "ReturnCondition",
    "returnNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shoot_log_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "department" TEXT NOT NULL,
    "assignedToId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "deadline" TIMESTAMP(3) NOT NULL,
    "estimatedHours" DOUBLE PRECISION,
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "stage" "TaskStage" NOT NULL DEFAULT 'CHECKLIST',
    "completionPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "remarks" TEXT,
    "currentIssue" TEXT,
    "stageLink" TEXT,
    "stageLinks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "stageNote" TEXT,
    "timeSpentMinutes" INTEGER NOT NULL DEFAULT 0,
    "estimatedCompletionDate" TIMESTAMP(3),
    "lastUpdatedById" UUID,
    "lastUpdatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_timeline_entries" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "authorId" UUID,
    "authorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_timeline_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_delay_submissions" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "expectedCompletionDate" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "DelayStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "task_delay_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_pending_updates" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "status" "TaskStatus",
    "progressPercent" DOUBLE PRECISION,
    "workDone" TEXT,
    "comment" TEXT,
    "issueDescription" TEXT,
    "timeSpentMinutes" INTEGER,
    "estimatedCompletionDate" TIMESTAMP(3),
    "submittedById" UUID NOT NULL,
    "submittedByName" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewStatus" "DelayStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" UUID,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "task_pending_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_updates" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "updatedById" UUID NOT NULL,
    "status" TEXT,
    "progressPercent" DOUBLE PRECISION,
    "workDone" TEXT,
    "comment" TEXT,
    "issueDescription" TEXT,
    "timeSpentMinutes" INTEGER,
    "estimatedCompletionDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_requests" (
    "id" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "requestedByRole" "UserRole" NOT NULL,
    "transferToId" UUID NOT NULL,
    "transferToName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "TransferStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" UUID,
    "approvedByName" TEXT,
    "approvedDate" TIMESTAMP(3),
    "previousAssigneeId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transfer_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_logs" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "dateKey" VARCHAR(10),
    "summary" TEXT NOT NULL,
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" "WorkLogStatus" NOT NULL DEFAULT 'WORKING',
    "blockers" TEXT,
    "notes" TEXT,
    "expectedCompletionDate" TIMESTAMP(3),
    "source" "WorkLogSource" NOT NULL DEFAULT 'MANUAL',
    "correctionRequestId" UUID,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_log_tasks" (
    "workLogId" UUID NOT NULL,
    "taskId" UUID NOT NULL,

    CONSTRAINT "work_log_tasks_pkey" PRIMARY KEY ("workLogId","taskId")
);

-- CreateTable
CREATE TABLE "work_log_activities" (
    "id" UUID NOT NULL,
    "workLogId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "taskId" UUID,
    "status" "WorkLogStatus" NOT NULL DEFAULT 'COMPLETED',
    "durationMinutes" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "work_log_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "requestedByRole" "UserRole" NOT NULL,
    "department" TEXT,
    "leaveFrom" TIMESTAMP(3) NOT NULL,
    "leaveTo" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" UUID,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "withdrawnById" UUID,
    "withdrawnAt" TIMESTAMP(3),
    "withdrawalReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "type" "ConversationType" NOT NULL DEFAULT 'DIRECT',
    "isGlobal" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT,
    "createdById" UUID,
    "lastMessageText" TEXT NOT NULL DEFAULT '',
    "lastMessageAt" TIMESTAMP(3),
    "lastMessageById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_participants" (
    "conversationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversation_participants_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_read_receipts" (
    "messageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_read_receipts_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "calls" (
    "id" UUID NOT NULL,
    "type" "CallType" NOT NULL,
    "callType" "CallMediaType" NOT NULL DEFAULT 'VIDEO',
    "conversationId" UUID,
    "meetingId" UUID,
    "initiatorId" UUID NOT NULL,
    "status" "CallStatus" NOT NULL DEFAULT 'RINGING',
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_participants" (
    "callId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "CallParticipantStatus" NOT NULL DEFAULT 'RINGING',
    "joinedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "call_participants_pkey" PRIMARY KEY ("callId","userId")
);

-- CreateTable
CREATE TABLE "call_signals" (
    "id" UUID NOT NULL,
    "callId" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "type" "SignalType" NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meetings" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "organizerId" UUID NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 30,
    "meetingType" "MeetingType" NOT NULL DEFAULT 'IN_APP',
    "callType" "CallMediaType" NOT NULL DEFAULT 'VIDEO',
    "externalLink" TEXT,
    "status" "MeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "meetings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_participants" (
    "meetingId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "meeting_participants_pkey" PRIMARY KEY ("meetingId","userId")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL DEFAULT 'GENERAL',
    "relatedTaskId" UUID,
    "dedupeKey" TEXT,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_activities" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "userName" TEXT NOT NULL,
    "userEmail" TEXT NOT NULL,
    "userRole" "UserRole" NOT NULL,
    "employeeId" TEXT,
    "department" TEXT,
    "loginAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" TEXT NOT NULL DEFAULT 'Unknown',
    "userAgent" TEXT NOT NULL DEFAULT 'Unknown',
    "browser" TEXT NOT NULL DEFAULT 'Unknown',
    "os" TEXT NOT NULL DEFAULT 'Unknown',
    "device" "DeviceType" NOT NULL DEFAULT 'unknown',
    "status" "LoginStatus" NOT NULL DEFAULT 'SUCCESS',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "login_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendances" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "department" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "dateKey" VARCHAR(10) NOT NULL,
    "status" "AttendanceStatus" NOT NULL,
    "source" "AttendanceSource" NOT NULL,
    "workLogId" UUID,
    "leaveRequestId" UUID,
    "correctionRequestId" UUID,
    "approvedById" UUID,
    "approvedByName" TEXT,
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_audit_logs" (
    "id" UUID NOT NULL,
    "attendanceId" UUID,
    "employeeId" UUID NOT NULL,
    "employeeName" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "dateKey" VARCHAR(10) NOT NULL,
    "actorId" UUID,
    "actorName" TEXT NOT NULL,
    "actorRole" "AttendanceActorRole" NOT NULL,
    "action" "AttendanceAuditAction" NOT NULL,
    "source" TEXT NOT NULL,
    "previousStatus" TEXT NOT NULL,
    "newStatus" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "correctionRequestId" UUID,
    "workLogId" UUID,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_log_correction_requests" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "employeeName" TEXT NOT NULL,
    "employeeCode" TEXT,
    "employeeRole" "UserRole" NOT NULL,
    "department" TEXT,
    "date" TIMESTAMP(3) NOT NULL,
    "dateKey" VARCHAR(10) NOT NULL,
    "reason" TEXT NOT NULL,
    "workPerformed" TEXT NOT NULL,
    "taskReferenceText" TEXT,
    "attachmentKey" TEXT,
    "attachmentUrl" TEXT,
    "attachmentFilename" TEXT,
    "attachmentContentType" TEXT,
    "attachmentSize" INTEGER,
    "attendanceStatusAtRequest" TEXT NOT NULL DEFAULT 'LEAVE',
    "status" "CorrectionRequestStatus" NOT NULL DEFAULT 'PENDING',
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" UUID,
    "reviewedByName" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewRemarks" TEXT,
    "createdWorkLogId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_log_correction_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_log_correction_tasks" (
    "correctionRequestId" UUID NOT NULL,
    "taskId" UUID NOT NULL,

    CONSTRAINT "work_log_correction_tasks_pkey" PRIMARY KEY ("correctionRequestId","taskId")
);

-- CreateTable
CREATE TABLE "work_log_correction_activities" (
    "id" UUID NOT NULL,
    "correctionRequestId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "taskId" UUID,
    "status" "WorkLogStatus" NOT NULL DEFAULT 'COMPLETED',
    "durationMinutes" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "work_log_correction_activities_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_employeeId_key" ON "users"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_department_idx" ON "users"("department");

-- CreateIndex
CREATE INDEX "users_isActive_idx" ON "users"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "app_settings_key_key" ON "app_settings"("key");

-- CreateIndex
CREATE UNIQUE INDEX "departments_name_key" ON "departments"("name");

-- CreateIndex
CREATE INDEX "holidays_date_idx" ON "holidays"("date");

-- CreateIndex
CREATE UNIQUE INDEX "system_locks_key_key" ON "system_locks"("key");

-- CreateIndex
CREATE INDEX "system_locks_lockedUntil_idx" ON "system_locks"("lockedUntil");

-- CreateIndex
CREATE INDEX "password_reset_otps_email_idx" ON "password_reset_otps"("email");

-- CreateIndex
CREATE INDEX "password_reset_otps_expiresAt_idx" ON "password_reset_otps"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "clients_name_key" ON "clients"("name");

-- CreateIndex
CREATE INDEX "delivery_events_clientId_idx" ON "delivery_events"("clientId");

-- CreateIndex
CREATE INDEX "delivery_events_date_idx" ON "delivery_events"("date");

-- CreateIndex
CREATE INDEX "equipment_category_idx" ON "equipment"("category");

-- CreateIndex
CREATE INDEX "shoot_logs_takenById_idx" ON "shoot_logs"("takenById");

-- CreateIndex
CREATE INDEX "shoot_logs_status_idx" ON "shoot_logs"("status");

-- CreateIndex
CREATE INDEX "shoot_log_items_shootLogId_idx" ON "shoot_log_items"("shootLogId");

-- CreateIndex
CREATE INDEX "shoot_log_items_equipmentId_idx" ON "shoot_log_items"("equipmentId");

-- CreateIndex
CREATE INDEX "tasks_assignedToId_idx" ON "tasks"("assignedToId");

-- CreateIndex
CREATE INDEX "tasks_status_idx" ON "tasks"("status");

-- CreateIndex
CREATE INDEX "tasks_stage_idx" ON "tasks"("stage");

-- CreateIndex
CREATE INDEX "tasks_deadline_idx" ON "tasks"("deadline");

-- CreateIndex
CREATE INDEX "task_timeline_entries_taskId_timestamp_idx" ON "task_timeline_entries"("taskId", "timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "task_delay_submissions_taskId_key" ON "task_delay_submissions"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "task_pending_updates_taskId_key" ON "task_pending_updates"("taskId");

-- CreateIndex
CREATE INDEX "task_updates_taskId_idx" ON "task_updates"("taskId");

-- CreateIndex
CREATE INDEX "task_updates_createdAt_idx" ON "task_updates"("createdAt");

-- CreateIndex
CREATE INDEX "transfer_requests_taskId_idx" ON "transfer_requests"("taskId");

-- CreateIndex
CREATE INDEX "transfer_requests_status_idx" ON "transfer_requests"("status");

-- CreateIndex
CREATE UNIQUE INDEX "work_logs_correctionRequestId_key" ON "work_logs"("correctionRequestId");

-- CreateIndex
CREATE INDEX "work_logs_employeeId_idx" ON "work_logs"("employeeId");

-- CreateIndex
CREATE INDEX "work_logs_date_idx" ON "work_logs"("date");

-- CreateIndex
CREATE INDEX "work_logs_dateKey_idx" ON "work_logs"("dateKey");

-- CreateIndex
CREATE INDEX "work_logs_lastUpdatedAt_idx" ON "work_logs"("lastUpdatedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "work_logs_employeeId_date_key" ON "work_logs"("employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "work_logs_employeeId_dateKey_key" ON "work_logs"("employeeId", "dateKey");

-- CreateIndex
CREATE INDEX "work_log_tasks_workLogId_idx" ON "work_log_tasks"("workLogId");

-- CreateIndex
CREATE INDEX "work_log_tasks_taskId_idx" ON "work_log_tasks"("taskId");

-- CreateIndex
CREATE INDEX "work_log_activities_workLogId_idx" ON "work_log_activities"("workLogId");

-- CreateIndex
CREATE INDEX "work_log_activities_taskId_idx" ON "work_log_activities"("taskId");

-- CreateIndex
CREATE INDEX "leave_requests_requestedById_idx" ON "leave_requests"("requestedById");

-- CreateIndex
CREATE INDEX "leave_requests_status_idx" ON "leave_requests"("status");

-- CreateIndex
CREATE INDEX "leave_requests_leaveFrom_idx" ON "leave_requests"("leaveFrom");

-- CreateIndex
CREATE INDEX "leave_requests_leaveTo_idx" ON "leave_requests"("leaveTo");

-- CreateIndex
CREATE INDEX "leave_requests_requestedById_createdAt_idx" ON "leave_requests"("requestedById", "createdAt");

-- CreateIndex
CREATE INDEX "conversations_updatedAt_idx" ON "conversations"("updatedAt");

-- CreateIndex
CREATE INDEX "conversation_participants_conversationId_idx" ON "conversation_participants"("conversationId");

-- CreateIndex
CREATE INDEX "conversation_participants_userId_idx" ON "conversation_participants"("userId");

-- CreateIndex
CREATE INDEX "messages_conversationId_createdAt_idx" ON "messages"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "message_read_receipts_messageId_idx" ON "message_read_receipts"("messageId");

-- CreateIndex
CREATE INDEX "message_read_receipts_userId_idx" ON "message_read_receipts"("userId");

-- CreateIndex
CREATE INDEX "calls_status_idx" ON "calls"("status");

-- CreateIndex
CREATE INDEX "calls_meetingId_idx" ON "calls"("meetingId");

-- CreateIndex
CREATE INDEX "call_participants_callId_idx" ON "call_participants"("callId");

-- CreateIndex
CREATE INDEX "call_participants_userId_idx" ON "call_participants"("userId");

-- CreateIndex
CREATE INDEX "call_participants_userId_status_idx" ON "call_participants"("userId", "status");

-- CreateIndex
CREATE INDEX "call_signals_callId_toId_createdAt_idx" ON "call_signals"("callId", "toId", "createdAt");

-- CreateIndex
CREATE INDEX "call_signals_createdAt_idx" ON "call_signals"("createdAt");

-- CreateIndex
CREATE INDEX "meetings_organizerId_scheduledAt_idx" ON "meetings"("organizerId", "scheduledAt");

-- CreateIndex
CREATE INDEX "meetings_status_idx" ON "meetings"("status");

-- CreateIndex
CREATE INDEX "meeting_participants_meetingId_idx" ON "meeting_participants"("meetingId");

-- CreateIndex
CREATE INDEX "meeting_participants_userId_idx" ON "meeting_participants"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_recipientId_idx" ON "notifications"("recipientId");

-- CreateIndex
CREATE INDEX "notifications_recipientId_isRead_idx" ON "notifications"("recipientId", "isRead");

-- CreateIndex
CREATE INDEX "login_activities_userId_loginAt_idx" ON "login_activities"("userId", "loginAt" DESC);

-- CreateIndex
CREATE INDEX "login_activities_department_loginAt_idx" ON "login_activities"("department", "loginAt" DESC);

-- CreateIndex
CREATE INDEX "login_activities_userRole_loginAt_idx" ON "login_activities"("userRole", "loginAt" DESC);

-- CreateIndex
CREATE INDEX "login_activities_loginAt_idx" ON "login_activities"("loginAt" DESC);

-- CreateIndex
CREATE INDEX "attendances_employeeId_idx" ON "attendances"("employeeId");

-- CreateIndex
CREATE INDEX "attendances_department_idx" ON "attendances"("department");

-- CreateIndex
CREATE INDEX "attendances_date_idx" ON "attendances"("date");

-- CreateIndex
CREATE INDEX "attendances_dateKey_idx" ON "attendances"("dateKey");

-- CreateIndex
CREATE INDEX "attendances_status_idx" ON "attendances"("status");

-- CreateIndex
CREATE INDEX "attendances_source_idx" ON "attendances"("source");

-- CreateIndex
CREATE INDEX "attendances_dateKey_status_idx" ON "attendances"("dateKey", "status");

-- CreateIndex
CREATE INDEX "attendances_department_dateKey_idx" ON "attendances"("department", "dateKey");

-- CreateIndex
CREATE UNIQUE INDEX "attendances_employeeId_dateKey_key" ON "attendances"("employeeId", "dateKey");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_attendanceId_idx" ON "attendance_audit_logs"("attendanceId");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_employeeId_idx" ON "attendance_audit_logs"("employeeId");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_dateKey_idx" ON "attendance_audit_logs"("dateKey");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_action_idx" ON "attendance_audit_logs"("action");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_employeeId_dateKey_occurredAt_idx" ON "attendance_audit_logs"("employeeId", "dateKey", "occurredAt");

-- CreateIndex
CREATE INDEX "attendance_audit_logs_dateKey_action_idx" ON "attendance_audit_logs"("dateKey", "action");

-- CreateIndex
CREATE UNIQUE INDEX "work_log_correction_requests_createdWorkLogId_key" ON "work_log_correction_requests"("createdWorkLogId");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_employeeId_idx" ON "work_log_correction_requests"("employeeId");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_department_idx" ON "work_log_correction_requests"("department");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_date_idx" ON "work_log_correction_requests"("date");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_dateKey_idx" ON "work_log_correction_requests"("dateKey");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_status_idx" ON "work_log_correction_requests"("status");

-- CreateIndex
CREATE INDEX "work_log_correction_requests_status_submittedAt_idx" ON "work_log_correction_requests"("status", "submittedAt" DESC);

-- CreateIndex
CREATE INDEX "work_log_correction_requests_employeeId_submittedAt_idx" ON "work_log_correction_requests"("employeeId", "submittedAt" DESC);

-- CreateIndex
CREATE INDEX "work_log_correction_requests_employeeId_dateKey_idx" ON "work_log_correction_requests"("employeeId", "dateKey");

-- CreateIndex
CREATE INDEX "work_log_correction_tasks_correctionRequestId_idx" ON "work_log_correction_tasks"("correctionRequestId");

-- CreateIndex
CREATE INDEX "work_log_correction_tasks_taskId_idx" ON "work_log_correction_tasks"("taskId");

-- CreateIndex
CREATE INDEX "work_log_correction_activities_correctionRequestId_idx" ON "work_log_correction_activities"("correctionRequestId");

-- CreateIndex
CREATE INDEX "work_log_correction_activities_taskId_idx" ON "work_log_correction_activities"("taskId");

-- AddForeignKey
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_leaveApproverId_fkey" FOREIGN KEY ("leaveApproverId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shoot_logs" ADD CONSTRAINT "shoot_logs_takenById_fkey" FOREIGN KEY ("takenById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shoot_log_items" ADD CONSTRAINT "shoot_log_items_shootLogId_fkey" FOREIGN KEY ("shootLogId") REFERENCES "shoot_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shoot_log_items" ADD CONSTRAINT "shoot_log_items_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_lastUpdatedById_fkey" FOREIGN KEY ("lastUpdatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_timeline_entries" ADD CONSTRAINT "task_timeline_entries_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_timeline_entries" ADD CONSTRAINT "task_timeline_entries_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_delay_submissions" ADD CONSTRAINT "task_delay_submissions_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_delay_submissions" ADD CONSTRAINT "task_delay_submissions_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_pending_updates" ADD CONSTRAINT "task_pending_updates_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_pending_updates" ADD CONSTRAINT "task_pending_updates_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_pending_updates" ADD CONSTRAINT "task_pending_updates_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_updates" ADD CONSTRAINT "task_updates_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_updates" ADD CONSTRAINT "task_updates_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_requests" ADD CONSTRAINT "transfer_requests_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_requests" ADD CONSTRAINT "transfer_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_requests" ADD CONSTRAINT "transfer_requests_transferToId_fkey" FOREIGN KEY ("transferToId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_requests" ADD CONSTRAINT "transfer_requests_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_requests" ADD CONSTRAINT "transfer_requests_previousAssigneeId_fkey" FOREIGN KEY ("previousAssigneeId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_logs" ADD CONSTRAINT "work_logs_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "work_log_correction_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_tasks" ADD CONSTRAINT "work_log_tasks_workLogId_fkey" FOREIGN KEY ("workLogId") REFERENCES "work_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_tasks" ADD CONSTRAINT "work_log_tasks_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_activities" ADD CONSTRAINT "work_log_activities_workLogId_fkey" FOREIGN KEY ("workLogId") REFERENCES "work_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_activities" ADD CONSTRAINT "work_log_activities_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_withdrawnById_fkey" FOREIGN KEY ("withdrawnById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_read_receipts" ADD CONSTRAINT "message_read_receipts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "meetings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_initiatorId_fkey" FOREIGN KEY ("initiatorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_participants" ADD CONSTRAINT "call_participants_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_participants" ADD CONSTRAINT "call_participants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_signals" ADD CONSTRAINT "call_signals_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_signals" ADD CONSTRAINT "call_signals_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_signals" ADD CONSTRAINT "call_signals_toId_fkey" FOREIGN KEY ("toId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_participants" ADD CONSTRAINT "meeting_participants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_relatedTaskId_fkey" FOREIGN KEY ("relatedTaskId") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "login_activities" ADD CONSTRAINT "login_activities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_workLogId_fkey" FOREIGN KEY ("workLogId") REFERENCES "work_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "work_log_correction_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_audit_logs" ADD CONSTRAINT "attendance_audit_logs_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "attendances"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_audit_logs" ADD CONSTRAINT "attendance_audit_logs_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_audit_logs" ADD CONSTRAINT "attendance_audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_audit_logs" ADD CONSTRAINT "attendance_audit_logs_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "work_log_correction_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_audit_logs" ADD CONSTRAINT "attendance_audit_logs_workLogId_fkey" FOREIGN KEY ("workLogId") REFERENCES "work_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_requests" ADD CONSTRAINT "work_log_correction_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_requests" ADD CONSTRAINT "work_log_correction_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_requests" ADD CONSTRAINT "work_log_correction_requests_createdWorkLogId_fkey" FOREIGN KEY ("createdWorkLogId") REFERENCES "work_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_tasks" ADD CONSTRAINT "work_log_correction_tasks_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "work_log_correction_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_tasks" ADD CONSTRAINT "work_log_correction_tasks_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_activities" ADD CONSTRAINT "work_log_correction_activities_correctionRequestId_fkey" FOREIGN KEY ("correctionRequestId") REFERENCES "work_log_correction_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_log_correction_activities" ADD CONSTRAINT "work_log_correction_activities_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- Custom PostgreSQL 15 Partial Unique Indexes & Integrity Constraints
-- (Not expressible natively in Prisma schema syntax)
-- ============================================================================

-- Single company-wide global group conversation invariant
CREATE UNIQUE INDEX "conversations_isGlobal_true_key"
  ON "conversations"("isGlobal")
  WHERE "isGlobal" = true;

-- Prevent duplicate PENDING worklog correction requests per employee and IST date
CREATE UNIQUE INDEX "work_log_correction_requests_pending_uniq"
  ON "work_log_correction_requests"("employeeId", "dateKey")
  WHERE "status" = 'PENDING';

-- Ensure at most one non-ended WebRTC call room exists per meeting
CREATE UNIQUE INDEX "calls_active_meeting_uniq"
  ON "calls"("meetingId")
  WHERE "status" <> 'ENDED' AND "meetingId" IS NOT NULL;

-- Quantity & percentage domain checks
ALTER TABLE "equipment"
  ADD CONSTRAINT "equipment_totalQuantity_check" CHECK ("totalQuantity" >= 1);

ALTER TABLE "shoot_log_items"
  ADD CONSTRAINT "shoot_log_items_quantity_check" CHECK ("quantity" >= 1);

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_completionPercent_check" CHECK ("completionPercent" >= 0 AND "completionPercent" <= 100);

ALTER TABLE "work_logs"
  ADD CONSTRAINT "work_logs_progress_check" CHECK ("progress" >= 0 AND "progress" <= 100);
