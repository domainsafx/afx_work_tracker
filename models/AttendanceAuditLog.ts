import mongoose, { Schema, Document, Model } from "mongoose";

export type AttendanceAuditAction =
  | "AUTO_MARKED_LEAVE"
  | "WORKLOG_PRESENT"
  | "LEAVE_APPROVED"
  | "CORRECTION_APPROVED"
  | "CORRECTION_REJECTED";

export interface IAttendanceAuditLogDoc extends Document {
  attendance?: mongoose.Types.ObjectId | null;
  employee: mongoose.Types.ObjectId;
  employeeName: string;
  date: Date;
  dateKey: string;
  actor?: mongoose.Types.ObjectId | null;
  actorName: string;
  actorRole: "SYSTEM" | "SUPER_ADMIN" | "ADMIN" | "EMPLOYEE";
  action: AttendanceAuditAction;
  source: string;
  previousStatus: string;
  newStatus: string;
  reason: string;
  correctionRequest?: mongoose.Types.ObjectId | null;
  workLog?: mongoose.Types.ObjectId | null;
  occurredAt: Date;
}

const AttendanceAuditLogSchema = new Schema<IAttendanceAuditLogDoc>(
  {
    attendance: {
      type: Schema.Types.ObjectId,
      ref: "Attendance",
      default: null,
      index: true,
    },
    employee: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    employeeName: {
      type: String,
      required: true,
      trim: true,
    },
    date: {
      type: Date,
      required: true,
    },
    dateKey: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    actor: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorName: {
      type: String,
      required: true,
      trim: true,
    },
    actorRole: {
      type: String,
      enum: ["SYSTEM", "SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
      required: true,
    },
    action: {
      type: String,
      enum: [
        "AUTO_MARKED_LEAVE",
        "WORKLOG_PRESENT",
        "LEAVE_APPROVED",
        "CORRECTION_APPROVED",
        "CORRECTION_REJECTED",
      ],
      required: true,
      index: true,
    },
    source: {
      type: String,
      required: true,
      trim: true,
    },
    previousStatus: {
      type: String,
      required: true,
      trim: true,
    },
    newStatus: {
      type: String,
      required: true,
      trim: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    correctionRequest: {
      type: Schema.Types.ObjectId,
      ref: "WorkLogCorrectionRequest",
      default: null,
    },
    workLog: {
      type: Schema.Types.ObjectId,
      ref: "WorkLog",
      default: null,
    },
    occurredAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

AttendanceAuditLogSchema.index({ employee: 1, dateKey: 1, occurredAt: 1 });
AttendanceAuditLogSchema.index({ dateKey: 1, action: 1 });

export const AttendanceAuditLog: Model<IAttendanceAuditLogDoc> =
  mongoose.models.AttendanceAuditLog ||
  mongoose.model<IAttendanceAuditLogDoc>("AttendanceAuditLog", AttendanceAuditLogSchema);

export default AttendanceAuditLog;
