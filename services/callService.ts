import { prisma } from "@/lib/prisma";
import { isUniqueConstraintError, isValidUuid } from "@/lib/prisma-helpers";
import type { CallKind, SignalType } from "@/types";
import { callEvents, CALL_EVENT_TYPES } from "./callEvents";

function serializeCall(row: any) {
  return {
    _id: row.id,
    id: row.id,
    type: row.type,
    callType: row.callType,
    conversation: row.conversationId ?? undefined,
    meeting: row.meetingId ?? undefined,
    initiator: row.initiatorId,
    participants: Array.isArray(row.participants)
      ? row.participants.map((p: any) => ({
          user: p.userId,
          status: p.status,
          joinedAt: p.joinedAt ?? undefined,
          leftAt: p.leftAt ?? undefined,
        }))
      : [],
    status: row.status,
    startedAt: row.startedAt ?? undefined,
    endedAt: row.endedAt ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializeSignal(row: any) {
  return {
    _id: row.id,
    id: row.id,
    call: row.callId,
    from: row.fromId,
    to: row.toId,
    type: row.type,
    payload: row.payload,
    createdAt: row.createdAt,
  };
}

export const callService = {
  /** Starts a 1:1 call — rings the other user. */
  async startDirectCall(input: {
    initiatorId: string;
    targetUserId: string;
    callType: CallKind;
    conversationId?: string;
  }) {
    if (input.initiatorId === input.targetUserId) {
      throw new Error("You can't call yourself");
    }

    if (!isValidUuid(input.targetUserId)) {
      throw new Error("That person isn't available to call right now");
    }

    const target = await prisma.user.findUnique({
      where: { id: input.targetUserId },
      select: { id: true, isActive: true },
    });

    if (!target || !target.isActive) {
      throw new Error("That person isn't available to call right now");
    }

    const existing = await prisma.call.findFirst({
      where: {
        type: "DIRECT",
        status: { in: ["RINGING", "ACTIVE"] },
        AND: [
          { participants: { some: { userId: input.initiatorId } } },
          { participants: { some: { userId: input.targetUserId } } },
        ],
      },
      include: { participants: true },
    });
    if (existing) return serializeCall(existing);

    const now = new Date();
    const call = await prisma.call.create({
      data: {
        type: "DIRECT",
        callType: input.callType,
        conversationId:
          input.conversationId && isValidUuid(input.conversationId)
            ? input.conversationId
            : null,
        initiatorId: input.initiatorId,
        status: "RINGING",
        startedAt: now,
        participants: {
          create: [
            { userId: input.initiatorId, status: "JOINED", joinedAt: now },
            { userId: input.targetUserId, status: "RINGING" },
          ],
        },
      },
      include: { participants: true },
    });

    callEvents.emit(CALL_EVENT_TYPES.INCOMING_CALL, {
      targetUserId: input.targetUserId,
      callId: call.id,
      callType: input.callType,
      initiatorId: input.initiatorId,
    });

    return serializeCall(call);
  },

  /** Joins (or creates) the call room backing an IN_APP meeting. */
  async joinMeetingRoom(input: { meetingId: string; userId: string }) {
    const now = new Date();

    let call = await prisma.call.findFirst({
      where: { meetingId: input.meetingId, status: { not: "ENDED" } },
      include: { participants: true },
    });

    if (!call) {
      try {
        call = await prisma.call.create({
          data: {
            type: "MEETING",
            callType: "VIDEO",
            meetingId: input.meetingId,
            initiatorId: input.userId,
            status: "ACTIVE",
            startedAt: now,
            participants: {
              create: [{ userId: input.userId, status: "JOINED", joinedAt: now }],
            },
          },
          include: { participants: true },
        });
        return serializeCall(call);
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        call = await prisma.call.findFirst({
          where: { meetingId: input.meetingId, status: { not: "ENDED" } },
          include: { participants: true },
        });
        if (!call) throw err;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.callParticipant.upsert({
        where: {
          callId_userId: { callId: call!.id, userId: input.userId },
        },
        update: {
          status: "JOINED",
          joinedAt: now,
          leftAt: null,
        },
        create: {
          callId: call!.id,
          userId: input.userId,
          status: "JOINED",
          joinedAt: now,
        },
      });

      return tx.call.update({
        where: { id: call!.id },
        data: { status: "ACTIVE" },
        include: { participants: true },
      });
    });

    return serializeCall(updated);
  },

  async getById(callId: string) {
    if (!isValidUuid(callId)) return null;
    const call = await prisma.call.findUnique({
      where: { id: callId },
      include: { participants: true },
    });
    return call ? serializeCall(call) : null;
  },

  async isParticipant(callId: string, userId: string) {
    if (!isValidUuid(callId) || !isValidUuid(userId)) return false;
    const part = await prisma.callParticipant.findUnique({
      where: { callId_userId: { callId, userId } },
      select: { userId: true },
    });
    return Boolean(part);
  },

  async listIncomingForUser(userId: string) {
    if (!isValidUuid(userId)) return [];
    const rows = await prisma.call.findMany({
      where: {
        type: "DIRECT",
        status: "RINGING",
        participants: {
          some: { userId, status: "RINGING" },
        },
      },
      include: { participants: true },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeCall);
  },

  async acceptCall(callId: string, userId: string) {
    if (!isValidUuid(callId)) throw new Error("Call not found");

    const updated = await prisma.$transaction(async (tx) => {
      const call = await tx.call.findUnique({
        where: { id: callId },
        include: { participants: true },
      });
      if (!call) throw new Error("Call not found");

      const participant = call.participants.find((p) => p.userId === userId);
      if (!participant) throw new Error("You weren't invited to this call");

      await tx.callParticipant.update({
        where: { callId_userId: { callId, userId } },
        data: { status: "JOINED", joinedAt: new Date() },
      });

      return tx.call.update({
        where: { id: callId },
        data: call.status === "RINGING" ? { status: "ACTIVE" } : {},
        include: { participants: true },
      });
    });

    callEvents.emit(CALL_EVENT_TYPES.CALL_STATE_CHANGED, {
      callId,
      status: updated.status,
    });
    return serializeCall(updated);
  },

  async declineCall(callId: string, userId: string) {
    if (!isValidUuid(callId)) throw new Error("Call not found");
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const call = await tx.call.findUnique({
        where: { id: callId },
        include: { participants: true },
      });
      if (!call) throw new Error("Call not found");

      if (call.participants.some((p) => p.userId === userId)) {
        await tx.callParticipant.update({
          where: { callId_userId: { callId, userId } },
          data: { status: "DECLINED", leftAt: now },
        });
      }

      return tx.call.update({
        where: { id: callId },
        data:
          call.type === "DIRECT"
            ? { status: "ENDED", endedAt: now }
            : {},
        include: { participants: true },
      });
    });

    callEvents.emit(CALL_EVENT_TYPES.CALL_STATE_CHANGED, {
      callId,
      status: updated.status,
    });
    return serializeCall(updated);
  },

  async leaveCall(callId: string, userId: string) {
    if (!isValidUuid(callId)) throw new Error("Call not found");
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const call = await tx.call.findUnique({
        where: { id: callId },
        include: { participants: true },
      });
      if (!call) throw new Error("Call not found");

      if (call.participants.some((p) => p.userId === userId)) {
        await tx.callParticipant.update({
          where: { callId_userId: { callId, userId } },
          data: { status: "LEFT", leftAt: now },
        });
      }

      const anyoneLeft = call.participants.some(
        (p) =>
          p.userId !== userId &&
          (p.status === "JOINED" || p.status === "RINGING")
      );

      const savedCall = await tx.call.update({
        where: { id: callId },
        data:
          !anyoneLeft && call.status !== "ENDED"
            ? { status: "ENDED", endedAt: now }
            : {},
        include: { participants: true },
      });

      await tx.callSignal.deleteMany({ where: { callId } });
      return savedCall;
    });

    callEvents.emit(CALL_EVENT_TYPES.CALL_STATE_CHANGED, {
      callId,
      status: updated.status,
    });
    return serializeCall(updated);
  },

  async endCall(callId: string) {
    if (!isValidUuid(callId)) return null;
    const now = new Date();

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.call.findUnique({
        where: { id: callId },
        select: { id: true },
      });
      if (!existing) return null;

      await tx.callParticipant.updateMany({
        where: {
          callId,
          status: { in: ["JOINED", "RINGING"] },
        },
        data: { status: "LEFT", leftAt: now },
      });

      await tx.callSignal.deleteMany({ where: { callId } });

      return tx.call.update({
        where: { id: callId },
        data: { status: "ENDED", endedAt: now },
        include: { participants: true },
      });
    });

    return updated ? serializeCall(updated) : null;
  },

  /** Relays a WebRTC signaling message to a specific peer. */
  async sendSignal(input: {
    callId: string;
    from: string;
    to: string;
    type: SignalType;
    payload: unknown;
  }) {
    const signal = await prisma.callSignal.create({
      data: {
        callId: input.callId,
        fromId: input.from,
        toId: input.to,
        type: input.type,
        payload: input.payload as any,
      },
    });
    return serializeSignal(signal);
  },

  /** Polled by the recipient: everything addressed to them since their last poll. */
  async listSignalsSince(callId: string, userId: string, since?: string) {
    if (!isValidUuid(callId) || !isValidUuid(userId)) return [];

    const where: any = { callId, toId: userId };
    if (since) where.createdAt = { gt: new Date(since) };

    const rows = await prisma.callSignal.findMany({
      where,
      orderBy: { createdAt: "asc" },
    });
    return rows.map(serializeSignal);
  },
};
