import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { correctionRequestService } from "@/services/correctionRequestService";
import { createCorrectionRequestSchema } from "@/lib/validations";
import type { UserRole } from "@/types";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status") ?? undefined;
  const department = searchParams.get("department") ?? undefined;
  const search = searchParams.get("search") ?? undefined;
  const employeeId = searchParams.get("employeeId") ?? undefined;
  const page = Number(searchParams.get("page") ?? 1);
  const limit = Number(searchParams.get("limit") ?? 20);

  // Strict server-side isolation: EMPLOYEE can only ever query their own requests
  if (role === "EMPLOYEE" && employeeId && employeeId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const result = await correctionRequestService.listRequests(
      { status, department, search, employeeId, page, limit },
      { id: session.user.id, role }
    );

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error("[correction-requests GET]", error);
    return NextResponse.json(
      { error: error?.message || "Failed to load correction requests" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  if (role === "SUPER_ADMIN") {
    return NextResponse.json(
      { error: "Super Admin accounts cannot submit worklog correction requests." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json();
    const parsed = createCorrectionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const created = await correctionRequestService.createRequest(parsed.data, {
      id: session.user.id,
      role,
    });

    return NextResponse.json({ success: true, item: created }, { status: 201 });
  } catch (error: any) {
    const msg = error?.message || "Unable to submit correction request.";
    const status = msg.toLowerCase().includes("already exists") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
