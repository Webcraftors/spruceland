import { useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { useLive, type Row } from "@/lib/live/api";
import { LiveBlock, Pill } from "@/components/live/LiveBlock";
import { Button } from "@/components/ui/button";
import { FormDialog, type Field } from "@/components/live/FormDialog";
import {
  getEquipmentConfiguration, getOrganizationLocationTypes,
  saveEquipmentCategory, saveEquipmentType, saveEquipmentCondition, saveEquipmentManufacturer,
  saveEquipmentModel, saveEquipmentMaintenanceType, saveLocationTypeConfig,
} from "@/lib/live/org-admin";

/** Equipment reference data: the categories, types, manufacturers, models, conditions and
 *  maintenance types every piece of registered equipment refers to.
 *
 *  `get_equipment_configuration` returns an untyped Json document whose section key names are not
 *  documented in this repository, so sections are discovered at runtime by the shape of their rows
 *  rather than by assuming key names. The save_* functions are fully documented, so editing works
 *  regardless of what the read returns — a section whose rows can't be located still offers its
 *  "Add" action. */
export function EquipmentConfiguration({ organizationId }: { organizationId: string }) {
  const config = useLive<Record<string, unknown>>(() => getEquipmentConfiguration(organizationId), [organizationId]);
  const locationTypes = useLive<Row[]>(() => getOrganizationLocationTypes(organizationId, true), [organizationId]);
  const [dialog, setDialog] = useState<{ kind: SectionKind; row?: Row } | null>(null);

  const sections = discoverSections(config.data);
  const reloadAll = () => { config.reload(); locationTypes.reload(); };

  const run = async (p: Promise<unknown>, label: string) => {
    try { await p; toast.success(label); reloadAll(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "That didn't save."); }
  };

  const categories = sections.categories ?? [];
  const types = sections.types ?? [];
  const manufacturers = sections.manufacturers ?? [];

  const submit = async (kind: SectionKind, v: Record<string, string>, row?: Row) => {
    const n = (s: string) => (s.trim() === "" ? undefined : Number(s));
    if (kind === "categories") return run(saveEquipmentCategory({ organizationId, categoryCode: v.code, displayName: v.name, description: v.description || undefined, sortOrder: n(v.sort ?? "") }), "Category saved.");
    if (kind === "types") return run(saveEquipmentType({ organizationId, typeCode: v.code, displayName: v.name, categoryId: v.category, description: v.description || undefined, sortOrder: n(v.sort ?? "") }), "Equipment type saved.");
    if (kind === "conditions") return run(saveEquipmentCondition({ organizationId, conditionCode: v.code, displayName: v.name, description: v.description || undefined, sortOrder: n(v.sort ?? "") }), "Condition saved.");
    if (kind === "locationTypes") return run(saveLocationTypeConfig({ organizationId, typeCode: v.code, displayName: v.name, description: v.description || undefined, sortOrder: n(v.sort ?? "") }), "Site type saved.");
    if (kind === "manufacturers") return run(saveEquipmentManufacturer({ organizationId, manufacturerId: row ? pickId(row) : null, manufacturerName: v.name, description: v.description || undefined, websiteUrl: v.website || undefined }), "Manufacturer saved.");
    if (kind === "models") return run(saveEquipmentModel({ organizationId, modelId: row ? pickId(row) : null, modelName: v.name, manufacturerId: v.manufacturer, equipmentTypeId: v.type, modelNumber: v.number || undefined, description: v.description || undefined }), "Model saved.");
    return run(saveEquipmentMaintenanceType({ organizationId, maintenanceTypeId: row ? pickId(row) : null, typeCode: v.code, displayName: v.name, description: v.description || undefined, defaultIntervalValue: n(v.interval ?? ""), defaultIntervalUnit: v.unit || undefined }), "Maintenance type saved.");
  };

  const fieldsFor = (kind: SectionKind, row?: Row): Field[] => {
    const base = (codeLabel = "Code") => [
      { name: "code", label: codeLabel, required: true, initial: String(row?.["type_code"] ?? row?.["category_code"] ?? row?.["condition_code"] ?? "") },
      { name: "name", label: "Display name", required: true, initial: String(row?.["display_name"] ?? "") },
      { name: "description", label: "Description", initial: String(row?.["description"] ?? "") },
      { name: "sort", label: "Sort order", type: "number" as const, initial: row?.["sort_order"] != null ? String(row["sort_order"]) : "" },
    ];
    if (kind === "categories" || kind === "conditions" || kind === "locationTypes") return base();
    if (kind === "types") return [...base(), { name: "category", label: "Category", type: "select", required: true, options: categories.map((c) => ({ value: pickId(c) ?? "", label: String(c["display_name"] ?? c["category_code"] ?? "Category") })), initial: String(row?.["category_id"] ?? "") }];
    if (kind === "manufacturers") return [
      { name: "name", label: "Manufacturer", required: true, initial: String(row?.["manufacturer_name"] ?? "") },
      { name: "website", label: "Website", initial: String(row?.["website_url"] ?? "") },
      { name: "description", label: "Description", initial: String(row?.["description"] ?? "") },
    ];
    if (kind === "models") return [
      { name: "name", label: "Model name", required: true, initial: String(row?.["model_name"] ?? "") },
      { name: "number", label: "Model number", initial: String(row?.["model_number"] ?? "") },
      { name: "manufacturer", label: "Manufacturer", type: "select", required: true, options: manufacturers.map((m) => ({ value: pickId(m) ?? "", label: String(m["manufacturer_name"] ?? "Manufacturer") })), initial: String(row?.["manufacturer_id"] ?? "") },
      { name: "type", label: "Equipment type", type: "select", required: true, options: types.map((t) => ({ value: pickId(t) ?? "", label: String(t["display_name"] ?? t["type_code"] ?? "Type") })), initial: String(row?.["equipment_type_id"] ?? "") },
      { name: "description", label: "Description", initial: String(row?.["description"] ?? "") },
    ];
    return [...base(), { name: "interval", label: "Default interval", type: "number", initial: row?.["default_interval_value"] != null ? String(row["default_interval_value"]) : "" },
      { name: "unit", label: "Interval unit", type: "select", options: [{ value: "day", label: "Days" }, { value: "week", label: "Weeks" }, { value: "month", label: "Months" }, { value: "year", label: "Years" }], initial: String(row?.["default_interval_unit"] ?? "") }];
  };

  const blocks: { kind: SectionKind; title: string; hint: string; rows: Row[]; label: (r: Row) => string }[] = [
    { kind: "categories", title: "Equipment categories", hint: "Top-level grouping for equipment types.", rows: categories, label: (r) => String(r["display_name"] ?? r["category_code"] ?? "Category") },
    { kind: "types", title: "Equipment types", hint: "Scale, weighbridge, indicator and so on.", rows: types, label: (r) => String(r["display_name"] ?? r["type_code"] ?? "Type") },
    { kind: "manufacturers", title: "Manufacturers", hint: "Makers of the equipment and indicators you service.", rows: manufacturers, label: (r) => String(r["manufacturer_name"] ?? "Manufacturer") },
    { kind: "models", title: "Models", hint: "Specific models under each manufacturer and type.", rows: sections.models ?? [], label: (r) => String(r["model_name"] ?? "Model") },
    { kind: "conditions", title: "Conditions", hint: "Condition grades recorded against equipment.", rows: sections.conditions ?? [], label: (r) => String(r["display_name"] ?? r["condition_code"] ?? "Condition") },
    { kind: "maintenanceTypes", title: "Maintenance types", hint: "Service and verification types with their default intervals.", rows: sections.maintenanceTypes ?? [], label: (r) => String(r["display_name"] ?? r["type_code"] ?? "Maintenance type") },
    { kind: "locationTypes", title: "Site types", hint: "Site/branch classifications used when registering locations.", rows: locationTypes.data ?? [], label: (r) => String(r["display_name"] ?? r["type_code"] ?? "Site type") },
  ];

  return (
    <div className="space-y-3">
      {blocks.map((b) => (
        <LiveBlock key={b.kind} title={b.title} hint={b.hint}
          loading={b.kind === "locationTypes" ? locationTypes.loading : config.loading}
          error={b.kind === "locationTypes" ? locationTypes.error : config.error}
          empty={!b.rows.length}
          onReload={reloadAll}
          actions={<Button size="sm" onClick={() => setDialog({ kind: b.kind })}><Plus className="mr-1 h-3.5 w-3.5" />Add</Button>}
        >
          <div className="flex flex-wrap gap-1.5">
            {b.rows.map((r, i) => (
              <button key={pickId(r) ?? i} onClick={() => setDialog({ kind: b.kind, row: r })} className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs hover:border-primary/50">
                {b.label(r)}
                {r["status"] && r["status"] !== "active" && <Pill tone="muted">{String(r["status"])}</Pill>}
              </button>
            ))}
          </div>
        </LiveBlock>
      ))}

      {dialog && (
        <FormDialog
          open
          title={`${dialog.row ? "Edit" : "New"} ${titleFor(dialog.kind)}`}
          fields={fieldsFor(dialog.kind, dialog.row)}
          onClose={() => setDialog(null)}
          onSubmit={async (v) => { await submit(dialog.kind, v, dialog.row); setDialog(null); }}
        />
      )}
    </div>
  );
}

type SectionKind = "categories" | "types" | "manufacturers" | "models" | "conditions" | "maintenanceTypes" | "locationTypes";

const titleFor = (k: SectionKind) =>
  ({ categories: "category", types: "equipment type", manufacturers: "manufacturer", models: "model", conditions: "condition", maintenanceTypes: "maintenance type", locationTypes: "site type" })[k];

export function pickId(row: Row): string | null {
  for (const key of ["id", "category_id", "equipment_type_id", "type_id", "manufacturer_id", "model_id", "condition_id", "maintenance_type_id"]) {
    const value = row[key];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

/** Finds each reference-data list inside the untyped configuration document by the shape of its
 *  rows, so a different key name in the response doesn't silently produce empty sections. */
export function discoverSections(config: Record<string, unknown> | null): Partial<Record<SectionKind, Row[]>> {
  const out: Partial<Record<SectionKind, Row[]>> = {};
  if (!config || typeof config !== "object") return out;
  for (const value of Object.values(config)) {
    if (!Array.isArray(value) || value.length === 0) continue;
    const first = value[0];
    if (!first || typeof first !== "object") continue;
    const row = first as Row;
    const has = (k: string) => Object.prototype.hasOwnProperty.call(row, k);
    let kind: SectionKind | null = null;
    if (has("category_code")) kind = "categories";
    else if (has("manufacturer_name")) kind = "manufacturers";
    else if (has("model_name")) kind = "models";
    else if (has("condition_code")) kind = "conditions";
    else if (has("default_interval_unit") || has("default_interval_value") || has("maintenance_type_id")) kind = "maintenanceTypes";
    else if (has("type_code") && (has("category_id") || has("equipment_type_id"))) kind = "types";
    if (kind && !out[kind]) out[kind] = value as Row[];
  }
  return out;
}
