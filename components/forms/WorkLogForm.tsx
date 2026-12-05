"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { Plus, Trash2, CheckCircle2, Clock } from "lucide-react";
import {
  createWorkLog,
  updateWorkLog,
  useTodayWorkLog,
  type WorkLog,
} from "@/hooks/useWorkLogs";
import { useTasks } from "@/hooks/useTasks";
import { getISTTodayDateKey, formatISTDateTime, formatDateKeyLong } from "@/lib/timezone";
import type { IWorkLogActivityItem } from "@/types";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

interface WorkLogFormProps {
  /** ISO date (YYYY-MM-DD) when viewing a calendar day. */
  date?: string;
  /** Pre-loaded log for `date`. */
  initialWorkLog?: WorkLog | null;
  /** True when the viewer isn't the owner or is viewing historical read-only data. */
  readOnly?: boolean;
  /** Called after a successful save. */
  onSaved?: (log: WorkLog) => void;
}

export default function WorkLogForm({
  date,
  initialWorkLog,
  readOnly = false,
  onSaved,
}: WorkLogFormProps) {
  const { data: session } = useSession();
  const userId = session?.user?.id as string | undefined;
  const todayISTKey = getISTTodayDateKey();
  const isToday = !date || date === todayISTKey;
  const isHistoricalReadOnly = Boolean(date && date !== todayISTKey);
  const effectiveReadOnly = readOnly || isHistoricalReadOnly;

  const {
    workLog: todayWorkLog,
    loading: pageLoading,
    mutate,
  } = useTodayWorkLog();

  const { data: myTasksData } = useTasks(
    !effectiveReadOnly && userId ? { assignedTo: userId, limit: "50" } : {}
  );
  const myTasks = !effectiveReadOnly && userId ? (myTasksData?.items ?? []) : [];

  const workLog = !date ? todayWorkLog : initialWorkLog ?? null;

  const [summary, setSummary] = useState("");
  const [activities, setActivities] = useState<IWorkLogActivityItem[]>([]);
  const [blockers, setBlockers] = useState("");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setSummary(workLog?.summary ?? "");
    setActivities(Array.isArray(workLog?.activities) ? workLog.activities : []);
    setBlockers(workLog?.blockers ?? "");
    setNotes(workLog?.notes ?? "");
  }, [workLog]);

  function addActivity() {
    setActivities((prev) => [
      ...prev,
      { title: "", description: "", task: "", status: "COMPLETED" },
    ]);
  }

  function updateActivity(index: number, patch: Partial<IWorkLogActivityItem>) {
    setActivities((prev) =>
      prev.map((item, i) => (i === index ? { ...item, ...patch } : item))
    );
  }

  function removeActivity(index: number) {
    setActivities((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit() {
    const cleanedActivities = activities
      .filter((a) => a.title.trim().length > 0)
      .map((a) => ({
        ...a,
        title: a.title.trim(),
        description: a.description?.trim() ?? "",
        task: a.task || undefined,
      }));

    if (!summary.trim() && cleanedActivities.length === 0) {
      toast.error("Please provide a work summary or at least one activity.");
      return;
    }

    setLoading(true);
    try {
      let saved: WorkLog;
      if (workLog?._id) {
        saved = await updateWorkLog(workLog._id, {
          summary: summary.trim(),
          activities: cleanedActivities,
          blockers,
          notes,
          date: todayISTKey,
        });
        toast.success("Today's work log updated");
      } else {
        saved = await createWorkLog({
          summary: summary.trim(),
          activities: cleanedActivities,
          blockers,
          notes,
          date: todayISTKey,
        });
        toast.success("Work log submitted for today (IST)");
      }

      if (!date) mutate();
      onSaved?.(saved);
    } catch (err: any) {
      toast.error(err?.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  if (!date && pageLoading) {
    return (
      <div className="py-8 text-center text-muted-foreground">
        Loading work log...
      </div>
    );
  }

  const displayDateKey = date ?? todayISTKey;

  return (
    <div className="space-y-5">
      {/* IST Business Date Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-secondary/30 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 font-medium text-foreground">
          <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
          <span>{formatDateKeyLong(displayDateKey)} (IST)</span>
        </div>
        {workLog ? (
          <div className="flex items-center gap-2">
            <Badge variant="success" className="gap-1 text-[11px]">
              <CheckCircle2 className="h-3 w-3" />
              {workLog.source === "CORRECTION_REQUEST" ? "Approved via Correction" : "Submitted"}
            </Badge>
            {(workLog.lastUpdatedAt || workLog.submittedAt) && (
              <span className="text-[11px] text-muted-foreground">
                Updated {formatISTDateTime(workLog.lastUpdatedAt || workLog.submittedAt!)} IST
              </span>
            )}
          </div>
        ) : (
          <Badge variant="secondary" className="text-[11px]">
            {isToday ? "Pending today's submission" : "No submission"}
          </Badge>
        )}
      </div>

      {/* Multiple Tasks / Activities Builder */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <label className="text-sm font-medium text-foreground">
              Tasks &amp; Activities ({activities.length})
            </label>
            <p className="text-xs text-muted-foreground">
              Add one or more tasks or activities completed during this workday.
            </p>
          </div>
          {!effectiveReadOnly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addActivity}
              className="h-9 min-h-[36px] text-xs gap-1.5 shrink-0"
            >
              <Plus className="h-3.5 w-3.5" /> Add Activity
            </Button>
          )}
        </div>

        {activities.length > 0 && (
          <div className="space-y-2.5">
            {activities.map((act, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-border bg-secondary/20 p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 flex-1 min-w-0">
                    <Input
                      placeholder={`Activity #${idx + 1} title`}
                      value={act.title}
                      disabled={effectiveReadOnly}
                      onChange={(e) => updateActivity(idx, { title: e.target.value })}
                      className="h-9 text-xs sm:text-sm"
                    />
                    <select
                      value={act.task ?? ""}
                      disabled={effectiveReadOnly}
                      aria-label={`Linked task for activity ${idx + 1}`}
                      onChange={(e) => {
                        const taskId = e.target.value;
                        const matched = myTasks.find((t: any) => t._id === taskId);
                        updateActivity(idx, {
                          task: taskId,
                          title: !act.title && matched ? matched.title : act.title,
                        });
                      }}
                      className="h-9 px-2.5 rounded-md border border-input bg-background text-xs sm:text-sm"
                    >
                      <option value="">Link to Task (optional)</option>
                      {myTasks.map((t: any) => (
                        <option key={t._id} value={t._id}>
                          {t.title} ({t.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  {!effectiveReadOnly && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeActivity(idx)}
                      aria-label={`Remove activity ${idx + 1}`}
                      className="h-9 w-9 text-destructive hover:text-destructive shrink-0"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    placeholder="Details / outcome (optional)"
                    value={act.description ?? ""}
                    disabled={effectiveReadOnly}
                    onChange={(e) => updateActivity(idx, { description: e.target.value })}
                    className="sm:col-span-2 h-9 text-xs"
                  />
                  <select
                    value={act.status ?? "COMPLETED"}
                    disabled={effectiveReadOnly}
                    aria-label={`Status for activity ${idx + 1}`}
                    onChange={(e) =>
                      updateActivity(idx, { status: e.target.value as any })
                    }
                    className="h-9 px-2.5 rounded-md border border-input bg-background text-xs"
                  >
                    <option value="COMPLETED">Completed</option>
                    <option value="WORKING">Working</option>
                    <option value="DELAYED">Delayed</option>
                    <option value="ON_HOLD">On Hold</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <label className="text-sm font-medium">Work Summary</label>
        <Textarea
          rows={4}
          className="mt-1.5 text-base sm:text-sm"
          value={summary}
          disabled={effectiveReadOnly}
          onChange={(e) => setSummary(e.target.value)}
          placeholder="Describe today's completed work..."
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="text-sm font-medium">Blockers</label>
          <Textarea
            rows={2}
            className="mt-1.5 text-base sm:text-sm"
            value={blockers}
            disabled={effectiveReadOnly}
            onChange={(e) => setBlockers(e.target.value)}
            placeholder="Any blockers?"
          />
        </div>

        <div>
          <label className="text-sm font-medium">Additional Notes</label>
          <Textarea
            rows={2}
            className="mt-1.5 text-base sm:text-sm"
            value={notes}
            disabled={effectiveReadOnly}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes..."
          />
        </div>
      </div>

      {!effectiveReadOnly && (
        <Button
          onClick={handleSubmit}
          disabled={loading}
          className="w-full sm:w-auto h-11 sm:h-10 font-medium"
        >
          {workLog ? "Update Today's Work Log" : "Submit Today's Work Log"}
        </Button>
      )}
    </div>
  );
}
