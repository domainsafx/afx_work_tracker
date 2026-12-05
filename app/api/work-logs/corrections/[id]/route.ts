import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { correctionRequestService } from "@/services/correctionRequestService";
import { reviewCorrectionRequestSchema } from "@/lib/validations";
import { canReviewCorrectionOf } from "@/utils/permissions";
import type { UserRole } from "@/types";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const role = (session.user as any).role as UserRole;
  const reqDoc = await correctionRequestService.findById(id);

  if (!reqDoc) {
    return NextResponse.json({ error: "Correction request not found" }, { status: 404 });
  }

  const isOwner = String(reqDoc.employee) === session.user.id;
  const canViewAsReviewer =
    role === "SUPER_ADMIN" || (role === "ADMIN" && reqDoc.employeeRole === "EMPLOYEE");

  if (!isOwner && !canViewAsReviewer) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json({ success: true, item: reqDoc });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const role = (session.user as any).role as UserRole;

  try {
    const body = await req.json();

    // Handle employee self-cancellation
    if (body?.action === "CANCEL" || body?.status === "CANCELLED") {
      const cancelled = await correctionRequestService.cancelRequest(id, session.user.id);
      return NextResponse.json({ success: true, item: cancelled });
    }

    const existing = await correctionRequestService.findById(id);
    if (!existing) {
      return NextResponse.json({ error: "Correction request not found" }, { status: 404 });
    }

    // Strict RBAC + no self-approval check
    if (
      !canReviewCorrectionOf(
        role,
        session.user.id,
        String(existing.employee),
        existing.employeeRole
      )
    ) {
      return NextResponse.json(
        { error: "Forbidden: you are not authorized to review this correction request." },
        { status: 403 }
      );
    }

    const parsed = reviewCorrectionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const reviewed = await correctionRequestService.reviewRequest(id, parsed.data, {
      id: session.user.id,
      name: session.user.name ?? "Admin",
      role,
    });

    return NextResponse.json({ success: true, item: reviewed });
  } catch (error: any) {
    const msg = error?.message || "Failed to update correction request";
    if (msg.startsWith("FORBIDDEN")) {
      return NextResponse.json({ error: msg }, { status: 403 });
    }
    if (msg.startsWith("NOT_FOUND")) {
      return NextResponse.json({ error: msg }, { status: 404 });
    }
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
