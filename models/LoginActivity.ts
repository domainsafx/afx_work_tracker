import mongoose, { Schema, Model } from "mongoose";
import type { ILoginActivity } from "@/types";

const LoginActivitySchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    userEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    userRole: {
      type: String,
      enum: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
      required: true,
      index: true,
    },
    employeeId: {
      type: String,
      trim: true,
      sparse: true,
    },
    department: {
      type: String,
      trim: true,
      index: true,
    },
    loginAt: {
      type: Date,
      default: Date.now,
      required: true,
      index: true,
    },
    ipAddress: {
      type: String,
      default: "Unknown",
      trim: true,
    },
    userAgent: {
      type: String,
      default: "Unknown",
      trim: true,
    },
    browser: {
      type: String,
      default: "Unknown",
      trim: true,
    },
    os: {
      type: String,
      default: "Unknown",
      trim: true,
    },
    device: {
      type: String,
      enum: ["desktop", "mobile", "tablet", "unknown"],
      default: "unknown",
    },
    status: {
      type: String,
      enum: ["SUCCESS"],
      default: "SUCCESS",
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

LoginActivitySchema.index({ user: 1, loginAt: -1 });
LoginActivitySchema.index({ department: 1, loginAt: -1 });
LoginActivitySchema.index({ userRole: 1, loginAt: -1 });
LoginActivitySchema.index({ loginAt: -1 });

const LoginActivity: Model<ILoginActivity> =
  mongoose.models?.LoginActivity ||
  mongoose.model<ILoginActivity>("LoginActivity", LoginActivitySchema);

export default LoginActivity;
