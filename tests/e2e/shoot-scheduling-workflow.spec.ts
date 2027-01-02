import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Pool } from "pg";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://test_migrator:test_pass@127.0.0.1:55432/avanflix_phase1_test";
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3100";
const ARTIFACT_DIR = process.env.E2E_SCREENSHOT_DIR || "";

const runId = `e2e_${Date.now()}`;
const PASSWORD = "E2ePassword!123";

const SUPER_ADMIN_EMAIL = `e2e_sa_${runId}@example.com`;
const ADMIN_EMAIL = `e2e_admin_${runId}@example.com`;
const EMP_A_EMAIL = `e2e_empa_${runId}@example.com`;
const EMP_B_EMAIL = `e2e_empb_${runId}@example.com`;

let pool: Pool;
let superAdminId = "";
let adminId = "";
let empAId = "";
let empBId = "";
let equipmentId = "";
let dopCatId = "";
let unreturnedShootId = "";

async function signIn(page: Page, email: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.waitForLoadState("domcontentloaded");
  await page.fill('input[id="email"]', email);
  await page.fill('input[id="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 25000 });
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth;
  });
  expect(overflow).toBe(false);
}

test.describe.serial("Phase 5 — Shoot Scheduling, DOP, Equipment & Task E2E", () => {
  test.beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DB_URL });
    const passwordHash = await bcrypt.hash(PASSWORD, 10);
    const now = new Date();

    superAdminId = crypto.randomUUID();
    adminId = crypto.randomUUID();
    empAId = crypto.randomUUID();
    empBId = crypto.randomUUID();
    equipmentId = crypto.randomUUID();
    dopCatId = crypto.randomUUID();
    unreturnedShootId = crypto.randomUUID();

    await pool.query(
      `INSERT INTO "users" ("id","name","email","passwordHash","role","department","isActive","createdAt","updatedAt")
       VALUES
         ($1,$2,$3,$4,'SUPER_ADMIN','Executive',true,$5,$5),
         ($6,$7,$8,$4,'ADMIN','Production',true,$5,$5),
         ($9,$10,$11,$4,'EMPLOYEE','Camera',true,$5,$5),
         ($12,$13,$14,$4,'EMPLOYEE','Camera',true,$5,$5)`,
      [
        superAdminId, `E2E Super Admin ${runId}`, SUPER_ADMIN_EMAIL, passwordHash, now,
        adminId, `E2E Admin ${runId}`, ADMIN_EMAIL,
        empAId, `E2E Crew Alpha ${runId}`, EMP_A_EMAIL,
        empBId, `E2E Crew Beta ${runId}`, EMP_B_EMAIL,
      ]
    );

    const eqName = `E2E Cinema Cam ${runId}`;
    await pool.query(
      `INSERT INTO "equipment" ("id","name","category","code","totalQuantity","isActive","createdById","createdByName","createdAt","updatedAt")
       VALUES ($1,$2,'CAMERA',$3,3,true,$4,$5,$6,$6)`,
      [equipmentId, eqName, `CAM-${runId.slice(-4)}`, superAdminId, `E2E Super Admin ${runId}`, now]
    );

    await pool.query(
      `INSERT INTO "dop_categories" ("id","name","code","description","isActive","createdAt","updatedAt")
       VALUES ($1,$2,$3,'Primary camera operation',true,$4,$4)`,
      [dopCatId, `E2E Camera Op ${runId}`, `E2E_CAM_${runId.slice(-4).toUpperCase()}`, now]
    );

    await pool.query(
      `INSERT INTO "user_dop_categories" ("id","userId","dopCategoryId","createdAt")
       VALUES ($1,$2,$3,$4),($5,$6,$3,$4)`,
      [crypto.randomUUID(), empAId, dopCatId, now, crypto.randomUUID(), empBId]
    );

    // Seed an expired unreturned shoot so Pending Returns view has an item immediately
    await pool.query(
      `INSERT INTO "shoot_logs" ("id","shootTitle","shootDate","startAt","endAt","shootDateKey","location","takenById","takenByName","takenByRole","status","checkedOutAt","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,$5,'2025-01-05','Stage B',$6,$7,'ADMIN','OUT',$8,$8,$8)`,
      [
        unreturnedShootId,
        `Expired Unreturned Shoot ${runId}`,
        new Date("2025-01-05T00:00:00.000Z"),
        new Date("2025-01-04T18:30:00.000Z"),
        new Date("2025-01-05T18:30:00.000Z"),
        adminId,
        `E2E Admin ${runId}`,
        now,
      ]
    );
    await pool.query(
      `INSERT INTO "shoot_log_items" ("id","shootLogId","equipmentId","equipmentName","category","quantity")
       VALUES ($1,$2,$3,$4,'CAMERA',1)`,
      [crypto.randomUUID(), unreturnedShootId, equipmentId, eqName]
    );
  });

  test.afterAll(async () => {
    if (pool) {
      await pool
        .query(`DELETE FROM "tasks" WHERE "createdById" = ANY($1::uuid[]) OR "assignedToId" = ANY($2::uuid[])`, [
          [superAdminId, adminId],
          [empAId, empBId],
        ])
        .catch(() => {});
      await pool
        .query(`DELETE FROM "shoot_logs" WHERE "takenById" = ANY($1::uuid[])`, [[superAdminId, adminId]])
        .catch(() => {});
      await pool
        .query(`DELETE FROM "user_dop_categories" WHERE "userId" = ANY($1::uuid[])`, [[empAId, empBId]])
        .catch(() => {});
      await pool.query(`DELETE FROM "dop_categories" WHERE "id" = $1`, [dopCatId]).catch(() => {});
      await pool.query(`DELETE FROM "equipment" WHERE "id" = $1`, [equipmentId]).catch(() => {});
      await pool
        .query(`DELETE FROM "login_activities" WHERE "userId" = ANY($1::uuid[])`, [
          [superAdminId, adminId, empAId, empBId],
        ])
        .catch(() => {});
      await pool
        .query(`DELETE FROM "users" WHERE "id" = ANY($1::uuid[])`, [[superAdminId, adminId, empAId, empBId]])
        .catch(() => {});
      await pool.end().catch(() => {});
    }
  });

  test("1-5, 10-11: Admin & Super Admin DOP admin, shoot creation, equipment availability, conflict blocking, pending & damaged returns", async ({
    page,
  }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, ADMIN_EMAIL, PASSWORD);
    await page.goto(`${BASE_URL}/dashboard/shoots`);
    await page.waitForLoadState("networkidle");

    // 1. Admin creates a shoot without assignments (and checks DOP categories UI)
    await page.getByRole("button", { name: /DOP categories/i }).click();
    await expect(page.getByText(/Configured categories/i)).toBeVisible();
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_dop_categories.png`, fullPage: false });
    }
    await page.keyboard.press("Escape");

    // Create Shoot 1 without assignments on 2027-03-10 (qty 2 of 3)
    await page.getByRole("button", { name: /Log checkout/i }).click();
    await page.fill("#shoot-title", `No Crew Shoot ${runId}`);
    await page.fill("#shoot-start-date", "2027-03-10");
    await page.fill("#shoot-end-date", "2027-03-10");
    await page.fill("#shoot-location", "Studio A");

    const equipLabel = page.locator("label", { hasText: `E2E Cinema Cam ${runId}` });
    await expect(equipLabel).toContainText("3/3 available");
    await equipLabel.locator('input[type="checkbox"]').check();
    await page.getByRole("button", { name: `Increase E2E Cinema Cam ${runId} quantity` }).click();

    if (ARTIFACT_DIR) {
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_shoot_form.png`, fullPage: false });
    }
    await page.getByRole("button", { name: /Log checkout & schedule/i }).click();
    await expect(page.getByText(`No Crew Shoot ${runId}`)).toBeVisible({ timeout: 10000 });

    // 2 & 3. Equipment availability updates by booking window & Admin creates shoot with crew
    await page.getByRole("button", { name: /Log checkout/i }).click();
    await page.fill("#shoot-title", `Crew Shoot ${runId}`);
    await page.fill("#shoot-start-date", "2027-03-10");
    await page.fill("#shoot-end-date", "2027-03-10");
    await expect(
      page.locator("label", { hasText: `E2E Cinema Cam ${runId}` })
    ).toContainText("1/3 available");

    // Change date to 2027-03-12 -> full 3/3 available again
    await page.fill("#shoot-start-date", "2027-03-12");
    await page.fill("#shoot-end-date", "2027-03-12");
    await expect(
      page.locator("label", { hasText: `E2E Cinema Cam ${runId}` })
    ).toContainText("3/3 available");

    await page.locator("label", { hasText: `E2E Cinema Cam ${runId}` }).locator('input[type="checkbox"]').check();
    // Assign Crew Alpha
    await page.getByRole("button", { name: `Add E2E Crew Alpha ${runId}` }).click();
    await page.getByRole("button", { name: /Log checkout & schedule/i }).click();
    await expect(page.getByText(`Crew Shoot ${runId}`)).toBeVisible({ timeout: 10000 });

    // 4 & 5. Conflicting crew cannot be assigned on 2027-03-12, non-conflicting Crew Beta can
    await page.getByRole("button", { name: /Log checkout/i }).click();
    await page.fill("#shoot-title", `Overlap Check ${runId}`);
    await page.fill("#shoot-start-date", "2027-03-12");
    await page.fill("#shoot-end-date", "2027-03-12");
    await expect(page.getByText(/unavailable\/ineligible member/i)).toBeVisible();
    await page.locator("summary").click();
    await expect(page.getByText(new RegExp(`E2E Crew Alpha ${runId}.*Busy`, "i"))).toBeVisible();
    await expect(page.getByRole("button", { name: `Add E2E Crew Beta ${runId}` })).toBeVisible();
    await page.keyboard.press("Escape");

    // 10. Pending returns tab shows expired unreturned shoot
    await page.getByRole("button", { name: "Pending returns" }).click();
    await expect(page.getByText(`Expired Unreturned Shoot ${runId}`)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Pending Return", { exact: true }).first()).toBeVisible();

    // 11. Log a damaged/partial return on No Crew Shoot and verify display
    await page.getByRole("button", { name: "Mine" }).click();
    await page.getByText(`No Crew Shoot ${runId}`, { exact: true }).click();
    await page.getByRole("button", { name: /Log return/i }).click();
    await page.locator(`#ret-qty-${equipmentId}`).fill("1");
    await page.getByRole("button", { name: /Confirm return/i }).click();
    await expect(page.getByText("Returned: 1")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Missing: 1")).toBeVisible();
    if (ARTIFACT_DIR) {
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_shoot_history.png`, fullPage: false });
    }

    await assertNoHorizontalOverflow(page);
  });

  test("6-8: Super Admin reschedules, reassigns, and cancels shoots on calendar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, SUPER_ADMIN_EMAIL, PASSWORD);
    await page.goto(`${BASE_URL}/dashboard/shoots`);
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Calendar" }).click();
    await expect(page.getByRole("button", { name: "month", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "week", exact: true }).click();
    await page.getByRole("button", { name: "day", exact: true }).click();
    await page.getByRole("button", { name: "month", exact: true }).click();

    // Navigate to March 2027 in calendar via Team tab edit -> reschedule & reassign Crew Alpha -> Crew Beta
    await page.getByRole("button", { name: "Team" }).click();
    await page.getByText(`Crew Shoot ${runId}`, { exact: true }).click();
    await page.getByRole("button", { name: /Edit \/ Reschedule/i }).click();
    await page.fill("#shoot-start-date", "2027-03-14");
    await page.fill("#shoot-end-date", "2027-03-14");
    await page.getByRole("button", { name: new RegExp(`Remove E2E Crew Alpha ${runId}`) }).click();
    await page.getByRole("button", { name: `Add E2E Crew Beta ${runId}` }).click();
    await page.getByRole("button", { name: /Save shoot changes/i }).click();
    await expect(page.getByText("14 Mar 2027")).toBeVisible({ timeout: 10000 });

    // Verify Crew Alpha's task was cancelled and Crew Beta has a pending task in DB
    const alphaRes = await pool.query(
      `SELECT "status" FROM "tasks" WHERE "assignedToId" = $1 AND "title" = $2 LIMIT 1`,
      [empAId, `Shoot: Crew Shoot ${runId}`]
    );
    expect(alphaRes.rows[0]?.status).toBe("CANCELLED");

    const betaRes = await pool.query(
      `SELECT "status", "deadline" FROM "tasks" WHERE "assignedToId" = $1 AND "title" = $2 LIMIT 1`,
      [empBId, `Shoot: Crew Shoot ${runId}`]
    );
    expect(betaRes.rows[0]?.status).toBe("PENDING");
    expect(new Date(betaRes.rows[0]?.deadline).toISOString().slice(0, 10)).toBe("2027-03-14");

    // Cancel a shoot (create a quick shoot then cancel it)
    await page.getByRole("button", { name: /Log checkout/i }).click();
    await page.fill("#shoot-title", `Cancel Target ${runId}`);
    await page.fill("#shoot-start-date", "2027-03-18");
    await page.fill("#shoot-end-date", "2027-03-18");
    await page.locator("label", { hasText: `E2E Cinema Cam ${runId}` }).locator('input[type="checkbox"]').check();
    await page.getByRole("button", { name: `Add E2E Crew Alpha ${runId}` }).click();
    await page.getByRole("button", { name: /Log checkout & schedule/i }).click();
    await page.getByRole("button", { name: "Mine" }).click();
    await expect(page.getByText(`Cancel Target ${runId}`)).toBeVisible({ timeout: 10000 });

    await page.getByText(`Cancel Target ${runId}`).click();
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Cancel shoot/i }).click();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible({ timeout: 10000 });

    if (ARTIFACT_DIR) {
      await page.getByRole("button", { name: "Calendar" }).click();
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_shoot_calendar.png`, fullPage: false });
    }
  });

  test("9 & 12: Employee views and completes shoot task, and manual task workflow works on mobile & desktop", async ({
    page,
  }) => {
    // 12. Create a manual task for Crew Beta via Super Admin first
    const now = new Date();
    await pool.query(
      `INSERT INTO "tasks" ("id","title","description","priority","department","assignedToId","createdById","startDate","deadline","status","stage","completionPercent","stageLinks","timeSpentMinutes","createdAt","updatedAt")
       VALUES ($1,$2,'Verify manual task workflow','MEDIUM'::"TaskPriority",'Camera',$3,$4,$5,$6,'PENDING'::"TaskStatus",'CHECKLIST'::"TaskStage",0,ARRAY[]::TEXT[],0,$7,$7)`,
      [
        crypto.randomUUID(),
        `Manual Task ${runId}`,
        empBId,
        superAdminId,
        new Date("2027-03-01T00:00:00.000Z"),
        new Date("2027-03-25T23:59:59.000Z"),
        now,
      ]
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, EMP_B_EMAIL, PASSWORD);
    await page.goto(`${BASE_URL}/dashboard/tasks`);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(`Shoot: Crew Shoot ${runId}`).first()).toBeVisible();
    await expect(page.getByText(`Manual Task ${runId}`).first()).toBeVisible();
    await assertNoHorizontalOverflow(page);

    if (ARTIFACT_DIR) {
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_employee_tasks_mobile.png`, fullPage: false });
    }

    // Open shoot task detail and verify shoot info card, then complete via TaskUpdateForm
    await page.getByRole("link", { name: `Shoot: Crew Shoot ${runId}` }).first().click();
    await page.waitForURL("**/dashboard/tasks/**");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(new RegExp(`Shoot: Crew Shoot ${runId}`)).first()).toBeVisible();
    await expect(
      page.getByText(
        `E2E Camera Op ${runId} (E2E_CAM_${runId.slice(-4).toUpperCase()})`,
        { exact: true }
      )
    ).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Complete the shoot-linked task via the UI
    await page.getByRole("combobox").filter({ hasText: "Not Started" }).click();
    await page.getByRole("option", { name: "Completed" }).click();
    await page.getByRole("button", { name: /Mark as Completed/i }).click();
    await expect(page.getByText("100%")).toBeVisible({ timeout: 10000 });

    // Confirm linked shoot booking was NOT modified by task completion
    const crewShootRes = await pool.query(
      `SELECT "cancelledAt", "shootDateKey" FROM "shoot_logs" WHERE "shootTitle" = $1 LIMIT 1`,
      [`Crew Shoot ${runId}`]
    );
    expect(crewShootRes.rows[0]?.cancelledAt).toBeNull();
    expect(crewShootRes.rows[0]?.shootDateKey).toBe("2027-03-14");

    if (ARTIFACT_DIR) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.screenshot({ path: `${ARTIFACT_DIR}/e2e_employee_shoot_task_detail.png`, fullPage: false });
    }
  });
});
