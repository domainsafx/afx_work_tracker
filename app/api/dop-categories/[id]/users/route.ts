import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  DopCategoryNotFoundError,
  dopCategoryService,
} from "@/services/dopCategoryService";
import { can } from "@/utils/permissions";

// GET /api/dop-categories/:id/users?includeInactive=1 — list employees with a DOP category
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_DOP_CATEGORIES") && !can(role, "ADD_SHOOT_TO_CALENDAR")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const includeInactive =
    new URL(req.url).searchParams.get("includeInactive") === "1" &&
    can(role, "VIEW_ALL_EMPLOYEES");

  try {
    const result = await dopCategoryService.listUsersByCategory(id, includeInactive);
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof DopCategoryNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    throw err;
  }
}
