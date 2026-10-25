import { useState } from "react";
import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/feedback/Notices";
import { QueryState } from "@/components/feedback/QueryState";
import { Logo } from "@/components/layout/Logo";
import { useAuth } from "@/app/providers/AuthContext";
import { useServices } from "@/app/providers/ServicesContext";
import { useAsync } from "@/hooks/useAsync";

/** DEVELOPMENT-ONLY sign-in: pick a seeded synthetic user. Disabled on the server unless DEV_LOGIN_ENABLED=true. */
export function LoginPage() {
  const { api } = useServices();
  const { login, error } = useAuth();
  const users = useAsync(() => api.devUsers(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg space-y-5">
        <Logo subtitle="Reliable AI interviews. Transparent evaluation. Human decisions." />
        <Card className="p-5">
          <h1 className="text-lg font-semibold text-ink">Sign in</h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Choose a workspace user. Each user belongs to one customer (tenant)
            and only ever sees that customer’s data.
          </p>
          <div className="mt-4">
            <QueryState state={users} rows={5}>
              {(list) => (
                <ul className="divide-y divide-border rounded-md border border-border">
                  {list.map((u) => (
                    <li
                      key={u.userId}
                      className="flex items-center gap-3 px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink">
                          {u.displayName}
                        </p>
                        <p className="text-xs text-ink-muted">
                          <span className="capitalize">
                            {u.role === "platform_admin"
                              ? "Product admin"
                              : u.role}
                          </span>{" "}
                          · {u.tenantName}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={async () => {
                          setBusy(u.userId);
                          setFailed(null);
                          try {
                            await login(u.userId);
                          } catch (e) {
                            setFailed(
                              e instanceof Error ? e.message : "Sign-in failed",
                            );
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        <LogIn aria-hidden />
                        {busy === u.userId ? "Signing in…" : "Sign in"}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </div>
          {(failed || error) && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {failed ?? error}
            </p>
          )}
        </Card>
        <Notice tone="warning" title="Development sign-in">
          Signed dev tokens for synthetic users. Not a production identity
          system — see docs/SECURITY.md.
        </Notice>
      </div>
    </div>
  );
}
