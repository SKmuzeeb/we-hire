import { Mic, MicOff, VideoOff } from "lucide-react";
import { cn } from "@/utils/cn";
import { VideoPreview } from "../media/VideoPreview";

export function SelfViewTile({
  stream,
  cameraOn,
  micOn,
  level,
}: {
  stream: MediaStream | null;
  cameraOn: boolean;
  micOn: boolean;
  level: number;
}) {
  return (
    <div className="absolute top-4 right-4 z-10 aspect-video w-40 overflow-hidden rounded-lg border border-room-border bg-room-raised shadow-lg sm:w-56">
      <VideoPreview stream={stream} hidden={!cameraOn} />
      {!cameraOn && (
        <div className="absolute inset-0 flex items-center justify-center text-room-muted">
          <VideoOff aria-hidden className="size-6" />
          <span className="sr-only">Camera off</span>
        </div>
      )}
      <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">
        {micOn ? (
          <Mic aria-hidden className="size-3" />
        ) : (
          <MicOff aria-hidden className="size-3 text-red-300" />
        )}
        <span>You{micOn ? "" : " · muted"}</span>
        {micOn && (
          <span
            aria-hidden
            className="ml-1 h-1.5 w-8 overflow-hidden rounded-full bg-white/20"
          >
            <span
              className={cn("block h-full bg-green-400")}
              style={{ width: `${Math.round(level * 100)}%` }}
            />
          </span>
        )}
      </div>
    </div>
  );
}
