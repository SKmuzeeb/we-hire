import type { ReactNode } from "react";
import {
  CheckCircle2,
  CircleAlert,
  Hand,
  Keyboard,
  Loader2,
  LogOut,
  Mic,
  MicOff,
  Send,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { CandidateSession } from "@/api/types";
import { cn } from "@/utils/cn";
import type { SaveState } from "./useInterviewSession";

export function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function ControlButton({
  label,
  shortcut,
  pressed,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      aria-keyshortcuts={shortcut}
      title={shortcut ? `${label} (${shortcut})` : label}
      className="flex flex-col items-center gap-0.5 rounded-md px-2.5 py-1.5 text-[11px] text-room-muted hover:bg-room-raised hover:text-room-ink focus-visible:outline-2 focus-visible:outline-primary [&_svg]:size-5"
    >
      {children}
      <span className="hidden xl:inline">
        {shortcut ? `${label} · ${shortcut}` : label}
      </span>
      <span className="sr-only xl:hidden">{label}</span>
    </button>
  );
}

function SaveIndicator({
  save,
  pending,
}: {
  save: SaveState;
  pending: number;
}) {
  if (save.kind === "failed")
    return (
      <span className="flex items-center gap-1.5 text-red-300">
        <CircleAlert aria-hidden className="size-3.5" />
        Not saved yet — retrying ({pending} queued)
      </span>
    );
  if (save.kind === "saving" || pending > 0)
    return (
      <span className="flex items-center gap-1.5 text-room-muted">
        <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
        Saving…
      </span>
    );
  if (save.kind === "saved")
    return (
      <span
        className="flex items-center gap-1.5 text-green-300"
        title="Acknowledged by the server and stored durably"
      >
        <CheckCircle2 aria-hidden className="size-3.5" />
        Saved to server
      </span>
    );
  return <span className="text-room-muted">Answer not submitted yet</span>;
}

export function BottomBar(props: {
  question: CandidateSession["questions"][number];
  total: number;
  elapsedSeconds: number;
  questionSeconds: number;
  online: boolean;
  save: SaveState;
  pending: number;
  micOn: boolean;
  cameraOn: boolean;
  typing: boolean;
  interviewerVoice: boolean;
  submitting: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onToggleTyping: () => void;
  onToggleVoice: () => void;
  onSubmit: () => void;
  onStop: () => void;
  onExit: () => void;
}) {
  const { question } = props;
  const remaining = question.expectedSeconds - props.questionSeconds;
  return (
    <footer className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-room-border bg-room-surface px-4 py-2">
      <div className="flex min-w-0 flex-col text-xs">
        <span className="font-medium text-room-ink">
          Question {question.ordinal} of {props.total} · {question.competency}
        </span>
        <span className="text-room-muted tabular-nums">
          Elapsed {formatClock(props.elapsedSeconds)} ·{" "}
          {remaining >= 0
            ? `~${formatClock(remaining)} suggested left`
            : `${formatClock(remaining)} over suggestion (no penalty)`}
        </span>
      </div>
      <div className="flex items-center gap-3 text-xs" role="status">
        <span
          className={cn(
            "flex items-center gap-1.5",
            props.online ? "text-room-muted" : "text-amber-300",
          )}
        >
          {props.online ? (
            <Wifi aria-hidden className="size-3.5" />
          ) : (
            <WifiOff aria-hidden className="size-3.5" />
          )}
          {props.online ? "Connected" : "Offline"}
        </span>
        <SaveIndicator save={props.save} pending={props.pending} />
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <ControlButton
          label={props.micOn ? "Mute" : "Unmute"}
          shortcut="Alt+M"
          pressed={!props.micOn}
          onClick={props.onToggleMic}
        >
          {props.micOn ? (
            <Mic aria-hidden />
          ) : (
            <MicOff aria-hidden className="text-red-300" />
          )}
        </ControlButton>
        <ControlButton
          label={props.cameraOn ? "Camera off" : "Camera on"}
          shortcut="Alt+V"
          pressed={!props.cameraOn}
          onClick={props.onToggleCamera}
        >
          {props.cameraOn ? (
            <Video aria-hidden />
          ) : (
            <VideoOff aria-hidden className="text-red-300" />
          )}
        </ControlButton>
        <ControlButton
          label={props.typing ? "Use voice" : "Type answer instead"}
          shortcut="Alt+T"
          pressed={props.typing}
          onClick={props.onToggleTyping}
        >
          {props.typing ? <Mic aria-hidden /> : <Keyboard aria-hidden />}
        </ControlButton>
        <ControlButton
          label={
            props.interviewerVoice ? "Mute interviewer" : "Unmute interviewer"
          }
          pressed={!props.interviewerVoice}
          onClick={props.onToggleVoice}
        >
          {props.interviewerVoice ? (
            <Volume2 aria-hidden />
          ) : (
            <VolumeX aria-hidden />
          )}
        </ControlButton>
        <ControlButton label="I want to stop" onClick={props.onStop}>
          <Hand aria-hidden />
        </ControlButton>
        <button
          type="button"
          onClick={props.onSubmit}
          disabled={props.submitting}
          aria-keyshortcuts="Control+Enter"
          className="ml-1 inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
        >
          {props.submitting ? (
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" />
          ) : (
            <Send aria-hidden className="size-4" />
          )}
          {question.ordinal === props.total
            ? "Submit final answer"
            : "Submit answer"}
          <span className="hidden text-[11px] font-normal opacity-80 xl:inline">
            Ctrl+Enter
          </span>
        </button>
        <button
          type="button"
          onClick={props.onExit}
          className="ml-1 inline-flex h-10 items-center gap-2 rounded-md border border-room-border px-3 text-sm text-room-ink hover:bg-room-raised focus-visible:outline-2 focus-visible:outline-primary"
        >
          <LogOut aria-hidden className="size-4" />
          Exit interview
        </button>
      </div>
    </footer>
  );
}
