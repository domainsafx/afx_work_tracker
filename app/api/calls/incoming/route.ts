import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";
import { callService } from "@/services/callService";

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const calls = await callService.listIncomingForUser(session.user.id as string);

  const callerIds = Array.from(
    new Set(
      calls
        .map((c: any) => String(c.initiator))
        .filter((id: string) => isValidUuid(id))
    )
  );

  const callers =
    callerIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: callerIds } },
          select: { id: true, name: true, role: true, department: true },
        })
      : [];
  const callerMap = new Map(callers.map((u) => [u.id, withMongoId(u)]));

  const items = calls.map((c: any) => ({
    ...c,
    caller: callerMap.get(String(c.initiator)),
  }));

  return NextResponse.json({ items });
}
