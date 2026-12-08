import { createFileRoute, Outlet, redirect, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { SessionProvider } from "@/lib/session";
import { StoreProvider } from "@/lib/store";
import { resolveStaffSession } from "@/lib/staff-auth";
import { readStaffEntrance, staffEntrancePath } from "@/lib/staff-portal";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_app")({
  ssr: false,
  beforeLoad: async () => {
    const entrance = readStaffEntrance();
    const staffSession = await resolveStaffSession(entrance);
    if (!staffSession) throw redirect({ to: staffEntrancePath(entrance), replace: true });
    return { staffSession };
  },
  errorComponent: ({ error }) => <div className="min-h-screen grid place-items-center p-6"><div className="space-y-4 max-w-sm"><p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : "Something went wrong."}</p><Button asChild><Link to={staffEntrancePath(readStaffEntrance())}>Return to sign in</Link></Button></div></div>,
  component: StaffLayout,
});

function StaffLayout() {
  const { staffSession } = Route.useRouteContext();
  return (
    <SessionProvider key={JSON.stringify(staffSession)} initialSession={staffSession}>
        <StoreProvider>
          <AppShell><Outlet /></AppShell>
        </StoreProvider>
    </SessionProvider>
  );
}
