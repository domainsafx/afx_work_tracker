import { prisma } from "@/lib/prisma";
import { isValidUuid } from "@/lib/prisma-helpers";
import { notificationService } from "@/services/notificationService";
import { callService } from "@/services/callService";

export interface CreateMeetingInput {
  title: string;
  description?: string;
  organizer: string;
  participantIds: string[];
  scheduledAt: string;
  durationMinutes: number;
  meetingType: "IN_APP" | "EXTERNAL";
  callType?: "AUDIO" | "VIDEO";
  externalLink?: string;
}

const meetingInclude = {
  participants: { select: { userId: true } },
  calls: {
    select: { id: true },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
};

function serializeMeeting(row: any) {
  return {
    _id: row.id,
    id: row.id,
    title: row.title,
    description: row.description ?? undefined,
    organizer: row.organizerId,
    participants: Array.isArray(row.participants)
      ? row.participants.map((p: any) => p.userId ?? String(p))
      : [],
    scheduledAt: row.scheduledAt,
    durationMinutes: row.durationMinutes,
    meetingType: row.meetingType,
    callType: row.callType,
    externalLink: row.externalLink ?? undefined,
    status: row.status,
    call: row.calls?.[0]?.id ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const meetingService = {
  /** Meetings where the user is either the organizer or an invitee. */
  async listForUser(
    userId: string,
    opts: { from?: string; to?: string } = {}
  ) {
    if (!isValidUuid(userId)) return [];

    const where: any = {
      OR: [{ organizerId: userId }, { participants: { some: { userId } } }],
    };

    if (opts.from || opts.to) {
      where.scheduledAt = {
        ...(opts.from ? { gte: new Date(opts.from) } : {}),
        ...(opts.to ? { lte: new Date(opts.to) } : {}),
      };
    }

    const rows = await prisma.meeting.findMany({
      where,
      include: meetingInclude,
      orderBy: { scheduledAt: "asc" },
    });
    return rows.map(serializeMeeting);
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.meeting.findUnique({
      where: { id },
      include: meetingInclude,
    });
    return row ? serializeMeeting(row) : null;
  },

  async create(input: CreateMeetingInput) {
    const participants = Array.from(
      new Set(
        input.participantIds.filter(
          (id) => id !== input.organizer && isValidUuid(id)
        )
      )
    );

    const meeting = await prisma.meeting.create({
      data: {
        title: input.title.trim(),
        description: input.description?.trim() || null,
        organizerId: input.organizer,
        scheduledAt: new Date(input.scheduledAt),
        durationMinutes: input.durationMinutes,
        meetingType: input.meetingType,
        callType: input.callType ?? "VIDEO",
        externalLink:
          input.meetingType === "EXTERNAL"
            ? input.externalLink?.trim() || null
            : null,
        ...(participants.length > 0
          ? {
              participants: {
                createMany: {
                  data: participants.map((userId) => ({ userId })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
      include: meetingInclude,
    });

    await Promise.all(
      participants.map((userId) =>
        notificationService.create({
          recipient: userId,
          title: "New meeting scheduled",
          message: `${input.title} — ${new Date(
            input.scheduledAt
          ).toLocaleString()}`,
          type: "MEETING_SCHEDULED",
        })
      )
    );

    return serializeMeeting(meeting);
  },

  async cancel(id: string, requestedBy: string) {
    if (!isValidUuid(id)) {
      throw new Error("Only the organizer can cancel this meeting");
    }

    const meeting = await prisma.meeting.findFirst({
      where: { id, organizerId: requestedBy },
      include: meetingInclude,
    });
    if (!meeting) throw new Error("Only the organizer can cancel this meeting");

    const updated = await prisma.meeting.update({
      where: { id },
      data: { status: "CANCELLED" },
      include: meetingInclude,
    });

    await Promise.all(
      meeting.participants.map((p) =>
        notificationService.create({
          recipient: p.userId,
          title: "Meeting cancelled",
          message: `${meeting.title} has been cancelled`,
          type: "MEETING_CANCELLED",
        })
      )
    );

    return serializeMeeting(updated);
  },

  /**
   * Called when a participant or organizer hits Join on an IN_APP meeting.
   */
  async joinCallRoom(meetingId: string, userId: string) {
    if (!isValidUuid(meetingId)) throw new Error("Meeting not found");

    const meeting = await prisma.meeting.findUnique({
      where: { id: meetingId },
      include: { participants: { select: { userId: true } } },
    });
    if (!meeting) throw new Error("Meeting not found");
    if (meeting.meetingType !== "IN_APP") {
      throw new Error("This meeting uses an external link");
    }

    const isInvited =
      meeting.organizerId === userId ||
      meeting.participants.some((p) => p.userId === userId);
    if (!isInvited) throw new Error("You are not invited to this meeting");

    if (meeting.status === "CANCELLED") {
      throw new Error("This meeting was cancelled");
    }
    if (meeting.status === "COMPLETED") {
      throw new Error("This meeting has already ended");
    }

    const call = await callService.joinMeetingRoom({
      meetingId: meeting.id,
      userId,
    });

    if (meeting.status === "SCHEDULED") {
      await prisma.meeting.update({
        where: { id: meetingId },
        data: { status: "ONGOING" },
      });
    }

    return call;
  },

  async endMeeting(meetingId: string, requestedBy: string) {
    if (!isValidUuid(meetingId)) {
      throw new Error("Only the organizer can end this meeting");
    }

    const meeting = await prisma.meeting.findFirst({
      where: { id: meetingId, organizerId: requestedBy },
      include: meetingInclude,
    });
    if (!meeting) throw new Error("Only the organizer can end this meeting");

    const updated = await prisma.meeting.update({
      where: { id: meetingId },
      data: { status: "COMPLETED" },
      include: meetingInclude,
    });

    const activeCallId = meeting.calls?.[0]?.id;
    if (activeCallId) {
      await callService.endCall(activeCallId);
    }

    return serializeMeeting(updated);
  },
};
