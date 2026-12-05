"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import {
  useCorrectionRequests,
  reviewCorrectionRequest,
  cancelCorrectionRequest,
} from "@/hooks/useWorkLogs";
import { formatISTDateTime } from "@/lib/timezone";
import type { IWorkLogCorrectionRequest } from "@/types";
import { CorrectionRequestModal } from "@/components/work-log/CorrectionRequestModal";

import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  FileCheck2,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Paperclip,
  Loader2,
  ExternalLink,
  Ban,
} from "lucide-react";

const STATUS_BADGE: Record<
  string,
  "default" | "secondary" | "success" | "destructive" | "warning"
> = {
  PENDING: "warning",
  APPROVED: "success",
  REJECTED: "destructive",
  CANCELLED: "secondary",
};

const DEPARTMENTS = [
  "ALL",
  "Editing",
  "Sound",
  "Production",
  "Graphics",
  "Direction",
  "Camera",
  "Management",
];

interface CorrectionRequestsPanelProps {
  mode: "employee" | "admin";
  defaultStatus?: string;
  compact?: boolean;
  onChanged?: () => void;
}

export function CorrectionRequestsPanel({
  mode,
  defaultStatus = "ALL",
  compact = false,
  onChanged,
}: CorrectionRequestsPanelProps) {
  const { data: session } = useSession();
  const userId = session?.user?.id as string | undefined;
  const userRole = (session?.user as any)?.role;

  const [statusFilter, setStatusFilter] = useState(defaultStatus);
  const [department, setDepartment] = useState("ALL");
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  const [reviewTarget, setReviewTarget] = useState<IWorkLogCorrectionRequest | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState("");
  const [reviewing, setReviewing] = useState(false);

  const { items, loading, error, mutate } = useCorrectionRequests({
    status: statusFilter,
    department: mode === "admin" ? department : "ALL",
    search: mode === "admin" ? search : "",
    limit: compact ? 6 : 25,
  });

  async function handleReview(decision: "APPROVED" | "REJECTED") {
    if (!reviewTarget) return;
    if (decision === "REJECTED" && !reviewRemarks.trim()) {
      toast.error("Please provide rejection remarks for the employee.");
      return;
    }

    setReviewing(true);
    try {
      await reviewCorrectionRequest(reviewTarget._id, {
        status: decision,
        reviewRemarks: reviewRemarks.trim() || undefined,
      });
      toast.success(
        decision === "APPROVED"
          ? "Correction approved — worklog created and attendance updated to Present."
          : "Correction request rejected — Leave status retained."
      );
      setReviewTarget(null);
      setReviewRemarks("");
      mutate();
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Failed to review request.");
    } finally {
      setReviewing(false);
    }
  }

  async function handleCancel(id: string) {
    try {
      await cancelCorrectionRequest(id);
      toast.success("Correction request cancelled.");
      mutate();
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Failed to cancel request.");
    }
  }

  async function openAttachment(att: NonNullable<IWorkLogCorrectionRequest["attachment"]>) {
    if (att.url) {
      window.open(att.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (att.key) {
      try {
        const res = await fetch(
          `/api/work-logs/attachments?key=${encodeURIComponent(att.key)}`
        );
        const json = await res.json();
        if (!res.ok || !json.downloadUrl) {
          throw new Error(json.error || "Unable to open attachment.");
        }
        window.open(json.downloadUrl, "_blank", "noopener,noreferrer");
      } catch (err: any) {
        toast.error(err?.message || "Could not open attachment.");
      }
    }
  }

  return (
    <>
      <Card className="shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-5 w-5 text-primary shrink-0" />
                <CardTitle className="text-base sm:text-lg">
                  {mode === "admin"
                    ? "Worklog Correction Requests"
                    : "My Worklog Correction Requests"}
                </CardTitle>
              </div>
              <CardDescription className="mt-0.5 text-xs sm:text-sm">
                {mode === "admin"
                  ? "Review missed-worklog correction requests and update attendance."
                  : "Track requests submitted for missed past worklog dates (IST)."}
              </CardDescription>
            </div>

            {mode === "employee" && userRole !== "SUPER_ADMIN" && (
              <Button
                size="sm"
                onClick={() => setCreateOpen(true)}
                className="h-10 min-h-[40px] gap-1.5 shrink-0"
              >
                <Plus className="h-4 w-4" /> Request Correction
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {(["ALL", "PENDING", "APPROVED", "REJECTED"] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors min-h-[34px] ${
                  statusFilter === st
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                }`}
              >
                {st}
              </button>
            ))}

            {mode === "admin" && !compact && (
              <div className="flex flex-wrap items-center gap-2 ml-auto w-full sm:w-auto">
                <div className="relative flex-1 sm:w-52">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    placeholder="Search employee..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-8 h-9 text-xs"
                  />
                </div>
                <select
                  value={department}
                  aria-label="Filter correction requests by department"
                  onChange={(e) => setDepartment(e.target.value)}
                  className="h-9 px-2.5 rounded-md border border-input bg-background text-xs"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d === "ALL" ? "All Depts" : d}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full rounded-xl" />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center text-sm text-destructive">
              {error}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No correction requests found.
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((req) => {
                const isSelf = req.employee === userId;
                const canReview =
                  mode === "admin" &&
                  req.status === "PENDING" &&
                  !isSelf &&
                  (userRole === "SUPER_ADMIN" ||
                    (userRole === "ADMIN" && req.employeeRole === "EMPLOYEE"));

                return (
                  <div
                    key={req._id}
                    className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-foreground">
                            {req.employeeName}
                          </span>
                          {req.employeeCode && (
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {req.employeeCode}
                            </Badge>
                          )}
                          {req.department && (
                            <Badge variant="secondary" className="text-[10px]">
                              {req.department}
                            </Badge>
                          )}
                          <Badge variant={STATUS_BADGE[req.status] ?? "secondary"} className="text-[10px]">
                            {req.status}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">
                            Work Date: {req.dateKey} (IST)
                          </span>
                          <span>•</span>
                          <span>
                            Attendance at request:{" "}
                            <strong className="text-foreground">
                              {req.attendanceStatusAtRequest}
                            </strong>
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Submitted {formatISTDateTime(req.submittedAt)} IST
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {canReview && (
                          <Button
                            size="sm"
                            variant="default"
                            className="h-9 text-xs"
                            onClick={() => {
                              setReviewTarget(req);
                              setReviewRemarks("");
                            }}
                          >
                            Review Request
                          </Button>
                        )}
                        {isSelf && req.status === "PENDING" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 text-xs text-muted-foreground"
                            onClick={() => handleCancel(req._id)}
                          >
                            <Ban className="h-3.5 w-3.5 mr-1" /> Cancel
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs border-t border-border/60 pt-2.5">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-0.5">
                          Reason for Missing Worklog
                        </span>
                        <p className="text-foreground whitespace-pre-wrap">{req.reason}</p>
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-0.5">
                          Work Performed
                        </span>
                        <p className="text-foreground whitespace-pre-wrap">{req.workPerformed}</p>
                        {req.taskReferenceText && (
                          <p className="text-[11px] text-muted-foreground mt-1">
                            Ref: {req.taskReferenceText}
                          </p>
                        )}
                      </div>
                    </div>

                    {req.attachment && (req.attachment.url || req.attachment.key) && (
                      <div className="flex items-center gap-2 text-xs pt-1">
                        <Paperclip className="h-3.5 w-3.5 text-primary" />
                        <button
                          type="button"
                          onClick={() => openAttachment(req.attachment!)}
                          className="text-primary hover:underline inline-flex items-center gap-1 font-medium"
                        >
                          {req.attachment.filename || "View supporting attachment"}
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </div>
                    )}

                    {(req.reviewedByName || req.reviewRemarks) && (
                      <div className="rounded-lg bg-secondary/30 border border-border/60 px-3 py-2 text-xs space-y-0.5">
                        <div className="font-medium text-foreground">
                          Reviewed by {req.reviewedByName || "Admin"}
                          {req.reviewedAt
                            ? ` on ${formatISTDateTime(req.reviewedAt)} IST`
                            : ""}
                        </div>
                        {req.reviewRemarks && (
                          <p className="text-muted-foreground">Remarks: {req.reviewRemarks}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Correction Request Modal (Employee) */}
      <CorrectionRequestModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSuccess={() => {
          mutate();
          onChanged?.();
        }}
      />

      {/* Admin Review Modal */}
      <Dialog
        open={Boolean(reviewTarget)}
        onOpenChange={(open) => !open && setReviewTarget(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Review Worklog Correction Request</DialogTitle>
            <DialogDescription>
              {reviewTarget?.employeeName} — {reviewTarget?.dateKey} (IST)
            </DialogDescription>
          </DialogHeader>

          {reviewTarget && (
            <div className="space-y-4 text-sm pt-1">
              <div className="rounded-lg border border-border/70 bg-secondary/20 p-3 space-y-2 text-xs">
                <div>
                  <span className="font-semibold text-muted-foreground uppercase text-[10px] block">
                    Reason
                  </span>
                  <p className="text-foreground mt-0.5">{reviewTarget.reason}</p>
                </div>
                <div>
                  <span className="font-semibold text-muted-foreground uppercase text-[10px] block">
                    Work Performed
                  </span>
                  <p className="text-foreground mt-0.5 whitespace-pre-wrap">
                    {reviewTarget.workPerformed}
                  </p>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground block mb-1.5">
                  Review Remarks (required for rejection, optional for approval)
                </label>
                <Textarea
                  rows={3}
                  value={reviewRemarks}
                  onChange={(e) => setReviewRemarks(e.target.value)}
                  placeholder="Add decision note or verification remarks..."
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={reviewing}
                  onClick={() => handleReview("REJECTED")}
                  className="gap-1.5"
                >
                  {reviewing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  Reject (Keep Leave)
                </Button>
                <Button
                  type="button"
                  disabled={reviewing}
                  onClick={() => handleReview("APPROVED")}
                  className="gap-1.5 bg-success text-white hover:bg-success/90"
                >
                  {reviewing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Approve &amp; Mark Present
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
