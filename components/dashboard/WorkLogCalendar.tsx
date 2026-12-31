"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Lock, CalendarOff, PartyPopper, FileWarning } from "lucide-react";

import {
  useMonthlyWorkLogs,
  type CalendarDay,
} from "@/hooks/useWorkLogs";
import { getISTDateParts, formatDateKeyLong } from "@/lib/timezone";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

import WorkLogForm from "@/components/forms/WorkLogForm";
import { CorrectionRequestModal } from "@/components/work-log/CorrectionRequestModal";
import { LeaveDetailsDialog } from "@/components/leave/LeaveDetailsDialog";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

interface WorkLogCalendarProps {
  /** Omit to show the signed-in user's own calendar. */
  employeeId?: string;
  employeeName?: string;
  /** True when viewing someone else's calendar. */
  readOnly?: boolean;
}

export default function WorkLogCalendar({
  employeeId,
  employeeName,
  readOnly = false,
}: WorkLogCalendarProps) {
  const istNow = useMemo(() => getISTDateParts(), []);

  const [year, setYear] = useState(istNow.year);
  const [month, setMonth] = useState(istNow.month);

  const [selectedDay, setSelectedDay] = useState<CalendarDay | null>(null);
  const [selectedLeaveDay, setSelectedLeaveDay] = useState<CalendarDay | null>(null);
  const [correctionDate, setCorrectionDate] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"agenda" | "grid">("agenda");

  const { data, loading, error, mutate } = useMonthlyWorkLogs(
    year,
    month,
    employeeId
  );

  const leadingBlanks = useMemo(() => {
    return new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  }, [year, month]);

  function goToPrevMonth() {
    if (month === 1) {
      setMonth(12);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  }

  function goToNextMonth() {
    if (month === 12) {
      setMonth(1);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  }

  function isAutoLeave(day: CalendarDay) {
    return (
      !day.leave &&
      !day.log &&
      day.attendance?.status === "LEAVE" &&
      day.attendance?.source === "AUTO_WORKLOG_MISSING"
    );
  }

  function statusLabel(day: CalendarDay) {
    if (day.leave) return "APPROVED LEAVE";
    if (day.holiday) return `Holiday: ${day.holiday.title}`;
    if (day.log) return day.log.source === "CORRECTION_REQUEST" ? "Present (Corrected)" : "Logged";
    if (isAutoLeave(day)) return "AUTO LEAVE";
    if (day.correction?.status === "PENDING") return "Correction Pending";
    if (day.isFuture) return "";
    if (day.isToday) return "Pending Today";
    return "No entry";
  }

  function handleDayAction(day: CalendarDay) {
    if (day.leave) {
      setSelectedLeaveDay(day);
      return;
    }
    if (readOnly) {
      if (day.log) setSelectedDay(day);
      return;
    }
    if (day.isEditable) {
      setSelectedDay(day);
      return;
    }
    if (day.log) {
      setSelectedDay(day);
      return;
    }
    if (day.canRequestCorrection) {
      setCorrectionDate(day.date);
    }
  }

  return (
    <div className="rounded-2xl border bg-card shadow-sm">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b px-4 py-3 sm:px-6 sm:py-4 gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-semibold">
            {employeeName ? `${employeeName}'s Work Log` : "My Work Log"}
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {MONTH_NAMES[month - 1]} {year} (IST)
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2">
          <div className="flex sm:hidden rounded-lg border border-border p-0.5 bg-secondary/40">
            <button
              type="button"
              onClick={() => setMobileView("agenda")}
              className={`rounded px-3 py-2 min-h-[44px] flex items-center justify-center text-xs font-medium transition-colors ${
                mobileView === "agenda"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Agenda
            </button>
            <button
              type="button"
              onClick={() => setMobileView("grid")}
              className={`rounded px-3 py-2 min-h-[44px] flex items-center justify-center text-xs font-medium transition-colors ${
                mobileView === "grid"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Month
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="icon"
              className="h-11 w-11 min-h-[44px] min-w-[44px]"
              onClick={goToPrevMonth}
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="h-11 w-11 min-h-[44px] min-w-[44px]"
              onClick={goToNextMonth}
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* CALENDAR */}
      <div className="p-3 sm:p-4">
        {loading && (
          <div className="py-10 text-center text-sm text-muted-foreground">
            Loading calendar...
          </div>
        )}

        {error && (
          <div className="py-10 text-center text-sm text-destructive">
            {error}
          </div>
        )}

        {!loading && !error && data && (
          <>
            {/* Mobile Agenda View */}
            <div className={`space-y-2 ${mobileView === "agenda" ? "block sm:hidden" : "hidden"}`}>
              {data.days.map((day) => {
                const dayNumber = Number(day.date.slice(-2));
                const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, dayNumber)).getUTCDay()];
                const isLeave = Boolean(day.leave);
                const autoLeave = isAutoLeave(day);
                const isHoliday = Boolean(day.holiday);
                const clickable = readOnly
                  ? Boolean(day.log || day.leave)
                  : Boolean(day.isEditable || day.log || day.leave || day.canRequestCorrection);

                return (
                  <div
                    key={`agenda-${day.date}`}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-xs transition-colors ${
                      day.isSunday
                        ? "border-red-200 bg-red-50/60 text-red-500"
                        : isLeave
                          ? "border-amber-200 bg-amber-50/60 text-amber-700"
                          : autoLeave
                            ? "border-destructive/40 bg-destructive/5 text-destructive"
                            : isHoliday
                              ? "border-emerald-200 bg-emerald-50/50 text-emerald-700"
                              : day.isFuture
                                ? "border-dashed bg-muted/20 text-muted-foreground"
                                : day.log
                                  ? "border-primary/30 bg-primary/5"
                                  : "border-border bg-card"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-10 w-10 flex-col items-center justify-center rounded-lg border bg-background shrink-0 font-semibold text-foreground">
                        <span className="text-[10px] text-muted-foreground leading-none">{weekday}</span>
                        <span className="text-sm leading-none mt-0.5">{dayNumber}</span>
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        {isLeave ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                            <CalendarOff className="h-3 w-3" /> Approved Leave
                          </span>
                        ) : isHoliday ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                            <PartyPopper className="h-3 w-3" /> {day.holiday?.title}
                          </span>
                        ) : autoLeave ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                            <FileWarning className="h-3 w-3" /> Auto Leave (Missing Worklog)
                          </span>
                        ) : day.isSunday ? (
                          <span className="font-medium text-red-500">Sunday</span>
                        ) : day.log ? (
                          <div>
                            <span className="inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold bg-success/15 text-success">
                              {day.log.source === "CORRECTION_REQUEST" ? "Present (Corrected)" : "Logged"}
                            </span>
                            {day.log.summary && (
                              <p className="text-muted-foreground line-clamp-1 truncate mt-0.5 max-w-[180px]">
                                {day.log.summary}
                              </p>
                            )}
                          </div>
                        ) : day.correction?.status === "PENDING" ? (
                          <span className="font-semibold text-amber-600">Correction Pending</span>
                        ) : day.isFuture ? (
                          <span className="text-muted-foreground">Upcoming</span>
                        ) : (
                          <span className="text-muted-foreground">
                            {day.isToday ? "Pending today's log" : "No work entry"}
                          </span>
                        )}
                      </div>
                    </div>

                    {clickable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9 text-xs shrink-0"
                        onClick={() => handleDayAction(day)}
                      >
                        {isLeave
                          ? "View Leave"
                          : day.isEditable
                            ? day.log
                              ? "Edit"
                              : "Log Today"
                            : day.log
                              ? "View"
                              : "Request Fix"}
                      </Button>
                    ) : (
                      (!day.isEditable || day.isSunday) && (
                        <Lock className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 mr-1" />
                      )
                    )}
                  </div>
                );
              })}
            </div>

            {/* Grid View */}
            <div className={`w-full ${mobileView === "agenda" ? "hidden sm:block" : "block"}`}>
              <div className="w-full">
                <div className="grid grid-cols-7 gap-1 sm:gap-2">
                  {WEEKDAYS.map((wd) => (
                    <div
                      key={wd}
                      className="pb-1 text-center text-xs font-semibold text-muted-foreground"
                    >
                      {wd}
                    </div>
                  ))}

                  {Array.from({ length: leadingBlanks }).map((_, i) => (
                    <div key={`blank-${i}`} />
                  ))}

                  {data.days.map((day) => {
                    const dayNumber = Number(day.date.slice(-2));
                    const isLeave = Boolean(day.leave);
                    const autoLeave = isAutoLeave(day);
                    const isHoliday = Boolean(day.holiday);
                    const clickable = readOnly
                      ? Boolean(day.log || day.leave)
                      : Boolean(day.isEditable || day.log || day.leave || day.canRequestCorrection);

                    return (
                      <button
                        key={day.date}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && handleDayAction(day)}
                        className={[
                          "flex min-h-[44px] sm:min-h-[86px] flex-col rounded-lg border p-1 sm:p-2 text-left text-xs transition",
                          day.isSunday
                            ? "cursor-not-allowed border-red-200 bg-red-50 text-red-500"
                            : isLeave
                              ? "cursor-pointer border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100/80"
                              : isHoliday
                                ? "cursor-not-allowed border-emerald-200 bg-emerald-50 text-emerald-700"
                                : autoLeave
                                  ? "border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10"
                                  : day.isFuture
                                    ? "cursor-not-allowed border-dashed bg-muted/30 text-muted-foreground"
                                    : day.log
                                      ? "border-primary/30 bg-primary/5 hover:bg-primary/10"
                                      : "border-border bg-background hover:bg-muted/50",
                          !clickable ? "opacity-80" : "",
                        ].join(" ")}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span className="font-semibold text-xs sm:text-sm">
                            {dayNumber}
                          </span>
                          {(isLeave || isHoliday || (!day.isEditable && !day.canRequestCorrection && !day.log) || day.isSunday) && (
                            <Lock className="h-2.5 w-2.5 sm:h-3 sm:w-3 text-muted-foreground shrink-0" />
                          )}
                        </div>

                        {/* Mobile compact dot indicator */}
                        <div className="flex sm:hidden items-center justify-center mt-1">
                          {isLeave ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                          ) : autoLeave ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                          ) : day.log ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                          ) : !day.isFuture && !day.isSunday ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                          ) : null}
                        </div>

                        {/* Desktop text content */}
                        <div className="hidden sm:block mt-1">
                          {isLeave ? (
                            <div className="flex items-center gap-1 font-semibold text-amber-700 text-[11px]">
                              <CalendarOff className="h-3 w-3 shrink-0" />
                              <span>LEAVE</span>
                            </div>
                          ) : isHoliday ? (
                            <div className="flex items-center gap-1 font-semibold text-emerald-700 text-[11px] truncate">
                              <PartyPopper className="h-3 w-3 shrink-0" />
                              <span className="truncate">{day.holiday?.title}</span>
                            </div>
                          ) : autoLeave ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 font-semibold text-destructive text-[11px]">
                                <FileWarning className="h-3 w-3 shrink-0" />
                                AUTO LEAVE
                              </span>
                              {!readOnly && day.canRequestCorrection && (
                                <span className="block text-[10px] text-primary underline">
                                  Request Fix
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="line-clamp-3 whitespace-pre-wrap text-muted-foreground text-[11px]">
                              {day.log?.summary || statusLabel(day)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* WORK LOG DIALOG */}
      <Dialog
        open={!!selectedDay}
        onOpenChange={(open) => !open && setSelectedDay(null)}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {selectedDay ? `${formatDateKeyLong(selectedDay.date)} (IST)` : ""}
            </DialogTitle>
            <DialogDescription>
              {readOnly || !selectedDay?.isEditable
                ? "Viewing recorded work log for this day."
                : "Add or update today's work log (IST)."}
            </DialogDescription>
          </DialogHeader>

          {selectedDay && !selectedDay.leave && (
            <WorkLogForm
              date={selectedDay.date}
              initialWorkLog={selectedDay.log}
              readOnly={readOnly || !selectedDay.isEditable}
              onSaved={() => {
                setSelectedDay(null);
                mutate();
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* CORRECTION REQUEST DIALOG (triggered when clicking past missing/auto-leave day) */}
      {!readOnly && (
        <CorrectionRequestModal
          open={Boolean(correctionDate)}
          onOpenChange={(open) => !open && setCorrectionDate(null)}
          defaultDate={correctionDate || undefined}
          onSuccess={() => {
            setCorrectionDate(null);
            mutate();
          }}
        />
      )}

      {/* APPROVED LEAVE DETAILS DIALOG */}
      <LeaveDetailsDialog
        open={Boolean(selectedLeaveDay?.leave)}
        onOpenChange={(open) => !open && setSelectedLeaveDay(null)}
        selectedDate={selectedLeaveDay?.date ?? null}
        leave={selectedLeaveDay?.leave ?? null}
      />
    </div>
  );
}
