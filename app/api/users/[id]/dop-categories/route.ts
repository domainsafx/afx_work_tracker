import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  DopCategoryConflictError,
  DopCategoryNotFoundError,
  DopCategoryValidationError,
  dopCategoryService,
} from "@/services/dopCategoryService";
import {
  addUserDopCategorySchema,
  userDopCategoriesUpdateSchema,
} from "@/lib/validations";
import { can } from "@/utils/permissions";

function handleError(err: unknown) {
  if (err instanceof DopCategoryNotFoundError) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (err instanceof DopCategoryConflictError) {
    return NextResponse.json({ error: err.message }, { status: 409 });
  }
  if (err instanceof DopCategoryValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  throw err;
}

// GET /api/users/:id/dop-categories
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  const { id } = await params;
  if (session.user.id !== id && !can(role, "MANAGE_DOP_CATEGORIES")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const items = await dopCategoryService.getUserCategories(id);
    return NextResponse.json({ items });
  } catch (err) {
    return handleError(err);
  }
}

// PUT /api/users/:id/dop-categories — replace employee DOP categories atomically
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_DOP_CATEGORIES")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = userDopCategoriesUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const items = await dopCategoryService.setUserCategories(
      id,
      parsed.data.categoryIds
    );
    return NextResponse.json({ items });
  } catch (err) {
    return handleError(err);
  }
}

// POST /api/users/:id/dop-categories — assign one DOP category
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_DOP_CATEGORIES")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const parsed = addUserDopCategorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const items = await dopCategoryService.addUserCategory(
      id,
      parsed.data.dopCategoryId
    );
    return NextResponse.json({ items }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

// DELETE /api/users/:id/dop-categories?dopCategoryId=...
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_DOP_CATEGORIES")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const dopCategoryId = new URL(req.url).searchParams.get("dopCategoryId") ?? "";
  if (!dopCategoryId) {
    return NextResponse.json(
      { error: "dopCategoryId query parameter is required" },
      { status: 400 }
    );
  }

  try {
    const items = await dopCategoryService.removeUserCategory(id, dopCategoryId);
    return NextResponse.json({ items });
  } catch (err) {
    return handleError(err);
  }
}
