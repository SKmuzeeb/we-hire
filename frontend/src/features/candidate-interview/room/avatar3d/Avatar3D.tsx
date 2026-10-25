import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/utils/cn";
import {
  createTalkingAvatar,
  supportsWebGL,
  type AvatarDriver,
  type AvatarMood,
} from "./talkingAvatar";

/**
 * The 3D AI interviewer (free, rendered on this device). While the model loads
 * a quiet placeholder is shown; on devices without WebGL, or if loading fails,
 * the plain voice view (`fallback`) is used — the interview never waits on it.
 */
export function Avatar3D({
  state,
  onDriver,
  fallback,
  name = "Aria",
}: {
  state: AvatarMood;
  onDriver: (d: AvatarDriver | null) => void;
  fallback: ReactNode;
  name?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const driver = useRef<AvatarDriver | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "fallback">(() =>
    supportsWebGL() ? "loading" : "fallback",
  );
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (phase !== "loading" || !host.current) return;
    let cancelled = false;
    // Give up after 45 s on very slow connections; the voice view keeps going.
    const timeout = setTimeout(
      () => !driver.current && !cancelled && setPhase("fallback"),
      45_000,
    );
    createTalkingAvatar(host.current, setProgress)
      .then((d) => {
        if (cancelled) return d.dispose();
        driver.current = d;
        onDriver(d);
        setPhase("ready");
      })
      .catch(() => !cancelled && setPhase("fallback"));
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      driver.current?.dispose();
      driver.current = null;
      onDriver(null);
    };
    // load once per mount
  }, []);

  useEffect(() => {
    driver.current?.setMood(state);
  }, [state, phase]);

  if (phase === "fallback")
    return (
      <div
        data-testid="avatar-interviewer"
        data-render="voice"
        aria-label={`AI interviewer — ${state}`}
      >
        {fallback}
      </div>
    );

  return (
    <figure
      className="flex w-full flex-col items-center gap-2"
      aria-label={`${name}, AI interviewer — ${state}`}
      data-testid="avatar-interviewer"
      data-state={state}
      data-render="3d"
    >
      {/* Height-capped so the question below always fits on short (laptop) screens. */}
      <div
        className={cn(
          "relative aspect-[4/3] h-[min(36vh,320px)] max-w-full overflow-hidden rounded-2xl border bg-gradient-to-b from-[#2a3550] to-room-surface transition-shadow duration-300",
          state === "speaking" && phase === "ready"
            ? "border-primary/70 shadow-[0_0_40px_rgba(79,70,229,0.35)]"
            : "border-room-border",
        )}
      >
        <div
          ref={host}
          aria-hidden
          className={cn(
            "absolute inset-0 transition-opacity duration-700",
            phase === "ready" ? "opacity-100" : "opacity-0",
          )}
        />
        {phase === "loading" && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-room-muted"
            role="status"
          >
            <Loader2 aria-hidden className="size-6 motion-safe:animate-spin" />
            <p className="text-xs tabular-nums">
              Getting your interviewer ready…{" "}
              {progress > 0 ? `${progress}%` : ""}
            </p>
          </div>
        )}
        {phase === "ready" && (
          <span
            aria-hidden
            className={cn(
              "absolute right-3 bottom-3 size-3 rounded-full ring-2 ring-room",
              state === "speaking"
                ? "bg-primary"
                : state === "thinking"
                  ? "bg-warning"
                  : "bg-success",
            )}
          />
        )}
      </div>
      <figcaption className="text-center">
        <p className="text-sm font-semibold text-room-ink">
          {name}{" "}
          <span className="font-normal text-room-muted">· AI interviewer</span>
        </p>
        <p className="text-[10px] text-room-muted/80">
          3D avatar: Ready Player Me (CC BY-NC 4.0)
        </p>
      </figcaption>
    </figure>
  );
}
