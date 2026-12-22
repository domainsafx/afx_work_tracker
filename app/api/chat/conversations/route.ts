import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";
import { chatService } from "@/services/chatService";
import { z } from "zod";

// GET /api/chat/conversations - the current user's own conversations
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id as string;
  const conversations = await chatService.listConversationsForUser(userId);

  const otherUserIds = Array.from(
    new Set(
      conversations
        .filter((c: any) => c.type === "DIRECT")
        .flatMap((c: any) => c.participants.map((p: any) => p.toString()))
        .filter((id: string) => id !== userId && isValidUuid(id))
    )
  );

  const otherUsers =
    otherUserIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: otherUserIds } },
          select: {
            id: true,
            name: true,
            role: true,
            department: true,
            isActive: true,
          },
        })
      : [];
  const userMap = new Map(otherUsers.map((u) => [u.id, withMongoId(u)]));

  const unreadMap = await chatService.unreadCountsForUser(
    conversations.map((c: any) => c._id.toString()),
    userId
  );

  const items = conversations.map((c: any) => {
    const isDirect = c.type === "DIRECT";
    const otherId = isDirect
      ? c.participants.map((p: any) => p.toString()).find((id: string) => id !== userId)
      : undefined;
    const other = otherId ? userMap.get(otherId) : undefined;

    return {
      ...c,
      displayName: isDirect
        ? other?.name ?? "Unknown user"
        : c.name ?? "Company Group",
      otherParticipant: other
        ? {
            _id: other._id,
            name: other.name,
            role: other.role,
            department: other.department,
            isActive: other.isActive,
          }
        : undefined,
      unreadCount: unreadMap[c._id.toString()] ?? 0,
    };
  });

  return NextResponse.json({ items });
}

const startConversationSchema = z.object({
  userId: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = startConversationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const convo = await chatService.getOrCreateDirectConversation(
      session.user.id as string,
      parsed.data.userId
    );
    return NextResponse.json(convo, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message ?? "Could not start conversation" },
      { status: 400 }
    );
  }
}
