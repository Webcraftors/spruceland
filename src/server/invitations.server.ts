import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { z } from "zod";
import { invitationToken } from "@/lib/invitation-token";
import { invitationEmail } from "@/lib/notify/templates";
import { checkPersonLimit, dbFailure, PublicError } from "@/server/http.server";
import { userClientFromRequest, NO_STORE } from "@/server/user-client.server";

export const InvitationInput = z.object({
  organizationId: z.guid(), email: z.string().trim().max(255).pipe(z.email()),
  fullName: z.string().trim().min(2).max(120), employeeRef: z.string().trim().max(150).default(""),
  roleIds: z.array(z.guid()).min(1).max(10),
  applicationIds: z.array(z.guid()).min(1).max(10),
  locationIds: z.array(z.guid()).max(100).default([]),
});

export async function createAndEmailInvitation(client: SupabaseClient<Database>, input: z.infer<typeof InvitationInput>) {
  const { randomBytes, createHash } = await import("node:crypto");
  const token = invitationToken(randomBytes(32));
  const hash = createHash("sha256").update(token).digest("hex");
  // This transactional RPC verifies the inviter and every delegated role, app and location.
  const { data: id, error } = await client.rpc("create_user_invitation", {
    p_organization_id: input.organizationId, p_email: input.email, p_token_hash: hash,
    p_role_ids: input.roleIds, p_application_ids: input.applicationIds, p_location_ids: input.locationIds,
    p_full_name: input.fullName, p_employee_ref: input.employeeRef,
  });
  if (error) throw dbFailure(error, "The invitation could not be created. Try again.");
  // Privileged read is confined to the invitation just authorized and created above.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: invitation, error: readError } = await supabaseAdmin.from("user_invitations").select("expires_at, organizations(name,slug)").eq("id", id).single();
  if (readError || !invitation) throw new PublicError("Invitation created, but email details are unavailable. Cancel it and invite again.");
  const org = invitation.organizations;
  const portal = org?.slug === "stgl" ? "staff" : "client";
  const mail = invitationEmail({ orgName: org?.name ?? "Spruceland IQ", fullName: input.fullName,
    acceptUrl: `https://spruceland.lovable.app/invite?portal=${portal}&token=${token}`,
    expiresAt: new Date(invitation.expires_at).toLocaleDateString("en-GB"),
  });
  try {
    const { sendResendEmail } = await import("@/lib/notify/providers.server");
    const messageId = await sendResendEmail([input.email], mail.subject, mail.html, `invite-${id}`);
    return { ok: true, invitationId: id, emailed: Boolean(messageId) };
  } catch {
    return { ok: true, invitationId: id, emailed: false };
  }
}

export async function handleInvitationRequest(request: Request) {
  const auth = await userClientFromRequest(request);
  if (auth instanceof Response) return auth;
  const limited = await checkPersonLimit(auth.client.rpc.bind(auth.client) as never, "invitation");
  if (limited) return limited;
  try {
    const input = InvitationInput.parse(JSON.parse(auth.body));
    return Response.json(await createAndEmailInvitation(auth.client, input), { headers: NO_STORE });
  } catch (e) {
    if (e instanceof PublicError) return Response.json({ error: e.message }, { status: e.status, headers: NO_STORE });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Check the invitation details" }, { status: 400, headers: NO_STORE });
    console.error("invitation failed", e instanceof Error ? e.message : "");
    return Response.json({ error: "The invitation could not be created. Try again." }, { status: 500, headers: NO_STORE });
  }
}
