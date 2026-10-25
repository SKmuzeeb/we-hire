import { useId } from "react";
import {
  CheckCircle2,
  Hourglass,
  Keyboard,
  Mic,
  MicOff,
  SkipForward,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SilencePhase } from "./useSilenceTimer";

export const MAX_ANSWER_LENGTH = 6000;

export function AnswerPanel(props: {
  captured: string;
  draft: string;
  onDraftChange: (text: string) => void;
  interim: string;
  typing: boolean;
  micOn: boolean;
  listeningWith: string | null;
  voiceUnavailable: boolean;
  silence: SilencePhase;
  onKeepThinking: () => void;
  onMoveOn: () => void;
  onSkip: () => void;
  error: string | null;
  disabled: boolean;
}) {
  const id = useId();
  const status = props.typing
    ? {
        icon: Keyboard,
        text: props.voiceUnavailable
          ? "Voice input unavailable — type your answer"
          : "Typing mode",
      }
    : !props.micOn
      ? { icon: MicOff, text: "Microphone muted" }
      : {
          icon: Mic,
          text: props.listeningWith
            ? `Listening (${props.listeningWith})`
            : "Starting microphone…",
        };
  const StatusIcon = status.icon;

  return (
    <section
      aria-labelledby={`${id}-label`}
      className="flex min-h-0 flex-col gap-3 border-t border-room-border bg-room-surface p-4 lg:w-[420px] lg:border-t-0 lg:border-l"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          id={`${id}-label`}
          htmlFor={`${id}-answer`}
          className="text-sm font-medium text-room-ink"
        >
          Your answer
        </label>
        <span className="flex items-center gap-1.5 text-xs text-room-muted">
          <StatusIcon aria-hidden className="size-3.5" />
          {status.text}
        </span>
      </div>
      {props.captured && (
        <div
          className="rounded-md border border-green-400/20 bg-green-400/5 p-2 text-sm text-room-ink"
          aria-label="Already captured and saved"
        >
          <p className="mb-1 flex items-center gap-1 text-[11px] text-green-300">
            <CheckCircle2 aria-hidden className="size-3" />
            Captured and saved — kept even if you disconnect
          </p>
          {props.captured}
        </div>
      )}
      <textarea
        id={`${id}-answer`}
        value={props.draft}
        maxLength={MAX_ANSWER_LENGTH}
        disabled={props.disabled}
        onChange={(e) => props.onDraftChange(e.target.value)}
        placeholder={
          props.typing
            ? "Type your answer…"
            : props.captured
              ? "Add anything else (optional)…"
              : "Speak — your words are captured and saved as you go. You can also type here."
        }
        aria-invalid={props.error ? true : undefined}
        aria-describedby={`${id}-help${props.error ? ` ${id}-error` : ""}`}
        className="min-h-28 flex-1 resize-none rounded-md border border-room-border bg-room px-3 py-2 text-sm leading-relaxed text-room-ink placeholder:text-room-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
      />
      {props.interim && (
        <p className="text-sm text-room-muted italic">{props.interim}</p>
      )}
      {props.error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-red-300">
          {props.error}
        </p>
      )}
      {props.silence !== "none" && (
        <div
          role="status"
          className="rounded-md border border-room-border bg-room-raised p-3 text-sm text-room-ink"
        >
          <p className="flex items-center gap-2 font-medium">
            <Hourglass aria-hidden className="size-4 text-primary" />
            Take your time.
          </p>
          <p className="mt-1 text-room-muted">
            {props.silence === "recorded"
              ? "No answer yet. Moving on records “no answer” — never a wrong answer."
              : "Think it through, then answer when you’re ready."}
          </p>
          {props.silence === "recorded" && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={props.onKeepThinking}
              >
                Keep thinking
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-room-ink hover:bg-room hover:text-room-ink"
                onClick={props.onMoveOn}
              >
                Move on without answering
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p id={`${id}-help`} className="text-xs text-room-muted">
          <span className="tabular-nums">{props.draft.length}</span>/
          {MAX_ANSWER_LENGTH} · “I don’t know” is fine.
        </p>
        <button
          type="button"
          onClick={props.onSkip}
          disabled={props.disabled}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-room-muted hover:bg-room-raised hover:text-room-ink disabled:opacity-50"
        >
          <SkipForward aria-hidden className="size-3.5" />
          Skip question
        </button>
      </div>
    </section>
  );
}
