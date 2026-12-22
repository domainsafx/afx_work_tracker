import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  type HeadObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";

declare global {
  // eslint-disable-next-line no-var
  var _r2Client: S3Client | undefined;
}

/**
 * Allowed object prefixes for structured, private storage.
 */
export const ALLOWED_STORAGE_PREFIXES = [
  "employees/profiles",
  "employees/documents",
  "tasks/attachments",
  "work-logs/attachments",
  "clients/assets",
  "meetings/attachments",
  "temporary",
] as const;

export type StoragePrefix = (typeof ALLOWED_STORAGE_PREFIXES)[number];

export interface PresignedUploadOptions {
  prefix: StoragePrefix;
  filename: string;
  contentType: string;
  expiresInSeconds?: number; // default: 900 (15 minutes)
}

export interface PresignedUploadResult {
  uploadUrl: string;
  key: string;
  expiresIn: number;
}

export interface PresignedDownloadOptions {
  key: string;
  expiresInSeconds?: number; // default: 900 (15 minutes)
  downloadFilename?: string; // Optional Content-Disposition override
}

export interface PresignedDownloadResult {
  downloadUrl: string;
  key: string;
  expiresIn: number;
}

/**
 * Validates that all required R2 environment variables are configured.
 */
export function validateStorageConfig(): { valid: boolean; missingVars: string[] } {
  const missing: string[] = [];
  if (!process.env.R2_ACCESS_KEY_ID) missing.push("R2_ACCESS_KEY_ID");
  if (!process.env.R2_SECRET_ACCESS_KEY) missing.push("R2_SECRET_ACCESS_KEY");
  if (!process.env.R2_BUCKET_NAME) missing.push("R2_BUCKET_NAME");
  if (!process.env.R2_ENDPOINT && !process.env.R2_ENDPOINT_URL && !process.env.R2_ACCOUNT_ID) {
    missing.push("R2_ENDPOINT or R2_ENDPOINT_URL or R2_ACCOUNT_ID");
  }
  return { valid: missing.length === 0, missingVars: missing };
}

/**
 * Resolves the Cloudflare R2 bucket name from environment.
 */
export function getR2BucketName(): string {
  const bucket = process.env.R2_BUCKET_NAME || "avanflix-work-tracker-dev";
  return bucket;
}

/**
 * Lazy factory for S3Client configured for Cloudflare R2.
 * Server-only; avoids eager initialization that breaks builds when optional env vars are unset.
 */
export function getR2Client(): S3Client {
  if (globalThis._r2Client) {
    return globalThis._r2Client;
  }

  const { valid, missingVars } = validateStorageConfig();
  if (!valid) {
    throw new Error(
      `Cloudflare R2 storage is not configured. Missing required environment variables: ${missingVars.join(", ")}`
    );
  }

  const accessKeyId = process.env.R2_ACCESS_KEY_ID!;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY!;
  const region = process.env.R2_REGION || "auto";

  // Endpoint: use R2_ENDPOINT or R2_ENDPOINT_URL if explicitly provided, or derive from R2_ACCOUNT_ID
  const endpoint =
    process.env.R2_ENDPOINT ||
    process.env.R2_ENDPOINT_URL ||
    (process.env.R2_ACCOUNT_ID
      ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
      : undefined);

  if (!endpoint) {
    throw new Error("Unable to resolve R2 endpoint. Please define R2_ENDPOINT, R2_ENDPOINT_URL, or R2_ACCOUNT_ID.");
  }

  const client = new S3Client({
    region,
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  if (process.env.NODE_ENV !== "production") {
    globalThis._r2Client = client;
  }

  return client;
}

/**
 * Generates a server-controlled, collision-safe object key.
 * Pattern: {prefix}/{uuid}-{sanitizedFilename}
 */
export function generateObjectKey(prefix: StoragePrefix, originalFilename: string): string {
  const uuid = randomUUID();
  const sanitized = originalFilename
    .replace(/\\|\//g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+|^\.+/, "")
    .slice(0, 100);
  const finalFilename = sanitized.length > 0 ? sanitized : "file";
  return `${prefix}/${uuid}-${finalFilename}`;
}

/**
 * Validates that an object key follows controlled naming rules and prevents path traversal.
 */
export function validateObjectKey(key: string): void {
  if (!key || typeof key !== "string" || key.trim().length === 0) {
    throw new Error("Invalid object key: Key cannot be empty.");
  }

  if (key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    throw new Error("Invalid object key: Path traversal characters are not permitted.");
  }

  const matchesPrefix = ALLOWED_STORAGE_PREFIXES.some((prefix) => key.startsWith(`${prefix}/`));
  if (!matchesPrefix) {
    throw new Error(
      `Invalid object key prefix. Key must start with one of: ${ALLOWED_STORAGE_PREFIXES.join(", ")}`
    );
  }
}

/**
 * Generates a short-lived presigned upload URL (PUT) for direct client-to-R2 upload.
 * Default expiry: 15 minutes (900 seconds).
 */
export async function createPresignedUploadUrl(
  options: PresignedUploadOptions
): Promise<PresignedUploadResult> {
  const client = getR2Client();
  const bucket = getR2BucketName();

  const key = generateObjectKey(options.prefix, options.filename);
  const expiresIn = Math.max(60, Math.min(options.expiresInSeconds ?? 900, 3600)); // 1 min to 60 min

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: options.contentType,
  });

  const uploadUrl = await getSignedUrl(client, command, { expiresIn });

  return {
    uploadUrl,
    key,
    expiresIn,
  };
}

/**
 * Generates a short-lived presigned download URL (GET) for authenticated object retrieval.
 * Default expiry: 15 minutes (900 seconds).
 */
export async function createPresignedDownloadUrl(
  options: PresignedDownloadOptions
): Promise<PresignedDownloadResult> {
  const client = getR2Client();
  const bucket = getR2BucketName();

  validateObjectKey(options.key);
  const expiresIn = Math.max(60, Math.min(options.expiresInSeconds ?? 900, 3600));

  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: options.key,
    ResponseContentDisposition: options.downloadFilename
      ? `attachment; filename="${encodeURIComponent(options.downloadFilename)}"`
      : undefined,
  });

  const downloadUrl = await getSignedUrl(client, command, { expiresIn });

  return {
    downloadUrl,
    key: options.key,
    expiresIn,
  };
}

/**
 * Safely deletes an object from Cloudflare R2 by validated key.
 */
export async function deleteObject(key: string): Promise<boolean> {
  const client = getR2Client();
  const bucket = getR2BucketName();

  validateObjectKey(key);

  const command = new DeleteObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  await client.send(command);
  return true;
}

/**
 * Checks object existence and retrieves metadata from Cloudflare R2.
 * Returns null if the object does not exist.
 */
export async function getObjectMetadata(key: string): Promise<HeadObjectCommandOutput | null> {
  const client = getR2Client();
  const bucket = getR2BucketName();

  validateObjectKey(key);

  const command = new HeadObjectCommand({
    Bucket: bucket,
    Key: key,
  });

  try {
    return await client.send(command);
  } catch (err: any) {
    if (err?.name === "NotFound" || err?.$metadata?.httpStatusCode === 404) {
      return null;
    }
    throw err;
  }
}
