import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { can } from "@/utils/permissions";
import { getLoginSummary, getLoginHistory } from "@/services/loginActivityService";
import type { UserRole } from "@/types";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  if (!can(role, "VIEW_LOGIN_ACTIVITY")) {
    return NextResponse.json({ error: "Forbidden: insufficient permissions" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const view = searchParams.get("view") || "summary";
  const userId = searchParams.get("userId") || undefined;
  const search = searchParams.get("search") || undefined;
  const department = searchParams.get("department") || undefined;
  const filterRole = searchParams.get("role") || undefined;
  const startDate = searchParams.get("startDate") || undefined;
  const endDate = searchParams.get("endDate") || undefined;
  const page = Number(searchParams.get("page") || 1);
  const limit = Number(searchParams.get("limit") || 20);

  try {
    if (view === "history" || userId) {
      const result = await getLoginHistory({
        userId,
        search,
        department,
        role: filterRole,
        startDate,
        endDate,
        page,
        limit,
        requestingUserRole: role,
        requestingUserId: session.user.id,
      });
      return NextResponse.json({ success: true, ...result });
    }

    const result = await getLoginSummary({
      search,
      department,
      role: filterRole,
      startDate,
      endDate,
      page,
      limit,
      requestingUserRole: role,
      requestingUserId: session.user.id,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    if (error?.message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden: access restricted" }, { status: 403 });
    }
    if (error?.message === "USER_NOT_FOUND") {
      return NextResponse.json({ error: "Target user not found" }, { status: 404 });
    }

    console.error("Login activity fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch login activity" }, { status: 500 });
  }
}
