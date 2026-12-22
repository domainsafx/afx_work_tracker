import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { verifyOtpApiSchema } from "@/lib/validations";
import { checkRateLimit, getClientKey } from "@/lib/rateLimit";

const MAX_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes to complete the reset after verifying

const OTP_NOT_VERIFIED_MESSAGE =
  "If you recently requested a code, it may still be arriving; otherwise check the code or request another.";
// Dummy bcrypt work also covers pending, missing, and terminal paths to narrow timing differences

const DUMMY_OTP_HASH = "$2a$10$6YoN6iNmvvPpjS585GoLT./DThikIC8gSE4KNmg5T7EgOVJ.u3usa";

async function compareDummyOtp(otp: string): Promise<void> {
  await bcrypt.compare(otp, DUMMY_OTP_HASH);
}

function otpNotVerifiedResponse() {
  return NextResponse.json(
    {
      code: "OTP_NOT_VERIFIED",
      error: OTP_NOT_VERIFIED_MESSAGE,
    },
    { status: 400 }
  );
}

// POST /api/auth/verify-otp - verify the 6-digit code and, if valid, issue a one-time
// reset token the client must present to /api/auth/reset-password.
export async function POST(req: NextRequest) {
  const ipLimit = await checkRateLimit(
    `verify-otp:${getClientKey(req)}`,
    10,
    60_000
  );
  if (!ipLimit.allowed) {
    if (ipLimit.reason === "STORE_UNAVAILABLE") {
      return NextResponse.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Too many requests, please try again shortly." },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = verifyOtpApiSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase().trim();
  const { otp } = parsed.data;

  const emailLimit = await checkRateLimit(
    `verify-otp-email:${email}`,
    15,
    5 * 60_000
  );
  if (!emailLimit.allowed) {
    if (emailLimit.reason === "STORE_UNAVAILABLE") {
      return NextResponse.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Too many requests, please try again shortly." },
      { status: 429 }
    );
  }

  const now = new Date();
  const record = await prisma.passwordResetOTP.findUnique({
    where: { email },
  });

  if (!record) {
    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }

  if (record.verified || record.expiresAt.getTime() <= now.getTime()) {
    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }

  if (record.deliveryState === "PENDING") {
    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }
  if (record.deliveryState !== "DELIVERED") {
    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }

  if (record.attempts >= MAX_ATTEMPTS) {
    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }

  // Atomically reserve an attempt slot before bcrypt comparison so concurrent
  // requests cannot bypass MAX_ATTEMPTS or target a superseded OTP hash.
  const attemptReserved = await prisma.passwordResetOTP.updateMany({
    where: {
      id: record.id,
      email,
      otpHash: record.otpHash,
      deliveryState: "DELIVERED",
      verified: false,
      attempts: { lt: MAX_ATTEMPTS },
      expiresAt: { gt: now },
    },
    data: { attempts: { increment: 1 } },
  });

  if (attemptReserved.count !== 1) {
    const latest = await prisma.passwordResetOTP
      .findUnique({ where: { email } })
      .catch(() => null);

    if (
      latest &&
      !latest.verified &&
      latest.deliveryState === "PENDING" &&
      latest.expiresAt.getTime() > Date.now()
    ) {
      await compareDummyOtp(otp);
      return otpNotVerifiedResponse();
    }

    if (
      latest &&
      !latest.verified &&
      latest.attempts >= MAX_ATTEMPTS &&
      latest.expiresAt.getTime() > Date.now()
    ) {
      await compareDummyOtp(otp);
      return otpNotVerifiedResponse();
    }

    await compareDummyOtp(otp);
    return otpNotVerifiedResponse();
  }

  const valid = await bcrypt.compare(otp, record.otpHash);
  if (!valid) {
    return otpNotVerifiedResponse();
  }

  const resetToken = crypto.randomBytes(32).toString("hex");
  const resetTokenHash = crypto
    .createHash("sha256")
    .update(resetToken)
    .digest("hex");

  const claimNow = new Date();
  const resetExpiresAt = new Date(claimNow.getTime() + RESET_TOKEN_TTL_MS);

  // Atomically mark verified and bind resetTokenHash only if still unverified
  // for this exact OTP hash so concurrent valid requests can succeed at most once.
  const claimed = await prisma.passwordResetOTP.updateMany({
    where: {
      id: record.id,
      email,
      otpHash: record.otpHash,
      deliveryState: "DELIVERED",
      verified: false,
      expiresAt: { gt: claimNow },
    },
    data: {
      resetTokenHash,
      verified: true,
      expiresAt: resetExpiresAt,
    },
  });

  if (claimed.count !== 1) {
    return otpNotVerifiedResponse();
  }

  return NextResponse.json({ resetToken });
}
