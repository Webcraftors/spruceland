import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bell } from "lucide-react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { notificationDestination, useRealNotifications } from "@/lib/use-real-notifications";
import { LiveBlock } from "@/components/live/LiveBlock";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/notifications")({
  head: () => pageMeta("Notifications — Spruceland IQ", "Live authorized job, breakdown and service alerts."),
  component: NotificationsPage,
});

function NotificationsPage() {
  const { notifications, unread, error, loading, reload, markRead, markAllRead } = useRealNotifications();
  async function run(action: () => Promise<void>) { try { await action(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not update notifications."); } }
  return <div className="space-y-3 max-w-3xl">
    <header className="flex items-end justify-between gap-2"><div><h1 className="text-xl md:text-2xl font-extrabold tracking-tight">Notifications</h1><p className="text-[11px] text-muted-foreground">Live alerts for your authorized jobs, reports and service work.</p></div><Button size="sm" variant="outline" className="h-8" disabled={!unread} onClick={() => run(markAllRead)}>Mark all read</Button></header>
    <LiveBlock title="Your notification inbox" hint={`${unread} unread`} loading={loading} error={error} empty={!notifications.length} onReload={reload}>
      <div className="space-y-1.5">{notifications.map(n => {
        const destination = notificationDestination(n);
        return <Card key={String(n["id"])} className={`bg-background ${!n["read_at"] ? "border-l-4 border-l-primary" : ""}`}><CardContent className="p-3 flex gap-3"><div className="h-8 w-8 rounded-md bg-primary/10 text-primary grid place-items-center shrink-0"><Bell className="h-3.5 w-3.5" /></div><div className="flex-1 min-w-0"><div className="flex items-center gap-1.5"><h3 className="text-xs font-semibold">{n["title"]}</h3>{!n["read_at"] && <Badge className="text-[9px] px-1 py-0">New</Badge>}</div><p className="text-[11px] text-muted-foreground mt-0.5">{n["body"] ?? n["detail"]}</p><div className="flex flex-wrap items-center gap-3 mt-1.5"><span className="text-[10px] text-muted-foreground">{n["created_at"] ? formatDistanceToNow(parseISO(String(n["created_at"])), { addSuffix: true }) : ""}</span>{destination && <Link to={destination.to} params={{ id: destination.id }} onClick={() => run(() => markRead(String(n["id"])))} className="text-[10px] text-primary font-semibold">Open {destination.to === "/jobs/$id" ? "job" : destination.to === "/client-tickets/$id" ? "report" : destination.to === "/clients/$id" ? "client" : "question"} →</Link>}{!n["read_at"] && <button onClick={() => run(() => markRead(String(n["id"])))} className="text-[10px] text-muted-foreground">Mark read</button>}</div></div></CardContent></Card>;
      })}</div>
    </LiveBlock>
  </div>;
}
