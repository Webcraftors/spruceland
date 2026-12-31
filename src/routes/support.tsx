import { createFileRoute, Link } from "@tanstack/react-router";
import { GuideList, GuideView, type GuideLink } from "@/components/help/GuideView";
import { SIGNED_OUT_SUPPORT_EMAIL } from "@/lib/support/contact";
import { pageMeta } from "@/lib/meta";

/** Help for people who can't sign in. They can't send a question: there is nowhere for the answer to go. */
export const Route = createFileRoute("/support")({
  validateSearch: (s: Record<string, unknown>): { guide?: string } => (typeof s["guide"] === "string" ? { guide: s["guide"] } : {}),
  head: () => pageMeta("Help signing in — Spruceland IQ", "How to sign in, accept an invitation or set a new password."),
  loader: () => import("@/lib/help/public").then((m) => m.guides),
  component: SupportPage,
});

function SupportPage() {
  const guides = Route.useLoaderData();
  const guide = guides.find((g) => g.slug === Route.useSearch().guide);
  const link: GuideLink = (slug, children, className) => <Link to="/support" search={{ guide: slug }} className={className}>{children}</Link>;
  return <div className="flex min-h-dvh flex-col bg-background">
    <header className="flex h-14 items-center border-b border-border px-4"><img src="/spruceland-logo.png" alt="Spruceland" className="h-7 w-auto" /></header>
    <main className="mx-auto w-full max-w-xl flex-1 space-y-5 px-6 py-8">
      {guide ? <><Link to="/support" className="text-sm text-primary">All sign-in guides</Link><GuideView guide={guide} guides={guides} link={link} /></>
        : <><header><h1 className="text-2xl font-bold">Help signing in</h1><p className="mt-1 text-sm text-muted-foreground">Once you are signed in, press the question mark or Help on any screen for its guide.</p></header>
          <GuideList guides={guides} link={link} />
          <p className="text-sm text-muted-foreground">Still can't get in? Ask the person who invited you, or your company's administrator.{SIGNED_OUT_SUPPORT_EMAIL && <> You can also email <a className="text-primary underline" href={`mailto:${SIGNED_OUT_SUPPORT_EMAIL}`}>{SIGNED_OUT_SUPPORT_EMAIL}</a>.</>}</p></>}
      <nav className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border pt-4 text-sm"><Link to="/client" className="text-primary hover:underline">Client sign-in</Link><Link to="/stgl" className="text-primary hover:underline">STGL staff sign-in</Link></nav>
    </main>
  </div>;
}
