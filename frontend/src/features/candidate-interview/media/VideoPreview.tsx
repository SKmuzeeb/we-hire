import { useEffect, useRef } from "react";
import { cn } from "@/utils/cn";

/** Muted, mirrored self-view of the candidate's camera. */
export function VideoPreview({
  stream,
  className,
  hidden,
}: {
  stream: MediaStream | null;
  className?: string;
  hidden?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play?.()?.catch?.(() => {});
  }, [stream]);
  return (
    <video
      ref={ref}
      muted
      playsInline
      autoPlay
      aria-label="Your camera preview (mirrored)"
      className={cn(
        "h-full w-full -scale-x-100 object-cover",
        hidden && "invisible",
        className,
      )}
    />
  );
}
