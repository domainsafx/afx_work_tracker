import { config } from "dotenv";

// Load external production env file outside Git if provided, then standard .env / .env.local
if (process.env.ENV_FILE) {
  config({ path: process.env.ENV_FILE });
}
config();
config({ path: ".env.local" });

import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Prefer privileged migration connection (DIRECT_URL -> e.g. avanflix_migrator),
    // falling back to DATABASE_URL or a neutral local URI for offline CLI validate/generate.
    url: process.env.DIRECT_URL
      ? env("DIRECT_URL")
      : process.env.DATABASE_URL
        ? env("DATABASE_URL")
        : "postgresql://127.0.0.1:5432/avanflix_work_tracker",
  },
});
