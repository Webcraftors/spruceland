import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useLive } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { FormDialog, type Field } from "@/components/live/FormDialog";
import { listManagedDepartments, createDepartment, updateDepartment, setDepartmentStatus, isMissingFunction, type ManagedDepartment } from "@/lib/live/org-admin";

/** Department structure for one organization. Writes use the existing create/update/set-status
 *  functions; the list needs `list_managed_departments` from migration 0010. */
export function OrgDepartments({ organizationId }: { organizationId: string }) {
  const { data, error, loading, reload } = useLive<ManagedDepartment[]>(() => listManagedDepartments(organizationId), [organizationId]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ManagedDepartment | null>(null);
  const rows = data ?? [];

  const act = (label: string, p: Promise<unknown>) =>
    p.then(() => { toast.success(label); reload(); }).catch((e) => toast.error(e instanceof Error ? e.message : "That didn't save."));

  const toggleStatus = (d: ManagedDepartment) => {
    const next = d.status === "active" ? "inactive" : "active";
    const reason = window.prompt(`Reason for setting ${d.name} to ${next}?`)?.trim();
    if (!reason) return;
    act(`${d.name} is now ${next}.`, setDepartmentStatus({ organizationId, departmentId: d.id, status: next, reason }));
  };

  const parentOptions = rows.map((d) => ({ value: d.id, label: d.name }));
  const fields = (d?: ManagedDepartment): Field[] => [
    { name: "name", label: "Department name", required: true, initial: d?.name ?? "" },
    { name: "description", label: "Description", initial: d?.description ?? "" },
    { name: "parent", label: "Parent department", type: "select", options: parentOptions.filter((o) => o.value !== d?.id), initial: d?.parent_department_id ?? "" },
  ];

  if (error && isMissingFunction(error)) {
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">Department reading isn't installed in the database yet</p>
        <p className="mx-auto mt-1 max-w-md">Apply migration <code className="rounded bg-muted px-1">0010_audit_and_department_reads.sql</code> once the database is resumed. Creating and editing departments already works server-side.</p>
      </div>
    );
  }

  return (
    <>
      <LiveBlock title="Departments" hint="Used for permission scope, notification routing and member assignment." loading={loading} error={error} empty={!rows.length} onReload={reload}
        actions={<Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-3.5 w-3.5" />New department</Button>}>
        <div className="space-y-2">
          {rows.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{d.name}</p>
                <p className="text-[11px] text-muted-foreground">{d.parent_name ? `under ${d.parent_name} · ` : ""}{d.member_count} member{d.member_count === 1 ? "" : "s"}{d.description ? ` · ${d.description}` : ""}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Pill tone={d.status === "active" ? "ok" : "bad"}>{d.status}</Pill>
                <Button size="sm" variant="outline" onClick={() => setEditing(d)}>Edit</Button>
                <Button size="sm" variant="outline" onClick={() => toggleStatus(d)}>{d.status === "active" ? "Deactivate" : "Reactivate"}</Button>
              </div>
            </div>
          ))}
        </div>
      </LiveBlock>

      <FormDialog open={creating} title="New department" fields={fields()} onClose={() => setCreating(false)}
        onSubmit={async (v) => { await act("Department created.", createDepartment({ organizationId, name: v.name, description: v.description || undefined, parentDepartmentId: v.parent || undefined })); }} />

      {editing && (
        <FormDialog open title={`Edit ${editing.name}`} fields={fields(editing)} onClose={() => setEditing(null)}
          onSubmit={async (v) => { await act("Department updated.", updateDepartment({ organizationId, departmentId: editing.id, name: v.name, description: v.description, parentDepartmentId: v.parent || null })); setEditing(null); }} />
      )}
    </>
  );
}
