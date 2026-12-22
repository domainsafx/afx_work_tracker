import crypto from "node:crypto";

export interface EncryptedOtpPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
}

export interface OtpEncryptionContext {
  outboxId: string;
  email: string;
  issuanceId: string;
}

export class OtpDecryptionError extends Error {
  constructor() {
    super("Password reset payload could not be decrypted.");
    this.name = "OtpDecryptionError";
  }
}

function validateVersion(version: string): void {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(version)) {
    throw new Error("OTP_OUTBOX_ACTIVE_KEY_VERSION is invalid.");
  }
}

function decodeKey(value: string | undefined): Buffer {
  if (!value || !/^(?:[A-Za-z0-9+/]{4}){10}[A-Za-z0-9+/]{3}=+$/.test(value)) {
    throw new Error("Password reset outbox encryption key must be base64 for 32 bytes.");
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new Error("Password reset outbox encryption key must be base64 for 32 bytes.");
  }
  return key;
}

function keyForVersion(version: string): Buffer {
  validateVersion(version);
  return decodeKey(process.env[`OTP_OUTBOX_ENCRYPTION_KEY_${version}`]);
}

function aad(context: OtpEncryptionContext): Buffer {
  return Buffer.from(
    `password-reset-otp:v1:${context.outboxId}:${context.email}:${context.issuanceId}`,
    "utf8"
  );
}

export function validateOtpOutboxEncryptionConfiguration(): void {
  const activeVersion = process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
  if (!activeVersion) {
    throw new Error("OTP_OUTBOX_ACTIVE_KEY_VERSION is required by the password reset worker.");
  }
  keyForVersion(activeVersion);

  for (const [name, value] of Object.entries(process.env)) {
    const match = /^OTP_OUTBOX_ENCRYPTION_KEY_(.+)$/.exec(name);
    if (match && value) {
      validateVersion(match[1]);
      decodeKey(value);
    }
  }
}

export function encryptOtp(
  otp: string,
  context: OtpEncryptionContext
): EncryptedOtpPayload {
  if (!/^\d{6}$/.test(otp)) throw new Error("Invalid OTP payload.");
  const keyVersion = process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
  if (!keyVersion) {
    throw new Error("OTP_OUTBOX_ACTIVE_KEY_VERSION is required by the password reset worker.");
  }
  const key = keyForVersion(keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(context));
  const ciphertext = Buffer.concat([
    cipher.update(otp, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion,
  };
}

export function decryptOtp(
  payload: EncryptedOtpPayload,
  context: OtpEncryptionContext
): string {
  try {
    const key = keyForVersion(payload.keyVersion);
    const iv = Buffer.from(payload.iv, "base64");
    const authTag = Buffer.from(payload.authTag, "base64");
    const ciphertext = Buffer.from(payload.ciphertext, "base64");
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length !== 6) {
      throw new Error("Invalid encrypted payload shape.");
    }
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad(context));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    if (!/^\d{6}$/.test(plaintext)) throw new Error("Invalid OTP plaintext.");
    return plaintext;
  } catch {
    // Deliberately hide crypto library details: they can contain key or payload context.
    throw new OtpDecryptionError();
  }
}
