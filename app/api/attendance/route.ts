import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { attendanceService } from "@/services/attendanceService";
import { workLogService } from "@/services/workLogServices";
import type { UserRole } from "@/types";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = (session.user as any).role as UserRole;
  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope");
  const employeeId = searchParams.get("employeeId") ?? undefined;
  const date = searchParams.get("date") ?? undefined;
  const department = searchParams.get("department") ?? undefined;
  const search = searchParams.get("search") ?? undefined;

  try {
    // Employee can only access their own attendance records
    if (role === "EMPLOYEE") {
      if (employeeId && employeeId !== session.user.id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const data = await attendanceService.getEmployeeAttendance(session.user.id);
      return NextResponse.json({ success: true, ...data });
    }

    if (scope === "mine") {
      const data = await attendanceService.getEmployeeAttendance(session.user.id);
      return NextResponse.json({ success: true, ...data });
    }

    if (employeeId) {
      const allowed = await workLogService.assertCanAccessEmployee(
        { id: session.user.id, role },
        employeeId
      );
      if (!allowed) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const data = await attendanceService.getEmployeeAttendance(employeeId);
      return NextResponse.json({ success: true, ...data });
    }

    const overview = await attendanceService.getAttendanceOverview({
      dateKey: date,
      department,
      search,
      requestingUserRole: role,
    });

    return NextResponse.json({ success: true, ...overview });
  } catch (error: any) {
    if (error?.message === "FORBIDDEN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    console.error("[attendance GET]", error);
    return NextResponse.json(
      { error: "Unable to load attendance data." },
      { status: 500 }
    );
  }
}
