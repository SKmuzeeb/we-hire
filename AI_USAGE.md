# AI tools used

| Tool | What it was used for |
| --- | --- |
| **Claude Code** (Anthropic Claude, in VS Code) | Helped write most of the code under my direction: the website screens and candidate room, the server (interview rules, scoring, Inbox, database), the simulator and the 28 test stories, the tests, the scripts (crash test, load test) and these documents. I checked the design, ran every test and live check myself, and everything in `reports/` comes from real runs. |
| **Groq** (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `whisper-large-v3-turbo`) | Used **only while the app runs**, and only from the server: making questions from the job description, the interviewer's wording, scoring answers and (optionally) turning speech into text. Automatic tests and the load test use the free built-in scorer, not Groq. |
| Web search | Checking current Groq prices for the cost numbers (sources are in `backend/src/llm/pricing.ts`). |

No real personal data was used or sent to any AI service. All candidates, jobs and answers are made up.
