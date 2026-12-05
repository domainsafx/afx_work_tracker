import mongoose, { Schema, Document, Model } from "mongoose";

export type WorkLogStatus =
  | "WORKING"
  | "COMPLETED"
  | "DELAYED"
  | "ON_HOLD";

export type WorkLogSource = "MANUAL" | "CORRECTION_REQUEST";

export interface IWorkLogActivity {
  title: string;
  description?: string;
  task?: mongoose.Types.ObjectId | string;
  status?: WorkLogStatus;
  durationMinutes?: number;
}

export interface IWorkLog extends Document {
  employee: mongoose.Types.ObjectId;
  date: Date;
  dateKey?: string;

  tasks: mongoose.Types.ObjectId[];
  activities: IWorkLogActivity[];

  summary: string;

  progress: number;

  status: WorkLogStatus;

  blockers?: string;

  notes?: string;

  expectedCompletionDate?: Date;

  source: WorkLogSource;
  correctionRequest?: mongoose.Types.ObjectId | null;

  submittedAt: Date;
  lastUpdatedAt: Date;
}

const WorkLogActivitySchema = new Schema<IWorkLogActivity>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
    },
    task: {
      type: Schema.Types.ObjectId,
      ref: "Task",
    },
    status: {
      type: String,
      enum: ["WORKING", "COMPLETED", "DELAYED", "ON_HOLD"],
      default: "COMPLETED",
    },
    durationMinutes: {
      type: Number,
      min: 0,
    },
  },
  { _id: false }
);

const WorkLogSchema = new Schema<IWorkLog>(
  {
    employee: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    date: {
      type: Date,
      required: true,
      index: true,
    },

    /** Normalized IST calendar date string (YYYY-MM-DD) */
    dateKey: {
      type: String,
      trim: true,
      index: true,
    },

    tasks: [
      {
        type: Schema.Types.ObjectId,
        ref: "Task",
      },
    ],

    activities: {
      type: [WorkLogActivitySchema],
      default: [],
    },

    summary: {
      type: String,
      required: true,
      trim: true,
    },

    progress: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },

    status: {
      type: String,
      enum: [
        "WORKING",
        "COMPLETED",
        "DELAYED",
        "ON_HOLD",
      ],
      default: "WORKING",
    },

    blockers: String,

    notes: String,

    expectedCompletionDate: Date,

    source: {
      type: String,
      enum: ["MANUAL", "CORRECTION_REQUEST"],
      default: "MANUAL",
    },

    correctionRequest: {
      type: Schema.Types.ObjectId,
      ref: "WorkLogCorrectionRequest",
      default: null,
    },

    submittedAt: {
      type: Date,
      default: Date.now,
    },

    lastUpdatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

/**
 * One work log per employee per day (DB-level uniqueness)
 */
WorkLogSchema.index(
  {
    employee: 1,
    date: 1,
  },
  {
    unique: true,
  }
);

WorkLogSchema.index(
  {
    employee: 1,
    dateKey: 1,
  },
  {
    unique: true,
    sparse: true,
  }
);

WorkLogSchema.index({ lastUpdatedAt: -1 });

export const WorkLog: Model<IWorkLog> =
  mongoose.models.WorkLog ||
  mongoose.model<IWorkLog>("WorkLog", WorkLogSchema);
