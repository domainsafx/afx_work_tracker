"use client";

import { useSession } from "next-auth/react";
import WorkLogForm from "@/components/forms/WorkLogForm";
import WorkLogCalendar from "@/components/dashboard/WorkLogCalendar";
import TeamWorkLogCalendars from "@/components/dashboard/TeamWorkLogCalendars";
import { CorrectionRequestsPanel } from "@/components/work-log/CorrectionRequestsPanel";
import { ClipboardList } from "lucide-react";

export default function WorkLogPage() {
  const { data: session } = useSession();

  const name = session?.user?.name;
  const role = session?.user?.role;

  const isSuperAdmin = role === "SUPER_ADMIN";
  const isAdmin = role === "ADMIN";

  return (
    <div className="mx-auto max-w-6xl space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="rounded-2xl border bg-card p-4 sm:p-6 md:p-8 shadow-sm">
        <div className="flex items-center gap-3.5 sm:gap-4">
          <div className="flex h-11 w-11 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <ClipboardList className="h-6 w-6 sm:h-7 sm:w-7 text-primary" />
          </div>

          <div>
            <h1 className="text-lg sm:text-xl font-bold">
              {isSuperAdmin ? "Employee Work Logs & Attendance" : "Daily Work Log"}
            </h1>

            <p className="mt-0.5 sm:mt-1 text-xs sm:text-sm text-muted-foreground">
              {isSuperAdmin
                ? "Monitor recent employee work logs and review missed-worklog correction requests (IST)."
                : "Record today's completed tasks and activities in IST, or request corrections for past missed days."}
            </p>
          </div>
        </div>
      </div>

      {/* Employee & Admin Only */}
      {!isSuperAdmin && (
        <>
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <div className="rounded-2xl border bg-card shadow-sm">
                <div className="border-b px-4 py-3.5 sm:px-6 sm:py-5">
                  <h2 className="text-base sm:text-lg font-semibold">
                    Submit Today&apos;s Work (IST)
                  </h2>

                  <p className="text-xs sm:text-sm text-muted-foreground">
                    Add all activities and tasks worked on today before the IST day closes.
                  </p>
                </div>

                <div className="p-4 sm:p-6">
                  <WorkLogForm />
                </div>
              </div>
            </div>

            <div className="space-y-4 sm:space-y-6">
              <div className="rounded-2xl border bg-card p-4 sm:p-6 shadow-sm">
                <h3 className="text-sm sm:text-base font-semibold">Submission Guidelines (IST)</h3>

                <ul className="mt-3 sm:mt-4 space-y-2.5 sm:space-y-3 text-xs sm:text-sm text-muted-foreground">
                  <li>• One worklog is recorded per working IST calendar day.</li>
                  <li>• Add multiple tasks and activities inside today&apos;s worklog.</li>
                  <li>
                    • Missing a working day&apos;s worklog automatically marks Leave after
                    the IST day closes.
                  </li>
                  <li>
                    • To correct a missed past worklog, submit a Correction Request for
                    admin review.
                  </li>
                </ul>
              </div>

              <div className="rounded-2xl border bg-card p-4 sm:p-6 shadow-sm">
                <h3 className="text-sm sm:text-base font-semibold">Privacy</h3>

                <p className="mt-2.5 sm:mt-3 text-xs sm:text-sm text-muted-foreground">
                  Only you and authorized Admin/Super Admin reviewers can view your
                  work log. Other employees never see your entries.
                </p>
              </div>
            </div>
          </div>

          {/* My Work Log Calendar (IST) */}
          <WorkLogCalendar employeeName={name ?? "My"} />

          {/* My Worklog Correction Requests */}
          <CorrectionRequestsPanel mode="employee" />
        </>
      )}

      {/* Admin & Super Admin Team Views */}
      {(isAdmin || isSuperAdmin) && (
        <div className="space-y-6">
          <TeamWorkLogCalendars />
          <CorrectionRequestsPanel mode="admin" defaultStatus="PENDING" />
        </div>
      )}
    </div>
  );
}
