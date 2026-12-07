import { createFileRoute } from "@tanstack/react-router";
import { StaffLogin } from "@/components/auth/StaffLogin";

export const Route = createFileRoute("/super-admin")({
  head: () => ({ meta: [
    { title: "Super Admin sign-in — Spruceland IQ" },
    { name: "description", content: "Restricted sign-in for approved Spruceland Super Admin accounts." },
    { property: "og:title", content: "Super Admin sign-in — Spruceland IQ" },
    { property: "og:description", content: "Restricted sign-in for approved Spruceland Super Admin accounts." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: () => <StaffLogin portal="super-admin" />,
});
