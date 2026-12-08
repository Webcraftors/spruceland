import { createFileRoute, redirect } from "@tanstack/react-router";

/** The main address has no portal list: it opens the client sign-in. Staff and Super Admin use their own addresses. */
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Spruceland IQ — Client sign-in" },
      { name: "description", content: "Sign in to report breakdowns, track repairs and view service dates for your store." },
      { property: "og:title", content: "Spruceland IQ — Client sign-in" },
      { property: "og:description", content: "Sign in to report breakdowns, track repairs and view service dates for your store." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  beforeLoad: ({ location }) => { throw redirect({ href: `/client${location.searchStr}`, replace: true }); },
});
