import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { workLogService } from "@/services/workLogServices";
import type { UserRole } from "@/types";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  if (role !== "SUPER_ADMIN" && role !== "ADMIN") {
    return NextResponse.json(
      { error: "Forbidden: only Admin or Super Admin can view team recent worklogs." },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search") ?? undefined;
  const department = searchParams.get("department") ?? undefined;
  const date = searchParams.get("date") ?? undefined;
  const startDate = searchParams.get("startDate") ?? undefined;
  const endDate = searchParams.get("endDate") ?? undefined;
  const page = Number(searchParams.get("page") ?? 1);
  const limit = Number(searchParams.get("limit") ?? 30);

  try {
    const result = await workLogService.getRecentByEmployee(
      { search, department, date, startDate, endDate, page, limit },
      { id: session.user.id, role }
    );

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    if (error?.message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    console.error("[recent-worklogs]", error);
    return NextResponse.json(
      { error: "Unable to fetch recent worklogs." },
      { status: 500 }
    );
  }
}
