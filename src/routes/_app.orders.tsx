import { LiveOrders } from "@/components/live/LiveStock";
import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/orders")({
  head: () => pageMeta("Orders — Spruceland IQ", "Client orders, protected stock reservations and fulfilment progress."),
  component: () => <div className="space-y-3"><h1 className="text-xl font-extrabold">Orders</h1><LiveOrders /></div>,
});
