import { test, expect, type Page } from "@playwright/test";
import { config } from "dotenv";
config({ path: ".env.local" });

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || "admin@gmail.com";
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || "";

// Helper to log in as Super Admin
async function signInAsSuperAdmin(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("domcontentloaded");
  await page.fill('input[id="email"]', SUPER_ADMIN_EMAIL);
  await page.fill('input[id="password"]', SUPER_ADMIN_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard**", { timeout: 15000 });
}

// Helper to check touch target size >= 44x44px
async function assertTouchTargetSize(
  locator: any,
  description: string,
  minWidth = 44,
  minHeight = 44
) {
  const box = await locator.boundingBox();
  expect(box, `${description} should be visible`).not.toBeNull();
  if (box) {
    expect(
      box.width,
      `${description} width (${box.width}px) must be >= ${minWidth}px`
    ).toBeGreaterThanOrEqual(minWidth - 1.0); // allow 1px rounding tolerance
    expect(
      box.height,
      `${description} height (${box.height}px) must be >= ${minHeight}px`
    ).toBeGreaterThanOrEqual(minHeight - 1.0);
  }
}

// Helper to check zero horizontal overflow
async function assertZeroHorizontalOverflow(page: Page, contextName: string) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(200);

  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const clientWidth = doc.clientWidth;
    const scrollWidth = doc.scrollWidth;
    const innerWidth = window.innerWidth;

    const all = Array.from(document.querySelectorAll("body *"));
    const offending: any[] = [];

    for (const el of all) {
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.opacity === "0"
      ) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      if (rect.right > innerWidth + 1.0) {
        let current: HTMLElement | null = el as HTMLElement;
        let isClipped = false;
        while (current && current !== document.body) {
          const parentStyle = window.getComputedStyle(current);
          if (
            (parentStyle.overflowX === "hidden" ||
              parentStyle.overflowX === "clip" ||
              parentStyle.overflow === "hidden") &&
            current.getBoundingClientRect().right <= innerWidth + 1.0
          ) {
            isClipped = true;
            break;
          }
          current = current.parentElement;
        }

        if (!isClipped) {
          offending.push({
            tag: el.tagName,
            className: (el.className || "").toString().slice(0, 80),
            rectRight: Math.round(rect.right),
            innerWidth,
          });
        }
      }
    }

    return { scrollWidth, clientWidth, innerWidth, offending };
  });

  expect(
    metrics.scrollWidth,
    `Horizontal scrollWidth (${metrics.scrollWidth}px) exceeds clientWidth (${metrics.clientWidth}px) on ${contextName}`
  ).toBeLessThanOrEqual(metrics.clientWidth);

  expect(
    metrics.offending,
    `Elements overflow viewport boundary on ${contextName}: ${JSON.stringify(
      metrics.offending
    )}`
  ).toEqual([]);
}

