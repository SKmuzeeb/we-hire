# Exterview

**Reliable AI interviews. Transparent evaluation. Human decisions.**

Exterview is an AI-assisted technical interview platform. Candidates answer configured technical questions; recruiters review progress, answer evidence, evaluation reports, and human-review tasks. AI assists with interviewing and evaluation but **never makes the final hiring decision**.

> **Status: frontend prototype — UI blueprint phase.** All screens are built and navigable using clearly labelled synthetic demo data. There is no backend yet, nothing is persisted, and no AI model is called. See [docs/FEATURES.md](docs/FEATURES.md) for the exact status of every feature.

## Prerequisites

- Node.js 20.19+ or 22.12+ (developed on Node 24)
- npm 10+

## Getting started

```bash
npm install
cp .env.example .env.local   # optional — defaults work without it
npm run dev
```

Open http://localhost:5173.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check and build for production into `dist/` |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | Run the TypeScript compiler only |
| `npm test` | Run the Vitest + Testing Library suite once |

## Using the app

| Area | Route | What you can do today |
| --- | --- | --- |
| Overview | `/` | Metrics (each links to a filtered view), completion chart with table view, recent interviews and events, system status |
| Interviews | `/interviews` | Search, filter by state / evaluation / role, paginate, open a detail page |
| AI Interview Room | `/interview-room` | Pick a question set and launch the candidate room |
| Candidate room | `/candidate/session/:id` | Complete a full 10-question sample interview, simulate resume (`?resume=1`), exit with confirmation |
| Evaluation Reports | `/reports` | Browse sample reports; inspect classification, evidence, score, integrity flags, rubric and evaluator versions |
| Review Inbox | `/inbox` | Inspect review tasks and record a simulated decision with a validated form |
| Simulation Lab | `/simulation` | Browse the scenario catalogue (runner not yet built) |
| Reliability Center | `/reliability` | Filter the synthetic event timeline and open event details |
| Settings | `/settings` | View provider, endpoint, voice, question-set, theme and workspace configuration |

## Environment variables

All variables are **non-secret** — every `VITE_*` value is embedded in the browser bundle. Never put API keys in them.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_MODE` | `demo` | `demo` uses bundled synthetic data; `http` is reserved for the future Node.js API |
| `VITE_API_BASE_URL` | `http://localhost:4000/api` | Base URL of the future backend |
| `VITE_AI_PROVIDER` | `mock` | `mock` (scripted) or `ollama` (local model — adapter not yet built) |
| `VITE_OLLAMA_URL` | `http://localhost:11434` | Local Ollama endpoint |
| `VITE_OLLAMA_MODEL` | `llama3.2` | Local model name |

## Project structure

```
src/
  app/            App, router, providers, 404
  components/
    ui/           Button, Card, Badge, inputs, Table, Dialog/Sheet, Tabs, Tooltip, DropdownMenu
    layout/       AppShell, Sidebar, Topbar, CandidateLayout, PageHeader
    feedback/     Status badges, notices, empty states
    charts/       CompletionChart
  features/       dashboard, interviews, interview-room, evaluation, inbox, simulation, reliability, settings
  data/demo/      Synthetic seed data and scenario definitions
  config/         Typed env access and display labels
  types/          Domain contracts shared with the future backend
  styles/         Tailwind v4 design tokens
  utils/          Formatting helpers
```

## Testing

`npm test` runs 28 tests covering route rendering, candidate progression, empty-answer validation, resume, exit confirmation, non-answer and prompt-injection display, and inbox decision validation. These are **frontend tests only** — they do not verify any backend reliability guarantee.

## Limitations

- No backend: no authentication, tenancy, durable persistence, or real evaluation.
- Interview room answers live in memory and are lost on refresh.
- The interviewer is scripted; no AI provider adapter exists yet.
- Evaluation scores are hand-written fixtures, not AI output.
- Review decisions are simulated; concurrency and exactly-once behaviour are not verified.
- Light theme only.
