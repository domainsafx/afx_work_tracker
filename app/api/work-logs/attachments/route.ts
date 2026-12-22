import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const ALLOWED_PREFIX = "work-logs/attachments";
const PRESIGNED_EXPIRES_IN = 900;

interface R2Config {
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
  region: string;
}

function getR2Config(): R2Config | null {
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName =
    process.env.R2_BUCKET_NAME?.trim() || "avanflix-work-tracker-dev";
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const endpoint =
    process.env.R2_ENDPOINT?.trim() ||
    process.env.R2_ENDPOINT_URL?.trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");
  const region = process.env.R2_REGION?.trim() || "auto";

  if (!accessKeyId || !secretAccessKey || !endpoint) {
    return null;
  }

  return {
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
    region,
  };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function hmacSha256(key: string | Buffer, value: string): Buffer {
  return crypto.createHmac("sha256", key).update(value, "utf8").digest();
}

function createPresignedR2Url(
  config: R2Config,
  method: "GET" | "PUT",
  key: string,
  expiresIn = PRESIGNED_EXPIRES_IN
): string {
  const baseUrl = new URL(config.endpoint);
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const encodedKey = key
    .split("/")
    .map((segment) => encodeRfc3986(segment))
    .join("/");
  const canonicalUri = `${basePath}/${encodeRfc3986(
    config.bucketName
  )}/${encodedKey}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;

  const queryParams: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresIn)],
    ["X-Amz-SignedHeaders", "host"],
  ];

  const canonicalQueryString = queryParams
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");

  const canonicalHeaders = `host:${baseUrl.host}\n`;
  const signedHeaders = "host";
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");

  return `${baseUrl.origin}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const r2Config = getR2Config();
    if (!r2Config) {
      return NextResponse.json(
        { error: "Object storage is not configured" },
        { status: 503 }
      );
    }

    const body = await req.json();
    const filename =
      typeof body?.filename === "string" ? body.filename.trim() : "";
    const contentType =
      typeof body?.contentType === "string" ? body.contentType.trim() : "";

    if (!filename || !contentType) {
      return NextResponse.json(
        { error: "filename and contentType are required" },
        { status: 400 }
      );
    }

    const sanitizedName = filename
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 100);
    const key = `${ALLOWED_PREFIX}/${crypto.randomUUID()}-${
      sanitizedName || "attachment"
    }`;
    const uploadUrl = createPresignedR2Url(
      r2Config,
      "PUT",
      key,
      PRESIGNED_EXPIRES_IN
    );

    return NextResponse.json({
      success: true,
      uploadUrl,
      key,
      expiresIn: PRESIGNED_EXPIRES_IN,
    });
  } catch (error) {
    console.error("Failed to create worklog attachment upload URL:", error);
    return NextResponse.json(
      { error: "Failed to prepare attachment upload" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const r2Config = getR2Config();
    if (!r2Config) {
      return NextResponse.json(
        { error: "Object storage is not configured" },
        { status: 503 }
      );
    }

    const key = req.nextUrl.searchParams.get("key")?.trim();
    if (!key || !key.startsWith(`${ALLOWED_PREFIX}/`)) {
      return NextResponse.json(
        { error: "Invalid attachment key" },
        { status: 400 }
      );
    }

    const requestDoc = await prisma.workLogCorrectionRequest.findFirst({
      where: { attachmentKey: key },
      select: { employeeId: true, employeeRole: true },
    });

    if (!requestDoc) {
      return NextResponse.json(
        { error: "Attachment not found" },
        { status: 404 }
      );
    }

    const isOwner = requestDoc.employeeId === session.user.id;
    const isSuperAdmin = session.user.role === "SUPER_ADMIN";
    const isAdminReviewingEmployee =
      session.user.role === "ADMIN" && requestDoc.employeeRole === "EMPLOYEE";

    if (!isOwner && !isSuperAdmin && !isAdminReviewingEmployee) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const downloadUrl = createPresignedR2Url(
      r2Config,
      "GET",
      key,
      PRESIGNED_EXPIRES_IN
    );

    return NextResponse.json({
      success: true,
      downloadUrl,
      key,
      expiresIn: PRESIGNED_EXPIRES_IN,
    });
  } catch (error) {
    console.error("Failed to generate worklog attachment download URL:", error);
    return NextResponse.json(
      { error: "Failed to access attachment" },
      { status: 500 }
    );
  }
}
