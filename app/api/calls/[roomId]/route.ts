import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";
import { callService } from "@/services/callService";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ roomId: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { roomId } = await params;
  const userId = session.user.id as string;

  const call = await callService.getById(roomId);
  if (!call) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const member = call.participants.some((p: any) => String(p.user) === userId);
  if (!member) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const userIds: string[] = Array.from(
    new Set<string>(
      call.participants
        .map((p: any) => String(p.user))
        .filter((id: string): id is string => isValidUuid(id))
    )
  );

  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, role: true, department: true },
        })
      : [];
  const userMap = new Map(users.map((u) => [u.id, withMongoId(u)]));

  const participants = call.participants.map((p: any) => ({
    ...p,
    user: userMap.get(String(p.user)) ?? { _id: p.user },
  }));

  return NextResponse.json({ ...call, participants });
}
