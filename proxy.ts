import { NextRequest, NextResponse } from "next/server";
import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

const { auth } = NextAuth(authConfig);

const PUBLIC_PATHS = [
  "/login",
  "/forgot-password",
  "/api/auth",
  "/download",
];

const ADMIN_ONLY_PATHS = [
  "/dashboard/employees/new",
  "/dashboard/admins",
];

function matchesPathBoundary(pathname: string, routePrefix: string): boolean {
  return pathname === routePrefix || pathname.startsWith(`${routePrefix}/`);
}

const authMiddleware = auth((req) => {
  const { nextUrl } = req;
  const isPublic = PUBLIC_PATHS.some((p) =>
    matchesPathBoundary(nextUrl.pathname, p)
  );

  // Allow scheduled cron job invocation if valid CRON_SECRET authorization header is present
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  const isAuthorizedCron =
    nextUrl.pathname === "/api/system/reconcile" &&
    Boolean(cronSecret) &&
    authHeader === `Bearer ${cronSecret}`;

  if (isPublic || isAuthorizedCron) return NextResponse.next();

  const session = req.auth;
  const isApiRoute = nextUrl.pathname.startsWith("/api/");

  // Not logged in
  if (!session?.user) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", nextUrl.origin);
    loginUrl.searchParams.set("callbackUrl", nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Deactivated account -> block access
  if ((session.user as any).isActive === false) {
    if (isApiRoute) {
      return NextResponse.json(
        { error: "Account deactivated" },
        { status: 403 }
      );
    }
    const loginUrl = new URL("/login", nextUrl.origin);
    loginUrl.searchParams.set("disabled", "1");
    return NextResponse.redirect(loginUrl);
  }

  const role = (session.user as any).role as string;

  // Route-level role protection for admin-only screens
  const requiresAdmin = ADMIN_ONLY_PATHS.some((p) =>
    matchesPathBoundary(nextUrl.pathname, p)
  );
  if (requiresAdmin && role !== "SUPER_ADMIN") {
    if (isApiRoute) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.redirect(new URL("/dashboard", nextUrl.origin));
  }

  // Employees cannot access the admin task-assignment / employee-management area
  if (
    matchesPathBoundary(nextUrl.pathname, "/dashboard/employees") &&
    role === "EMPLOYEE"
  ) {
    if (isApiRoute) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.redirect(new URL("/dashboard", nextUrl.origin));
  }

  return NextResponse.next();
});

export default function proxy(req: NextRequest, event: any) {
  // Never intercept NextAuth's own API endpoints or auth helper routes with auth()
  if (matchesPathBoundary(req.nextUrl.pathname, "/api/auth")) {
    return NextResponse.next();
  }
  return (authMiddleware as any)(req, event);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/((?!auth(?:/|$)).*)",
  ],
};
