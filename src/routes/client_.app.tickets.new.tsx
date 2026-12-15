import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { clientAuth } from "@/lib/client-auth";
import { uploadReportMedia } from "@/lib/repair-records";
import { validateReportMedia } from "@/lib/report-media";
import { Camera, X, Video, Store } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listLiveScales, reportLiveBreakdown, type LiveScale } from "@/lib/client-breakdowns";
import { usePortalSession, Card } from "@/components/portal/shared";
import { Input } from "@/components/ui/input";
import { FAULT_CATEGORIES, PRIORITIES, type Attachment, type FaultCategory, type TicketPriority } from "@/domain/types";
import { pageMeta } from "@/lib/meta";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/client_/app/tickets/new")({
  head: () => pageMeta("Report a breakdown — Spruceland Client Portal", "Raise a breakdown ticket for a scale at your store."),
  component: NewTicket,
});

function NewTicket() {
  const { session: s } = usePortalSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [liveAssets, setLiveAssets] = useState<LiveScale[] | null>(null);
  const [equipmentError, setEquipmentError] = useState("");
  const [equipmentLoading, setEquipmentLoading] = useState(true);
  const [equipmentAttempt, setEquipmentAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setEquipmentLoading(true); setEquipmentError(""); setLiveAssets(null); setAssetId("");
    listLiveScales(s.clientId, s.locationId).then(data => { if (!cancelled) setLiveAssets(data); })
      .catch(() => { if (!cancelled) setEquipmentError("Equipment could not be loaded. Please try again."); })
      .finally(() => { if (!cancelled) setEquipmentLoading(false); });
    return () => { cancelled = true; };
  }, [s.clientId, s.locationId, equipmentAttempt]);
  const assets = liveAssets ?? [];
  const [assetId, setAssetId] = useState("");
  const [department, setDepartment] = useState(s.department);
  const [fault, setFault] = useState<FaultCategory | "">("");
  const [priority, setPriority] = useState<TicketPriority>("Normal");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<(Attachment & { file: File })[]>([]);
  const savedReportId = useRef<string | null>(null);
  const requestKey = useRef<string | null>(null);
  const previews = useRef<string[]>([]);
  useEffect(() => () => previews.current.forEach(url => URL.revokeObjectURL(url)), []);
  const [busy, setBusy] = useState(false);
  const asset = assets.find(a => a.id === assetId);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const additions = Array.from(list).slice(0, 6 - files.length).flatMap(file => {
      const invalid = validateReportMedia(file);
      if (invalid) { toast.error(invalid); return []; }
      const kind = file.type.startsWith("video") ? "video" : "image";
      const preview = URL.createObjectURL(file);
      previews.current.push(preview);
      return [{ id: crypto.randomUUID(), name: file.name, kind, size: file.size, file, preview } as Attachment & { file: File }];
    });
    setFiles(p => [...p, ...additions]);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!asset || !fault || description.trim().length < 5) { toast.error("Choose the scale, the fault and describe the problem."); return; }
    setBusy(true);
    try {
        requestKey.current ??= crypto.randomUUID();
        const report = savedReportId.current ? { id: savedReportId.current } : await reportLiveBreakdown({ organizationId: s.clientId, equipmentId: asset.id, locationId: s.locationId, fault, priority, requestKey: requestKey.current,
          contactName: s.employeeName, description: `${asset.make} ${asset.model} (S/N ${asset.serial}) · ${department}\n${description.trim()}` });
        if (!report?.id) throw new Error("The report could not be saved.");
        savedReportId.current = report.id;
        void queryClient.invalidateQueries({ queryKey: ["client-reports", s.userId, s.clientId] });
        for (const f of files) await uploadReportMedia(clientAuth, report.id, f.id, f.file);
        toast.success("Breakdown reported. Spruceland has been notified.");
        navigate({ to: "/client/app/tickets/$id", params: { id: report.id } });
    } catch (err) { toast.error(err instanceof Error ? err.message : "The report could not be saved."); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="text-xl font-extrabold">Report a breakdown</h1>
      <Card>
        <div className="flex items-start gap-3 text-sm">
          <Store className="h-4 w-4 text-primary mt-0.5" />
          <div className="min-w-0"><div className="font-semibold">{s.site.name}</div><div className="text-xs text-muted-foreground">{s.clientName} · {s.site.city}, {s.site.province} Province</div></div>
        </div>
      </Card>

      <div className="space-y-2">
        <Label>Which scale?</Label>
        <Select disabled={equipmentLoading || !!equipmentError || busy} value={assetId} onValueChange={v => { setAssetId(v); const a = assets.find(x => x.id === v); if (a?.department) setDepartment(a.department); }}>
          <SelectTrigger className="h-12"><SelectValue placeholder="Select equipment" /></SelectTrigger>
          <SelectContent>{assets.map(a => <SelectItem key={a.id} value={a.id}>{a.make} {a.model} · {a.department} · {a.serial}</SelectItem>)}</SelectContent>
        </Select>
        {equipmentLoading && <p role="status" className="text-xs text-muted-foreground">Loading equipment…</p>}
        {equipmentError && <div className="space-y-2"><p role="alert" className="text-xs text-destructive">{equipmentError}</p><Button type="button" variant="outline" size="sm" onClick={() => setEquipmentAttempt(n => n + 1)}>Try again</Button></div>}
        {!equipmentLoading && !equipmentError && liveAssets?.length === 0 && <p className="text-xs text-muted-foreground">No scales are registered at your store yet. Ask Spruceland to add them under Equipment & ZMA.</p>}
        {asset && (
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/50 p-3 text-xs">
            <Field k="Make" v={asset.make} /><Field k="Model" v={asset.model} /><Field k="Serial no." v={asset.serial} /><Field k="Type" v={`${asset.type} · ${asset.capacity}`} />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Label>Department</Label>
        <Input aria-label="Department" value={department} onChange={event => setDepartment(event.target.value)} disabled={busy} />
      </div>

      <div className="space-y-2">
        <Label>What's wrong?</Label>
        <div className="flex flex-wrap gap-2">
          {FAULT_CATEGORIES.map(f => <Button variant="outline" type="button" key={f} onClick={() => setFault(f)} className={cn("rounded-full border px-3 h-8 text-xs", fault === f ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border")}>{f}</Button>)}
        </div>
      </div>

      <div className="space-y-2">
        <Label>How badly is it affecting work?</Label>
        <div className="grid grid-cols-4 gap-2">
          {PRIORITIES.map(p => <Button variant="outline" type="button" key={p} onClick={() => setPriority(p)} className={cn("rounded-lg border h-10 text-xs font-semibold", priority === p ? (p === "Critical" ? "bg-destructive text-destructive-foreground border-destructive" : "bg-primary text-primary-foreground border-primary") : "bg-card border-border")}>{p}</Button>)}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="d">Describe the problem</Label>
        <Textarea id="d" rows={4} value={description} onChange={e => setDescription(e.target.value)} placeholder="What happened, when it started, any error shown on the display…" />
      </div>

      <div className="space-y-2">
        <Label>Photos or video</Label>
        <div className="grid grid-cols-3 gap-2">
          {files.map(f => (
            <div key={f.id} className="relative aspect-square rounded-lg border border-border bg-muted overflow-hidden grid place-items-center">
              {f.preview && f.kind === "image" ? <img src={f.preview} alt={f.name} className="h-full w-full object-cover" /> : <div className="text-center p-1"><Video className="h-5 w-5 mx-auto text-muted-foreground" /><div className="text-[9px] truncate">{f.name}</div></div>}
              <Button variant="ghost" size="icon" type="button" aria-label="Remove" onClick={() => setFiles(p => p.filter(x => x.id !== f.id))} className="absolute top-1 right-1 h-6 w-6 grid place-items-center rounded-full bg-background/90"><X className="h-3 w-3" /></Button>
            </div>
          ))}
          {files.length < 6 && (
            <label className="aspect-square rounded-lg border-2 border-dashed border-border grid place-items-center text-muted-foreground cursor-pointer hover:border-primary/50">
              <div className="text-center"><Camera className="h-5 w-5 mx-auto" /><div className="text-[10px] mt-1">Add</div></div>
              <input aria-label="Photos or video" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime" multiple className="sr-only" onChange={e => { addFiles(e.target.files); e.target.value = ""; }} />
            </label>
          )}
        </div>
      </div>

      <Button type="submit" disabled={busy || equipmentLoading || !!equipmentError || !asset} className="w-full h-12 text-base font-semibold">Raise ticket</Button>
    </form>
  );
}

function Field({ k, v }: { k: string; v: string }) {
  return <div className="min-w-0"><div className="text-muted-foreground">{k}</div><div className="font-semibold truncate">{v}</div></div>;
}
