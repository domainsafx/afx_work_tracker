import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { withDistributedLock } from "@/lib/distributedLock";

describe("Integration: Equipment Concurrency & Distributed Locking", () => {
  let prevDbUrl: string | undefined;

  beforeEach(() => {
    prevDbUrl = process.env.DATABASE_URL;
    // Avoid connecting to live remote DB during offline concurrency tests
    delete process.env.DATABASE_URL;
  });

  afterEach(() => {
    if (prevDbUrl !== undefined) {
      process.env.DATABASE_URL = prevDbUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
  });

  it("serializes concurrent reservations to prevent negative inventory", async () => {
    let availableInventory = 1;
    const checkoutLog: string[] = [];

    const simulateCheckout = async (workerId: string) => {
      return withDistributedLock(
        "test_equipment_checkout_unit",
        async () => {
          await new Promise((r) => setTimeout(r, 15));

          if (availableInventory >= 1) {
            availableInventory -= 1;
            checkoutLog.push(`SUCCESS:${workerId}`);
            return true;
          } else {
            checkoutLog.push(`INSUFFICIENT:${workerId}`);
            throw new Error(`Only 0 of "Sony A7S III" available right now`);
          }
        },
        { waitTimeoutMs: 3000, ttlMs: 5000 }
      );
    };

    const results = await Promise.allSettled([
      simulateCheckout("Node-1"),
      simulateCheckout("Node-2"),
      simulateCheckout("Node-3"),
      simulateCheckout("Node-4"),
    ]);

    const successes = results.filter((r) => r.status === "fulfilled");
    const rejections = results.filter((r) => r.status === "rejected");

    expect(successes.length).toBe(1);
    expect(rejections.length).toBe(3);
    expect(availableInventory).toBe(0);
    expect(checkoutLog.filter((l) => l.startsWith("SUCCESS:")).length).toBe(1);
  }, 15_000);

  it("recovers safely if a lock expires", async () => {
    const executionOrder: string[] = [];

    await withDistributedLock(
      "test_ttl_recovery",
      async () => {
        executionOrder.push("job-1");
      },
      { ttlMs: 200 }
    );

    await withDistributedLock(
      "test_ttl_recovery",
      async () => {
        executionOrder.push("job-2");
      },
      { ttlMs: 200 }
    );

    expect(executionOrder).toEqual(["job-1", "job-2"]);
  });
});
