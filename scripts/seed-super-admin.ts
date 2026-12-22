/**
 * Bootstraps the single Super Admin account in PostgreSQL via Prisma 7.
 * Run once after `npx prisma migrate deploy` against a provisioned database:
 *
 * npm run seed:super-admin
 */

import { config } from "dotenv";

// Load external production env file if provided, then local Next.js env files
if (process.env.ENV_FILE) {
  config({ path: process.env.ENV_FILE });
}
config({ path: ".env.local" });
config();

import bcrypt from "bcryptjs";
import { getPrismaClient } from "../lib/prisma";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SUPER_ADMIN_PASSWORD;
  const name = process.env.SUPER_ADMIN_NAME?.trim() || "Super Admin";

  if (!databaseUrl || !email || !password) {
    throw new Error(
      "DATABASE_URL, SUPER_ADMIN_EMAIL, and SUPER_ADMIN_PASSWORD must be configured in your environment."
    );
  }

  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    throw new Error("DATABASE_URL must be a valid PostgreSQL connection URL.");
  }

  if (!EMAIL_REGEX.test(email)) {
    throw new Error("SUPER_ADMIN_EMAIL must be a valid email address.");
  }

  if (password.length < 8) {
    throw new Error("SUPER_ADMIN_PASSWORD must be at least 8 characters long.");
  }

  const prisma = getPrismaClient();

  try {
    // Enforce single initial SUPER_ADMIN bootstrap guarantee
    const existingSuperAdmin = await prisma.user.findFirst({
      where: { role: "SUPER_ADMIN" },
      select: { id: true, email: true, isActive: true },
    });

    if (existingSuperAdmin) {
      console.log(
        `Super Admin already exists (${existingSuperAdmin.email}). Skipping bootstrap without modifying credentials.`
      );
      return;
    }

    const existingByEmail = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true },
    });

    if (existingByEmail) {
      throw new Error(
        `Account with SUPER_ADMIN_EMAIL already exists with role ${existingByEmail.role}. Refusing to overwrite existing account.`
      );
    }

    // Use the exact same bcryptjs cost factor (10) as services/userService.ts
    const passwordHash = await bcrypt.hash(password, 10);

    await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: "SUPER_ADMIN",
        isActive: true,
        availabilityStatus: "ACTIVE",
        availability: "AVAILABLE",
        whatsappOptIn: true,
      },
    });

    console.log(`Super Admin "${email}" created successfully.`);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("Error creating Super Admin:", message);
    process.exit(1);
  });
