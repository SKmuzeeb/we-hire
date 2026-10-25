# Resilient Interview Swarm — website (frontend)

The React website for Resilient Interview Swarm. **All data comes from the backend.** There is no fake data built into the website.

- **Company screens:** Overview, Interviews, Job Descriptions, AI Interview Room (schedule an interview and send the link), Evaluation Reports (scores, re-score), Review Inbox (decisions), Costs, Simulation Lab (runs the 28 test stories), Reliability Center, Settings. Product admins also see Companies.
- **Every list shows 10 rows per page.** Long event lists load 10 more when you scroll down.
- **Candidate room** (`/interview/:id#token=…`):
  - first a device check: camera, microphone, speakers, internet, server and language;
  - then a full-screen interview: the AI's words on screen, your own camera view, and voice (browser speech or server Whisper) or typing;
  - every answer is sent with a safe retry, and **"Saved to server"** appears only after the server confirms;
  - clear messages for an expired link, an interview waiting for review, and a closed interview.

## Run it

Usually you start everything from the main folder with `npm run dev` (see the main [README](../README.md)). To run only the website:

```bash
cp .env.example .env.local   # optional: VITE_API_BASE_URL (default http://127.0.0.1:8080)
npm install
npm run dev                  # http://localhost:5173 — the backend must be running
npm test                     # tests, with a pretend backend
npm run build
```

There are no secrets in the website. AI keys live only in `backend/.env`.
