import { prisma } from "@/lib/prisma";
import {
  assertDistributedLockOwnedInTransaction,
  DistributedLockLostError,
  renewDistributedLockInTransaction,
  throwIfDistributedLockAborted,
  withDistributedLock,
  type DistributedLockContext,
} from "@/lib/distributedLock";
import type { Prisma } from "@/generated/prisma/client";
import {
  attendanceService,
  type AutoLeaveResult,
} from "@/services/attendanceService";
import { getISTTodayDateKey, parseDateKeyToCanonicalDate } from "@/lib/timezone";

interface ReconciliationResult {
  leaveActivated: number;
  leaveExpired: number;
  tasksDelayed: number;
  attendance: AutoLeaveResult;
  cleanedOtps: number;
  cleanedSignals: number;
  durationMs: number;
  timestamp: string;
}

let lastReconciledAt: Date | null = null;
const RECONCILIATION_LOCK_TTL_MS = 60_000;

function assertActive(context?: DistributedLockContext): void {
  if (context) throwIfDistributedLockAborted(context);
}

async function inReconciliationTransaction<T>(
  context: DistributedLockContext | undefined,
  operation: (
    tx: Prisma.TransactionClient,
    context?: DistributedLockContext
  ) => Promise<T>
): Promise<T> {
  assertActive(context);
  return prisma.$transaction(async (tx) => {
    if (context) await assertDistributedLockOwnedInTransaction(tx, context);
    assertActive(context);
    const result = await operation(tx, context);
    assertActive(context);
    if (context) {
      await renewDistributedLockInTransaction(
        tx,
        context,
        RECONCILIATION_LOCK_TTL_MS
      );
    }
    return result;
  });
}

export const reconciliationService = {
  /**
   * Idempotent reconciliation of approved employee leave windows (IST calendar day).
   */
  async reconcileLeaveWindows(
    context?: DistributedLockContext
  ): Promise<{ activated: number; expired: number }> {
    const today = parseDateKeyToCanonicalDate(getISTTodayDateKey());

    return inReconciliationTransaction(context, async (tx) => {
      const activatedResult = await tx.user.updateMany({
        where: {
          availabilityStatus: { not: "ON_LEAVE" },
          leaveFrom: { lte: today },
          leaveTo: { gte: today },
        },
        data: {
          availabilityStatus: "ON_LEAVE",
          availability: "ON_LEAVE",
        },
      });
      assertActive(context);
      const expiredResult = await tx.user.updateMany({
        where: {
          availabilityStatus: "ON_LEAVE",
          leaveTo: { lt: today },
        },
        data: {
          availabilityStatus: "ACTIVE",
          availability: "AVAILABLE",
          leaveFrom: null,
          leaveTo: null,
          leaveReason: "",
        },
      });
      assertActive(context);

      return {
        activated: activatedResult.count || 0,
        expired: expiredResult.count || 0,
      };
    });
  },

  /**
   * Idempotent reconciliation of overdue tasks (IST calendar day).
   * Creates timeline entries only for tasks successfully transitioned
   * to DELAYED.
   */
  async reconcileOverdueTasks(
    context?: DistributedLockContext
  ): Promise<number> {
    const todayIST = parseDateKeyToCanonicalDate(getISTTodayDateKey());

    return inReconciliationTransaction(context, async (tx) => {
      const overdueTasks = await tx.task.updateManyAndReturn({
        where: {
          deadline: { lt: todayIST },
          status: {
            notIn: ["COMPLETED", "DELAYED", "CANCELLED"],
          },
        },
        data: {
          status: "DELAYED",
        },
        select: {
          id: true,
        },
      });
      assertActive(context);

      if (overdueTasks.length === 0) {
        return 0;
      }

      const now = new Date();

      await tx.taskTimelineEntry.createMany({
        data: overdueTasks.map((task) => ({
          taskId: task.id,
          timestamp: now,
          authorId: null,
          authorName: "System",
          action:
            "Task automatically marked as delayed because the deadline has passed.",
        })),
      });
      assertActive(context);

      return overdueTasks.length;
    });
  },


  /**
   * Removes expired OTPs and stale WebRTC signaling messages (>1 hour old),
   * replacing MongoDB TTL indexes cleanly in PostgreSQL 15.
   */
  async cleanupExpiredEphemeralRecords(
    now: Date = new Date(),
    context?: DistributedLockContext
  ): Promise<{ cleanedOtps: number; cleanedSignals: number }> {
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    return inReconciliationTransaction(context, async (tx) => {
      const otpRes = await tx.passwordResetOTP.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      assertActive(context);
      const signalRes = await tx.callSignal.deleteMany({
        where: { createdAt: { lt: oneHourAgo } },
      });
      assertActive(context);

      return {
        cleanedOtps: otpRes.count || 0,
        cleanedSignals: signalRes.count || 0,
      };
    });
  },

  /**
   * Idempotent automatic leave marking for closed IST working days.
   */
  async reconcileAutomaticAttendance(
    options: {
      targetDateKey?: string;
      now?: Date;
    } = {},
    context?: DistributedLockContext
  ): Promise<AutoLeaveResult> {
    assertActive(context);
    const result = await attendanceService.markAutomaticLeaveForDate({
      ...options,
      lockContext: context,
    });
    assertActive(context);
    return result;
  },

  /**
   * Runs complete system reconciliation with distributed cross-instance concurrency locking.
   */
  async reconcileAll(
    options: { targetDateKey?: string; now?: Date } = {}
  ): Promise<ReconciliationResult> {
    return withDistributedLock(
      "system_reconciliation",
      async (context) => {
        const startTime = performance.now();
        assertActive(context);
        const leaveStats = await this.reconcileLeaveWindows(context);
        assertActive(context);
        const tasksDelayed = await this.reconcileOverdueTasks(context);
        assertActive(context);
        const attendanceStats = await this.reconcileAutomaticAttendance(
          options,
          context
        );
        assertActive(context);
        let cleanupStats: { cleanedOtps: number; cleanedSignals: number };
        try {
          cleanupStats = await this.cleanupExpiredEphemeralRecords(
            options.now ?? new Date(),
            context
          );
        } catch (error) {
          if (
            context.signal.aborted ||
            error instanceof DistributedLockLostError
          ) {
            throw error;
          }
          cleanupStats = { cleanedOtps: 0, cleanedSignals: 0 };
        }
        assertActive(context);

        const durationMs = Math.round(performance.now() - startTime);
        lastReconciledAt = new Date();

        const summary: ReconciliationResult = {
          leaveActivated: leaveStats.activated,
          leaveExpired: leaveStats.expired,
          tasksDelayed,
          attendance: attendanceStats,
          cleanedOtps: cleanupStats.cleanedOtps,
          cleanedSignals: cleanupStats.cleanedSignals,
          durationMs,
          timestamp: lastReconciledAt.toISOString(),
        };

        console.log("[Reconciliation] Completed successfully:", summary);
        return summary;
      },
      { ttlMs: 60_000, waitTimeoutMs: 1_000 }
    );
  },

  getLastReconciledAt() {
    return lastReconciledAt;
  },
};
