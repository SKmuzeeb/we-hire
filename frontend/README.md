# Exterview frontend

The React app for Exterview. **All data comes from the backend API.** There is no demo or mock data in the app.

- **Recruiter workspace:** Overview, Interviews, AI Interview Room (schedule an interview, then send the candidate link), Evaluation Reports (re-score / replay), Review Inbox (exactly-once decisions), Costs, Simulation Lab (runs the 30 scenarios against the real pipeline), Reliability Center, Settings.
- **Candidate room:** `/interview/:id#token=…`.
  - A pre-flight check covers camera, microphone, speakers, permissions, network and server, and language.
  - The room runs full-screen: the AI interviewer's captions, a self-view, voice (browser recogniser or server Whisper) or typing.
  - Every answer is sent as events through a client outbox, so a retry never duplicates anything, and it shows **"Saved to server"** only after the backend acknowledges it.

```bash
cp .env.example .env.local   # VITE_API_BASE_URL (default http://127.0.0.1:8080)
npm install
npm run dev                  # http://localhost:5173 — the backend must be running
npm test                     # Vitest + Testing Library against a mocked HTTP backend
npm run build
```

There are no secrets in the frontend. Provider keys live only in `backend/.env`. See the root [README](../README.md).
