import { prisma } from "@/lib/prisma";
import {
  isUniqueConstraintError,
  isValidUuid,
  withMongoId,
} from "@/lib/prisma-helpers";
import type { UserRole } from "@/types";

const GLOBAL_GROUP_NAME = "Company Group";

function serializeConversation(row: any) {
  return {
    _id: row.id,
    id: row.id,
    type: row.type,
    isGlobal: row.isGlobal,
    name: row.name ?? undefined,
    participants: Array.isArray(row.participants)
      ? row.participants.map((p: any) => p.userId ?? String(p))
      : [],
    createdBy: row.createdById ?? undefined,
    lastMessageText: row.lastMessageText,
    lastMessageAt: row.lastMessageAt ?? undefined,
    lastMessageBy: row.lastMessageById ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializeMessage(row: any) {
  return {
    _id: row.id,
    id: row.id,
    conversation: row.conversationId,
    sender: row.senderId,
    content: row.content,
    readBy: Array.isArray(row.readReceipts)
      ? row.readReceipts.map((r: any) => r.userId ?? String(r))
      : [],
    createdAt: row.createdAt,
  };
}

export const chatService = {
  /**
   * Fetches or creates the single company-wide global group and syncs active members.
   */
  async ensureGlobalGroup() {
    const activeUsers = await prisma.user.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    const activeUserIds = activeUsers.map((u) => u.id);

    let group = await prisma.conversation.findFirst({
      where: { isGlobal: true },
      include: { participants: { select: { userId: true } } },
    });

    if (!group) {
      try {
        group = await prisma.conversation.create({
          data: {
            type: "GROUP",
            isGlobal: true,
            name: GLOBAL_GROUP_NAME,
            participants: {
              createMany: {
                data: activeUserIds.map((userId) => ({ userId })),
                skipDuplicates: true,
              },
            },
          },
          include: { participants: { select: { userId: true } } },
        });
        return serializeConversation(group);
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        group = await prisma.conversation.findFirst({
          where: { isGlobal: true },
          include: { participants: { select: { userId: true } } },
        });
        if (!group) throw err;
      }
    }

    const existing = new Set(group.participants.map((p) => p.userId));
    const missing = activeUserIds.filter((id) => !existing.has(id));

    if (missing.length > 0) {
      await prisma.conversationParticipant.createMany({
        data: missing.map((userId) => ({
          conversationId: group!.id,
          userId,
        })),
        skipDuplicates: true,
      });

      group = await prisma.conversation.findUnique({
        where: { id: group.id },
        include: { participants: { select: { userId: true } } },
      });
    }

    return serializeConversation(group!);
  },

  /** All active users except the given one. */
  async listContacts(excludeUserId: string) {
    const rows = await prisma.user.findMany({
      where: {
        isActive: true,
        ...(isValidUuid(excludeUserId) ? { id: { not: excludeUserId } } : {}),
      },
      select: {
        id: true,
        name: true,
        role: true,
        department: true,
        isActive: true,
      },
      orderBy: { name: "asc" },
    });
    return rows.map(withMongoId);
  },

  /** Finds or creates a 1:1 conversation between two users. */
  async getOrCreateDirectConversation(userId: string, otherUserId: string) {
    if (userId === otherUserId) {
      throw new Error("Cannot start a conversation with yourself");
    }

    if (!isValidUuid(otherUserId)) {
      throw new Error("That user is not available to message");
    }

    const other = await prisma.user.findUnique({
      where: { id: otherUserId },
      select: { id: true, isActive: true },
    });

    if (!other || !other.isActive) {
      throw new Error("That user is not available to message");
    }

    let convo = await prisma.conversation.findFirst({
      where: {
        type: "DIRECT",
        AND: [
          { participants: { some: { userId } } },
          { participants: { some: { userId: otherUserId } } },
          { participants: { none: { userId: { notIn: [userId, otherUserId] } } } },
        ],
      },
      include: { participants: { select: { userId: true } } },
    });

    if (!convo) {
      convo = await prisma.conversation.create({
        data: {
          type: "DIRECT",
          createdById: userId,
          participants: {
            createMany: {
              data: [{ userId }, { userId: otherUserId }],
              skipDuplicates: true,
            },
          },
        },
        include: { participants: { select: { userId: true } } },
      });
    }

    return serializeConversation(convo);
  },

  async listConversationsForUser(userId: string) {
    if (!isValidUuid(userId)) return [];
    await this.ensureGlobalGroup();

    const rows = await prisma.conversation.findMany({
      where: {
        participants: { some: { userId } },
      },
      include: { participants: { select: { userId: true } } },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    });

    return rows.map(serializeConversation);
  },

  async getConversationById(conversationId: string) {
    if (!isValidUuid(conversationId)) return null;
    const row = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { participants: { select: { userId: true } } },
    });
    return row ? serializeConversation(row) : null;
  },

  async isParticipant(conversationId: string, userId: string) {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return false;
    const participant = await prisma.conversationParticipant.findUnique({
      where: {
        conversationId_userId: { conversationId, userId },
      },
      select: { userId: true },
    });
    return Boolean(participant);
  },

  async canMonitorConversation(
    conversationId: string,
    viewerRole: UserRole | undefined
  ) {
    if (viewerRole === "SUPER_ADMIN") return true;
    if (viewerRole !== "ADMIN") return false;
    if (!isValidUuid(conversationId)) return false;

    const convo = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        isGlobal: true,
        participants: {
          select: { user: { select: { role: true } } },
        },
      },
    });
    if (!convo) return false;
    if (convo.isGlobal) return true;

    return convo.participants.some((p) => p.user.role === "EMPLOYEE");
  },

  async listMonitorConversations(viewerRole: UserRole) {
    await this.ensureGlobalGroup();

    if (viewerRole === "SUPER_ADMIN") {
      const rows = await prisma.conversation.findMany({
        include: { participants: { select: { userId: true } } },
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      });
      return rows.map(serializeConversation);
    }

    const rows = await prisma.conversation.findMany({
      where: {
        OR: [
          { isGlobal: true },
          { participants: { some: { user: { role: "EMPLOYEE" } } } },
        ],
      },
      include: { participants: { select: { userId: true } } },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
    });

    return rows.map(serializeConversation);
  },

  async listMessages(
    conversationId: string,
    opts: { before?: string; limit?: number } = {}
  ) {
    if (!isValidUuid(conversationId)) return [];
    const { before, limit = 50 } = opts;

    const where: Record<string, unknown> = { conversationId };
    if (before) where.createdAt = { lt: new Date(before) };

    const items = await prisma.message.findMany({
      where,
      include: { readReceipts: { select: { userId: true } } },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return items.reverse().map(serializeMessage);
  },

  async sendMessage(
    conversationId: string,
    senderId: string,
    content: string
  ) {
    const trimmed = content.trim();
    if (!trimmed) throw new Error("Message cannot be empty");

    const message = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversationId,
          senderId,
          content: trimmed,
          readReceipts: {
            create: { userId: senderId },
          },
        },
        include: { readReceipts: { select: { userId: true } } },
      });

      await tx.conversation.update({
        where: { id: conversationId },
        data: {
          lastMessageText: trimmed.slice(0, 200),
          lastMessageAt: created.createdAt,
          lastMessageById: senderId,
        },
      });

      return created;
    });

    return serializeMessage(message);
  },

  async markConversationRead(conversationId: string, userId: string) {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return;
    await prisma.$executeRaw`
      INSERT INTO "message_read_receipts" ("messageId", "userId", "readAt")
      SELECT "id", ${userId}::uuid, NOW()
      FROM "messages"
      WHERE "conversationId" = ${conversationId}::uuid
      ON CONFLICT ("messageId", "userId") DO NOTHING
    `;
  },

  async unreadCountForConversation(conversationId: string, userId: string) {
    if (!isValidUuid(conversationId) || !isValidUuid(userId)) return 0;
    return prisma.message.count({
      where: {
        conversationId,
        senderId: { not: userId },
        readReceipts: { none: { userId } },
      },
    });
  },

  /** Unread counts for a batch of conversations in a single SQL GROUP BY query. */
  async unreadCountsForUser(conversationIds: string[], userId: string) {
    const validIds = conversationIds.filter(isValidUuid);
    if (validIds.length === 0 || !isValidUuid(userId)) return {};

    const rows = await prisma.message.groupBy({
      by: ["conversationId"],
      where: {
        conversationId: { in: validIds },
        senderId: { not: userId },
        readReceipts: { none: { userId } },
      },
      _count: { _all: true },
    });

    const map: Record<string, number> = {};
    for (const row of rows) {
      map[row.conversationId] = row._count._all;
    }
    return map;
  },
};
