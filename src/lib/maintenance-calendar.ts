/** Read-only adapter for existing permission-checking calendar functions. */
export type CalendarRow = Record<string, unknown>;
export type CalendarRpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

export async function readCalendar(rpc: CalendarRpc, actorOrganizationId: string, ownerOrganizationId: string, locationId?: string): Promise<CalendarRow[]> {
  if (!actorOrganizationId || !ownerOrganizationId) throw new Error("Choose a company to view its schedule.");
  const rows: CalendarRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await rpc("list_equipment_maintenance_schedule", {
      p_actor_organization_id: actorOrganizationId, p_owner_organization_id: ownerOrganizationId,
      p_limit: 500, p_offset: offset,
    });
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error("The schedule could not be loaded.");
    const page = data as CalendarRow[];
    rows.push(...page);
    if (page.length < 500) break;
  }
  return rows.filter(row => !locationId || row["location_id"] === locationId);
}

export function calendarText(row: CalendarRow, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : "";
}

export function filterCalendar(rows: CalendarRow[], search: string, status: string, month: string): CalendarRow[] {
  return rows.filter(row => {
    const label = ["equipment_name", "plan_name", "maintenance_type_name"].map(key => calendarText(row, key)).join(" ").toLowerCase();
    return label.includes(search.toLowerCase()) && (!status || row["due_status"] === status)
      && (!month || calendarText(row, "scheduled_month").slice(0, 7) === month || (!row["scheduled_month"] && calendarText(row, "due_on").slice(0, 7) === month));
  });
}
