# Load run (A10)

- Date: 2026-10-24T20:07:05.009Z
- Database: local single-node replica set (mongodb-memory-server, real mongod)
- LLM: **stubbed** (deterministic). Costs are the stub's token estimates priced at Groq on-demand rates.
- Shape: 1000 interviews × 8 configured questions, 16 concurrent candidates, 8 worker loops; answer styles mixed (good, weak, I-don't-know, off-topic, injection, Hindi).

## Results

| Metric | Value |
| --- | --- |
| Interviews completed and evaluated | 1000 |
| Events ingested | 33000 |
| Jobs executed | 34000 |
| Wall time | 196.8 s (ingest finished at 38.8 s) |
| Throughput | **305 interviews/min**, 168 events/s |
| Ingest latency per event (store-first txn) | p50 14.4 ms · **p95 28 ms** |
| Step latency (worker job) | apply_events: p50 7 ms / p95 **137 ms** (n=33000)<br>evaluate: p50 44 ms / p95 **51 ms** (n=1000) |
| End-to-end (first event → fit report) | p50 173586 ms · **p95 183472 ms** · max 184919 ms |
| DB connections (server) | {"current":26,"available":999974,"totalCreated":28,"rejected":0,"active":2,"queuedForEstablishment":0,"establishmentRateLimit":{"rejected":0,"exempted":0,"interruptedDueToClientDisconnect":0},"threaded":26,"exhaustIsMaster":0,"exhaustHello":1,"awaitingTopologyChanges":1} (driver pool max 100) |
| Invariants | lost answers 0, duplicate charges 0, duplicate Inbox items 0, duplicate side effects 0 → **all 0 ✅** |

## Cost per interview (USD)

| Component | Basis | USD / interview |
| --- | --- | --- |
| Answer evaluation (measured) | 8 scoring calls on `openai/gpt-oss-120b` — stub token estimates × $0.15/$0.60 per 1M in/out | 0.000714 |
| Interviewer turns (projected) | 18 turns on `openai/gpt-oss-20b`, ~122 in / 120 out tokens each × $0.075/$0.30 per 1M | 0.000813 |
| Question plan (projected) | 1 call on `gpt-oss-20b`, ~900 in / 1,800 out tokens | 0.000607 |
| Transcription (projected) | 10 min audio on `whisper-large-v3-turbo` × $0.04/h | 0.006667 |
| **Total model cost** | | **0.008801** |
| Infrastructure | MongoDB Atlas M0 (free) + one Node process | 0 at this scale |

Billing is $5.00 per completed interview (configurable), so model cost is ~0.18% of revenue per interview. Prices: Groq on-demand rates as published Oct 2026 (verify; override with `PRICE_*` env vars). Real Groq calls record the provider's own token counts in `llm_calls` (see the Groq verification in docs/TESTING.md).

## Main bottleneck

- `apply_events`: 96% of worker time
- `evaluate`: 4% of worker time

Every event is applied in its **own MongoDB transaction** (read interview → reduce → replace with version check → mark event → effects). That makes per-event state durable and exactly-once, but costs several round trips per event, and events of one interview are serialised by the interview's version check. Next steps: batch consecutive in-order events of one interview into one transaction, shard workers by interview id to remove version-conflict retries, and move evaluation to a separate queue so scoring never delays event application. With a real LLM the bottleneck moves to provider rate limits (Groq free tier), which the job queue absorbs with back-off.
