import { LiveInventory } from "@/components/live/LiveStock";
import { pageMeta } from "@/lib/meta";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_app/inventory")({
  head: () => pageMeta("Inventory — Spruceland IQ", "Live products, stock movements and client store availability."),
  component: () => <div className="space-y-3"><h1 className="text-xl font-extrabold">Inventory</h1><LiveInventory /></div>,
});
