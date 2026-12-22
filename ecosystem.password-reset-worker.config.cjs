// Separate, opt-in PM2 configuration. Do not add this app to the web app's
// production process list until its environment, migration, and monitoring are ready.
module.exports = {
  apps: [
    {
      name: "avanflix-password-reset-outbox",
      cwd: __dirname,
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/password-reset-outbox-worker.ts",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 10,
      min_uptime: "10s",
      kill_timeout: 15000,
      time: true,
      env: {
        NODE_ENV: "production",
        PG_POOL_MAX: "3",
      },
    },
  ],
};
