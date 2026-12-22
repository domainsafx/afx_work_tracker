import { prisma } from "@/lib/prisma";
import { isUniqueConstraintError, isValidUuid } from "@/lib/prisma-helpers";
import { sendWhatsAppNotification } from "@/lib/whatsapp";
import type { INotification } from "@/types";

function serializeNotification(row: any) {
  return {
    _id: row.id,
    id: row.id,
    recipient: row.recipientId,
    title: row.title,
    message: row.message,
    type: row.type,
    relatedTask: row.relatedTaskId ?? undefined,
    dedupeKey: row.dedupeKey ?? undefined,
    isRead: row.isRead,
    createdAt: row.createdAt,
  };
}

export const notificationService = {
  async create(input: {
    recipient: string;
    title: string;
    message: string;
    type: INotification["type"];
    relatedTask?: string;
    dedupeKey?: string;
  }) {
    if (input.dedupeKey) {
      const existing = await prisma.notification.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) {
        return serializeNotification(existing);
      }
    }

    let notification;
    try {
      notification = await prisma.notification.create({
        data: {
          recipientId: input.recipient,
          title: input.title,
          message: input.message,
          type: input.type,
          relatedTaskId:
            input.relatedTask && isValidUuid(input.relatedTask)
              ? input.relatedTask
              : null,
          dedupeKey: input.dedupeKey ?? null,
        },
      });
    } catch (err) {
      if (isUniqueConstraintError(err) && input.dedupeKey) {
        const dup = await prisma.notification.findUnique({
          where: { dedupeKey: input.dedupeKey },
        });
        return dup ? serializeNotification(dup) : null;
      }
      throw err;
    }

    // Best-effort WhatsApp delivery, on top of in-app notification.
    try {
      const recipient = await prisma.user.findUnique({
        where: { id: input.recipient },
        select: { phone: true, whatsappOptIn: true, isActive: true },
      });
      if (
        recipient &&
        recipient.isActive &&
        recipient.whatsappOptIn !== false
      ) {
        await sendWhatsAppNotification(
          recipient.phone,
          input.title,
          input.message
        );
      }
    } catch (err) {
      console.error("[notifications] whatsapp dispatch failed", err);
    }

    return serializeNotification(notification);
  },

  async listForUser(userId: string, unreadOnly = false) {
    if (!isValidUuid(userId)) return [];
    const where: Record<string, unknown> = { recipientId: userId };
    if (unreadOnly) where.isRead = false;

    const rows = await prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map(serializeNotification);
  },

  async markRead(id: string, userId: string) {
    if (!isValidUuid(id) || !isValidUuid(userId)) return null;

    const result = await prisma.notification.updateMany({
      where: { id, recipientId: userId },
      data: { isRead: true },
    });

    if (result.count === 0) return null;

    const updated = await prisma.notification.findUnique({ where: { id } });
    return updated ? serializeNotification(updated) : null;
  },

  async markAllRead(userId: string) {
    if (!isValidUuid(userId)) return { count: 0 };
    return prisma.notification.updateMany({
      where: { recipientId: userId, isRead: false },
      data: { isRead: true },
    });
  },
};
