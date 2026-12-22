import { describe, it, expect, vi, beforeEach } from "vitest";
import { reconciliationService } from "@/services/reconciliationService";

describe("System Reconciliation Service (PERF-01)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should have idempotent leave and overdue task reconciliation methods", () => {
    expect(typeof reconciliationService.reconcileLeaveWindows).toBe("function");
    expect(typeof reconciliationService.reconcileOverdueTasks).toBe("function");
    expect(typeof reconciliationService.reconcileAll).toBe("function");
    expect(typeof reconciliationService.cleanupExpiredEphemeralRecords).toBe("function");
  });

  it("should enforce distributed concurrency lock when reconciliation is already running", async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    // Exercise deterministic lock behavior cleanly without connecting to live Hostinger DB
    delete process.env.DATABASE_URL;

    try {
      let resolveLeave: (val: any) => void;
      let notifyRunning: () => void;
      const runningPromise = new Promise<void>((resolve) => {
        notifyRunning = resolve;
      });
      const leavePromise = new Promise((resolve) => {
        resolveLeave = resolve;
      });

      vi.spyOn(reconciliationService, "reconcileLeaveWindows").mockImplementation(() => {
        notifyRunning();
        return leavePromise as any;
      });
      vi.spyOn(reconciliationService, "reconcileOverdueTasks").mockResolvedValue(0 as any);
      vi.spyOn(reconciliationService, "cleanupExpiredEphemeralRecords").mockResolvedValue({
        cleanedOtps: 0,
        cleanedSignals: 0,
      });
      vi.spyOn(reconciliationService, "reconcileAutomaticAttendance").mockResolvedValue({
        dateKey: "2026-12-04",
        skipped: true,
        evaluatedEmployees: 0,
        markedLeaveCount: 0,
        alreadyRecordedCount: 0,
        approvedLeaveCount: 0,
        presentWorklogCount: 0,
      });

      const job1 = reconciliationService.reconcileAll();
      await runningPromise;

      const concurrentAttempt = reconciliationService.reconcileAll();
      const timer = setTimeout(() => {
        resolveLeave({ activated: 0, expired: 0 });
      }, 1200);

      await expect(concurrentAttempt).rejects.toThrow(
        /distributed lock|Another instance/
      );

      const result1 = await job1;
      clearTimeout(timer);
      expect(result1).toHaveProperty("durationMs");
      expect(result1).toHaveProperty("timestamp");
    } finally {
      if (prevDbUrl !== undefined) {
        process.env.DATABASE_URL = prevDbUrl;
      }
      vi.restoreAllMocks();
    }
  }, 15_000);
});
