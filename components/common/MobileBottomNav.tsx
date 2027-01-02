"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { cn } from "@/lib/utils";
import { useConversations } from "@/hooks/useChat";
import {
  LayoutDashboard,
  ListChecks,
  MessageSquare,
  ClipboardList,
  Menu,
  X,
  Users,
  Building2,
  FileBarChart,
  Bell,
  UserCircle,
  Camera,
  PackageCheck,
  ArrowRightLeft,
  CalendarDays,
  LogOut,
  ShieldCheck,
} from "lucide-react";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: string[];
};

// Primary Bottom Navigation Items
const PRIMARY_BOTTOM_NAV: NavItem[] = [
  {
    href: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/tasks",
    label: "Tasks",
    icon: ListChecks,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/messages",
    label: "Messages",
    icon: MessageSquare,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/work-log",
    label: "Work Log",
    icon: ClipboardList,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
];

// Additional Navigation Items accessed via the "Menu" sheet
const MORE_WORKSPACE_NAV: NavItem[] = [
  {
    href: "/dashboard/shoots",
    label: "Shoots",
    icon: Camera,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/deliveries",
    label: "Posting Schedule",
    icon: PackageCheck,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/transfers",
    label: "Transfers",
    icon: ArrowRightLeft,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/leave",
    label: "Leave Application",
    icon: CalendarDays,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
];

const MORE_MANAGEMENT_NAV: NavItem[] = [
  {
    href: "/dashboard/employees",
    label: "Employees",
    icon: Users,
    roles: ["SUPER_ADMIN", "ADMIN"],
  },
  {
    href: "/dashboard/login-activity",
    label: "Login Activity",
    icon: ShieldCheck,
    roles: ["SUPER_ADMIN", "ADMIN"],
  },
  {
    href: "/dashboard/clients",
    label: "Clients",
    icon: Building2,
    roles: ["SUPER_ADMIN", "ADMIN"],
  },
  {
    href: "/dashboard/reports",
    label: "Reports",
    icon: FileBarChart,
    roles: ["SUPER_ADMIN", "ADMIN"],
  },
];

const MORE_GENERAL_NAV: NavItem[] = [
  {
    href: "/dashboard/notifications",
    label: "Notifications",
    icon: Bell,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
  {
    href: "/dashboard/profile",
    label: "Profile",
    icon: UserCircle,
    roles: ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"],
  },
];

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  EMPLOYEE: "Employee",
};

export function MobileBottomNav({ role }: { role: string }) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: convoData } = useConversations();
  const unreadMessages = (convoData?.items ?? []).reduce(
    (sum, c) => sum + (c.unreadCount ?? 0),
    0
  );

  // Close the more drawer whenever the route changes
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Lock background scroll when the menu drawer is open
  useEffect(() => {
    if (menuOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [menuOpen]);

  // Handle escape key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && menuOpen) {
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  // Filter items based on current user role
  const visiblePrimary = PRIMARY_BOTTOM_NAV.filter((item) =>
    item.roles.includes(role)
  );
  const visibleWorkspace = MORE_WORKSPACE_NAV.filter((item) =>
    item.roles.includes(role)
  );
  const visibleManagement = MORE_MANAGEMENT_NAV.filter((item) =>
    item.roles.includes(role)
  );
  const visibleGeneral = MORE_GENERAL_NAV.filter((item) =>
    item.roles.includes(role)
  );

  // Check if active route is one of the "More" items
  const isMoreActive =
    [...MORE_WORKSPACE_NAV, ...MORE_MANAGEMENT_NAV, ...MORE_GENERAL_NAV].some(
      (item) =>
        pathname === item.href ||
        (item.href !== "/dashboard" && pathname.startsWith(item.href))
    );

  const isSuperAdmin = role === "SUPER_ADMIN";

  return (
    <>
      {/* ── Fixed Mobile Bottom Navigation Bar (Visible only on mobile: < 768px) ── */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-border bg-card/95 backdrop-blur-md pb-[env(safe-area-inset-bottom,0px)] shadow-[0_-4px_20px_rgba(0,0,0,0.08)] md:hidden"
      >
        <div className="flex w-full items-center justify-around px-1 py-1">
          {visiblePrimary.map((item) => {
            const active =
              item.href === "/dashboard"
                ? pathname === "/dashboard"
                : pathname === item.href || pathname.startsWith(item.href + "/");

            const isMessages = item.href === "/dashboard/messages";
            const badgeCount = isMessages ? unreadMessages : 0;

            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1.5 min-h-[48px] min-w-[44px] text-xs font-medium transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                  active
                    ? "text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <div className="relative flex items-center justify-center">
                  <item.icon
                    className={cn(
                      "h-5 w-5 transition-transform",
                      active && "scale-110 text-primary"
                    )}
                  />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-destructive-foreground">
                      {badgeCount > 9 ? "9+" : badgeCount}
                    </span>
                  )}
                </div>
                <span className="text-[11px] leading-none tracking-tight">
                  {item.label}
                </span>
                {active && (
                  <span className="absolute bottom-0.5 h-0.5 w-6 rounded-full bg-primary" />
                )}
              </Link>
            );
          })}

          {/* More Menu Trigger Button */}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open more navigation options"
            aria-expanded={menuOpen}
            className={cn(
              "relative flex flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1.5 min-h-[48px] min-w-[44px] text-xs font-medium transition-all active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
              menuOpen || isMoreActive
                ? "text-primary font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <div className="relative flex items-center justify-center">
              <Menu
                className={cn(
                  "h-5 w-5 transition-transform",
                  (menuOpen || isMoreActive) && "scale-110 text-primary"
                )}
              />
            </div>
            <span className="text-[11px] leading-none tracking-tight">Menu</span>
            {isMoreActive && !menuOpen && (
              <span className="absolute bottom-0.5 h-0.5 w-6 rounded-full bg-primary" />
            )}
          </button>
        </div>
      </nav>

      {/* ── Mobile Menu Sheet / Drawer (Bottom-sheet on mobile) ── */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs transition-opacity duration-300 md:hidden"
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <div
        role="dialog"
        aria-modal="true"
        aria-label="More navigation options"
        className={cn(
          "fixed bottom-0 left-0 right-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t border-border bg-card shadow-2xl transition-transform duration-300 ease-in-out md:hidden",
          menuOpen ? "translate-y-0" : "translate-y-full"
        )}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-xs font-bold text-primary-foreground shadow-sm">
              AFX
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                All Navigation
              </p>
              <p className="text-[11px] text-muted-foreground">
                {ROLE_LABEL[role] ?? role} Workspace
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation menu"
            className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
          {/* Workspace More Links */}
          {visibleWorkspace.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                Workspace
              </p>
              <div className="grid grid-cols-2 gap-2">
                {visibleWorkspace.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(item.href + "/");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-3 min-h-[48px] text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-primary font-semibold"
                          : "border-border/60 bg-secondary/30 text-foreground hover:bg-secondary"
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Management Links (Admins & Super Admins) */}
          {visibleManagement.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                Management
              </p>
              <div className="grid grid-cols-2 gap-2">
                {visibleManagement.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(item.href + "/");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-3 min-h-[48px] text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-primary font-semibold"
                          : "border-border/60 bg-secondary/30 text-foreground hover:bg-secondary"
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* General Links */}
          {visibleGeneral.length > 0 && (
            <div>
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
                Account & Settings
              </p>
              <div className="grid grid-cols-2 gap-2">
                {visibleGeneral.map((item) => {
                  const active =
                    pathname === item.href ||
                    pathname.startsWith(item.href + "/");
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-3 min-h-[48px] text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary/10 text-primary font-semibold"
                          : "border-border/60 bg-secondary/30 text-foreground hover:bg-secondary"
                      )}
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* User Status & Sign Out */}
          <div className="pt-2 border-t border-border">
            <div
              className={cn(
                "mb-2.5 flex items-center gap-2 rounded-xl border p-2.5 text-xs",
                isSuperAdmin
                  ? "border-primary/25 bg-primary/10 text-primary"
                  : "border-border bg-secondary/40 text-muted-foreground"
              )}
            >
              {isSuperAdmin && <ShieldCheck className="h-4 w-4 shrink-0" />}
              <span>
                Signed in as{" "}
                <span className="font-semibold text-foreground">
                  {ROLE_LABEL[role] ?? role}
                </span>
              </span>
            </div>

            <button
              type="button"
              onClick={() =>
                signOut({
                  callbackUrl: `${window.location.origin}/login`,
                })
              }
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 min-h-[44px] text-xs font-semibold text-destructive transition-colors hover:bg-destructive/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
