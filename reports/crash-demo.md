# Crash demo (A1)

- Date: 2026-10-24T20:03:43.825Z
- Database: local single-node replica set (mongodb-memory-server, real mongod)
- Batch: 60 interviews, 2010 events (every 4th interview also drops and continues)
- Worker process killed with **SIGKILL** three times while running:
  - kill 1: SIGKILL pid 14852 with 96/2010 events applied
  - kill 2: SIGKILL pid 2748 with 165/2010 events applied
  - kill 3: SIGKILL pid 4284 with 202/2010 events applied

| Check | Result |
| --- | --- |
| Interviews completed | 60/60 |
| Answer segments stored | 480 (expected 480) |
| Lost answers | **0** |
| Duplicate charges | **0** (charges: 60, completed: 60) |
| Duplicate Inbox items | **0** (items: 60) |
| Side effects executed twice | **0** |
| Questions asked more than once | 0 |
| Machine decisions | 0 |
| **Overall** | **PASS ✅** |
