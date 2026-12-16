import { useState } from "react";
import { toast } from "sonner";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/live/FormDialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus, Trash2 } from "lucide-react";
import {
  getManagedRoles, getManagedRolePermissions, createCustomRole, updateCustomRole, deleteCustomRole,
  type ManagedRole, type RolePermission,
} from "@/lib/live/org-admin";

/** Real custom-role list for one organization. Role *creation* and metadata edits are backed by
 *  create_custom_role / update_custom_role / delete_custom_role. Reading a role's permissions is
 *  backed by get_managed_role_permissions. There is currently no documented function to attach or
 *  detach an individual permission on a role — only a system is expected to define a role's
 *  permission set — so that stays read-only here rather than guessing a write that doesn't exist. */
export function RolesPermissions({ organizationId }: { organizationId: string }) {
  const { data: roles, error, loading, reload } = useLive<ManagedRole[]>(() => getManagedRoles(organizationId), [organizationId]);
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<ManagedRole | null>(null);
  const rows = roles ?? [];

  const act = (label: string, p: Promise<unknown>) =>
    p.then(() => { toast.success(label); reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));

  const remove = (r: ManagedRole) => {
    if (r.is_protected || r.is_system_role) return;
    const reason = window.prompt(`Reason for deleting the "${r.role_name}" role?`)?.trim();
    if (!reason) return;
    if (r.member_count > 0 && !window.confirm(`${r.member_count} member(s) currently hold this role. Delete anyway?`)) return;
    act("Role deleted.", deleteCustomRole({ organizationId, roleId: r.role_id, reason }));
  };

  return (
    <>
      <LiveBlock
        title="Roles"
        hint="Organization roles and their permission counts; permissions are server-defined per role."
        loading={loading} error={error} empty={!rows.length} onReload={reload}
        actions={<Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-3.5 w-3.5" />New role</Button>}
      >
        <div className="grid gap-2 md:grid-cols-2">
          {rows.map((r) => (
            <button key={r.role_id} onClick={() => setViewing(r)} className="text-left rounded-lg border border-border bg-background p-3 hover:border-primary/50">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{r.role_name}</p>
                <div className="flex gap-1">
                  {r.is_system_role && <Pill tone="warn">system</Pill>}
                  {r.is_protected && <Pill tone="bad">protected</Pill>}
                </div>
              </div>
              {r.description && <p className="mt-1 text-[11px] text-muted-foreground line-clamp-2">{r.description}</p>}
              <p className="mt-1.5 text-[11px] text-muted-foreground">{r.member_count} member{r.member_count === 1 ? "" : "s"} · {r.permission_count} permission{r.permission_count === 1 ? "" : "s"}</p>
              {!r.is_protected && !r.is_system_role && (
                <div className="mt-2">
                  <Button size="sm" variant="ghost" className="h-7 text-destructive" onClick={(e) => { e.stopPropagation(); remove(r); }}><Trash2 className="mr-1 h-3 w-3" />Delete</Button>
                </div>
              )}
            </button>
          ))}
        </div>
      </LiveBlock>

      <FormDialog
        open={creating}
        title="New role"
        fields={[{ name: "name", label: "Role name", required: true }, { name: "description", label: "Description" }]}
        onClose={() => setCreating(false)}
        onSubmit={async (v) => { await act("Role created.", createCustomRole({ organizationId, name: v.name, description: v.description })); }}
      />

      {viewing && <RolePermissionsDialog organizationId={organizationId} role={viewing} onClose={() => setViewing(null)} onRenamed={reload} />}
    </>
  );
}

function RolePermissionsDialog({ organizationId, role, onClose, onRenamed }: { organizationId: string; role: ManagedRole; onClose: () => void; onRenamed: () => void }) {
  const { data: permissions, loading, error } = useLive<RolePermission[]>(() => getManagedRolePermissions(organizationId, role.role_id), [organizationId, role.role_id]);
  const [renaming, setRenaming] = useState(false);
  const rows = permissions ?? [];
  const byModule = rows.reduce<Record<string, RolePermission[]>>((acc, p) => { (acc[p.module] ??= []).push(p); return acc; }, {});

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-2">
            {role.role_name}
            {!role.is_protected && !role.is_system_role && <Button size="sm" variant="outline" onClick={() => setRenaming(true)}>Edit</Button>}
          </DialogTitle>
        </DialogHeader>
        {error && <p className="text-xs text-destructive">{error}</p>}
        {loading && !rows.length && <p className="text-xs text-muted-foreground">Loading…</p>}
        {!loading && !rows.length && !error && <p className="text-xs text-muted-foreground">No permissions granted to this role.</p>}
        <div className="max-h-80 space-y-3 overflow-y-auto">
          {Object.entries(byModule).map(([module, perms]) => (
            <div key={module}>
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{module}</p>
              <ul className="mt-1 space-y-1">
                {perms.map((p) => <li key={p.permission_id} className="text-xs"><span className="font-medium">{p.permission_code}</span>{p.description && <span className="text-muted-foreground"> — {p.description}</span>}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </DialogContent>
      {renaming && (
        <FormDialog
          open
          title="Edit role"
          fields={[
            { name: "name", label: "Role name", required: true, initial: role.role_name },
            { name: "description", label: "Description", initial: role.description ?? "" },
          ]}
          onClose={() => setRenaming(false)}
          onSubmit={async (v) => {
            await updateCustomRole({ organizationId, roleId: role.role_id, name: v.name, description: v.description });
            toast.success("Role updated.");
            setRenaming(false);
            onRenamed();
          }}
        />
      )}
    </Dialog>
  );
}
