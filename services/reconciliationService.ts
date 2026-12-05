import { connectDB } from "@/lib/db";
import User from "@/models/User";
import Task from "@/models/Task";
import { withDistributedLock } from "@/lib/distributedLock";
import { attendanceService, type AutoLeaveResult } from "@/services/attendanceService";
import { getISTTodayDateKey, parseDateKeyToCanonicalDate } from "@/lib/timezone";

interface ReconciliationResult {
  leaveActivated: number;
  leaveExpired: number;
  tasksDelayed: number;
  attendance: AutoLeaveResult;
  durationMs: number;
  timestamp: string;
}

let lastReconciledAt: Date | null = null;

export const reconciliationService = {
  /**
   * Idempotent reconciliation of approved employee leave windows (IST calendar day).
   * Promotes users into ON_LEAVE when today (IST) is within their approved window,
   * and demotes them back to ACTIVE once the window has passed.
   */
  async reconcileLeaveWindows(): Promise<{ activated: number; expired: number }> {
    await connectDB();
    const today = parseDateKeyToCanonicalDate(getISTTodayDateKey());

    const [activatedResult, expiredResult] = await Promise.all([
      User.updateMany(
        {
          availabilityStatus: { $ne: "ON_LEAVE" },
          leaveFrom: { $lte: today },
          leaveTo: { $gte: today },
        },
        { $set: { availabilityStatus: "ON_LEAVE", availability: "ON_LEAVE" } }
      ),
      User.updateMany(
        {
          availabilityStatus: "ON_LEAVE",
          leaveTo: { $lt: today },
        },
        {
          $set: {
            availabilityStatus: "ACTIVE",
            availability: "AVAILABLE",
            leaveFrom: null,
            leaveTo: null,
            leaveReason: "",
          },
        }
      ),
    ]);

    return {
      activated: activatedResult.modifiedCount || 0,
      expired: expiredResult.modifiedCount || 0,
    };
  },

  /**
   * Idempotent reconciliation of overdue tasks (IST calendar day).
   */
  async reconcileOverdueTasks(): Promise<number> {
    await connectDB();

    const todayIST = parseDateKeyToCanonicalDate(getISTTodayDateKey());

    const result = await Task.updateMany(
      {
        deadline: { $lt: todayIST },
        status: { $nin: ["COMPLETED", "DELAYED", "CANCELLED"] },
      },
      {
        $set: { status: "DELAYED" },
        $push: {
          timeline: {
            timestamp: new Date(),
            author: null,
            authorName: "System",
            action: "Task automatically marked as delayed because the deadline has passed.",
          },
        },
      }
    );

    return result.modifiedCount || 0;
  },

  /**
   * Idempotent automatic leave marking for closed IST working days where active
   * employees did not submit a worklog.
   */
  async reconcileAutomaticAttendance(options: {
    targetDateKey?: string;
    now?: Date;
  } = {}): Promise<AutoLeaveResult> {
    return attendanceService.markAutomaticLeaveForDate(options);
  },

  /**
   * Runs complete system reconciliation with distributed cross-instance concurrency locking.
   */
  async reconcileAll(options: { targetDateKey?: string; now?: Date } = {}): Promise<ReconciliationResult> {
    return withDistributedLock(
      "system_reconciliation",
      async () => {
        const startTime = performance.now();
        const [leaveStats, tasksDelayed, attendanceStats] = await Promise.all([
          this.reconcileLeaveWindows(),
          this.reconcileOverdueTasks(),
          this.reconcileAutomaticAttendance(options),
        ]);

        const durationMs = Math.round(performance.now() - startTime);
        lastReconciledAt = new Date();

        const summary: ReconciliationResult = {
          leaveActivated: leaveStats.activated,
          leaveExpired: leaveStats.expired,
          tasksDelayed,
          attendance: attendanceStats,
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
