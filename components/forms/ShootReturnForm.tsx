"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useReturnShootLog } from "@/hooks/useShoots";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import type { IShootLog } from "@/types";

type Condition = "OK" | "DAMAGED" | "MISSING";

interface ItemReturnDraft {
  returnCondition: Condition;
  returnedQuantity: number;
  returnNote: string;
}

export function ShootReturnForm({
  log,
  onSuccess,
}: {
  log: IShootLog;
  onSuccess?: () => void;
}) {
  const returnLog = useReturnShootLog();
  const [conditions, setConditions] = useState<Record<string, ItemReturnDraft>>(() =>
    Object.fromEntries(
      log.items.map((item) => [
        item.equipment,
        {
          returnCondition: "OK" as Condition,
          returnedQuantity: item.quantity,
          returnNote: "",
        },
      ])
    )
  );
  const [returnNote, setReturnNote] = useState("");

  async function submit() {
    try {
      await returnLog.mutateAsync({
        id: log._id,
        input: {
          returnNote: returnNote || undefined,
          items: log.items.map((item) => {
            const draft = conditions[item.equipment];
            const condition = draft?.returnCondition ?? "OK";
            const qty =
              condition === "MISSING"
                ? 0
                : Math.max(
                    0,
                    Math.min(item.quantity, draft?.returnedQuantity ?? item.quantity)
                  );
            return {
              equipmentId: item.equipment,
              returnCondition: condition,
              returnedQuantity: qty,
              returnNote: draft?.returnNote || undefined,
            };
          }),
        },
      });
      toast.success("Return logged");
      onSuccess?.();
    } catch (err: any) {
      toast.error(err.message ?? "Failed to log return");
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        {log.items.map((item) => {
          const draft = conditions[item.equipment];
          return (
            <div key={item.equipment} className="rounded-xl border border-border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {item.equipmentName}{" "}
                  <span className="text-xs text-muted-foreground">
                    × {item.quantity} checked out
                  </span>
                </p>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <Select
                  value={draft?.returnCondition}
                  onValueChange={(v) => {
                    const cond = v as Condition;
                    setConditions((prev) => ({
                      ...prev,
                      [item.equipment]: {
                        ...prev[item.equipment],
                        returnCondition: cond,
                        returnedQuantity:
                          cond === "MISSING"
                            ? 0
                            : cond === "OK"
                              ? item.quantity
                              : prev[item.equipment].returnedQuantity,
                      },
                    }));
                  }}
                >
                  <SelectTrigger className="h-8 w-full sm:w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OK">Returned OK</SelectItem>
                    <SelectItem value="DAMAGED">Damaged</SelectItem>
                    <SelectItem value="MISSING">Missing</SelectItem>
                  </SelectContent>
                </Select>

                <div className="flex items-center gap-1.5">
                  <Label
                    htmlFor={`ret-qty-${item.equipment}`}
                    className="text-xs text-muted-foreground whitespace-nowrap"
                  >
                    Returned qty:
                  </Label>
                  <Input
                    id={`ret-qty-${item.equipment}`}
                    type="number"
                    min={0}
                    max={item.quantity}
                    disabled={draft?.returnCondition === "MISSING"}
                    className="h-8 w-16 text-xs"
                    value={
                      draft?.returnCondition === "MISSING"
                        ? 0
                        : (draft?.returnedQuantity ?? item.quantity)
                    }
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      const clamped = Number.isNaN(val)
                        ? 0
                        : Math.max(0, Math.min(item.quantity, Math.floor(val)));
                      setConditions((prev) => ({
                        ...prev,
                        [item.equipment]: {
                          ...prev[item.equipment],
                          returnedQuantity: clamped,
                        },
                      }));
                    }}
                  />
                </div>

                <Input
                  className="h-8 flex-1 text-xs"
                  placeholder="Note (optional)"
                  value={draft?.returnNote ?? ""}
                  onChange={(e) =>
                    setConditions((prev) => ({
                      ...prev,
                      [item.equipment]: {
                        ...prev[item.equipment],
                        returnNote: e.target.value,
                      },
                    }))
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
      <div className="space-y-2">
        <Label>Overall return note (optional)</Label>
        <Textarea
          rows={2}
          className="text-base sm:text-sm"
          value={returnNote}
          onChange={(e) => setReturnNote(e.target.value)}
          placeholder="Anything else about this return"
        />
      </div>
      <Button
        onClick={submit}
        disabled={returnLog.isPending}
        className="w-full h-10 sm:h-9 font-medium"
      >
        {returnLog.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Confirm return
      </Button>
    </div>
  );
}
