# Exterview

**Reliable AI interviews. Transparent evaluation. Human decisions.**

Exterview is B2B interview software for hiring companies (tenants); candidates use it for free. Candidates take a full-screen camera interview made of configured technical questions, which they can answer by voice or text. Recruiters review progress, answer evidence and evaluation reports. **AI never hires or rejects anyone**: every decision is made by a human in the Review Inbox.

> **Status: frontend prototype.** The candidate interview room really works: device checks, fullscreen, voice and text answers, saving, resume, and an AI interviewer (mock, Groq or Gemini through a local proxy, or Ollama). Interview progress is stored in **browser storage for the demo, which is not crash-safe**. Recruiter pages use labelled synthetic data. The Node.js backend isn't built yet. See [docs/FEATURES.md](docs/FEATURES.md) for the exact status of every feature.

## Prerequisites

- Node.js 22.9+ (developed on Node 24)
- npm 10+
- Chrome or Edge for voice answers. Other browsers fall back to typed answers.

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173 — works immediately with the mock interviewer
```

To use a real free LLM (optional):

```bash
cp proxy/.env.example proxy/.env      # add GROQ_API_KEY (https://console.groq.com)
npm run proxy                          # second terminal: http://127.0.0.1:8787
echo VITE_AI_PROVIDER_CHAIN=proxy,mock > .env.local
npm run dev
```

See [docs/AI_INTEGRATION.md](docs/AI_INTEGRATION.md) for Groq, Gemini, Ollama and Whisper.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run proxy` | Start the local AI proxy, which keeps provider keys out of the browser |
| `npm run build` | Type-check and build for production into `dist/` |
| `npm run typecheck` | Run the TypeScript compiler only |
| `npm test` | Run the Vitest + Testing Library suite once |

## Using the app

| Area | Route | What you can do today |
| --- | --- | --- |
| Overview | `/` | Metrics (each links to a filtered view), completion chart, recent activity, system status |
| Interviews | `/interviews` | Search, filter, paginate, open details (including billing status, display only) |
| AI Interview Room | `/interview-room` | Start a sample interview; resume or delete sessions stored in this browser |
| **Candidate interview** | `/interview/:sessionId` | Device pre-flight, then a fullscreen interview. Details below |
| Evaluation Reports | `/reports` | Sample reports with classification, evidence, score, integrity flags and versions |
| Review Inbox | `/inbox` | Inspect evidence and record a simulated human decision |
| Simulation Lab | `/simulation` | Scenario catalogue (the runner is not built yet) |
| Reliability Center | `/reliability` | Synthetic event timeline with filters and details |
| Settings | `/settings` | Live provider health, speech support, endpoints and tenant information |

### Candidate interview

1. **Pre-flight:**
   - camera preview and selector, microphone selector with level meter, speaker test;
   - checks for secure context, camera, microphone, network, speech support and AI health;
   - consent checkbox and answer language (English, Hindi or Telugu).
2. **Start** enters fullscreen. In the room:
   - the AI interviewer speaks the configured question, with captions always on;
   - your answer appears as a live, editable transcript, and you can always type instead;
   - **Submit** shows "Saving…" until the storage adapter confirms the answer.
3. **Exit** pauses the interview; it doesn't complete it. **Reloading or reopening the link resumes at the first unanswered question.** A half-written answer is kept.
4. Non-answers ("I don't know", Skip, silence) are recorded as labelled non-answers and never scored as wrong.

Keyboard shortcuts:

| Shortcut | Action |
| --- | --- |
| Ctrl+Enter | Submit |
| Alt+M | Mute or unmute microphone |
| Alt+V | Camera on or off |
| Alt+T | Switch between typing and voice |
| Alt+F | Return to fullscreen |

## Environment variables

Every `VITE_*` value is embedded in the browser bundle, so **never put API keys in them**. Provider keys go only in `proxy/.env`, which git ignores.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_MODE` | `demo` | `demo` uses local data and browser-storage persistence; `http` is for the future backend |
| `VITE_API_BASE_URL` | `http://localhost:4000/api` | Future backend base URL |
| `VITE_AI_PROVIDER_CHAIN` | `mock` | Interviewer providers in fallback order, e.g. `proxy,ollama,mock`. Mock is always last |
| `VITE_AI_PROXY_URL` | `http://localhost:8787` | Local AI proxy |
| `VITE_AI_TIMEOUT_MS` | `12000` | Timeout for each AI call |
| `VITE_OLLAMA_URL` / `VITE_OLLAMA_MODEL` | `http://localhost:11434` / `llama3.2` | Local Ollama |
| `VITE_SPEECH_INPUT` | `browser` | `browser`, `whisper` (through the proxy) or `none` |
| `VITE_SILENCE_SECONDS` | `20` | Seconds before the "Take your time" prompt |

## Project structure

```
proxy/server.mjs           Local AI dev proxy (Groq/Gemini chat, Groq Whisper), no dependencies
src/
  app/                     App, routes, ServicesContext (dependency injection)
  services/
    ai/                    Provider interface, mock / proxy / Ollama providers, ProviderChain, prompts
    speech/                Browser recognition and synthesis, Whisper transcription
    persistence/           PersistenceAdapter: LocalDemo (browser storage) and Http (future backend)
    session/               Pure session rules (idempotency keys, resume index) and config source
  features/
    candidate-interview/   Pre-flight, fullscreen room, media and session hooks
    dashboard, interviews, interview-room, evaluation, inbox, simulation, reliability, settings
  components/              UI kit, layout, feedback, charts
  data/demo/               Synthetic seed data
  types/                   Domain and session contracts shared with the future backend
```

## Testing

`npm test` runs **55 tests** covering:
- **persistence:** idempotent saves, never overwriting an answer, tenant isolation, event ordering;
- **provider chain:** timeout fallback, discarding unconfigured questions, cooldown, aborts;
- **silence timer;**
- **pre-flight:** start gating, permission denied, device in use, insecure context;
- **room:** acknowledged saves, empty answers, skip, "I don't know", resume with draft, retry with the same idempotency key, exit as interruption with media stopped, fullscreen-exit logging, device unplug, provider fallback banner, full completion, Ctrl+Enter;
- **existing recruiter pages.**

They are **frontend tests only** and don't prove crash safety or backend guarantees.

## Limitations

- No backend yet: no real authentication, durable persistence, evaluation or billing computation.
- Demo persistence uses browser storage. It is per-browser and not crash-safe.
- Live AI providers are not covered by automated tests. Groq was checked manually; see the AI docs.
- No AI follow-up questions and no real-time voice-to-voice (Gemini Live).
- Recruiter pages read bundled demo data directly, not through an API adapter.
- Light recruiter theme only. The candidate room has its own dark theme.
