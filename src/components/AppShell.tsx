import { supabase } from "@/integrations/supabase/client";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  Ticket, LayoutDashboard, Briefcase, Users2, Package, ShoppingCart,
  DollarSign, Receipt, HardHat, BookOpen, Bell, Settings, Shield, LogOut, Menu, Search, MapPin, Sun, Moon, MoreHorizontal,
  Activity, PanelLeftClose, PanelLeftOpen,
  Scale, UserPlus, Building2, CircleHelp, LifeBuoy,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useSession, ROLE_LABELS, can, type Module, type Location } from "@/lib/session";
import { useTheme } from "@/lib/theme";
const LOGO_URL = "/spruceland-logo.png";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { GlobalSearch } from "@/components/GlobalSearch";
import { notificationDestination, useRealNotifications } from "@/lib/use-real-notifications";
import { readStaffEntrance, staffEntrancePath } from "@/lib/staff-portal";
import { toast } from "sonner";
import { formatDistanceToNow, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { useMyOrganizationId } from "@/lib/live/api";
import { HelpButton } from "@/components/help/HelpButton";
import { useAnswerToast, useSupport } from "@/components/support/use-support";

const NAV: { to: string; label: string; icon: any; module: Module }[] = [
  { to: "/dashboard",     label: "Dashboard",     icon: LayoutDashboard, module: "dashboard" },
  { to: "/jobs",          label: "Jobs",          icon: Briefcase,       module: "jobs" },
  { to: "/client-tickets", label: "Client Tickets", icon: Ticket,         module: "jobs" },
  { to: "/equipment",     label: "Equipment & ZMA", icon: Scale,         module: "inventory" },
  { to: "/clients",       label: "Clients",       icon: Users2,          module: "clients" },
  { to: "/inventory",     label: "Inventory",     icon: Package,         module: "inventory" },
  { to: "/orders",        label: "Orders",        icon: ShoppingCart,    module: "orders" },
  { to: "/financials",    label: "Financials",    icon: DollarSign,      module: "financials" },
  { to: "/expenses",      label: "Expenses",      icon: Receipt,         module: "expenses" },
  { to: "/team",          label: "Team",          icon: HardHat,         module: "team" },
  { to: "/knowledge",     label: "Knowledge",     icon: BookOpen,        module: "knowledge" },
  { to: "/activity",      label: "Activity",      icon: Activity,        module: "activity" },
  { to: "/permissions",   label: "Permissions",   icon: Shield,          module: "permissions" },
];

const BOTTOM_ORDER = ["/dashboard", "/jobs", "/clients", "/inventory"];
const COLLAPSE_KEY = "spruceland.sidebar.collapsed";

/** How many support questions wait for an answer, or answers wait to be read. */
function Waiting({ count, mini }: { count?: number | undefined; mini?: boolean }) {
  if (!count) return null;
  return <span className={cn("grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground", mini ? "absolute -right-0.5 -top-0.5" : "ml-auto")}>{count}</span>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session, setSession } = useSession();
  const { organizationId: assistantOrgId } = useMyOrganizationId();
  const { theme, toggle: toggleTheme } = useTheme();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: s => s.location.pathname });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const support = useSupport("staff").data;
  useAnswerToast(support?.unread);
  const { notifications, unread, markAllRead, markRead } = useRealNotifications();
  const act = (action: () => Promise<void>) => { action().catch(e => toast.error(e instanceof Error ? e.message : "Could not update notifications.")); };

  useEffect(() => {
    try {
      const v = localStorage.getItem(COLLAPSE_KEY);
      if (v === "1") setCollapsed(true);
    } catch {}
  }, []);


  if (!session) {
    if (typeof window !== "undefined") navigate({ to: staffEntrancePath(readStaffEntrance()) });
    return null;
  }

  const toggleCollapse = () => {
    setCollapsed(c => {
      const next = !c;
      try { localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  };

  const items: { to: string; label: string; icon: any; module: Module; count?: number }[] = [
    ...NAV.filter(n => can(session.role, n.module)),
    ...(session.canInvite ? [{ to: "/invitations", label: "People & invitations", icon: UserPlus, module: "team" as Module }] : []),
    ...(support?.can_answer ? [{ to: "/admin/support", label: "Support", icon: LifeBuoy, module: "team" as Module, count: support.waiting ?? 0 }] : []),
    ...(session.platformAdmin ? [{ to: "/organizations", label: "Organizations", icon: Building2, module: "organizations" as Module }] : []),
  ];
  const bottom = BOTTOM_ORDER.map(to => items.find(i => i.to === to)).filter(Boolean) as typeof items;
  const moreItems = items.filter(i => !BOTTOM_ORDER.includes(i.to));

  const SidebarInner = ({ mini = false }: { mini?: boolean }) => (
    <div className="flex h-full flex-col">
      <div className={cn("flex items-center gap-2 border-b border-sidebar-border", mini ? "justify-center px-2 py-3" : "px-4 py-4")}>
        {mini
          ? <div className="h-8 w-8 rounded-md bg-sidebar-primary text-sidebar-primary-foreground grid place-items-center font-extrabold">S</div>
          : <div className="rounded-md bg-white/95 px-2 py-1"><img src={LOGO_URL} alt="Spruceland" className="h-7 w-auto" /></div>}
      </div>
      <TooltipProvider delayDuration={200}>
        <nav className={cn("flex-1 overflow-y-auto space-y-0.5", mini ? "p-1.5" : "p-2")}>
          {items.map(({ to, label, icon: Icon, count }) => {
            const active = pathname === to || (to !== "/dashboard" && pathname.startsWith(to));
            const link = (
              <Link key={to} to={to} onClick={() => setMobileOpen(false)}
                className={cn(
                  "relative flex items-center rounded-md text-[13px] font-medium transition-colors",
                  mini ? "justify-center h-9 w-9 mx-auto" : "gap-2.5 px-2.5 py-2",
                  active ? "bg-sidebar-accent text-sidebar-primary" : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                )}>
                <Icon className="h-4 w-4 shrink-0" />
                {!mini && <span className="truncate">{label}</span>}
                <Waiting count={count} mini={mini} />
              </Link>
            );
            return mini ? (
              <Tooltip key={to}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right" className="text-xs">{label}</TooltipContent>
              </Tooltip>
            ) : link;
          })}
        </nav>
      </TooltipProvider>
      {!mini && (
        <div className="border-t border-sidebar-border p-3 text-[11px] text-sidebar-foreground/60">
          <div className="font-semibold text-sidebar-foreground">A Client Driven Partner</div>
          <div className="mt-0.5">Spruceland Technologies Group Ltd</div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen w-full bg-background text-foreground flex">
      <aside className={cn(
        "hidden lg:flex shrink-0 flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border transition-[width] duration-200",
        collapsed ? "w-14" : "w-56 tv:w-72",
      )}>
        <SidebarInner mini={collapsed} />
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-14 tv:h-16 bg-background/90 backdrop-blur border-b border-border flex items-center gap-2 px-3 lg:px-4 no-print">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden h-9 w-9">
                <Menu className="h-4 w-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0 w-64 bg-sidebar text-sidebar-foreground border-sidebar-border">
              <SheetTitle className="sr-only">Navigation</SheetTitle><SidebarInner />
            </SheetContent>
          </Sheet>

          <Button variant="ghost" size="icon" className="hidden lg:inline-flex h-9 w-9" onClick={toggleCollapse} aria-label="Toggle sidebar">
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>

          <img src={LOGO_URL} alt="Spruceland" className="h-7 w-auto lg:hidden" />

          <Button variant="outline" size="sm" className="hidden md:inline-flex flex-1 max-w-sm justify-start text-muted-foreground text-xs h-8 gap-2" onClick={() => setSearchOpen(true)}>
            <Search className="h-3.5 w-3.5" />Search jobs, clients, inventory…
            <kbd className="ml-auto text-[10px] bg-muted px-1 rounded">/</kbd>
          </Button>
          <Button variant="ghost" size="icon" className="md:hidden h-9 w-9 ml-auto" onClick={() => setSearchOpen(true)}>
            <Search className="h-4 w-4" />
          </Button>

          <Select value={session.location} onValueChange={(v) => setSession({ ...session, location: v as Location })}>
            <SelectTrigger className="hidden md:flex h-8 w-32 text-xs"><MapPin className="h-3 w-3 mr-1" /><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="Lusaka">Lusaka</SelectItem>
              <SelectItem value="Ndola">Ndola</SelectItem>
              <SelectItem value="Both">Both offices</SelectItem>
            </SelectContent>
          </Select>

          <Button variant="ghost" size="icon" className="h-9 w-9" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <HelpButton load={() => import("@/lib/help/staff")} reader={{ ...session, canAnswer: !!support?.can_answer }} home="/help">
            <Button variant="ghost" size="icon" className="relative h-9 w-9" aria-label="Help"><CircleHelp className="h-4 w-4" /><Waiting count={support?.unread} mini /></Button>
          </HelpButton>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="relative h-9 w-9">
                <Bell className="h-4 w-4" />
                {unread > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 h-4 min-w-4 rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground grid place-items-center px-1">{unread}</span>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <div className="flex items-center justify-between px-2 py-1">
                <DropdownMenuLabel className="p-0">Notifications</DropdownMenuLabel>
                {unread > 0 && <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={() => act(markAllRead)}>Mark all read</Button>}
              </div>
              <DropdownMenuSeparator />
              <div className="max-h-80 overflow-y-auto">
                {notifications.length === 0 && <p className="px-2.5 py-4 text-center text-[12px] text-muted-foreground">No notifications yet.</p>}
                {notifications.slice(0, 8).map(n => {
                  const id = String(n["id"]);
                  const destination = notificationDestination(n);
                  const created = n["created_at"] ? String(n["created_at"]) : "";
                  return (
                    <div key={id} className={cn("px-2.5 py-2 border-b border-border/50 last:border-0", !n["read_at"] && "bg-primary/5")}>
                      <div className="text-[13px] font-medium leading-tight">{String(n["title"] ?? "Notification")}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-2">{String(n["body"] ?? n["detail"] ?? "")}</div>
                      <div className="flex items-center justify-between gap-2 mt-1.5">
                        <span className="text-[10px] text-muted-foreground">{created ? formatDistanceToNow(parseISO(created), { addSuffix: true }) : ""}</span>
                        <span className="flex items-center gap-2">
                          {!n["read_at"] && <button type="button" className="text-[11px] text-muted-foreground hover:underline" onClick={() => act(() => markRead(id))}>Mark read</button>}
                          {destination && <Link to={destination.to} params={{ id: destination.id }} onClick={() => act(() => markRead(id))} className="text-[11px] text-primary hover:underline">Open →</Link>}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link to="/notifications" className="text-xs">View all</Link></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="gap-2 h-9 px-1.5">
                <div className="h-7 w-7 rounded-full bg-primary text-primary-foreground grid place-items-center text-[11px] font-bold">
                  {session.name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase()}
                </div>
                <div className="hidden md:flex flex-col items-start leading-tight">
                  <span className="text-xs font-semibold">{session.name}</span>
                  <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                    {session.platformAdmin ? "Super Admin" : ROLE_LABELS[session.role]}
                    {session.subcontractor && <Badge variant="outline" className="ml-1 h-3.5 px-1 text-[9px]">Sub</Badge>}
                  </span>
                </div>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>
                <div className="font-semibold text-sm">{session.name}</div>
                <div className="text-[11px] text-muted-foreground">{ROLE_LABELS[session.role]} · {session.location}</div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><Link to="/settings"><Settings className="mr-2 h-3.5 w-3.5" />Settings</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/activity"><Activity className="mr-2 h-3.5 w-3.5" />Activity log</Link></DropdownMenuItem>
              <DropdownMenuItem onClick={async () => { await queryClient.cancelQueries(); queryClient.clear(); setSession(null); await supabase.auth.signOut(); navigate({ to: staffEntrancePath(readStaffEntrance()), replace: true }); }}>
                <LogOut className="mr-2 h-3.5 w-3.5" />Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>

        <main className="app-main flex-1 min-w-0 p-3 lg:p-5 tv:p-8">
          {children}
        </main>
        <AssistantPanel portal={session.platformAdmin ? "super_admin" : "staff"} organizationId={assistantOrgId} client={supabase} className="bottom-16 right-3 lg:bottom-5 lg:right-5" />

        {/* Mobile bottom nav */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-background/95 backdrop-blur border-t border-border h-14 flex items-stretch no-print">
          {bottom.map(({ to, label, icon: Icon }) => {
            const active = pathname === to || (to !== "/dashboard" && pathname.startsWith(to));
            return (
              <Link key={to} to={to} className={cn("flex-1 flex flex-col items-center justify-center gap-0.5 text-[10px]", active ? "text-primary" : "text-muted-foreground")}>
                <Icon className="h-4 w-4" /><span>{label}</span>
              </Link>
            );
          })}
          {moreItems.length > 0 && (
            <Sheet>
              <SheetTrigger asChild>
                <button className="flex-1 flex flex-col items-center justify-center gap-0.5 text-[10px] text-muted-foreground">
                  <MoreHorizontal className="h-4 w-4" /><span>More</span>
                </button>
              </SheetTrigger>
              <SheetContent side="bottom" className="p-0">
                <SheetTitle className="sr-only">More</SheetTitle>
                <div className="grid grid-cols-3 gap-2 p-4">
                  {moreItems.map(({ to, label, icon: Icon, count }) => (
                    <Link key={to} to={to} className="relative flex flex-col items-center gap-1 rounded-lg border border-border p-3 text-xs"><Waiting count={count} mini />
                      <Icon className="h-5 w-5 text-primary" />{label}
                    </Link>
                  ))}
                </div>
              </SheetContent>
            </Sheet>
          )}
        </nav>
      </div>

      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
    </div>
  );
}
