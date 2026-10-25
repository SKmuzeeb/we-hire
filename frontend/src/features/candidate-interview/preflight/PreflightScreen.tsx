import { useEffect, useId, useMemo, useState } from "react";
import {
  Camera,
  Mic,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Volume2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { Notice } from "@/components/feedback/Notices";
import { useServices } from "@/app/providers/ServicesContext";
import type { ApiClient } from "@/api/client";
import type { CandidateSession, HealthLlm, Language } from "@/api/types";
import { hasLiveTrack, type MediaSession } from "../media/useMediaSession";
import { useAudioLevel } from "../media/useAudioLevel";
import { VideoPreview } from "../media/VideoPreview";
import { PreflightChecks, type PreflightCheck } from "./PreflightChecks";

const LANGS: Record<Language, string> = {
  en: "English",
  hi: "Hindi",
  te: "Telugu",
};

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function PreflightScreen({
  api,
  session,
  media,
  language,
  onLanguageChange,
  onStart,
  starting,
}: {
  api: ApiClient;
  session: CandidateSession;
  media: MediaSession;
  language: Language;
  onLanguageChange: (l: Language) => void;
  onStart: () => void;
  starting: boolean;
}) {
  const services = useServices();
  const id = useId();
  const online = useOnline();
  const [consent, setConsent] = useState(false);
  const [llm, setLlm] = useState<HealthLlm | null>(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const level = useAudioLevel(media.stream);
  const [speechInputs] = useState(() => services.speechInputs(api));
  const speechInput = speechInputs.find((p) => p.isSupported()) ?? null;

  const { request, status } = media;
  useEffect(() => {
    if (status === "idle") void request();
  }, [request, status]);
  useEffect(() => {
    api.healthLlm().then(setLlm, () => setLlm(null));
    api.healthDb().then(
      (h) => setBackendOk(h.status === "ok"),
      () => setBackendOk(false),
    );
  }, [api]);

  const answered = session.progress.filter(
    (p) => p.status === "answered",
  ).length;
  const resuming =
    answered > 0 ||
    session.status === "interrupted" ||
    session.status === "paused" ||
    Object.keys(session.drafts).length > 0;

  const checks = useMemo<PreflightCheck[]>(() => {
    const requesting = media.status === "requesting" || media.status === "idle";
    const dev = (k: "audio" | "video") =>
      hasLiveTrack(media.stream, k) ? "pass" : requesting ? "pending" : "fail";
    return [
      {
        id: "secure",
        label: "Secure connection",
        state: window.isSecureContext ? "pass" : "fail",
        detail: window.isSecureContext
          ? "HTTPS or localhost"
          : "Camera and microphone need HTTPS or localhost",
        required: true,
      },
      {
        id: "camera",
        label: "Camera",
        state: dev("video"),
        detail: hasLiveTrack(media.stream, "video")
          ? "Camera is on"
          : (media.error?.title ?? "Waiting for permission…"),
        required: true,
      },
      {
        id: "microphone",
        label: "Microphone",
        state: dev("audio"),
        detail: hasLiveTrack(media.stream, "audio")
          ? "Microphone is on"
          : (media.error?.title ?? "Waiting for permission…"),
        required: true,
      },
      {
        id: "network",
        label: "Network and server",
        state:
          !online || backendOk === false
            ? "fail"
            : backendOk
              ? "pass"
              : "pending",
        detail: !online
          ? "You appear to be offline"
          : backendOk === false
            ? "Interview server not reachable"
            : "Connected to the interview server",
        required: true,
      },
      {
        id: "speech",
        label: "Speech recognition",
        state: speechInput ? "pass" : "warn",
        detail: speechInput
          ? `${speechInput.label}. ${speechInput.privacyNote}`
          : "Not supported here — you can type your answers instead",
        required: false,
      },
      {
        id: "ai",
        label: "AI interviewer",
        state: !llm ? "pending" : llm.ok ? "pass" : "warn",
        detail: !llm
          ? "Checking…"
          : llm.ok
            ? llm.provider === "groq"
              ? "Ready"
              : "Ready (scripted phrasing)"
            : "Unavailable — questions are read exactly as configured",
        required: false,
      },
    ];
  }, [
    media.status,
    media.stream,
    media.error,
    online,
    backendOk,
    speechInput,
    llm,
  ]);

  const requiredPass = checks.every((c) => !c.required || c.state === "pass");
  const canStart = requiredPass && consent && !starting;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">
        {session.title}
      </h1>
      <p className="mt-1 text-sm text-ink-secondary">
        {session.questions.length} questions · about{" "}
        {Math.round(
          session.questions.reduce((n, q) => n + q.expectedSeconds, 0) / 60,
        )}{" "}
        minutes
      </p>
      {resuming && (
        <Notice
          tone="info"
          icon={RotateCcw}
          title="Welcome back — your interview will continue"
          className="mt-5"
        >
          {answered} of {session.questions.length} answers are saved. You
          continue from the next unanswered question; nothing you answered is
          asked again.
        </Notice>
      )}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="space-y-4" aria-label="Camera and microphone">
          <div className="relative aspect-video overflow-hidden rounded-lg border border-border bg-room">
            <VideoPreview
              stream={media.stream}
              hidden={!hasLiveTrack(media.stream, "video")}
            />
            {!hasLiveTrack(media.stream, "video") && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-room-muted">
                <Camera aria-hidden className="size-6" />
                <p className="text-sm">
                  {media.status === "requesting"
                    ? "Requesting camera…"
                    : "Camera preview unavailable"}
                </p>
              </div>
            )}
          </div>
          {media.error && (
            <div
              role="alert"
              className="rounded-lg border border-danger/20 bg-danger-soft p-4"
            >
              <p className="text-sm font-medium text-danger">
                {media.error.title}
              </p>
              <p className="mt-1 text-sm text-ink-secondary">
                {media.error.help}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => void media.request()}
              >
                <RefreshCw aria-hidden />
                Retry
              </Button>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-cam`}>Camera</Label>
              <Select
                id={`${id}-cam`}
                value={media.cameraId}
                disabled={media.cameras.length === 0}
                onChange={(e) => void media.selectCamera(e.target.value)}
              >
                {media.cameras.length === 0 && (
                  <option value="">No cameras found</option>
                )}
                {media.cameras.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-mic`}>Microphone</Label>
              <Select
                id={`${id}-mic`}
                value={media.microphoneId}
                disabled={media.microphones.length === 0}
                onChange={(e) => void media.selectMicrophone(e.target.value)}
              >
                {media.microphones.length === 0 && (
                  <option value="">No microphones found</option>
                )}
                {media.microphones.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Mic aria-hidden className="size-4 shrink-0 text-ink-muted" />
            <div
              role="meter"
              aria-label="Microphone input level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(level * 100)}
              className="h-2 flex-1 overflow-hidden rounded-full bg-surface-sunken"
            >
              <div
                className="h-full rounded-full bg-success transition-[width] duration-75"
                style={{ width: `${Math.round(level * 100)}%` }}
              />
            </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!services.speechOutput.isSupported()}
              onClick={() =>
                void services.speechOutput.speak(
                  "This is the We Hire speaker test. If you can hear this, your speakers work.",
                  language,
                )
              }
            >
              <Volume2 aria-hidden />
              Test speakers
            </Button>
          </div>
        </section>
        <section className="space-y-4">
          <PreflightChecks checks={checks} />
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-lang`}>Answer language</Label>
            <Select
              id={`${id}-lang`}
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as Language)}
            >
              {(Object.keys(LANGS) as Language[]).map((l) => (
                <option key={l} value={l}>
                  {LANGS[l]}
                </option>
              ))}
            </Select>
            <p className="text-xs text-ink-muted">
              Answers in English, Hindi or Telugu are scored on content only.
              Language is never penalised.
            </p>
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-surface p-3 text-sm text-ink has-[:checked]:border-primary">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-primary"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            <span>
              I agree to camera and microphone use for this interview. Video is
              not recorded or used for scoring in this prototype.
            </span>
          </label>
          <Notice
            tone="info"
            icon={ShieldCheck}
            title="How this interview works"
          >
            AI conducts the interview; a person makes every hiring decision.
            Saying “I don’t know” is fine and is never marked as a wrong answer.
          </Notice>
          <Button
            size="lg"
            className="w-full"
            disabled={!canStart}
            onClick={onStart}
          >
            {resuming ? <RotateCcw aria-hidden /> : <PlayCircle aria-hidden />}
            {starting
              ? "Starting…"
              : resuming
                ? "Resume interview"
                : "Start interview"}
          </Button>
          {!canStart && !starting && (
            <p
              className="text-center text-xs text-ink-muted"
              aria-live="polite"
            >
              {!requiredPass
                ? "Complete the required checks above to continue."
                : "Tick the consent box to continue."}
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
