import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Mail, Phone } from "lucide-react";
import type { Contact, Portal } from "@/lib/support/api";

export function QuestionLink({ portal, id, className, children }: { portal: Portal; id: string; className?: string; children: ReactNode }) {
  return portal === "client" ? <Link to="/client/app/help/questions/$id" params={{ id }} className={className}>{children}</Link>
    : <Link to="/help/questions/$id" params={{ id }} className={className}>{children}</Link>;
}
export function AskLink({ portal, from, className, onClick, children }: { portal: Portal; from?: string; className?: string; onClick?: () => void; children: ReactNode }) {
  const search = from ? { from } : {};
  return portal === "client" ? <Link to="/client/app/help/ask" search={search} className={className} onClick={onClick}>{children}</Link>
    : <Link to="/help/ask" search={search} className={className} onClick={onClick}>{children}</Link>;
}

/** Only the channels somebody has filled in. With none, nothing is drawn. */
export function ContactLines({ contact }: { contact: Contact | null | undefined }) {
  if (!contact?.email && !contact?.phone) return null;
  return <div className="space-y-1 text-sm">
    <p className="font-semibold">Or contact support</p>
    {contact.email && <a className="flex items-center gap-2 break-all text-primary hover:underline" href={`mailto:${contact.email}`}><Mail className="h-4 w-4 shrink-0" aria-hidden />{contact.email}</a>}
    {contact.phone && <a className="flex items-center gap-2 text-primary hover:underline" href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`}><Phone className="h-4 w-4 shrink-0" aria-hidden />{contact.phone}</a>}
    {contact.hours && <p className="text-muted-foreground">{contact.hours}</p>}
  </div>;
}

export const Problem = ({ error, retry }: { error: Error; retry?: () => void }) =>
  <p role="alert" className="text-sm text-destructive">{error.message}{retry && <> <button type="button" className="font-semibold underline" onClick={retry}>Try again</button></>}</p>;

export const NoPasswords = () => <p className="text-xs text-muted-foreground">Don't paste passwords, PINs or codes. Support never needs them.</p>;
