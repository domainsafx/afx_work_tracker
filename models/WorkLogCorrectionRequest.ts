import mongoose, { Schema, Document, Model } from "mongoose";
import type { UserRole } from "@/types";
import type { IWorkLogActivity } from "./WorkLog";

export type CorrectionRequestStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export interface ICorrectionAttachment {
  key?: string;
  url?: string;
  filename?: string;
  contentType?: string;
  size?: number;
}

export interface IWorkLogCorrectionRequestDoc extends Document {
  employee: mongoose.Types.ObjectId;
  employeeName: string;
  employeeCode?: string;
  employeeRole: UserRole;
  department?: string;
  date: Date;
  dateKey: string; // YYYY-MM-DD in Asia/Kolkata (IST)
  reason: string;
  workPerformed: string;
  tasks: mongoose.Types.ObjectId[];
  taskReferenceText?: string;
  activities: IWorkLogActivity[];
  attachment?: ICorrectionAttachment;
  attendanceStatusAtRequest: string;
  status: CorrectionRequestStatus;
  submittedAt: Date;
  reviewedBy?: mongoose.Types.ObjectId | null;
  reviewedByName?: string;
  reviewedAt?: Date | null;
  reviewRemarks?: string;
  createdWorkLog?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const WorkLogCorrectionRequestSchema = new Schema<IWorkLogCorrectionRequestDoc>(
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
    employeeRole: {
      type: String,
      enum: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
      required: true,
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
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    workPerformed: {
      type: String,
      required: true,
      trim: true,
    },
    tasks: [
      {
        type: Schema.Types.ObjectId,
        ref: "Task",
      },
    ],
    taskReferenceText: {
      type: String,
      trim: true,
    },
    activities: {
      type: [
        {
          title: { type: String, required: true, trim: true },
          description: { type: String, trim: true, default: "" },
          task: { type: Schema.Types.ObjectId, ref: "Task" },
          status: {
            type: String,
            enum: ["WORKING", "COMPLETED", "DELAYED", "ON_HOLD"],
            default: "COMPLETED",
          },
          durationMinutes: { type: Number, min: 0 },
        },
      ],
      default: [],
    },
    attachment: {
      key: { type: String, trim: true },
      url: { type: String, trim: true },
      filename: { type: String, trim: true },
      contentType: { type: String, trim: true },
      size: { type: Number },
    },
    attendanceStatusAtRequest: {
      type: String,
      default: "LEAVE",
    },
    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED", "CANCELLED"],
      default: "PENDING",
      required: true,
      index: true,
    },
    submittedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedByName: {
      type: String,
      trim: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    reviewRemarks: {
      type: String,
      trim: true,
    },
    createdWorkLog: {
      type: Schema.Types.ObjectId,
      ref: "WorkLog",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate PENDING correction requests for the same employee and date at DB level
WorkLogCorrectionRequestSchema.index(
  { employee: 1, dateKey: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "PENDING" },
  }
);

WorkLogCorrectionRequestSchema.index({ status: 1, submittedAt: -1 });
WorkLogCorrectionRequestSchema.index({ employee: 1, submittedAt: -1 });

export const WorkLogCorrectionRequest: Model<IWorkLogCorrectionRequestDoc> =
  mongoose.models.WorkLogCorrectionRequest ||
  mongoose.model<IWorkLogCorrectionRequestDoc>(
    "WorkLogCorrectionRequest",
    WorkLogCorrectionRequestSchema
  );

export default WorkLogCorrectionRequest;
