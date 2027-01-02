import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  ShootConflictError,
  ShootNotFoundError,
  ShootValidationError,
  shootLogService,
} from "@/services/shootLogService";
import { updateShootLogSchema } from "@/lib/validations";
import { can, canViewShootLogOf } from "@/utils/permissions";

// GET /api/shoots/:id
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  const userId = session.user.id as string;
  const { id } = await params;

  const log = await shootLogService.findById(id);
  if (!log) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const allowed = canViewShootLogOf(
    role,
    userId,
    String(log.takenBy),
    log.takenByRole
  );
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  return NextResponse.json(log);
}

// PATCH /api/shoots/:id — reschedule, reassign DOP crew, or cancel shoot
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role;
  const userId = session.user.id as string;
  const { id } = await params;

  const existing = await shootLogService.findById(id);
  if (!existing) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const canManage =
    can(role, "ADD_SHOOT_TO_CALENDAR") ||
    canViewShootLogOf(role, userId, String(existing.takenBy), existing.takenByRole);
  if (!canManage) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateShootLogSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const updated = await shootLogService.update(id, parsed.data, {
      id: userId,
      name: session.user.name ?? "User",
    });
    return NextResponse.json(updated);
  } catch (err: any) {
    if (err instanceof ShootNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    if (err instanceof ShootConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof ShootValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: err.message ?? "Failed to update shoot" },
      { status: 400 }
    );
  }
}
