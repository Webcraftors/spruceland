import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { SessionProvider, useSession, ROLE_LABELS } from "@/lib/session";
import { supabase } from "@/integrations/supabase/client";
import { resolveStaffSession } from "@/lib/staff-auth";
import { clientOrganizations, readPortalAccess } from "@/lib/portal-access";
import { staffPortalCopy, type StaffPortal } from "@/lib/staff-portal";
import { runSplash } from "@/components/brand/SplashHost";

const LOGO_URL = "/spruceland-logo.png";
type Mode = "signin" | "signup" | "forgot";

export function StaffLogin({ portal }: { portal: StaffPortal }) {
  return <SessionProvider><LoginPage portal={portal} /></SessionProvider>;
}

function LoginPage({ portal }: { portal: StaffPortal }) {
  const copy = staffPortalCopy(portal);
  const { setSession } = useSession();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const entrance = portal === "super-admin" ? "/super-admin" : "/stgl";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    try {
      if (mode === "forgot") {
        const resetPortal = portal === "super-admin" ? "super-admin" : "staff";
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password?portal=${resetPortal}` });
        if (error) throw error;
        setNotice("If that email has an account, a reset link is on its way.");
        return;
      }
      if (mode === "signup") {
        const { error } = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: `${window.location.origin}${entrance}`, data: { full_name: name.trim() } } });
        if (error) throw error;
        setNotice("Check your email to confirm your account, then sign in here. Only an approved email receives portal access.");
        setMode("signin");
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      const session = await resolveStaffSession(portal);
      if (!session) {
        const access = await readPortalAccess(supabase, false).catch(() => null);
        const isClient = !!access && clientOrganizations(access).length > 0;
        await supabase.auth.signOut();
        if (isClient && !access?.platform_admin && !access?.staff_role) {
          toast.info("This is a client administrator account. Sign in on the Client Portal.");
          await navigate({ to: "/client" });
          return;
        }
        throw new Error(portal === "super-admin"
          ? "This entrance is restricted to Super Admin accounts. Use the STGL or Client entrance for your assigned access."
          : "This entrance requires an STGL staff role. Use the Super Admin or Client entrance if that is your assigned access.");
      }
      setSession(session);
      await runSplash({ name: session.name, brand: "stgl", subtitle: portal === "super-admin" ? "Signed in as Super Admin." : `Signed in as ${ROLE_LABELS[session.role]}.` });
      await navigate({ to: "/dashboard" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-[1.05fr_1fr] bg-background">
      <div className="hidden lg:flex flex-col justify-between p-12 xl:p-16 bg-sidebar text-sidebar-foreground relative overflow-hidden">
        <div className="absolute inset-0 opacity-[0.09]" style={{ backgroundImage: "radial-gradient(circle at 15% 20%, var(--primary) 0, transparent 45%), radial-gradient(circle at 85% 80%, var(--info) 0, transparent 40%)" }} />
        <div className="relative flex items-center gap-3">
          <div className="rounded-lg bg-sidebar-accent/60 backdrop-blur px-3 py-2"><img src={LOGO_URL} alt="Spruceland Technologies" className="h-10 w-auto" /></div>
          <div className="text-[11px] uppercase tracking-[0.18em] text-sidebar-foreground/60">{copy.eyebrow}</div>
        </div>
        <div className="relative">
          <h1 className="text-4xl xl:text-5xl font-extrabold leading-[1.05] tracking-tight">Field service, weighing &amp; installations — <span className="text-primary">one command centre.</span></h1>
          <p className="mt-4 text-sidebar-foreground/70 max-w-lg text-[15px] leading-relaxed">{copy.description} Jobs, clients, technicians, inventory and knowledge stay within your assigned permissions.</p>
        </div>
        <div className="relative text-[11px] text-sidebar-foreground/50">A Client Driven Partner · Spruceland Technologies Group Ltd</div>
      </div>

      <div className="flex items-center justify-center p-6 lg:p-12">
        <Card className="w-full max-w-md border-border bg-card">
          <CardContent className="p-8">
            <div className="lg:hidden mb-6 flex justify-center"><img src={LOGO_URL} alt="Spruceland" className="h-12 w-auto" /></div>
            <h1 className="text-2xl font-bold">{mode === "signup" ? copy.accountTitle : mode === "forgot" ? "Reset password" : copy.title}</h1>
            <p className="text-sm text-muted-foreground mt-1">{mode === "forgot" ? "We'll email you a reset link for this entrance." : copy.description}</p>
            <form onSubmit={submit} className="mt-6 space-y-4">
              {mode === "signup" && <div className="space-y-2"><Label htmlFor={`${portal}-name`}>Full name</Label><Input id={`${portal}-name`} autoComplete="name" value={name} onChange={e => setName(e.target.value)} required /></div>}
              <div className="space-y-2"><Label htmlFor={`${portal}-email`}>Work email</Label><Input id={`${portal}-email`} type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></div>
              {mode !== "forgot" && <div className="space-y-2"><Label htmlFor={`${portal}-password`}>Password</Label><Input id={`${portal}-password`} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} value={password} onChange={e => setPassword(e.target.value)} required /></div>}
              {notice && <p role="status" className="text-sm rounded-md border border-border bg-muted p-3">{notice}</p>}
              <Button type="submit" disabled={busy} className="w-full h-11 text-base font-semibold">{busy ? "Please wait…" : mode === "signup" ? "Create account" : mode === "forgot" ? "Send reset link" : "Sign in"}</Button>
              <div className="flex justify-between gap-3 text-xs">
                {mode === "signin" ? <>
                  <button type="button" className="text-primary font-medium" onClick={() => setMode("forgot")}>Forgot password?</button>
                  <button type="button" className="text-primary font-medium text-right" onClick={() => setMode("signup")}>First time? Create account</button>
                </> : <button type="button" className="text-primary font-medium" onClick={() => setMode("signin")}>Back to sign in</button>}
              </div>
            </form>
            <div className="mt-5 pt-4 border-t border-border grid gap-2 text-xs text-center text-muted-foreground">
              <Link to={copy.otherPortal === "super-admin" ? "/super-admin" : "/stgl"} className="text-primary font-medium">{copy.otherLabel}</Link>
              <Link to="/client" className="text-primary font-medium">Client Portal sign-in</Link>
              <Link to="/" className="hover:text-foreground">All portal entrances</Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
