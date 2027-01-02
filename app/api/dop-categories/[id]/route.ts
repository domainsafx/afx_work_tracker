import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  DopCategoryConflictError,
  DopCategoryNotFoundError,
  dopCategoryService,
} from "@/services/dopCategoryService";
import { updateDopCategorySchema } from "@/lib/validations";
import { can } from "@/utils/permissions";

// PATCH /api/dop-categories/:id — update name, code, description, or active status
export async function PATCH(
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
  const parsed = updateDopCategorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const updated = await dopCategoryService.update(id, parsed.data);
    return NextResponse.json(updated);
  } catch (err) {
    if (err instanceof DopCategoryNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof DopCategoryConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}

// DELETE /api/dop-categories/:id — only allowed when unreferenced by users or shoots
export async function DELETE(
  _req: NextRequest,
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
  try {
    await dopCategoryService.delete(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof DopCategoryNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof DopCategoryConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}
