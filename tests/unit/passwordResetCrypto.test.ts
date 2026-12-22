import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decryptOtp,
  encryptOtp,
  OtpDecryptionError,
  validateOtpOutboxEncryptionConfiguration,
} from "@/lib/passwordResetCrypto";

const keyV1 = Buffer.alloc(32, 0x11).toString("base64");
const keyV2 = Buffer.alloc(32, 0x22).toString("base64");
const context = {
  outboxId: "11111111-1111-4111-8111-111111111111",
  email: "person@example.test",
  issuanceId: "22222222-2222-4222-8222-222222222222",
};

const original = {
  active: process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION,
  v1: process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1,
  v2: process.env.OTP_OUTBOX_ENCRYPTION_KEY_v2,
};

describe("password reset OTP encryption", () => {
  beforeEach(() => {
    process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = "v1";
    process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = keyV1;
    process.env.OTP_OUTBOX_ENCRYPTION_KEY_v2 = keyV2;
  });

  afterEach(() => {
    if (original.active === undefined) delete process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
    else process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = original.active;
    if (original.v1 === undefined) delete process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1;
    else process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = original.v1;
    if (original.v2 === undefined) delete process.env.OTP_OUTBOX_ENCRYPTION_KEY_v2;
    else process.env.OTP_OUTBOX_ENCRYPTION_KEY_v2 = original.v2;
  });

  it("uses independent random IVs and authenticates the payload", () => {
    const first = encryptOtp("004219", context);
    const second = encryptOtp("004219", context);
    expect(first.iv).not.toBe(second.iv);
    expect(decryptOtp(first, context)).toBe("004219");
    expect(decryptOtp(second, context)).toBe("004219");
  });

  it("supports key rotation while retaining the old version for queued jobs", () => {
    const oldPayload = encryptOtp("123456", context);
    process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = "v2";
    const newPayload = encryptOtp("654321", context);

    expect(oldPayload.keyVersion).toBe("v1");
    expect(newPayload.keyVersion).toBe("v2");
    expect(decryptOtp(oldPayload, context)).toBe("123456");
    expect(decryptOtp(newPayload, context)).toBe("654321");
  });

  it("rejects changed associated data and malformed authentication tags", () => {
    const payload = encryptOtp("123456", context);
    expect(() => decryptOtp(payload, { ...context, email: "other@example.test" })).toThrow(
      OtpDecryptionError
    );
    expect(() => decryptOtp({ ...payload, authTag: Buffer.alloc(16).toString("base64") }, context)).toThrow(
      OtpDecryptionError
    );
  });

  it("fails closed for missing active versions and invalid key lengths", () => {
    delete process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
    expect(() => validateOtpOutboxEncryptionConfiguration()).toThrow();

    process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = "v1";
    process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = Buffer.alloc(16, 1).toString("base64");
    expect(() => encryptOtp("123456", context)).toThrow();
  });
});
