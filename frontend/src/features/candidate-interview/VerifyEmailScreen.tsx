import { useEffect, useState, type FormEvent } from "react";
import { MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { ApiError, type ApiClient } from "@/api/client";

/**
 * Before the interview opens, the person holding the link proves they control
 * the candidate's inbox: a 6-digit code is emailed to the address on file.
 */
export function VerifyEmailScreen({
  api,
  maskedEmail,
  onVerified,
}: {
  api: ApiClient;
  maskedEmail: string;
  onVerified: (token: string) => void;
}) {
  const [sent, setSent] = useState<{ sentTo: string; devCode?: string } | null>(
    null,
  );
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.startVerification();
      setSent(r);
      setCooldown(30);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not send the code",
      );
      if (err instanceof ApiError && typeof err.body.retryAfterS === "number")
        setCooldown(err.body.retryAfterS);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from the email.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onVerified((await api.confirmVerification(code)).token);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not check the code",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md px-4 py-16">
      <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary-soft text-primary">
        <MailCheck aria-hidden className="size-6" />
      </div>
      <h1 className="mt-4 text-center text-2xl font-semibold tracking-tight text-ink">
        Verify your email
      </h1>
      <p className="mt-2 text-center text-sm text-ink-secondary">
        To make sure this interview is taken by the invited candidate, we'll
        email a 6-digit code to{" "}
        <strong className="text-ink">{sent?.sentTo ?? maskedEmail}</strong>.
      </p>
      {!sent ? (
        <Button
          className="mt-6 w-full"
          disabled={busy || cooldown > 0}
          onClick={() => void send()}
        >
          {busy
            ? "Sending…"
            : cooldown > 0
              ? `Send code (${cooldown}s)`
              : "Send code"}
        </Button>
      ) : (
        <form className="mt-6 space-y-3" onSubmit={confirm} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="otp">6-digit code</Label>
            <Input
              id="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="text-center text-lg tracking-[0.5em] tabular-nums"
              autoFocus
            />
          </div>
          {sent.devCode && (
            <p className="rounded-md bg-warning-soft px-3 py-2 text-xs text-warning">
              Development (log mode, no email sent): your code is{" "}
              <strong className="tabular-nums">{sent.devCode}</strong>
            </p>
          )}
          <Button
            type="submit"
            className="w-full"
            disabled={busy || code.length !== 6}
          >
            {busy ? "Checking…" : "Verify and continue"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            disabled={busy || cooldown > 0}
            onClick={() => void send()}
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 text-center text-sm text-danger">
          {error}
        </p>
      )}
      <p className="mt-6 text-center text-xs text-ink-muted">
        The code expires in 10 minutes. Check your spam folder if it doesn't
        arrive.
      </p>
    </div>
  );
}
