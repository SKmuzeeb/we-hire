# Feature status

Status meanings:

- **Done** — works as described in the frontend.
- **Partial** — screen exists; behaviour is simulated or incomplete.
- **Not implemented** — planned; nothing works yet.

Nothing on this page is verified against a backend. No backend exists yet.

## Recruiter workspace

| Feature | Status | Notes |
| --- | --- | --- |
| Responsive shell (sidebar, top bar, mobile drawer, breadcrumbs) | Done | |
| Workspace selector | Partial | Single demo workspace; switching needs backend tenancy |
| Notifications | Partial | Lists open demo review tasks |
| Profile menu | Partial | Sign-out and profile need backend auth (disabled with explanation) |
| Overview metrics with deep links | Done | Synthetic data, labelled |
| Completion chart with table view | Done | Synthetic data, labelled |
| System status | Done | Reflects build configuration, not live health checks |
| Interviews: search, filters, pagination | Done | Filter state in the URL |
| Interview detail | Partial | Shows questions, progress, events; answer text needs backend |

## Candidate interview room

| Feature | Status | Notes |
| --- | --- | --- |
| Distraction-free candidate layout | Done | |
| Start, answer, submit, next, complete | Done | In-memory preview state |
| Empty / over-length answer validation | Done | |
| Conversation and answered-question history | Done | |
| Exit with confirmation | Done | |
| Resume interrupted session | Partial | Simulated via `?resume=1` |
| Save status confirmed by persistence adapter | Not implemented | UI shows "Not persisted (preview)" |
| AI provider abstraction + mock provider | Not implemented | Interviewer replies are scripted inline for now |
| Local LLM (Ollama) adapter | Not implemented | |
| Real-time voice | Not implemented | Voice button disabled with explanation |
| Provider timeout / reconnect states | Not implemented | |

## Evaluation and review

| Feature | Status | Notes |
| --- | --- | --- |
| Report list and detail | Done | Sample fixtures, labelled as not AI-generated |
| Classification, evidence, score, flags, versions | Done | |
| Re-score | Not implemented | Disabled with explanation |
| Review Inbox, evidence, history | Done | |
| Decision form with validation | Done | |
| Decision persistence | Partial | Simulated, held in tab memory |
| Conflict (409) handling | Not implemented | Needs backend |

## Developer tools

| Feature | Status | Notes |
| --- | --- | --- |
| Simulation Lab scenario catalogue | Done | Definitions reusable by a future Node simulator |
| Scenario runner | Not implemented | Run buttons disabled with explanation |
| Reliability Center timeline, filters, detail | Done | Synthetic events, labelled |

## Settings

| Feature | Status | Notes |
| --- | --- | --- |
| Provider, endpoint, voice status display | Done | Read from env; read-only at runtime |
| Test local model connection | Not implemented | |
| Default question set | Partial | Not persisted |
| Theme | Partial | Light only |
