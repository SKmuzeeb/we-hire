# Scenario run

- Date: 2026-10-25T09:15:33.533Z
- Database: local single-node replica set (mongodb-memory-server, real mongod)
- LLM: deterministic stub (scores are rubric checks; costs projected at Groq prices)
- Result: **1/1 scenarios passed** in 59 s

| # | Scenario | Proves | Result | Assertions | Events delivered | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| 17 | Mass outage: 300 interviews drop in 2 minutes | N1, N3, outage policy | ✅ pass | 7/7 | 3001 | — |

## Assertions per scenario

### 17 — Mass outage: 300 interviews drop in 2 minutes

| Target | Check | Expected | Actual | |
| --- | --- | --- | --- | --- |
| late | status | `"scheduled"` | `"scheduled"` | ✅ |
| _global | outageOpened | `true` | `true` | ✅ |
| _global | outageClosed | `true` | `true` | ✅ |
| _global | statusCounts | `{"interrupted":300,"scheduled":1}` | `{"interrupted":300,"scheduled":1}` | ✅ |
| _global | totalCharges | `0` | `0` | ✅ |
| _global | resumeInvitations | `300` | `300` | ✅ |
| _global | invariants | `true` | `true` | ✅ |
