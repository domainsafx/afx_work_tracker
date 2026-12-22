import { prisma } from "@/lib/prisma";
import { withMongoId } from "@/lib/prisma-helpers";

function serializeSettings(row: any) {
  return {
    ...withMongoId(row),
    leaveApprover: row.leaveApproverId ?? undefined,
  };
}

export const settingsService = {
  async get() {
    let settings = await prisma.appSettings.findUnique({
      where: { key: "global" },
    });
    if (!settings) {
      settings = await prisma.appSettings.upsert({
        where: { key: "global" },
        update: {},
        create: { key: "global" },
      });
    }
    return serializeSettings(settings);
  },

  async setLeaveApprover(adminId: string, adminName: string) {
    const updated = await prisma.appSettings.upsert({
      where: { key: "global" },
      update: {
        leaveApproverId: adminId,
        leaveApproverName: adminName,
      },
      create: {
        key: "global",
        leaveApproverId: adminId,
        leaveApproverName: adminName,
      },
    });
    return serializeSettings(updated);
  },
};
