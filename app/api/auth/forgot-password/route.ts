import { NextRequest, NextResponse } from "next/server";
import { enqueuePasswordResetRequest } from "@/lib/passwordResetOutbox";
import { forgotPasswordSchema } from "@/lib/validations";
import { checkRateLimit, getClientKey } from "@/lib/rateLimit";

export const runtime = "nodejs";

const ACCEPTED_MESSAGE =
  "If an account exists for that email, we'll send a verification code shortly.";

function rateLimitResponse(reason?: "LIMIT_EXCEEDED" | "STORE_UNAVAILABLE") {
  if (reason === "STORE_UNAVAILABLE") {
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

// Every syntactically valid request persists the same generic job. Account
// lookup, OTP creation, and SMTP delivery happen later in the supervised worker.
export async function POST(req: NextRequest) {
  const ipLimit = await checkRateLimit(
    `forgot-password:${getClientKey(req)}`,
    5,
    60_000
  );
  if (!ipLimit.allowed) return rateLimitResponse(ipLimit.reason);

  const body = await req.json().catch(() => null);
  const parsed = forgotPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase().trim();

  const emailLimit = await checkRateLimit(
    `forgot-password-email:${email}`,
    3,
    5 * 60_000
  );
  if (!emailLimit.allowed) return rateLimitResponse(emailLimit.reason);

  try {
    await enqueuePasswordResetRequest(email);
  } catch {
    // The failure is independent of account state and never includes the email.
    console.error("[ForgotPassword] Could not persist a reset request.");
    return NextResponse.json(
      { error: "Service temporarily unavailable. Please try again shortly." },
      { status: 503 }
    );
  }

  return NextResponse.json({ message: ACCEPTED_MESSAGE }, { status: 202 });
}
