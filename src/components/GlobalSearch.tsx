import { useState, useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Briefcase, Users2, Package, Search } from "lucide-react";
import { useSession } from "@/lib/session";
import { call, type Row } from "@/lib/live/api";
import { supabase } from "@/integrations/supabase/client";
import { readPortalAccess, clientOrganizations, type PortalOrganization } from "@/lib/portal-access";

/** Search across live jobs, client organizations and inventory.
 *  Previously this searched the in-memory demo store and navigated to ids that don't exist in the
 *  database, so every result was a dead end. Data is loaded once when the dialog opens (the backend
 *  already scopes each list to the caller's role and locations) and filtered as you type. */
export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { session } = useSession();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [jobs, setJobs] = useState<Row[]>([]);
  const [clients, setClients] = useState<PortalOrganization[]>([]);
  const [inventory, setInventory] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) { setQ(""); return; }
    let cancelled = false;
    setLoading(true);
    void Promise.allSettled([
      call<Row[]>("list_jobs", { p_view: "all", p_limit: 200, p_offset: 0 }),
      readPortalAccess(supabase, false),
      call<Row[]>("list_inventory", { p_limit: 200, p_offset: 0 }),
    ]).then(([jobsResult, accessResult, inventoryResult]) => {
      if (cancelled) return;
      setJobs(jobsResult.status === "fulfilled" ? jobsResult.value ?? [] : []);
      setClients(accessResult.status === "fulfilled" && accessResult.value ? clientOrganizations(accessResult.value) : []);
      setInventory(inventoryResult.status === "fulfilled" ? inventoryResult.value ?? [] : []);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open]);

  if (!session) return null;
  const term = q.trim().toLowerCase();
  const has = (...values: unknown[]) => values.some((v) => String(v ?? "").toLowerCase().includes(term));

  const jobMatches = term ? jobs.filter((j) => has(j["reference"], j["description"], j["client_name"], j["location_name"], j["status"])).slice(0, 6) : [];
  const clientMatches = term ? clients.filter((c) => has(c.name, c.slug)).slice(0, 6) : [];
  const invMatches = term ? inventory.filter((i) => has(i["name"], i["sku"], i["product_name"], i["category"])).slice(0, 6) : [];
  const nothing = term && !loading && !jobMatches.length && !clientMatches.length && !invMatches.length;

  const go = (fn: () => void) => { onOpenChange(false); fn(); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 gap-0 max-w-lg">
        <DialogTitle className="sr-only">Global search</DialogTitle>
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Search className="h-4 w-4 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search jobs, clients, inventory…"
            className="border-0 shadow-none focus-visible:ring-0 h-8 px-0" />
          <Badge variant="outline" className="text-[10px]">{session.location}</Badge>
        </div>
        <div className="max-h-[380px] overflow-y-auto">
          {!term && <p className="p-6 text-center text-sm text-muted-foreground">{loading ? "Loading your records…" : "Start typing to search jobs, clients and inventory you're authorized to see."}</p>}
          {nothing && <p className="p-6 text-center text-sm text-muted-foreground">No matches in your scope.</p>}

          {jobMatches.length > 0 && (
            <Group icon={Briefcase} label="Jobs">
              {jobMatches.map((j) => (
                <Row key={String(j["id"])}
                  onClick={() => go(() => navigate({ to: j["breakdown_id"] ? "/client-tickets/$id" : "/jobs/$id", params: { id: String(j["breakdown_id"] ?? j["id"]) } }))}
                  title={String(j["reference"] ?? "Job")}
                  sub={`${j["client_name"] ?? "Client"} · ${String(j["status"] ?? "").replaceAll("_", " ")}`} />
              ))}
            </Group>
          )}
          {clientMatches.length > 0 && (
            <Group icon={Users2} label="Clients">
              {clientMatches.map((c) => (
                <Row key={c.id} onClick={() => go(() => navigate({ to: "/clients/$id", params: { id: c.id } }))}
                  title={c.name} sub={`/${c.slug} · ${c.locations?.length ?? 0} site${c.locations?.length === 1 ? "" : "s"}`} />
              ))}
            </Group>
          )}
          {invMatches.length > 0 && (
            <Group icon={Package} label="Inventory">
              {invMatches.map((i, index) => (
                <Row key={String(i["id"] ?? index)} onClick={() => go(() => navigate({ to: "/inventory" }))}
                  title={String(i["name"] ?? i["product_name"] ?? "Item")}
                  sub={[i["sku"], i["quantity_on_hand"] != null ? `${i["quantity_on_hand"]} in stock` : null].filter(Boolean).join(" · ")} />
              ))}
            </Group>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Group({ icon: Icon, label, children }: { icon: typeof Briefcase; label: string; children: React.ReactNode }) {
  return (
    <div className="py-1.5">
      <div className="flex items-center gap-1.5 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3 w-3" />{label}
      </div>
      {children}
    </div>
  );
}

function Row({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="w-full px-3 py-2 text-left hover:bg-accent">
      <div className="truncate text-sm font-medium">{title}</div>
      <div className="truncate text-xs text-muted-foreground">{sub}</div>
    </button>
  );
}
