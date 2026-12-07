import { createFileRoute, redirect } from "@tanstack/react-router";

/** Preserve old confirmation, invitation and bookmark links after moving STGL sign-in to /stgl. */
export const Route = createFileRoute("/login")({
  head: () => ({ meta: [
    { title: "STGL sign-in — Spruceland IQ" },
    { name: "description", content: "Continue to the STGL Owner and staff sign-in." },
    { property: "og:title", content: "STGL sign-in — Spruceland IQ" },
    { property: "og:description", content: "Continue to the STGL Owner and staff sign-in." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  beforeLoad: () => { throw redirect({ to: "/stgl", replace: true }); },
});