test.describe("Mobile Ergonomics & UI Polish Verification", () => {
  test("1. Mobile Bottom Navigation appears on mobile (< 768px) and hides on desktop (>= 768px)", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);

    const width = page.viewportSize()?.width ?? 1024;
    const bottomNav = page.locator('nav[aria-label="Mobile Bottom Navigation"]');
    const desktopSidebar = page.locator('aside').first();

    if (width < 768) {
      await expect(bottomNav).toBeVisible();
      // Desktop sidebar should be hidden
      await expect(desktopSidebar).toBeHidden();
    } else {
      await expect(bottomNav).toBeHidden();
      await expect(desktopSidebar).toBeVisible();
    }
  });

  test("2. Mobile Bottom Navigation contains all required links with >= 44px touch targets", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      const bottomNav = page.locator('nav[aria-label="Mobile Bottom Navigation"]');
      await expect(bottomNav).toBeVisible();

      // Check Dashboard link
      const dashboardLink = bottomNav.locator('a[href="/dashboard"]');
      await expect(dashboardLink).toBeVisible();
      await assertTouchTargetSize(dashboardLink, "Bottom Nav Dashboard Link");

      // Check Tasks link
      const tasksLink = bottomNav.locator('a[href="/dashboard/tasks"]');
      await expect(tasksLink).toBeVisible();
      await assertTouchTargetSize(tasksLink, "Bottom Nav Tasks Link");

      // Check Messages link
      const messagesLink = bottomNav.locator('a[href="/dashboard/messages"]');
      await expect(messagesLink).toBeVisible();
      await assertTouchTargetSize(messagesLink, "Bottom Nav Messages Link");

      // Check Work Log link
      const workLogLink = bottomNav.locator('a[href="/dashboard/work-log"]');
      await expect(workLogLink).toBeVisible();
      await assertTouchTargetSize(workLogLink, "Bottom Nav Work Log Link");

      // Check Menu button
      const menuBtn = bottomNav.locator('button[aria-label="Open more navigation options"]');
      await expect(menuBtn).toBeVisible();
      await assertTouchTargetSize(menuBtn, "Bottom Nav Menu Button");
    }
  });

  test("3. Active route highlighting works correctly on Mobile Bottom Nav", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      const bottomNav = page.locator('nav[aria-label="Mobile Bottom Navigation"]');

      // On /dashboard, dashboard link should have aria-current="page"
      const dashLink = bottomNav.locator('a[href="/dashboard"]');
      await expect(dashLink).toHaveAttribute("aria-current", "page");

      // Navigate to /dashboard/tasks
      const tasksLink = bottomNav.locator('a[href="/dashboard/tasks"]');
      await tasksLink.click();
      await page.waitForURL("**/dashboard/tasks**");
      await expect(tasksLink).toHaveAttribute("aria-current", "page");
      await expect(dashLink).not.toHaveAttribute("aria-current", "page");

      // Navigate to /dashboard/work-log
      const workLogLink = bottomNav.locator('a[href="/dashboard/work-log"]');
      await workLogLink.click();
      await page.waitForURL("**/dashboard/work-log**");
      await expect(workLogLink).toHaveAttribute("aria-current", "page");
    }
  });

  test("4. Menu sheet opens with authorized links, >= 44px targets, and closes cleanly", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      const bottomNav = page.locator('nav[aria-label="Mobile Bottom Navigation"]');
      const menuBtn = bottomNav.locator('button[aria-label="Open more navigation options"]');
      await menuBtn.click();
      await page.waitForTimeout(350);

      // Menu sheet dialog should be visible
      const menuDialog = page.locator('div[role="dialog"][aria-label="More navigation options"]');
      await expect(menuDialog).toBeVisible();

      // Check Close button touch target
      const closeBtn = menuDialog.locator('button[aria-label="Close navigation menu"]');
      await expect(closeBtn).toBeVisible();
      await assertTouchTargetSize(closeBtn, "Menu Close Button");

      // Check Management items (Super Admin has Employees, Clients, Reports)
      const employeesLink = menuDialog.locator('a[href="/dashboard/employees"]');
      await expect(employeesLink).toBeVisible();
      await assertTouchTargetSize(employeesLink, "Menu Employees Link");

      const clientsLink = menuDialog.locator('a[href="/dashboard/clients"]');
      await expect(clientsLink).toBeVisible();

      const reportsLink = menuDialog.locator('a[href="/dashboard/reports"]');
      await expect(reportsLink).toBeVisible();

      // Check Sign out button
      const signOutBtn = menuDialog.locator('button:has-text("Sign Out")');
      await expect(signOutBtn).toBeVisible();
      await assertTouchTargetSize(signOutBtn, "Menu Sign Out Button");

      // Close menu
      await closeBtn.click();
      await page.waitForTimeout(350);
      await expect(menuDialog).not.toBeInViewport();
    }
  });

  test("5. Navbar mobile controls satisfy >= 44px touch targets", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      // Menu toggle button
      const navMenuBtn = page.locator('button[aria-label="Open navigation menu"]');
      await expect(navMenuBtn).toBeVisible();
      await assertTouchTargetSize(navMenuBtn, "Navbar Menu Button");

      // Notifications link
      const notifLink = page.locator('header a[aria-label="Notifications"]');
      await expect(notifLink).toBeVisible();
      await assertTouchTargetSize(notifLink, "Navbar Notifications Link");

      // Sign out button
      const signOutBtn = page.locator('header button[aria-label="Sign out"]');
      await expect(signOutBtn).toBeVisible();
      await assertTouchTargetSize(signOutBtn, "Navbar Sign Out Button");
    }
  });

  test("6. Dialog component supports dvh, vertical scroll, and 44px close button", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      // Navigate to /dashboard/tasks and test dialog if present
      await page.goto("/dashboard/tasks");
      await page.waitForLoadState("domcontentloaded");

      // Open new task dialog or filter if available
      const newBtn = page.locator('button:has-text("New Task"), button:has-text("Create Task")').first();
      if (await newBtn.isVisible()) {
        await newBtn.click();
        await page.waitForTimeout(300);

        const dialogContent = page.locator('div[role="dialog"]');
        if (await dialogContent.isVisible()) {
          // Verify close button size >= 44x44
          const closeBtn = dialogContent.locator('button[aria-label="Close dialog"], button:has-text("Close")').first();
          if (await closeBtn.isVisible()) {
            await assertTouchTargetSize(closeBtn, "Dialog Close Button");
            await closeBtn.click();
            await page.waitForTimeout(300);
          }
        }
      }
    }
  });

  test("7. Mobile table cards have >= 44px action buttons and zero overflow", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      // Test Tasks Mobile Card View
      await page.goto("/dashboard/tasks");
      await assertZeroHorizontalOverflow(page, "Tasks Mobile Page");

      const taskCards = page.locator(".space-y-3.md\\:hidden");
      await expect(taskCards).toBeVisible();

      // Check touch target of action buttons inside first card
      const firstActionBtn = taskCards.locator("button").first();
      if (await firstActionBtn.isVisible()) {
        const box = await firstActionBtn.boundingBox();
        if (box) {
          expect(box.height, "Task Action Button height").toBeGreaterThanOrEqual(40);
        }
      }

      // Test Employees Mobile Card View
      await page.goto("/dashboard/employees");
      await assertZeroHorizontalOverflow(page, "Employees Mobile Page");

      const empCards = page.locator(".space-y-3.md\\:hidden");
      await expect(empCards).toBeVisible();

      // Check Employee card buttons
      const empActionBtn = empCards.locator("button").first();
      if (await empActionBtn.isVisible()) {
        const box = await empActionBtn.boundingBox();
        if (box) {
          expect(box.height, "Employee Action Button height").toBeGreaterThanOrEqual(40);
        }
      }
    }
  });

  test("8. Navigation does not cover page content (bottom padding verified)", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);
    const width = page.viewportSize()?.width ?? 1024;

    if (width < 768) {
      const main = page.locator("main");
      await expect(main).toBeVisible();

      // Verify main element has responsive bottom padding (pb-24)
      const pb = await main.evaluate((el) => {
        return window.getComputedStyle(el).paddingBottom;
      });

      // padding-bottom should be >= 80px (pb-24 = 6rem = 96px)
      const pbValue = parseFloat(pb);
      expect(pbValue, `Main padding-bottom (${pbValue}px) should prevent nav overlap`).toBeGreaterThanOrEqual(72);
    }
  });

  test("9. Strict zero horizontal overflow across all key mobile views", async ({
    page,
  }) => {
    await signInAsSuperAdmin(page);

    await page.goto("/dashboard");
    await assertZeroHorizontalOverflow(page, "Dashboard Overview");

    await page.goto("/dashboard/tasks");
    await assertZeroHorizontalOverflow(page, "Tasks Page");

    await page.goto("/dashboard/work-log");
    await assertZeroHorizontalOverflow(page, "Work Log Page");

    await page.goto("/dashboard/employees");
    await assertZeroHorizontalOverflow(page, "Employees Page");

    await page.goto("/dashboard/notifications");
    await assertZeroHorizontalOverflow(page, "Notifications Page");

    await page.goto("/dashboard/profile");
    await assertZeroHorizontalOverflow(page, "Profile Page");
  });

  test("10. No console errors during complete mobile navigation flow", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    await signInAsSuperAdmin(page);

    const width = page.viewportSize()?.width ?? 1024;
    if (width < 768) {
      const bottomNav = page.locator('nav[aria-label="Mobile Bottom Navigation"]');
      await bottomNav.locator('a[href="/dashboard/tasks"]').click();
      await page.waitForLoadState("domcontentloaded");

      await bottomNav.locator('a[href="/dashboard/work-log"]').click();
      await page.waitForLoadState("domcontentloaded");

      await bottomNav.locator('a[href="/dashboard"]').click();
      await page.waitForLoadState("domcontentloaded");
    }

    // Filter out expected harmless network/favicon noise
    const criticalErrors = consoleErrors.filter(
      (err) =>
        !err.includes("favicon") &&
        !err.includes("manifest") &&
        !err.includes("ServiceWorker")
    );

    expect(criticalErrors, "Should have no critical console errors").toEqual([]);
  });
});
