import { chromium } from "playwright";
import * as fs from "fs";
import * as path from "path";
import { config } from "dotenv";

config({ path: ".env.local" });

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || "admin@gmail.com";
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || "Admin@123";

const ARTIFACT_DIR = "C:/Users/likhi/.gemini/antigravity/brain/7d9d6919-2032-4cce-a5ae-df7b6ba0dae6";
const DOCS_DIR = path.resolve(process.cwd(), "docs/implementation/screenshots");

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  // 1. Desktop 1440x900
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    await page.goto("http://localhost:3000/login");
    await page.fill('input[id="email"]', SUPER_ADMIN_EMAIL);
    await page.fill('input[id="password"]', SUPER_ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/dashboard**");
    await page.waitForTimeout(1000);

    const desktopPath = path.join(DOCS_DIR, "desktop_dashboard_1440.png");
    await page.screenshot({ path: desktopPath });
    fs.copyFileSync(desktopPath, path.join(ARTIFACT_DIR, "desktop_dashboard_1440.png"));
    console.log("Captured desktop dashboard 1440x900");
    await context.close();
  }

  // 2. Mobile 390x844
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto("http://localhost:3000/login");
    await page.fill('input[id="email"]', SUPER_ADMIN_EMAIL);
    await page.fill('input[id="password"]', SUPER_ADMIN_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/dashboard**");
    await page.waitForTimeout(1000);

    const mobileDashPath = path.join(DOCS_DIR, "mobile_dashboard_390.png");
    await page.screenshot({ path: mobileDashPath });
    fs.copyFileSync(mobileDashPath, path.join(ARTIFACT_DIR, "mobile_dashboard_390.png"));
    console.log("Captured mobile dashboard 390x844");

    // Open Tasks
    await page.click('nav[aria-label="Mobile Bottom Navigation"] a[href="/dashboard/tasks"]');
    await page.waitForURL("**/dashboard/tasks**");
    await page.waitForTimeout(1000);
    const mobileTasksPath = path.join(DOCS_DIR, "mobile_tasks_390.png");
    await page.screenshot({ path: mobileTasksPath });
    fs.copyFileSync(mobileTasksPath, path.join(ARTIFACT_DIR, "mobile_tasks_390.png"));
    console.log("Captured mobile tasks 390x844");

    // Open Menu
    await page.click('nav[aria-label="Mobile Bottom Navigation"] button[aria-label="Open more navigation options"]');
    await page.waitForTimeout(500);
    const mobileMenuPath = path.join(DOCS_DIR, "mobile_menu_390.png");
    await page.screenshot({ path: mobileMenuPath });
    fs.copyFileSync(mobileMenuPath, path.join(ARTIFACT_DIR, "mobile_menu_390.png"));
    console.log("Captured mobile menu 390x844");

    await context.close();
  }

  await browser.close();
  console.log("All screenshots captured successfully!");
}

main().catch((err) => {
  console.error("Screenshot capture failed:", err);
  process.exit(1);
});
