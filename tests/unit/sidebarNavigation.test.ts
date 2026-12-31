import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { mockUsePathname } = vi.hoisted(() => ({
  mockUsePathname: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: mockUsePathname,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, className }: any) =>
    React.createElement("a", { href, className }, children),
}));

vi.mock("@/hooks/useChat", () => ({
  useConversations: () => ({ data: { items: [] } }),
}));

vi.mock("@/components/pwa/InstallAppButton", () => ({
  InstallAppButton: () => null,
}));

import { Sidebar } from "@/components/common/Sidebar";

describe("Sidebar Leave Application Navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Leave Application below Work Log for EMPLOYEE, ADMIN, and SUPER_ADMIN", () => {
    mockUsePathname.mockReturnValue("/dashboard");

    for (const role of ["EMPLOYEE", "ADMIN", "SUPER_ADMIN"]) {
      const html = renderToStaticMarkup(React.createElement(Sidebar, { role }));
      const workLogIdx = html.indexOf('href="/dashboard/work-log"');
      const leaveIdx = html.indexOf('href="/dashboard/leave"');

      expect(workLogIdx).toBeGreaterThan(-1);
      expect(leaveIdx).toBeGreaterThan(workLogIdx);
      expect(html).toContain("Leave Application");
      expect(html).toContain('href="/dashboard"');
      expect(html).toContain('href="/dashboard/tasks"');

      if (role === "EMPLOYEE") {
        expect(html).not.toContain('href="/dashboard/employees"');
      } else {
        expect(html).toContain('href="/dashboard/employees"');
      }
    }
  });

  it("highlights Leave Application on /dashboard/leave and child routes", () => {
    for (const path of ["/dashboard/leave", "/dashboard/leave/history"]) {
      mockUsePathname.mockReturnValue(path);
      const html = renderToStaticMarkup(
        React.createElement(Sidebar, { role: "EMPLOYEE" })
      );
      const leaveLinkMatch = html.match(
        /<a[^>]*href="\/dashboard\/leave"[^>]*>/
      );
      expect(leaveLinkMatch?.[0]).toContain("bg-primary text-primary-foreground");
    }

    mockUsePathname.mockReturnValue("/dashboard/work-log");
    const html = renderToStaticMarkup(
      React.createElement(Sidebar, { role: "EMPLOYEE" })
    );
    const leaveLinkMatch = html.match(
      /<a[^>]*href="\/dashboard\/leave"[^>]*>/
    );
    expect(leaveLinkMatch?.[0]).not.toContain("bg-primary text-primary-foreground");
  });
});
