import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  DopCategoryConflictError,
  dopCategoryService,
} from "@/services/dopCategoryService";
import { createDopCategorySchema } from "@/lib/validations";
import { can } from "@/utils/permissions";

// GET /api/dop-categories?all=1 — active categories for any signed-in user;
// `all=1` (Admin/Super Admin) includes inactive categories.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  const { searchParams } = new URL(req.url);
  const includeInactive =
    searchParams.get("all") === "1" && can(role, "MANAGE_DOP_CATEGORIES");

  const items = await dopCategoryService.list(includeInactive);
  return NextResponse.json({ items });
}

// POST /api/dop-categories — Admin / Super Admin create a DOP category
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_DOP_CATEGORIES")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = createDopCategorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const created = await dopCategoryService.create(parsed.data);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    if (err instanceof DopCategoryConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}
