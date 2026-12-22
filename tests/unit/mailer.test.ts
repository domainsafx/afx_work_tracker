import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { sendOtpEmail } from "@/lib/mailer";

describe("password reset SMTP cancellation", () => {
  const originalSmtpEnv = {
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_SECURE: process.env.SMTP_SECURE,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    SMTP_FROM: process.env.SMTP_FROM,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originalSmtpEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("closes the active SMTP socket when the lock AbortSignal fires", async () => {
    const serverState: { socket: net.Socket | null } = { socket: null };
    let resolveConnected!: () => void;
    const connected = new Promise<void>((resolve) => {
      resolveConnected = resolve;
    });
    const server = net.createServer((socket) => {
      serverState.socket = socket;
      socket.on("error", () => {});
      resolveConnected();
      // Deliberately do not send an SMTP greeting: cancellation should close
      // the connection while Nodemailer is waiting for the server response.
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("Could not determine the local SMTP test port.");
    }

    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String(address.port);
    process.env.SMTP_SECURE = "false";
    process.env.SMTP_USER = "smtp-test-user";
    process.env.SMTP_PASSWORD = "smtp-test-password";
    process.env.SMTP_FROM = "smtp-test@example.invalid";

    const controller = new AbortController();
    const sendPromise = sendOtpEmail("recipient@example.invalid", "123456", {
      signal: controller.signal,
    });

    try {
      await connected;
      const connectedSocket = serverState.socket;
      expect(connectedSocket).not.toBeNull();
      const remoteClosed = new Promise<void>((resolve) => {
        connectedSocket!.once("close", resolve);
      });
      controller.abort(new Error("test lock lease lost"));
      await expect(sendPromise).rejects.toThrow("test lock lease lost");
      await remoteClosed;
      expect(connectedSocket!.destroyed).toBe(true);
    } finally {
      serverState.socket?.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
