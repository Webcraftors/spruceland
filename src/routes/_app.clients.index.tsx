import { pageMeta } from "@/lib/meta";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Search, MapPin, Users2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/live/LiveBlock";
import { supabase } from "@/integrations/supabase/client";
import { readPortalAccess, clientOrganizations, type PortalOrganization } from "@/lib/portal-access";

export const Route = createFileRoute("/_app/clients/")({
  head: () => pageMeta("Clients — Spruceland IQ", "Client organizations and assigned service locations."),
  component: ClientsPage,
});

function ClientsPage() {
  const [q, setQ] = useState("");
  const [clients, setClients] = useState<PortalOrganization[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    readPortalAccess(supabase, false)
      .then((access) => setClients(access ? clientOrganizations(access) : []))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load clients."));
  }, []);

  const list = (clients ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl md:text-2xl font-extrabold tracking-tight">Clients</h1>
          <p className="text-[11px] text-muted-foreground">{clients ? `${list.length} client${list.length === 1 ? "" : "s"}` : "Loading…"}</p>
        </div>
        <div className="relative w-full md:w-56">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input placeholder="Search…" className="pl-8 h-8 text-xs" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </header>

      {error && <p className="text-xs text-destructive">{error}</p>}
      {clients && list.length === 0 && !error && <p className="text-xs text-muted-foreground">No client organizations yet. Create one from Organizations if you're a Super Admin.</p>}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 tv:grid-cols-4 gap-2.5">
        {list.map((c) => (
          <Link key={c.id} to="/clients/$id" params={{ id: c.id }}>
            <Card className="bg-card border-border hover:border-primary/60 transition-colors h-full">
              <CardContent className="p-3 space-y-2">
                <h3 className="font-bold text-sm leading-tight truncate">{c.name}</h3>
                <p className="text-[10px] text-muted-foreground truncate">/{c.slug}</p>
                <div className="flex items-center gap-1 text-[10px] text-muted-foreground"><MapPin className="h-2.5 w-2.5" />{c.locations?.length ?? 0} site{c.locations?.length === 1 ? "" : "s"}</div>
                <div className="flex flex-wrap gap-1">
                  {c.applications?.map((a) => <Pill key={a.id}>{a.name}</Pill>)}
                  {!c.applications?.length && <Pill tone="muted"><Users2 className="mr-1 h-2.5 w-2.5 inline" />no portal yet</Pill>}
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
