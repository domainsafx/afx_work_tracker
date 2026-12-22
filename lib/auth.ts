import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { UserRole } from "@/types";
import { authConfig } from "@/auth.config";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Email",
      credentials: {
        email: { label: "Company Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        const user = await prisma.user.findUnique({
          where: { email: email.toLowerCase().trim() },
          select: {
            id: true,
            name: true,
            email: true,
            passwordHash: true,
            role: true,
            isActive: true,
            availabilityStatus: true,
          },
        });
        if (!user) return null;

        if (!user.isActive) {
          // Signals a specific reason the client can surface.
          throw new Error("ACCOUNT_DISABLED");
        }

        const valid = await bcrypt.compare(password, user.passwordHash);
        if (!valid) return null;

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role as UserRole,
          isActive: user.isActive,
          availabilityStatus: user.availabilityStatus,
        };
      },
    }),
  ],
  events: {
    async signIn({ user }) {
      if (!user?.id) return;
      try {
        let ipAddress = "Unknown";
        let userAgent = "Unknown";
        try {
          const { headers } = await import("next/headers");
          const headerStore = await headers();
          ipAddress =
            headerStore.get("cf-connecting-ip") ||
            headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ||
            headerStore.get("x-real-ip") ||
            "Unknown";
          userAgent = headerStore.get("user-agent") || "Unknown";
        } catch {
          // Headers not available in this context
        }
        const { recordLoginActivity } = await import(
          "@/services/loginActivityService"
        );
        await recordLoginActivity({
          userId: user.id,
          ipAddress,
          userAgent,
        });
      } catch (err) {
        console.error("[Auth] Error recording login activity:", err);
      }
    },
  },
});
