"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import { FileUp, Loader2, Paperclip } from "lucide-react";
import {
  submitCorrectionRequest,
  uploadWorkLogAttachment,
} from "@/hooks/useWorkLogs";
import { useTasks } from "@/hooks/useTasks";
import { getISTYesterdayDateKey } from "@/lib/timezone";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

interface CorrectionRequestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDate?: string;
  onSuccess?: () => void;
}

export function CorrectionRequestModal({
  open,
  onOpenChange,
  defaultDate,
  onSuccess,
}: CorrectionRequestModalProps) {
  const { data: session } = useSession();
  const userId = session?.user?.id as string | undefined;

  const maxPastDate = getISTYesterdayDateKey();

  const [date, setDate] = useState(defaultDate || maxPastDate);
  const [reason, setReason] = useState("");
  const [workPerformed, setWorkPerformed] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState("");
  const [taskReferenceText, setTaskReferenceText] = useState("");
  const [attachmentUrl, setAttachmentUrl] = useState("");
  const [uploadedAttachment, setUploadedAttachment] = useState<{
    key?: string;
    url?: string;
    filename?: string;
    contentType?: string;
    size?: number;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const { data: myTasksData } = useTasks(
    open && userId ? { assignedTo: userId, limit: "50" } : {}
  );
  const myTasks = open && userId ? (myTasksData?.items ?? []) : [];

  useEffect(() => {
    if (open) {
      setDate(defaultDate || maxPastDate);
      setReason("");
      setWorkPerformed("");
      setSelectedTaskId("");
      setTaskReferenceText("");
      setAttachmentUrl("");
      setUploadedAttachment(null);
    }
  }, [open, defaultDate, maxPastDate]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Attachment must be smaller than 10 MB.");
      return;
    }

    setUploading(true);
    try {
      const uploaded = await uploadWorkLogAttachment(file);
      setUploadedAttachment(uploaded);
      toast.success(`Uploaded ${file.name}`);
    } catch (err: any) {
      toast.error(
        err?.message ||
          "Direct file upload unavailable; you can paste a supporting link instead."
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!date) {
      toast.error("Please select the worklog date.");
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Please explain why the worklog was missed (at least 5 characters).");
      return;
    }
    if (workPerformed.trim().length < 5) {
      toast.error("Please describe the work performed (at least 5 characters).");
      return;
    }

    setSubmitting(true);
    try {
      const attachment = uploadedAttachment
        ? uploadedAttachment
        : attachmentUrl.trim()
          ? { url: attachmentUrl.trim(), filename: "Supporting link" }
          : undefined;

      await submitCorrectionRequest({
        date,
        reason: reason.trim(),
        workPerformed: workPerformed.trim(),
        tasks: selectedTaskId ? [selectedTaskId] : [],
        taskReferenceText: taskReferenceText.trim() || undefined,
        attachment,
      });

      toast.success("Worklog correction request submitted for admin review.");
      onOpenChange(false);
      onSuccess?.();
    } catch (err: any) {
      toast.error(err?.message || "Failed to submit correction request.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Request Worklog Correction</DialogTitle>
          <DialogDescription>
            If you worked on a missed past working day (IST), submit details for admin
            approval. Attendance remains unchanged until approved.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          <div>
            <Label htmlFor="corr-date">Missed Worklog Date (IST)</Label>
            <Input
              id="corr-date"
              type="date"
              max={maxPastDate}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1.5 h-10"
              required
            />
          </div>

          <div>
            <Label htmlFor="corr-reason">Reason for Missing Worklog</Label>
            <Textarea
              id="corr-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. On location shoot without stable network connectivity..."
              className="mt-1.5"
              required
            />
          </div>

          <div>
            <Label htmlFor="corr-work">Work Performed</Label>
            <Textarea
              id="corr-work"
              rows={3}
              value={workPerformed}
              onChange={(e) => setWorkPerformed(e.target.value)}
              placeholder="Describe tasks and deliverables completed on that day..."
              className="mt-1.5"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="corr-task">Linked Task (optional)</Label>
              <select
                id="corr-task"
                value={selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="mt-1.5 w-full h-10 px-2.5 rounded-md border border-input bg-background text-xs sm:text-sm"
              >
                <option value="">None</option>
                {myTasks.map((t: any) => (
                  <option key={t._id} value={t._id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="corr-ref">Project / Task Reference (optional)</Label>
              <Input
                id="corr-ref"
                value={taskReferenceText}
                onChange={(e) => setTaskReferenceText(e.target.value)}
                placeholder="Project name or ticket ID"
                className="mt-1.5 h-10 text-sm"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl border border-border/70 bg-secondary/20 p-3">
            <Label className="text-xs font-semibold flex items-center gap-1.5">
              <Paperclip className="h-3.5 w-3.5 text-primary" />
              Supporting Attachment (optional)
            </Label>

            <div className="flex flex-col sm:flex-row gap-2 items-start sm:items-center">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-2 text-xs font-medium hover:bg-secondary">
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileUp className="h-3.5 w-3.5" />
                )}
                <span>{uploading ? "Uploading..." : "Upload Proof"}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={handleFileChange}
                  disabled={uploading}
                />
              </label>

              {uploadedAttachment ? (
                <span className="text-xs text-success font-medium truncate">
                  Attached: {uploadedAttachment.filename}
                </span>
              ) : (
                <Input
                  placeholder="Or paste supporting document/screenshot URL..."
                  value={attachmentUrl}
                  onChange={(e) => setAttachmentUrl(e.target.value)}
                  className="h-9 text-xs flex-1"
                />
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || uploading}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit Request
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
