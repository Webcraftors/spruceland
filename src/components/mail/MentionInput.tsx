import { useEffect, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { mentionTargets, type MentionTarget } from "@/lib/live/mail";
import { ENTITY_LABEL } from "@/lib/mail/parse";

/** A note box where typing "@" searches staff, clients, jobs, breakdowns and documents (WhatsApp-style). */
export function MentionInput({ organizationId, value, onChange, mentions, onMentionsChange, placeholder }: {
  organizationId: string; value: string; onChange: (v: string) => void;
  mentions: MentionTarget[]; onMentionsChange: (m: MentionTarget[]) => void; placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [options, setOptions] = useState<MentionTarget[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (query === null) { setOptions([]); return; }
    let live = true;
    const t = setTimeout(() => { mentionTargets(organizationId, query).then((r) => { if (live) { setOptions(r.slice(0, 12)); setActive(0); } }).catch(() => live && setOptions([])); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [organizationId, query]);

  const detect = (text: string, caret: number) => {
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret));
    setQuery(m ? m[2]! : null);
  };
  const pick = (o: MentionTarget) => {
    const el = ref.current;
    const caret = el?.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([^\s@]{0,30})$/, `@${o.label.replace(/\s+/g, "")} `);
    onChange(before + value.slice(caret));
    if (!mentions.some((x) => x.type === o.type && x.id === o.id)) onMentionsChange([...mentions, o]);
    setQuery(null);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  };

  return (
    <div className="relative">
      <Textarea ref={ref} value={value} rows={3} placeholder={placeholder ?? "Internal note. Type @ to mention a colleague, client, job or document."}
        onChange={(e) => { onChange(e.target.value); detect(e.target.value, e.target.selectionStart); }}
        onKeyDown={(e) => {
          if (!options.length || query === null) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % options.length); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + options.length) % options.length); }
          else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(options[active]!); }
          else if (e.key === "Escape") setQuery(null);
        }} />
      {query !== null && options.length > 0 && (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 text-xs shadow">
          {options.map((o, i) => (
            <li key={`${o.type}-${o.id}`} role="option" aria-selected={i === active}>
              <button type="button" className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left ${i === active ? "bg-accent" : ""}`} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
                <span className="font-semibold">{o.label}</span>
                <span className="text-muted-foreground">{ENTITY_LABEL[o.type] ?? o.type}{o.detail ? ` · ${o.detail}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {mentions.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {mentions.map((m) => (
            <button key={`${m.type}-${m.id}`} type="button" title="Remove" onClick={() => onMentionsChange(mentions.filter((x) => x !== m))}
              className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">@{m.label} · {ENTITY_LABEL[m.type]} ×</button>
          ))}
        </div>
      )}
    </div>
  );
}
