import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  DopCategoryValidationError,
  dopCategoryService,
} from "@/services/dopCategoryService";
import { eligibleCrewQuerySchema } from "@/lib/validations";
import { can } from "@/utils/permissions";

// GET /api/shoots/eligible-members?startDate=...&endDate=...&startAt=...&endAt=...&dopCategoryId=...&dopCategoryIds=id1,id2&excludeShootId=...
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "CREATE_SHOOT_LOG") && !can(role, "ADD_SHOOT_TO_CALENDAR")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const parsed = eligibleCrewQuerySchema.safeParse({
    startDate: searchParams.get("startDate") ?? undefined,
    endDate: searchParams.get("endDate") ?? undefined,
    startAt: searchParams.get("startAt") ?? undefined,
    endAt: searchParams.get("endAt") ?? undefined,
    dopCategoryId: searchParams.get("dopCategoryId") ?? undefined,
    dopCategoryIds: searchParams.get("dopCategoryIds") ?? undefined,
    excludeShootId: searchParams.get("excludeShootId") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const dopCategoryIds: string[] = [];
  if (parsed.data.dopCategoryId) dopCategoryIds.push(parsed.data.dopCategoryId);
  if (parsed.data.dopCategoryIds) {
    for (const part of parsed.data.dopCategoryIds.split(",")) {
      const trimmed = part.trim();
      if (trimmed) dopCategoryIds.push(trimmed);
    }
  }

  try {
    const isAdminViewer =
      role === "SUPER_ADMIN" ||
      role === "ADMIN" ||
      can(role, "ADD_SHOOT_TO_CALENDAR");
    const result = await dopCategoryService.findEligibleCrew({
      shootDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
      startAt: parsed.data.startAt,
      endAt: parsed.data.endAt,
      dopCategoryIds: dopCategoryIds.length > 0 ? dopCategoryIds : undefined,
      excludeShootId: parsed.data.excludeShootId,
      includeAdminDetails: isAdminViewer,
    });
    return NextResponse.json(result);
  } catch (err: any) {
    if (err instanceof DopCategoryValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: err.message ?? "Invalid eligible crew query" },
      { status: 400 }
    );
  }
}
