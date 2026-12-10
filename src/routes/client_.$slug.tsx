import { createFileRoute, notFound, Link } from "@tanstack/react-router";
import { ClientSignIn } from "@/components/portal/ClientSignIn";
import { normalizeClientSlug } from "@/lib/client-entrance";
import { pageMeta } from "@/lib/meta";

/** Dedicated company address. It shows no company name or list before sign-in, so addresses cannot be used to discover customers. */
export const Route = createFileRoute("/client_/$slug")({
  beforeLoad: ({ params }) => { if (!normalizeClientSlug(params.slug)) throw notFound(); },
  head: () => ({ ...pageMeta("Client portal sign-in — Spruceland IQ", "Secure sign-in for your company portal."), }),
  notFoundComponent: () => <div className="min-h-dvh grid place-items-center p-6"><div className="space-y-3 text-center"><h1 className="text-xl font-bold">Portal address not found</h1><Link to="/client" className="text-primary font-semibold">Go to client sign-in</Link></div></div>,
  component: DedicatedSignIn,
});

function DedicatedSignIn() {
  const { slug } = Route.useParams();
  return <ClientSignIn slug={normalizeClientSlug(slug)} />;
}
