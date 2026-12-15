import { createFileRoute, Link } from "@tanstack/react-router";
import { LogOut, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePortalSession, Card, fmtDateTime } from "@/components/portal/shared";
import { pageMeta } from "@/lib/meta";

export const Route = createFileRoute("/client_/app/profile")({
  head: () => pageMeta("Profile — Spruceland Client Portal", "Your employee details, store and Spruceland contacts."),
  component: Profile,
});

function Profile() {
  const { session: s, signOut } = usePortalSession();
  const initials = s.employeeName.split(" ").map(p => p[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div className="grid place-items-center h-16 w-16 rounded-full bg-primary text-primary-foreground text-xl font-extrabold">{initials}</div>
        <div className="min-w-0"><h1 className="text-xl font-extrabold truncate">{s.employeeName}</h1><p className="text-xs text-muted-foreground">{s.department} · {s.clientName}</p></div>
      </div>
      <Card title="My details">
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <Kv k="NRC / Employee ID" v={s.employeeRef} /><Kv k="Department" v={s.department} />
          <Kv k="Company" v={s.clientName} /><Kv k="Store / site" v={s.site.name} />
          <Kv k="City" v={s.site.city} /><Kv k="Province" v={s.site.province} />
          <Kv k="Signed in" v={fmtDateTime(s.signedInAt)} />
        </dl>
      </Card>
      {s.canInvite && <Button asChild className="w-full h-11"><Link to="/client/app/people"><UserPlus className="h-4 w-4 mr-2" />People & invitations</Link></Button>}
      <Button variant="outline" className="w-full h-11" onClick={signOut}><LogOut className="h-4 w-4 mr-2" />Sign out</Button>
    </div>
  );
}
const Kv = ({ k, v }: { k: string; v: string }) => <div className="min-w-0"><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold break-words">{v || "—"}</dd></div>;
