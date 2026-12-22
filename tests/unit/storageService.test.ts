import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  generateObjectKey,
  validateObjectKey,
  validateStorageConfig,
  getR2BucketName,
  ALLOWED_STORAGE_PREFIXES,
} from "@/lib/storage";

describe("Cloudflare R2 Storage Service Foundation", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("validateStorageConfig", () => {
    it("reports missing variables when R2 credentials are unset", () => {
      delete process.env.R2_ACCESS_KEY_ID;
      delete process.env.R2_SECRET_ACCESS_KEY;
      delete process.env.R2_BUCKET_NAME;
      delete process.env.R2_ENDPOINT;
      delete process.env.R2_ENDPOINT_URL;
      delete process.env.R2_ACCOUNT_ID;

      const result = validateStorageConfig();
      expect(result.valid).toBe(false);
      expect(result.missingVars).toContain("R2_ACCESS_KEY_ID");
      expect(result.missingVars).toContain("R2_SECRET_ACCESS_KEY");
      expect(result.missingVars).toContain("R2_BUCKET_NAME");
    });

    it("returns valid when required variables are present", () => {
      process.env.R2_ACCESS_KEY_ID = "mock-key-id";
      process.env.R2_SECRET_ACCESS_KEY = "mock-secret";
      process.env.R2_BUCKET_NAME = "avanflix-work-tracker-dev";
      process.env.R2_ACCOUNT_ID = "mock-account-id";

      const result = validateStorageConfig();
      expect(result.valid).toBe(true);
      expect(result.missingVars).toHaveLength(0);
    });
  });

  describe("generateObjectKey", () => {
    it("generates structured keys with correct prefix and sanitized filename", () => {
      const key = generateObjectKey("employees/documents", "Offer_Letter (Final).pdf");
      expect(key.startsWith("employees/documents/")).toBe(true);
      expect(key).toContain("Offer_Letter__Final_.pdf");
      // Check that UUID is included
      const uuidPart = key.replace("employees/documents/", "").split("-")[0];
      expect(uuidPart).toHaveLength(8);
    });

    it("sanitizes directory traversal characters from filenames", () => {
      const key = generateObjectKey("tasks/attachments", "../../etc/passwd");
      expect(key.startsWith("tasks/attachments/")).toBe(true);
      expect(key).not.toContain("..");
      expect(key).not.toContain("/etc/");
    });
  });

  describe("validateObjectKey", () => {
    it("accepts valid keys matching allowed prefixes", () => {
      for (const prefix of ALLOWED_STORAGE_PREFIXES) {
        expect(() =>
          validateObjectKey(`${prefix}/12345678-file.pdf`)
        ).not.toThrow();
      }
    });

    it("throws error on empty or whitespace keys", () => {
      expect(() => validateObjectKey("")).toThrow("cannot be empty");
      expect(() => validateObjectKey("   ")).toThrow("cannot be empty");
    });

    it("rejects path traversal attempts", () => {
      expect(() =>
        validateObjectKey("employees/documents/../private.pdf")
      ).toThrow("Path traversal");
      expect(() =>
        validateObjectKey("/employees/documents/123-file.pdf")
      ).toThrow("Path traversal");
      expect(() =>
        validateObjectKey("employees\\documents\\123-file.pdf")
      ).toThrow("Path traversal");
    });

    it("rejects unauthorized prefixes", () => {
      expect(() =>
        validateObjectKey("unauthorized/bucket/file.pdf")
      ).toThrow("must start with one of");
    });
  });

  describe("getR2BucketName", () => {
    it("returns environment bucket name or default fallback", () => {
      process.env.R2_BUCKET_NAME = "custom-dev-bucket";
      expect(getR2BucketName()).toBe("custom-dev-bucket");

      delete process.env.R2_BUCKET_NAME;
      expect(getR2BucketName()).toBe("avanflix-work-tracker-dev");
    });
  });
});
