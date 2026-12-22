import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { resetPasswordSchema } from "@/lib/validations";
import { checkRateLimit, getClientKey } from "@/lib/rateLimit";

const BCRYPT_ROUNDS = 10;
const INVALID_RESET_ERROR = "This reset link has expired or is invalid. Please request a new code.";

class ResetTokenRejectedError extends Error {
  constructor() {
    super(INVALID_RESET_ERROR);
    this.name = "ResetTokenRejectedError";
  }
}

// POST /api/auth/reset-password - final step: atomically consumes the reset token
// issued by /api/auth/verify-otp and updates the user's password in one transaction.
export async function POST(req: NextRequest) {
  const ipLimit = await checkRateLimit(
    `reset-password:${getClientKey(req)}`,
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
  const parsed = resetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase().trim();
  const { resetToken, password } = parsed.data;

  const emailLimit = await checkRateLimit(
    `reset-password-email:${email}`,
    10,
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

  const tokenHash = crypto
    .createHash("sha256")
    .update(resetToken)
    .digest("hex");
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  try {
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { email },
        select: { id: true, isActive: true },
      });

      if (!user || !user.isActive) {
        throw new ResetTokenRejectedError();
      }

      const now = new Date();
      const consumed = await tx.passwordResetOTP.deleteMany({
        where: {
          email,
          verified: true,
          deliveryState: "DELIVERED",
          resetTokenHash: tokenHash,
          expiresAt: { gt: now },
        },
      });

      if (consumed.count !== 1) {
        throw new ResetTokenRejectedError();
      }

      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
    });
  } catch (err) {
    if (err instanceof ResetTokenRejectedError) {
      return NextResponse.json({ error: INVALID_RESET_ERROR }, { status: 400 });
    }
    console.error("[ResetPassword] Failed to complete password reset transaction.");
    return NextResponse.json(
      { error: "Unable to reset password. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: "Password updated. You can now sign in." });
}
