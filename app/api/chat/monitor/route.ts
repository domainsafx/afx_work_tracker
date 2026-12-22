import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";
import { chatService } from "@/services/chatService";
import { canMonitorChats } from "@/utils/permissions";
import type { UserRole } from "@/types";

// GET /api/chat/monitor - oversight list.
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  if (!canMonitorChats(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const conversations = await chatService.listMonitorConversations(role);

  const allUserIds = Array.from(
    new Set(
      conversations
        .flatMap((c: any) => c.participants.map((p: any) => p.toString()))
        .filter((id: string) => isValidUuid(id))
    )
  );

  const users =
    allUserIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: allUserIds } },
          select: {
            id: true,
            name: true,
            role: true,
            department: true,
            isActive: true,
          },
        })
      : [];
  const userMap = new Map(users.map((u) => [u.id, withMongoId(u)]));

  const items = conversations.map((c: any) => {
    const participantDetails = c.participants
      .map((p: any) => userMap.get(p.toString()))
      .filter(Boolean);

    const isDirect = c.type === "DIRECT";
    const displayName = isDirect
      ? participantDetails.map((u: any) => u.name).join(" & ") || "Direct chat"
      : c.name ?? "Company Group";

    return { ...c, displayName, participantDetails };
  });

  return NextResponse.json({ items });
}
