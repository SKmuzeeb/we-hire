import { CheckCircle2, CircleAlert, Loader2, XCircle } from "lucide-react";
import { cn } from "@/utils/cn";

export type CheckState = "pass" | "fail" | "warn" | "pending";

export interface PreflightCheck {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
  required: boolean;
}

const icon = {
  pass: { Icon: CheckCircle2, cls: "text-success", text: "Pass" },
  fail: { Icon: XCircle, cls: "text-danger", text: "Fail" },
  warn: { Icon: CircleAlert, cls: "text-warning", text: "Fallback" },
  pending: {
    Icon: Loader2,
    cls: "text-ink-muted motion-safe:animate-spin",
    text: "Checking",
  },
} as const;

export function PreflightChecks({ checks }: { checks: PreflightCheck[] }) {
  return (
    <ul
      className="divide-y divide-border rounded-md border border-border"
      aria-label="Device and system checks"
    >
      {checks.map((c) => {
        const { Icon, cls, text } = icon[c.state];
        return (
          <li
            key={c.id}
            className="flex items-start gap-3 px-3 py-2.5"
            data-testid={`check-${c.id}`}
            data-state={c.state}
          >
            <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", cls)} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">
                {c.label}
                {!c.required && (
                  <span className="ml-1.5 text-xs font-normal text-ink-muted">
                    (optional)
                  </span>
                )}
              </p>
              <p className="text-xs text-ink-muted">{c.detail}</p>
            </div>
            <span
              className={cn(
                "shrink-0 text-xs font-medium",
                cls.replace(/motion-safe:\S+/, ""),
              )}
            >
              {text}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
