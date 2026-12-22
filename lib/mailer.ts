import net from "node:net";
import tls from "node:tls";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

const SMTP_CONNECT_TIMEOUT_MS = 10_000;

function getAbortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error("SMTP delivery was aborted.");
}

/**
 * SMTP transporter for transactional email (currently: password-reset OTPs).
 * Configure via env vars:
 *   SMTP_HOST, SMTP_PORT, SMTP_SECURE ("true"/"false"), SMTP_USER, SMTP_PASSWORD, SMTP_FROM
 */
function createOtpTransport(signal: AbortSignal) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD } = process.env;
  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASSWORD) {
    throw new Error(
      "SMTP is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD (and optionally SMTP_SECURE, SMTP_FROM) in .env.local."
    );
  }

  const port = Number(SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be a valid TCP port number.");
  }

  const secure = process.env.SMTP_SECURE === "true";
  let activeSocket: net.Socket | tls.TLSSocket | null = null;
  let pendingSocketCallback:
    | ((err: Error | null, socketOptions: object) => void)
    | null = null;
  let abortPendingSocket: (() => void) | null = null;

  const abortSocket = () => {
    const abortError = getAbortError(signal);
    if (abortPendingSocket) {
      abortPendingSocket();
    } else if (activeSocket && !activeSocket.destroyed) {
      // Once connected, Nodemailer owns the socket and observes the resulting
      // error. Destroying it interrupts an in-flight SMTP exchange.
      activeSocket.destroy(abortError);
    }
  };

  if (signal.aborted) {
    throw getAbortError(signal);
  }
  signal.addEventListener("abort", abortSocket, { once: true });

  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    connectionTimeout: SMTP_CONNECT_TIMEOUT_MS,
    greetingTimeout: SMTP_CONNECT_TIMEOUT_MS,
    socketTimeout: SMTP_CONNECT_TIMEOUT_MS,
    // Nodemailer does not expose its active SMTP socket. Providing a connected
    // socket lets lock loss destroy this one delivery without closing unrelated
    // SMTP work in the process.
    getSocket(
      options: SMTPTransport.Options,
      callback: (err: Error | null, socketOptions: object) => void
    ) {
      if (signal.aborted) {
        callback(getAbortError(signal), {});
        return;
      }

      const host = options.host || SMTP_HOST;
      const socket = secure
        ? tls.connect({
            host,
            port: options.port || port,
            servername: isIP(host) === 0 ? host : undefined,
          })
        : net.connect({
            host,
            port: options.port || port,
            localAddress: options.localAddress,
          });
      activeSocket = socket;
      pendingSocketCallback = callback;

      let timeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
        fail(new Error("SMTP connection timed out."));
      }, SMTP_CONNECT_TIMEOUT_MS);

      const clearConnectTimeout = () => {
        if (timeout !== null) {
          clearTimeout(timeout);
          timeout = null;
        }
      };

      const fail = (error: Error) => {
        if (!pendingSocketCallback) return;
        const pending = pendingSocketCallback;
        pendingSocketCallback = null;
        abortPendingSocket = null;
        clearConnectTimeout();
        socket.removeListener("error", onError);
        // Keep a noop error handler attached during destroy so post-abort
        // OS/TLS teardown errors cannot trigger an uncaught EventEmitter crash.
        socket.on("error", () => {});
        socket.destroy();
        pending(error, {});
      };

      abortPendingSocket = () => fail(getAbortError(signal));

      const onError = (error: Error) => fail(error);
      const onConnected = () => {
        if (signal.aborted) {
          fail(getAbortError(signal));
          return;
        }

        clearConnectTimeout();
        socket.removeListener("error", onError);
        pendingSocketCallback = null;
        abortPendingSocket = null;
        callback(null, { connection: socket, secured: secure });
      };

      socket.once("error", onError);
      socket.once(secure ? "secureConnect" : "connect", onConnected);
    },
  });

  return {
    transport,
    cleanup() {
      signal.removeEventListener("abort", abortSocket);
      transport.close();
      if (activeSocket && !activeSocket.destroyed) {
        activeSocket.destroy();
      }
    },
  };
}

export async function sendOtpEmail(
  to: string,
  otp: string,
  options: { signal?: AbortSignal; messageId?: string } = {}
) {
  const signal = options.signal ?? new AbortController().signal;
  if (signal.aborted) throw getAbortError(signal);

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  const { transport, cleanup } = createOtpTransport(signal);

  try {
    await transport.sendMail({
      from: `"AFX Digital" <${from}>`,
      to,
      ...(options.messageId ? { messageId: options.messageId } : {}),
      subject: "Your password reset code",
      text: `Your password reset code is ${otp}. It expires in 10 minutes. If you didn't request this, you can ignore this email.`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto;">
          <h2 style="margin-bottom: 4px;">Reset your password</h2>
          <p style="color: #555;">Use the code below to reset your AFX Digital account password. It expires in 10 minutes.</p>
          <div style="font-size: 32px; font-weight: 700; letter-spacing: 8px; background: #f4f4f5; padding: 16px 24px; border-radius: 12px; text-align: center; margin: 24px 0;">
            ${otp}
          </div>
          <p style="color: #888; font-size: 13px;">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });
  } finally {
    cleanup();
  }
}
