"use client";

import { Bell, CalendarDays, CheckCheck, CreditCard, Inbox, Star, Trash2, UserCog, Users } from "lucide-react";
import { useState } from "react";
import type { AppNotification } from "@/types";
import { Button } from "@/components/common/Button";
import { ConfirmDialog } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { EmptyState } from "@/components/common/ui";
import { IconButton } from "@/components/dashboard/DataTable";
import { Panel } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { logActivity, type AdminSection } from "@/lib/admin";
import { patch, removeWhere, update, write } from "@/lib/storage";
import { cn, formatDateTime } from "@/lib/utils";

const ICONS: Record<AppNotification["type"], typeof Bell> = { booking: CalendarDays, enquiry: Inbox, pro: UserCog, review: Star, customer: Users, payment: CreditCard, system: Bell };

export function NotificationsAdmin({ onOpen }: { onOpen: (s: AdminSection) => void }) {
  const notifications = useStore("notifications");
  const { success } = useToast();
  const [type, setType] = useState<"all" | "unread" | AppNotification["type"]>("all");
  const [clearing, setClearing] = useState(false);
  const rows = notifications.filter((n) => (type === "all" ? true : type === "unread" ? !n.read : n.type === type));
  return (
    <Panel
      title="Notifications"
      action={
        <div className="flex flex-wrap gap-2">
          <select aria-label="Filter notifications" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="h-9 rounded-full border border-line bg-white px-3 text-sm font-semibold">
            <option value="all">All</option>
            <option value="unread">Unread</option>
            <option value="booking">Bookings</option>
            <option value="enquiry">Enquiries</option>
            <option value="pro">Cleaners</option>
            <option value="customer">Customers</option>
            <option value="review">Reviews</option>
            <option value="payment">Payments</option>
          </select>
          <Button
            size="sm"
            variant="soft"
            icon={<CheckCheck className="size-4" />}
            onClick={() => {
              update("notifications", (xs) => xs.map((n) => ({ ...n, read: true })));
              success("All marked as read");
            }}
          >
            Mark all read
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" disabled={!notifications.length} onClick={() => setClearing(true)}>
            Clear all
          </Button>
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState icon={<Bell className="size-6" />} title="No notifications" description="New bookings, enquiries, sign-ups and reviews from the website appear here automatically." />
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {rows.map((n) => {
            const Icon = ICONS[n.type] ?? Bell;
            return (
              <li key={n.id} className={cn("flex items-start gap-4 px-4 py-4", !n.read && "bg-brand/5")}>
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-2xl", n.read ? "bg-cream text-muted" : "bg-brand/10 text-brand")}>
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm", n.read ? "font-semibold" : "font-bold")}>{n.title}</p>
                  <p className="text-sm text-ink-soft">{n.body}</p>
                  <p className="mt-1 text-xs text-muted">{formatDateTime(n.createdAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {n.section && (
                    <Button
                      size="sm"
                      variant="soft"
                      onClick={() => {
                        patch("notifications", (x) => x.id === n.id, { read: true });
                        onOpen(n.section as AdminSection);
                      }}
                    >
                      Open
                    </Button>
                  )}
                  <IconButton label={n.read ? "Mark unread" : "Mark read"} onClick={() => patch("notifications", (x) => x.id === n.id, { read: !n.read })}>
                    <CheckCheck className={cn("size-4", n.read && "text-success")} />
                  </IconButton>
                  <IconButton label="Delete notification" tone="danger" onClick={() => removeWhere("notifications", (x) => x.id === n.id)}>
                    <Trash2 className="size-4" />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={clearing}
        onClose={() => setClearing(false)}
        title="Clear all notifications?"
        description="This removes every notification from the list."
        confirmLabel="Clear all"
        onConfirm={() => {
          write("notifications", []);
          logActivity("Notifications", "Cleared all notifications");
          success("Notifications cleared");
        }}
      />
    </Panel>
  );
}
