# AI usage

| Tool | Used for |
| --- | --- |
| **Claude Code** (Anthropic Claude, in VS Code) | Pair-programmed most of the code under my direction: the frontend (React screens, candidate room), backend (domain reducer, policies, pipeline, evaluation, Inbox, MongoDB schema), simulator and the 30 scenario files, tests, scripts (crash demo, load run), and documentation. I reviewed the design decisions, ran every test and live check, and the results in `reports/` come from real runs. |
| **Groq** (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `whisper-large-v3-turbo`) | At **runtime** only, called from the backend: question-plan generation from the job description, interviewer phrasing, answer scoring, and (optionally) transcription. Tests and the load run use the deterministic stub, not Groq. |
| Web search | Checking current Groq on-demand prices for the cost model (sources cited in `backend/src/llm/pricing.ts`). |

No real personal data was used or sent to any AI service: all candidates, jobs and transcripts are synthetic.
