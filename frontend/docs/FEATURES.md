# Feature status

Status meanings:

- **Done** — works as described in the frontend, covered by tests where noted.
- **Partial** — works with limits, or behaviour is simulated.
- **Not implemented** — planned; nothing works yet.

No backend exists yet. **Nothing here is verified against a backend.** Frontend tests do not prove crash safety, durable persistence, exactly-once processing or tenant isolation at the database level.

## Assessment rules (how the frontend supports them)

| Rule | Frontend behaviour | Backend still needed |
| --- | --- | --- |
| N1 Answers never lost | An answer counts as saved only after the persistence adapter acknowledges it. Failed saves keep the text and retry with the same idempotency key. Drafts autosave. | Durable storage; the demo adapter uses browser storage, which is not crash-safe |
| N2 Continue, never restart | Reload or reopen resumes at the first unanswered question. Answered questions are never re-asked. A half-answered question returns with its draft. | Server-side session state |
| N4 Non-answers labelled | "I don't know", skip and silence are stored as `nonAnswer` and shown as "Not scored — non-answer". | Evaluator classification |
| N6 Injection never changes scores | The browser never scores. Candidate text is wrapped as untrusted data in prompts. Reports show integrity flags. | Evaluator enforcement |
| N7 Humans decide | Copy throughout. The completion screen says a human reviewer decides. Decisions only in the Review Inbox. | Authorisation of reviewers |
| N9 Tenant isolation | Tenant ID on every persistence call and HTTP header. The demo storage is namespaced per tenant. | Real auth and row-level isolation |
| Billing | Billing status is displayed only (interview detail), never computed. | Billing computation |

## Candidate interview (`/interview/:sessionId`)

| Feature | Status | Notes |
| --- | --- | --- |
| Pre-flight: camera preview and selector, mic selector and level meter, speaker test | Done | |
| Pre-flight checks: secure context, camera, mic, network, speech support, AI health | Done | Tested with fake devices |
| Specific errors with retry: permission denied, no device, device in use, insecure context | Done | Tested |
| Consent checkbox and language (English, Hindi, Telugu) | Done | |
| Start enters fullscreen (user gesture) | Done | Continues without fullscreen if the browser refuses |
| Fullscreen dark room: interviewer panel, captions, self-view, bottom bar | Done | Visual layout checked manually only |
| Live transcript (interim and final), editable before submit | Done | Needs a browser with speech recognition |
| Text fallback; "Type answer instead" toggle | Done | |
| Mic mute, camera toggle, interviewer-voice mute | Done | |
| Keyboard shortcuts: Ctrl+Enter, Alt+M, Alt+V, Alt+T, Alt+F | Done | Ctrl+Enter tested |
| Idempotency key `sessionId:questionId:attempt` and monotonic sequence numbers | Done | Tested |
| "Saving…" until acknowledged; "Saved locally (demo, not crash-safe)" | Done | Tested |
| Retry a failed save with the same key | Done | Tested |
| Resume at first unanswered question with draft preserved | Done | Tested |
| Exit = interruption (confirmation dialog), media tracks stopped | Done | Tested |
| Fullscreen exit, tab hidden, blur: logged plus gentle banner; never fails the interview | Done | Fullscreen exit tested |
| Device unplugged or permission revoked: banner plus reconnect | Done | Unplug tested |
| Offline and online banner and logging | Done | |
| Silence prompt, then logged `non_answer.silence` | Done | Hook tested with fake timers |
| Unconfigured question from provider discarded and logged | Done | Tested |
| Completion: "Interview complete. A human reviewer will make the decision." | Done | Tested |
| AI follow-up questions | Not implemented | |

## AI and speech providers

See [AI_INTEGRATION.md](AI_INTEGRATION.md).

| Feature | Status |
| --- | --- |
| Provider chain with timeout, retry with back-off, fallback, cooldown | Done (tested with fakes) |
| Mock provider | Done |
| Hosted LLM via local proxy (Groq or Gemini) | Done; Groq `openai/gpt-oss-20b` manually live-checked; Gemini not tested |
| Ollama provider with health check and fallback | Done; not tested against live Ollama |
| Browser speech recognition and synthesis | Done; manual testing only |
| Whisper transcription via proxy | Done; not tested against live Groq |
| Local dev proxy (CORS allow-list, validation, rate limit, timeout) | Done; smoke-tested without keys |
| Gemini Live real-time voice | Not implemented |

## Recruiter workspace

| Feature | Status | Notes |
| --- | --- | --- |
| Shell, overview, interviews, reports, inbox, reliability | Done | Synthetic demo data, labelled |
| Interview room launcher with local session list (resume, delete) | Done | |
| Settings: live provider health, speech support, endpoints, tenant | Done | |
| Billing status display | Done | Synthetic values |
| Review decisions | Partial | Simulated; exactly-once not verified |
| Re-score | Not implemented | Disabled with explanation |
| Simulation Lab runner | Not implemented | Catalogue only |
| Recruiter pages read from an API adapter | Not implemented | They import demo data directly |
| Dark recruiter theme | Not implemented | |
