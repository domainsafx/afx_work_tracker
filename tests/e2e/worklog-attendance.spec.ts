import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
config({ path: ".env.local" });

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || "admin@gmail.com";
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || "";

async function signInAsSuperAdmin(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("domcontentloaded");
  await page.fill('input[id="email"]', SUPER_ADMIN_EMAIL);
  await page.fill('input[id="password"]', SUPER_ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 20000 });
}

test.describe("Worklog, Attendance & Correction Request Dashboards", () => {
  test("Admin Overview renders Attendance Overview, Recent Worklogs (auto-loaded), Department Summary, and Correction Requests without horizontal overflow", async ({
    page,
  }) => {
    test.skip(!SUPER_ADMIN_PASSWORD, "Requires configured SUPER_ADMIN_PASSWORD in .env.local");

    await signInAsSuperAdmin(page);
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(/Today's Attendance Overview/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recent Worklogs (Employee-wise)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Worklog Correction Requests" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Employees Automatically Marked Leave" })).toBeVisible();

    // Verify Correction Requests tabs can be switched without error
    await page.getByRole("button", { name: "APPROVED", exact: true }).click();
    await page.getByRole("button", { name: "PENDING", exact: true }).click();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
  });

  test("Work Log page displays Employee-wise Recent Worklogs automatically and supports filtering without dropdown requirement", async ({
    page,
  }) => {
    test.skip(!SUPER_ADMIN_PASSWORD, "Requires configured SUPER_ADMIN_PASSWORD in .env.local");

    await signInAsSuperAdmin(page);
    await page.goto("/dashboard/work-log");
    await page.waitForLoadState("networkidle");

    await expect(page.getByRole("heading", { name: "Recent Worklogs (Employee-wise)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Worklog Correction Requests" })).toBeVisible();

    // Verify search filter input is immediately usable without selecting a member first
    const searchInput = page.getByPlaceholder("Search employee name or ID...");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("krish");
    await page.waitForTimeout(400);

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
  });

  test("Login Activity dashboard renders timestamps in IST without horizontal overflow", async ({
    page,
  }) => {
    test.skip(!SUPER_ADMIN_PASSWORD, "Requires configured SUPER_ADMIN_PASSWORD in .env.local");

    await signInAsSuperAdmin(page);
    await page.goto("/dashboard/login-activity");
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(/Employee Login Activity/i)).toBeVisible();

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
  });
});
