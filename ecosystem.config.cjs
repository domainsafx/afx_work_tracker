const fs = require("fs");
const dotenv = require("dotenv");

/**
 * Loads production environment variables from an external file outside Git
 * (default: /etc/avanflix/work-tracker.env, overridable via AVANFLIX_ENV_FILE).
 */
function loadExternalEnv() {
  const explicitFile = process.env.AVANFLIX_ENV_FILE;
  if (explicitFile) {
    if (!fs.existsSync(explicitFile)) {
      throw new Error(
        `Configured AVANFLIX_ENV_FILE does not exist: ${explicitFile}`
      );
    }
    return dotenv.parse(fs.readFileSync(explicitFile, "utf8"));
  }

  const defaultProdFile = "/etc/avanflix/work-tracker.env";
  if (fs.existsSync(defaultProdFile)) {
    return dotenv.parse(fs.readFileSync(defaultProdFile, "utf8"));
  }

  return {};
}

const externalEnv = loadExternalEnv();
const resolvedCwd = process.env.PM2_APP_CWD || __dirname;

module.exports = {
  apps: [
    {
      name: "avanflix-work-tracker",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 4000 -H 127.0.0.1",
      cwd: resolvedCwd,
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      min_uptime: "10s",
      max_restarts: 10,
      restart_delay: 3000,
      merge_logs: true,
      time: true,
      env: {
        ...externalEnv,
        NODE_ENV: "production",
        PORT: "4000",
        HOSTNAME: "127.0.0.1",
      },
    },
  ],
};
