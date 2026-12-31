import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import {
  getManagedMembers, setMemberStatus, setMemberRoles, getAssignableMemberRoles,
  getManagedOrganizationApplications, getManagedLocations, listManagedDepartments,
  setMemberApplications, setMemberResourceAssignments, setMemberIdentity, isMissingFunction,
  type ManagedMember, type AssignableRole, type OrgApplication, type ManagedLocation, type ManagedDepartment,
} from "@/lib/live/org-admin";
import { FormDialog } from "@/components/live/FormDialog";
import { MoreHorizontal, UserCog, LayoutGrid, MapPin, IdCard } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Real member list, status and role management for one organization. Every write goes through
 *  set_member_status / set_member_roles, which re-check the caller's authority server-side. */
export function TeamMembers({ organizationId }: { organizationId: string }) {
  const { data: members, error, loading, reload } = useLive<ManagedMember[]>(() => getManagedMembers(organizationId), [organizationId]);
  const { data: roles } = useLive<AssignableRole[]>(() => getAssignableMemberRoles(organizationId), [organizationId]);
  const { data: applications } = useLive<OrgApplication[]>(() => getManagedOrganizationApplications(organizationId).catch(() => []), [organizationId]);
  const { data: locations } = useLive<ManagedLocation[]>(() => getManagedLocations(organizationId, false).catch(() => []), [organizationId]);
  const { data: departments } = useLive<ManagedDepartment[]>(() => listManagedDepartments(organizationId).catch((e) => { if (isMissingFunction(e)) return []; throw e; }), [organizationId]);
  const [roleTarget, setRoleTarget] = useState<ManagedMember | null>(null);
  const [appTarget, setAppTarget] = useState<ManagedMember | null>(null);
  const [resourceTarget, setResourceTarget] = useState<ManagedMember | null>(null);
  const [identityTarget, setIdentityTarget] = useState<ManagedMember | null>(null);
  const rows = members ?? [];

  const act = (label: string, p: Promise<unknown>) =>
    p.then(() => { toast.success(label); reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));

  const toggleStatus = (m: ManagedMember) => {
    const next = m.membership_status === "active" ? "suspended" : "active";
    const reason = window.prompt(`Reason for setting ${m.full_name || m.email} to ${next}?`)?.trim();
    if (!reason) return;
    act(`${m.full_name || m.email} is now ${next}.`, setMemberStatus({ organizationId, memberId: m.member_id, status: next, expectedStatus: m.membership_status, reason }));
  };

  return (
    <>
      <LiveBlock title="Team members" hint="Authorized members of this organization; status and role changes are enforced server-side." loading={loading} error={error} empty={!rows.length} onReload={reload}>
        <div className="space-y-2">
          {rows.map((m) => (
            <div key={m.member_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{m.full_name || "Unnamed"} {m.is_protected && <Pill tone="warn">protected</Pill>}</p>
                <p className="text-[11px] text-muted-foreground">{m.email}{m.employee_ref ? ` · ${m.employee_ref}` : ""}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {(m.role_ids ?? []).map((rid) => <Pill key={rid} tone="primary">{roles?.find((r) => r.role_id === rid)?.role_name ?? rid}</Pill>)}
                  {!m.role_ids?.length && <Pill>no role</Pill>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Pill tone={m.membership_status === "active" ? "ok" : "bad"}>{m.membership_status}</Pill>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8" disabled={!m.can_manage}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setIdentityTarget(m)}><IdCard className="mr-2 h-3.5 w-3.5" />Name & Employee ID</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setRoleTarget(m)}><UserCog className="mr-2 h-3.5 w-3.5" />Manage roles</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setAppTarget(m)}><LayoutGrid className="mr-2 h-3.5 w-3.5" />Portal access</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setResourceTarget(m)}><MapPin className="mr-2 h-3.5 w-3.5" />Sites & departments</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => toggleStatus(m)}>{m.membership_status === "active" ? "Suspend" : "Reactivate"}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>

      {identityTarget && (
        <FormDialog
          open
          title={`Name and Employee ID for ${identityTarget.full_name || identityTarget.email}`}
          fields={[
            { name: "fullName", label: "Full name", required: true, initial: identityTarget.full_name ?? "" },
            { name: "employeeRef", label: "Employee ID / NRC", initial: identityTarget.employee_ref ?? "" },
            { name: "reason", label: "Reason for the change", required: true },
          ]}
          onClose={() => setIdentityTarget(null)}
          onSubmit={async (v) => {
            await act("Details updated.", setMemberIdentity({ organizationId, memberId: identityTarget.member_id, fullName: v["fullName"] ?? "", employeeRef: v["employeeRef"] ?? "", reason: v["reason"] ?? "" })
              .catch((e) => { throw isMissingFunction(e) ? new Error("This is ready but needs the pending database update first.") : e; }));
          }}
        />
      )}

      {roleTarget && roles && (
        <RoleAssignDialog
          member={roleTarget}
          roles={roles}
          onClose={() => setRoleTarget(null)}
          onSave={(roleIds) => {
            act("Roles updated.", setMemberRoles({ organizationId, memberId: roleTarget.member_id, roleIds, expectedRoleIds: roleTarget.role_ids ?? [], reason: "Updated from Team" }));
            setRoleTarget(null);
          }}
        />
      )}

      {appTarget && (
        <PickerDialog
          title={`Portal access for ${appTarget.full_name || appTarget.email}`}
          empty="No applications are enabled for this organization yet."
          groups={[{ label: "Applications", options: (applications ?? []).map((a) => ({ id: a.application_id, name: a.application_name, hint: a.is_enabled ? undefined: "disabled for this organization" })), selected: appTarget.application_ids ?? [] }]}
          onClose={() => setAppTarget(null)}
          onSave={([applicationIds]) => {
            act("Portal access updated.", setMemberApplications({ organizationId, memberId: appTarget.member_id, applicationIds, expectedApplicationIds: appTarget.application_ids ?? [], reason: "Updated from Team" }));
            setAppTarget(null);
          }}
        />
      )}

      {resourceTarget && (
        <PickerDialog
          title={`Sites & departments for ${resourceTarget.full_name || resourceTarget.email}`}
          empty="No sites or departments exist for this organization yet."
          groups={[
            { label: "Sites", options: (locations ?? []).map((l) => ({ id: l.id, name: l.name, hint: l.city ?? undefined })), selected: resourceTarget.location_ids ?? [] },
            { label: "Departments", options: (departments ?? []).map((d) => ({ id: d.id, name: d.name })), selected: resourceTarget.department_ids ?? [] },
          ]}
          onClose={() => setResourceTarget(null)}
          onSave={([locationIds, departmentIds]) => {
            act("Assignments updated.", setMemberResourceAssignments({
              organizationId, memberId: resourceTarget.member_id,
              locationIds, expectedLocationIds: resourceTarget.location_ids ?? [],
              departmentIds, expectedDepartmentIds: resourceTarget.department_ids ?? [],
              reason: "Updated from Team",
            }));
            setResourceTarget(null);
          }}
        />
      )}
    </>
  );
}

/** Multi-select over one or more groups, used for portal access and site/department assignment.
 *  Saves every group together so the backend's expected-value concurrency checks stay consistent. */
function PickerDialog({ title, groups, empty, onClose, onSave }: {
  title: string;
  empty: string;
  groups: { label: string; options: { id: string; name: string; hint?: string }[]; selected: string[] }[];
  onClose: () => void;
  onSave: (selections: string[][]) => void;
}) {
  const [selections, setSelections] = useState<string[][]>(groups.map((g) => g.selected));
  const total = groups.reduce((n, g) => n + g.options.length, 0);
  const toggle = (groupIndex: number, id: string, on: boolean) =>
    setSelections((s) => s.map((group, i) => (i === groupIndex ? (on ? [...group, id] : group.filter((x) => x !== id)) : group)));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <div className="max-h-80 space-y-3 overflow-y-auto">
          {total === 0 && <p className="text-xs text-muted-foreground">{empty}</p>}
          {groups.map((g, gi) => g.options.length > 0 && (
            <div key={g.label}>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{g.label}</p>
              <div className="mt-1 space-y-1">
                {g.options.map((o) => (
                  <label key={o.id} className="flex items-start gap-2 rounded-md border border-border p-2 text-xs">
                    <Checkbox checked={selections[gi].includes(o.id)} onCheckedChange={(c) => toggle(gi, o.id, !!c)} />
                    <span><span className="font-semibold">{o.name}</span>{o.hint && <span className="block text-muted-foreground">{o.hint}</span>}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={total === 0} onClick={() => onSave(selections)}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RoleAssignDialog({ member, roles, onClose, onSave }: { member: ManagedMember; roles: AssignableRole[]; onClose: () => void; onSave: (roleIds: string[]) => void }) {
  const [selected, setSelected] = useState<string[]>(member.role_ids ?? []);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Roles for {member.full_name || member.email}</DialogTitle></DialogHeader>
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {roles.map((r) => (
            <label key={r.role_id} className="flex items-start gap-2 rounded-md border border-border p-2 text-xs">
              <Checkbox checked={selected.includes(r.role_id)} onCheckedChange={(c) => setSelected((s) => c ? [...s, r.role_id] : s.filter((id) => id !== r.role_id))} />
              <span><span className="font-semibold">{r.role_name}</span>{r.description && <span className="block text-muted-foreground">{r.description}</span>}</span>
            </label>
          ))}
          {!roles.length && <p className="text-xs text-muted-foreground">No assignable roles yet — create one in Permissions first.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(selected)}>Save roles</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
