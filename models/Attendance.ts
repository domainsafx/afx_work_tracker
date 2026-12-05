import mongoose, { Schema, Document, Model } from "mongoose";

export type AttendanceStatus = "PRESENT" | "LEAVE";

export type AttendanceSource =
  | "WORKLOG_SUBMISSION"
  | "AUTO_WORKLOG_MISSING"
  | "APPROVED_LEAVE_REQUEST"
  | "CORRECTION_APPROVAL";

export interface IAttendanceDoc extends Document {
  employee: mongoose.Types.ObjectId;
  employeeName: string;
  employeeCode?: string;
  department?: string;
  date: Date;
  dateKey: string; // YYYY-MM-DD in Asia/Kolkata (IST)
  status: AttendanceStatus;
  source: AttendanceSource;
  workLog?: mongoose.Types.ObjectId | null;
  leaveRequest?: mongoose.Types.ObjectId | null;
  correctionRequest?: mongoose.Types.ObjectId | null;
  approvedBy?: mongoose.Types.ObjectId | null;
  approvedByName?: string;
  markedAt: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AttendanceSchema = new Schema<IAttendanceDoc>(
  {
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
    employeeCode: {
      type: String,
      trim: true,
    },
    department: {
      type: String,
      trim: true,
      index: true,
    },
    date: {
      type: Date,
      required: true,
      index: true,
    },
    dateKey: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["PRESENT", "LEAVE"],
      required: true,
      index: true,
    },
    source: {
      type: String,
      enum: [
        "WORKLOG_SUBMISSION",
        "AUTO_WORKLOG_MISSING",
        "APPROVED_LEAVE_REQUEST",
        "CORRECTION_APPROVAL",
      ],
      required: true,
      index: true,
    },
    workLog: {
      type: Schema.Types.ObjectId,
      ref: "WorkLog",
      default: null,
    },
    leaveRequest: {
      type: Schema.Types.ObjectId,
      ref: "LeaveRequest",
      default: null,
    },
    correctionRequest: {
      type: Schema.Types.ObjectId,
      ref: "WorkLogCorrectionRequest",
      default: null,
    },
    approvedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedByName: {
      type: String,
      trim: true,
    },
    markedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    notes: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate attendance records for the same employee and IST calendar date
AttendanceSchema.index({ employee: 1, dateKey: 1 }, { unique: true });
AttendanceSchema.index({ dateKey: 1, status: 1 });
AttendanceSchema.index({ department: 1, dateKey: 1 });

export const Attendance: Model<IAttendanceDoc> =
  mongoose.models.Attendance ||
  mongoose.model<IAttendanceDoc>("Attendance", AttendanceSchema);

export default Attendance;
