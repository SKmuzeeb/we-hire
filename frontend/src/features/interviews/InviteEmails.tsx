import { useState } from "react";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";
import { ApiError } from "@/api/client";
import type { EmailProvider, InviteEmail } from "@/api/types";
import { formatDateTime } from "@/utils/format";

const statusTone = {
  queued: "info",
  sent: "success",
  logged: "warning",
  failed: "danger",
  skipped: "warning",
} as const;
const statusLabel = {
  queued: "sending…",
  sent: "sent",
  logged: "not delivered (log mode)",
  failed: "failed — retrying",
  skipped: "skipped (do not contact)",
} as const;

export function inviteToast(
  invite: InviteEmail | null,
  provider: EmailProvider,
) {
  if (!invite) return;
  if (invite.status === "skipped")
    toast.warning("Invite not emailed", {
      description: "The candidate asked not to be contacted.",
    });
  else if (provider === "log")
    toast.info(`Invite email recorded for ${invite.to}`, {
      description:
        "Log mode: nothing is delivered until SMTP is configured in backend/.env (EMAIL_PROVIDER=smtp).",
    });
  else toast.success(`Invite email sending to ${invite.to}`);
}

/** "Send invite email" button: queues a (re)send through the backend job queue. */
export function SendInviteButton({
  interviewId,
  onSent,
  variant = "secondary",
}: {
  interviewId: string;
  onSent?: () => void;
  variant?: "secondary" | "ghost" | "primary";
}) {
  const { api } = useServices();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={variant}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api.sendInvite(interviewId);
          inviteToast(r.invite, r.emailProvider);
          onSent?.();
        } catch (err) {
          toast.error("Could not send the invite", {
            description: err instanceof ApiError ? err.message : undefined,
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Mail aria-hidden />
      {busy ? "Sending…" : "Send invite email"}
    </Button>
  );
}

/** Live invite status for a just-scheduled interview (polls until the worker has sent it). */
export function InviteEmailStatus({ interviewId }: { interviewId: string }) {
  const { api } = useServices();
  const [tick, setTick] = useState(0);
  const state = useAsync(
    () => api.inviteEmails(interviewId),
    [interviewId, tick],
    { pollMs: 3_000 },
  );
  return (
    <div className="space-y-2">
      {state.data ? (
        <InviteEmailList emails={state.data.emails} />
      ) : (
        <p className="text-sm text-ink-muted">Loading email status…</p>
      )}
      <SendInviteButton
        interviewId={interviewId}
        variant="ghost"
        onSent={() => setTick((n) => n + 1)}
      />
    </div>
  );
}

export function InviteEmailList({ emails }: { emails: InviteEmail[] }) {
  if (emails.length === 0)
    return <p className="text-sm text-ink-muted">No invite emailed yet.</p>;
  return (
    <ul className="space-y-2 text-sm" aria-label="Invite emails">
      {emails.map((e) => (
        <li
          key={e.emailId}
          className="flex flex-col gap-0.5 rounded-md border border-border p-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-ink">{e.to}</span>
            <Badge tone={statusTone[e.status]}>{statusLabel[e.status]}</Badge>
          </div>
          <span className="text-xs text-ink-muted">
            {formatDateTime(e.sentAt ?? e.createdAt)}
            {e.attempts > 1 ? ` · ${e.attempts} attempts` : ""}
            {e.error && e.status === "failed" ? ` · ${e.error}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}
