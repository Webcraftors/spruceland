import { call, useLive, type Row } from "@/lib/live/api";

export function useRealNotifications() {
  const { data, error, loading, reload } = useLive<{ unread_count: number; items: Row[] }>(() => call("list_my_notifications", { p_unread_only: false, p_limit: 100, p_offset: 0 }), []);
  async function markRead(id: string) { await call("mark_notification_read", { p_notification_id: id }); await reload(); }
  async function markAllRead() { await call("mark_all_notifications_read"); await reload(); }
  return { notifications: data?.items ?? [], unread: data?.unread_count ?? 0, error, loading, reload, markRead, markAllRead };
}

export function notificationDestination(n: Row): { to: "/jobs/$id" | "/client-tickets/$id" | "/clients/$id" | "/admin/support/$id" | "/help/questions/$id"; id: string } | null {
  const id = String(n["entity_id"] ?? "");
  if (!id) return null;
  if (n["entity_type"] === "breakdown") return { to: "/client-tickets/$id", id };
  if (n["entity_type"] === "support_request") return { to: n["notification_type"] === "support.asked" ? "/admin/support/$id" : "/help/questions/$id", id };
  if (n["entity_type"] === "job") return { to: "/jobs/$id", id };
  if (n["entity_type"] === "organization") return { to: "/clients/$id", id };
  return null;
}
