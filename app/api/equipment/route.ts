import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { equipmentService } from "@/services/equipmentService";
import { createEquipmentSchema, equipmentAvailabilityQuerySchema } from "@/lib/validations";
import { can } from "@/utils/permissions";

// GET /api/equipment?all=1&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD — everyone can view the catalog;
// `all=1` (Admin/Super Admin only) also includes retired items for the management view.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const role = (session.user as any).role;
  const { searchParams } = new URL(req.url);
  const queryParsed = equipmentAvailabilityQuerySchema.safeParse({
    all: searchParams.get("all") ?? undefined,
    startDate: searchParams.get("startDate") ?? undefined,
    endDate: searchParams.get("endDate") ?? undefined,
    startAt: searchParams.get("startAt") ?? undefined,
    endAt: searchParams.get("endAt") ?? undefined,
    excludeShootId: searchParams.get("excludeShootId") ?? undefined,
  });
  if (!queryParsed.success) {
    return NextResponse.json({ error: queryParsed.error.flatten() }, { status: 400 });
  }

  const wantsAll = queryParsed.data.all === "1";
  const includeInactive = wantsAll && can(role, "MANAGE_EQUIPMENT");

  try {
    const items = await equipmentService.list(includeInactive, {
      shootDate: queryParsed.data.startDate,
      endDate: queryParsed.data.endDate,
      startAt: queryParsed.data.startAt,
      endAt: queryParsed.data.endAt,
      excludeShootId: queryParsed.data.excludeShootId,
    });
    return NextResponse.json({ items });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message ?? "Invalid equipment availability window" },
      { status: 400 }
    );
  }
}

// POST /api/equipment — Admin/Super Admin add a new item to the catalog
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const role = (session.user as any).role;
  if (!can(role, "MANAGE_EQUIPMENT")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const parsed = createEquipmentSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });

  const item = await equipmentService.create({
    ...parsed.data,
    createdBy: session.user.id as string,
    createdByName: session.user.name ?? "Admin",
  });

  return NextResponse.json(item, { status: 201 });
}
