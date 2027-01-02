"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Plus, Settings2, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { ShootLogsTable } from "@/components/tables/ShootLogsTable";
import { ShootLogForm } from "@/components/forms/ShootLogForm";
import { EquipmentCatalogManager } from "@/components/forms/EquipmentCatalogManager";
import { DopCategoryManager } from "@/components/forms/DopCategoryManager";
import { ShootCalendar } from "@/components/dashboard/ShootCalendar";
import { useShootLogs } from "@/hooks/useShoots";
import { can, getWorkLogVisibleRoles } from "@/utils/permissions";

export default function ShootsPage() {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  const canLog = can(role, "CREATE_SHOOT_LOG");
  const canSeeTeam = getWorkLogVisibleRoles(role).length > 0;
  const canManageEquipment = can(role, "MANAGE_EQUIPMENT");
  const canManageDop = can(role, "MANAGE_DOP_CATEGORIES");
  const canAddToCalendar = can(role, "ADD_SHOOT_TO_CALENDAR");

  const [view, setView] = useState<"mine" | "team" | "unreturned" | "calendar">("mine");
  const [formOpen, setFormOpen] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [dopOpen, setDopOpen] = useState(false);

  const queryScope =
    view === "team" ? "team" : view === "unreturned" ? "unreturned" : "mine";
  const { data, isLoading } = useShootLogs(queryScope);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Shoots</h1>
          <p className="text-sm text-muted-foreground">
            Schedule shoots, assign DOP crew, and track equipment checkouts and returns.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManageDop && (
            <Dialog open={dopOpen} onOpenChange={setDopOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="outline">
                  <Users className="h-4 w-4" /> DOP categories
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>DOP categories & crew mapping</DialogTitle>
                  <DialogDescription>
                    Manage DOP specializations and assign categories to employees.
                  </DialogDescription>
                </DialogHeader>
                <DopCategoryManager />
              </DialogContent>
            </Dialog>
          )}
          {canManageEquipment && (
            <Dialog open={catalogOpen} onOpenChange={setCatalogOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="outline">
                  <Settings2 className="h-4 w-4" /> Manage equipment
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Equipment catalog</DialogTitle>
                  <DialogDescription>
                    Add or retire equipment available to log for shoots.
                  </DialogDescription>
                </DialogHeader>
                <EquipmentCatalogManager />
              </DialogContent>
            </Dialog>
          )}
          {canLog && (
            <Dialog open={formOpen} onOpenChange={setFormOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-4 w-4" /> Log checkout
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Schedule shoot & log equipment</DialogTitle>
                  <DialogDescription>
                    Select dates, equipment quantities, and eligible DOP crew.
                  </DialogDescription>
                </DialogHeader>
                <ShootLogForm onSuccess={() => setFormOpen(false)} />
              </DialogContent>
            </Dialog>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                {view === "mine"
                  ? "My logs"
                  : view === "team"
                    ? "Team logs"
                    : view === "unreturned"
                      ? "Pending returns"
                      : "Shoots calendar"}
              </CardTitle>
              <CardDescription>
                {view === "mine"
                  ? "Shoots and equipment you've checked out."
                  : view === "team"
                    ? "All shoots and equipment checked out across the team."
                    : view === "unreturned"
                      ? "Bookings whose scheduled window has ended with equipment still unreturned."
                      : "Upcoming and past shoots, scheduled by booking window (IST)."}
              </CardDescription>
            </div>
            <div className="flex flex-wrap rounded-xl border border-border bg-secondary/40 p-1 text-sm">
              <button
                type="button"
                onClick={() => setView("mine")}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-medium transition-colors",
                  view === "mine"
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Mine
              </button>
              {canSeeTeam && (
                <button
                  type="button"
                  onClick={() => setView("team")}
                  className={cn(
                    "rounded-lg px-3 py-1.5 font-medium transition-colors",
                    view === "team"
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  Team
                </button>
              )}
              <button
                type="button"
                onClick={() => setView("unreturned")}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-medium transition-colors",
                  view === "unreturned"
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Pending returns
              </button>
              <button
                type="button"
                onClick={() => setView("calendar")}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-medium transition-colors",
                  view === "calendar"
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Calendar
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {view === "calendar" ? (
            <ShootCalendar canAdd={canAddToCalendar} />
          ) : (
            <ShootLogsTable
              logs={data?.items ?? []}
              loading={isLoading}
              canReturn={view === "mine" ? canLog : canSeeTeam}
              canManage={canAddToCalendar}
              showOwner={view === "team" || view === "unreturned"}
              emptyMessage={
                view === "unreturned"
                  ? "No pending equipment returns."
                  : "No shoot equipment logs yet."
              }
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
