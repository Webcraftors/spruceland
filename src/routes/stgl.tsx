import { createFileRoute } from "@tanstack/react-router";
import { StaffLogin } from "@/components/auth/StaffLogin";

export const Route = createFileRoute("/stgl")({
  head: () => ({ meta: [
    { title: "STGL Owner & staff sign-in — Spruceland IQ" },
    { name: "description", content: "Secure sign-in for approved STGL Owners, Administrators and operational staff." },
    { property: "og:title", content: "STGL Owner & staff sign-in — Spruceland IQ" },
    { property: "og:description", content: "Secure sign-in for approved STGL Owners, Administrators and operational staff." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: () => <StaffLogin portal="stgl" />,
});
