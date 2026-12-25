# Krikbuzz Live — Preliminary Technical Architecture

> **Status:** **Implemented & audited (`Phase 17`, `61/61` tests passing).** All `M1`–`M7`, `G1`, `G2`, and `B1`–`B3` implemented; see [README.md](README.md) and [PROJECT_RULES.md](PROJECT_RULES.md) for verified vs. mocked status.  
> **Target completion:** Before Saturday, **December 26, 2026** (submission deadline **December 27, 2026**).  
> **Operational uptime target:** Always-live through **January 31, 2027** (~39 days).  
> **Evaluation target:** 100 mandatory points + up to 30 bonus points, designed to be clearly explainable in a 20-minute technical walkthrough.

---

## 1. System Architecture Diagram

A single-origin Node.js service serves the built React/Vite SPA, REST API (`/api/*`), and native WebSocket hub (`/ws`) on one public URL. This eliminates CORS complexity, keeps deployment simple, and guarantees exact contract URLs.

```mermaid
flowchart LR
  subgraph Clients["Clients (Mobile-First Web + 50+ Concurrent Evaluators)"]
    UI["React + Vite + Tailwind SPA"]
    WSClient["WS Client (Backoff + Dedup + Gap Recovery)"]
  end

  subgraph Server["Node.js + Express + ws Service (ES Modules)"]
    HTTP["Express API Router (/api/*)"]
    WSHub["Native ws Hub (/ws?matchId&since)"]
    Sim["Demo Match Simulator (Singleton Lease, ~2.9s)"]
    Engine["Pure T20 Scoring Engine"]
    Pred["Prediction Locking & Scoring Service"]
    Stats["Deterministic Stats Engine"]
    AIQ["Async AI Worker (Micro-Batch + Priority + Backoff)"]
    AIProv["Provider-Independent LLM Adapter"]
  end

  subgraph External["External Services"]
    LLM["LLM API (Gemini / Groq / OpenRouter)"]
  end

  subgraph Data["Persistence & Optional Scale-Out"]
    Mongo["MongoDB Atlas / Replica Set (Transactions + Compact Balls)"]
    Redis["Optional Redis Pub/Sub (G1: 2+ Instances)"]
  end

  UI -->|"HTTPS + Bearer JWT"| HTTP
  WSClient <-->|"WSS /ws"| WSHub
  Sim --> Engine
  Engine -->|"Atomic tx: match + ball + lock/score"| Mongo
  Sim -->|"Event: ball / state / leaderboard"| WSHub
  Sim -->|"Enqueue every ball (M6)"| AIQ
  Sim -->|"Over start/end"| Pred
  HTTP --> Mongo
  HTTP --> Pred
  HTTP --> Stats
  HTTP -->|"P1 sync: ask / moderate"| AIProv
  AIQ -->|"P2/P3 batched async"| AIProv
  AIProv -->|"HTTPS fetch + timeout"| LLM
  AIQ -->|"Persist commentary + emit"| Mongo
  AIQ -->|"Event: commentary"| WSHub
  WSHub -.->|"Optional G1 fan-out"| Redis
  WSHub -->|"Replay query (seq > since)"| Mongo
```

### Hot Path vs. Slow Path
- **Hot Path (never blocked by AI):** `Simulator -> Pure T20 Scoring -> MongoDB atomic write (seq++) -> WS Hub broadcast -> Prediction lock/score`. Typical latency: **10–80 ms** (requirement: **<1,000 ms** for 50+ clients).
- **Slow Path (decoupled):** `Async AI Micro-Batch Worker -> LLM Provider -> MongoDB commentary update -> WS "commentary" event`. Even if the LLM stalls, returns `429`, or fails, live ball delivery continues unaffected.

---

## 2. Proposed Repository Structure

```text
krikbuzz-live/
├── PROJECT_RULES.md
├── ARCHITECTURE.md
├── README.md                          # Setup, env vars, API docs, walkthrough notes
├── .env.example                       # Zero secrets; documented variables only
├── .gitignore
├── package.json                       # Root orchestration scripts (dev/build/start/test)
├── server/
│   ├── package.json                   # "type": "module"
│   ├── src/
│   │   ├── app.js                     # Express app factory (testable without listening)
│   │   ├── server.js                  # HTTP + WS attach, DB connect, startup recovery, shutdown
│   │   ├── config/
│   │   │   └── env.js                 # Validated env config (fails fast on missing JWT secret)
│   │   ├── db/
│   │   │   ├── connection.js          # Mongoose connect + replica-set transaction detection
│   │   │   └── withTransaction.js     # Uses ACID tx on Atlas/RS; documented fallback if standalone
│   │   ├── models/
│   │   │   ├── User.js
│   │   │   ├── Match.js
│   │   │   ├── Ball.js                # Compact stored fields + Mongoose aliases for readability
│   │   │   ├── Prediction.js
│   │   │   ├── LeaderboardEntry.js
│   │   │   ├── ChatMessage.js
│   │   │   └── InningsSummary.js
│   │   ├── sim/
│   │   │   ├── teams.js               # Original fictional T20 squads with short player IDs
│   │   │   ├── engine.js              # Pure deterministic T20 state transition logic
│   │   │   └── scheduler.js           # Mutex + Mongo lease + startup reconciliation + ~2.9s loop
│   │   ├── ws/
│   │   │   ├── hub.js                 # Match rooms, heartbeat, race-safe replay, broadcast
│   │   │   ├── protocol.js            # Typed JSON frame builders (hydrates compact ball docs)
│   │   │   └── redisBridge.js         # Optional G1 pub/sub adapter (disabled if no REDIS_URL)
│   │   ├── services/
│   │   │   ├── authService.js         # Signup (forced fan role), login, bcrypt, JWT
│   │   │   ├── matchService.js        # Match queries, replay query, admin simulate action
│   │   │   ├── statsService.js        # Deterministic scorecard, partnerships, over stats
│   │   │   ├── predictionService.js   # Deadline checks, atomic lock, idempotent scoring
│   │   │   └── chatService.js         # Rate limit, moderation call, persist, WS emit
│   │   ├── ai/
│   │   │   ├── adapter.js             # Provider registry & unified interface
│   │   │   ├── providers/
│   │   │   │   ├── gemini.js          # Native fetch REST adapter
│   │   │   │   ├── openaiCompat.js    # Groq / OpenRouter / OpenAI-compatible REST adapter
│   │   │   │   └── disabled.js        # Honest unavailable provider (tests/no-key mode)
│   │   │   ├── queue.js               # Priority + micro-batch queue, retries, circuit breaker
│   │   │   ├── commentary.js          # Ball-data-only 1-line batched commentary + recovery sweep
│   │   │   ├── ask.js                 # Grounded Q&A, refusal rules, prompt-injection defense
│   │   │   ├── moderation.js          # Chat abuse classification (422 on abusive text)
│   │   │   └── summary.js             # G2: AI innings summary (3 grounded highlights)
│   │   ├── middleware/
│   │   │   ├── auth.js                # Bearer JWT parser & strict verifier
│   │   │   ├── requireRole.js         # Server-side role guard (admin/fan)
│   │   │   ├── rateLimit.js           # Sliding-window rate limiters (chat 5/10s, auth, ask)
│   │   │   ├── validate.js            # Strict payload schema validation + NoSQL sanitizer
│   │   │   └── errorHandler.js        # Uniform error JSON, no stack trace leaks
│   │   ├── routes/
│   │   │   ├── health.js
│   │   │   ├── auth.js
│   │   │   ├── matches.js
│   │   │   ├── predictions.js
│   │   │   ├── chat.js
│   │   │   ├── ask.js
│   │   │   └── simulate.js
│   │   └── scripts/
│   │       ├── seedAdmin.js           # Idempotent env-driven admin bootstrap
│   │       ├── loadTestWs.js          # 50+ concurrent WS latency & ordering benchmark
│   │       └── reconnectTest.js       # Drop + live-write + replay gap verification
│   └── tests/
│       ├── unit/                      # Scoring engine, prediction buckets, stats, injection guards
│       ├── integration/               # All API contracts, auth/RBAC, rate limits, crash recovery
│       └── ai/                        # Grounding refusal, batch parser, moderation 422 tests
└── client/
    ├── package.json                   # "type": "module"
    ├── index.html
    ├── vite.config.js                 # Dev proxy for /api and /ws
    ├── tailwind.config.js
    ├── public/                        # Bonus: manifest.webmanifest, sw.js, icons
    └── src/
        ├── main.jsx
        ├── index.css                  # Design tokens + typography + reduced-motion rules
        ├── App.jsx
        ├── lib/
        │   ├── api.js                 # Typed fetch wrapper with Bearer token & error normalization
        │   ├── storage.js             # Safe localStorage/sessionStorage helpers (lastSeq, token)
        │   └── format.js              # Overs, run rates, required rates, timestamps
        ├── hooks/
        │   ├── useAuth.jsx
        │   ├── useMatchSocket.js      # Reconnect backoff, dedup, gap backfill, commentary patch
        │   ├── useVoiceAsk.js         # Bonus: Web Speech API with graceful fallback
        │   └── useNotifications.js    # Bonus: Wicket browser/push notifications
        └── components/
            ├── Header.jsx
            ├── ConnectionBanner.jsx
            ├── Scoreboard.jsx
            ├── BallFeed.jsx
            ├── Scorecard.jsx
            ├── PredictionsPanel.jsx
            ├── LeaderboardPanel.jsx
            ├── FanChat.jsx
            ├── AskMatch.jsx
            ├── InningsSummaryCard.jsx
            ├── AuthModal.jsx
            ├── AdminControls.jsx
            └── StatusStates.jsx
```

---

## 3. Cricket Simulation Engine & State Machine

### Design Goals
- Realistic T20 rules: 20 overs per innings, 10 wickets per innings, legal deliveries (`0, 1, 2, 3, 4, 6`, wickets), extras (`wide`, `no_ball`), wicket types (`bowled`, `caught`, `lbw`, `run_out`, `stumped`), strike rotation (odd runs + end of over), bowler rotation (cannot bowl consecutive overs), innings transition, chase completion as soon as target is reached, and match completion.
- Always-live demo match with `_id: "demo"`, generating **at least 1 ball every 3 seconds**. Default interval: **`2900ms`** — reliably satisfies `≤3s` while producing ~17% fewer balls/LLM calls/storage bytes than `2500ms`.
- **No duplicate simulators / overlapping generation:**
  - Single-instance **in-process mutex** (`withMatchLock`) so timer ticks and admin `POST /simulate` never overlap.
  - **Distributed MongoDB lease** (`simLease: { ownerId, expiresAt }`, 10s TTL) acquired atomically via `findOneAndUpdate`. If 2 instances run (rolling deploy or G1 Redis scaling), **only the lease holder** advances `demo`.

### Simulation State Machine

```mermaid
stateDiagram-v2
  [*] --> LIVE_INNINGS_1: Initialize (cycle = 1) or Restart (cycle++)
  LIVE_INNINGS_1 --> INNINGS_BREAK: 20.0 legal overs OR 10 wickets
  INNINGS_BREAK --> LIVE_INNINGS_2: Saved inningsBreakUntil reached + enqueue summary
  LIVE_INNINGS_2 --> COMPLETED: Target reached OR 20.0 legal overs OR 10 wickets
  COMPLETED --> INTERMISSION: Freeze resultText + enqueue summary
  INTERMISSION --> LIVE_INNINGS_1: Saved nextCycleAt reached -> reset innings, cycle++, KEEP lastSeq!
```

### Key Invariants
1. **Legal vs. Illegal Deliveries:** `wide` and `no_ball` add `1 + extraRuns` to team total and do **not** increment `legalBalls` or bowler overs (`0.2` stays `0.2`). Wides do not count as a ball faced; no-balls count ball faced and bat runs if hit off the bat.
2. **Overs & Run Rate:** `overs = "${Math.floor(legalBalls / 6)}.${legalBalls % 6}"`; `runRate = legalBalls > 0 ? round(runs / (legalBalls / 6), 2) : 0`.
3. **Persistent Sequence Numbers:** `match.lastSeq` is **never reset** on auto-restart; `match.cycle` increments (`1, 2, 3...`).
4. **Admin `POST /api/matches/:id/simulate`:** Uses the exact same `withMatchLock` + atomic persistence + WS broadcast + AI enqueue pipeline. Empty `{}` body generates 1 ball immediately.

---

## 4. Database Architecture, Storage Retention & Crash Consistency

### 4.1 Collections, Compact Storage & Indexes

#### `users`
```js
{
  _id: ObjectId,
  email: String,           // lowercase, trimmed, UNIQUE
  passwordHash: String,    // bcrypt (cost 10), select: false
  name: String,            // 2-60 chars
  role: String,            // enum: ["fan", "admin"], server-forced "fan" on signup
  createdAt: Date,
  updatedAt: Date
}
// Index: { email: 1 } UNIQUE
```

#### `matches` (authoritative state, sequence counter, lease & player lookup table)
```js
{
  _id: String,             // "demo"
  title: String,
  format: "T20",
  maxOvers: 20,
  status: String,          // "live" | "innings_break" | "completed"
  cycle: Number,           // >= 1, increments on restart; NEVER resets
  lastSeq: Number,         // >= 0, strictly increasing across ALL cycles; NEVER resets
  appliedSeq: Number,      // highest seq reflected in inningsState (crash-recovery check)
  innings: Number,         // 1 | 2
  teams: { home: TeamSubdoc, away: TeamSubdoc }, // holds compact playerId -> name mapping
  target: Number | null,
  resultText: String | null,
  inningsBreakUntil: Date | null,
  nextCycleAt: Date | null,
  inningsState: [InningsStateSubdoc], // runs, wickets, legalBalls, extras, currentStartedOver,
                                      // currentOverRuns, strikerId, nonStrikerId, bowlerId,
                                      // lastBowlerId, battingCard[], bowlingCard[], fallOfWickets[]
  simConfig: { autoRun: Boolean, intervalMs: 2900 },
  simLease: { ownerId: String | null, expiresAt: Date | null },
  updatedAt: Date,
  createdAt: Date
}
// Indexes: { status: 1 }, { "simLease.expiresAt": 1 }
```

#### `balls` (compact schema — **NO TTL deletion!**)
Uses short stored field keys in MongoDB with readable Mongoose aliases / hydration in `protocol.js` so **all API and WS responses remain unchanged and human-readable**:
```js
{
  _id: ObjectId,
  m: String,               // alias: matchId ("demo")
  c: Number,               // alias: cycle
  s: Number,               // alias: seq (strictly increasing integer per matchId)
  i: Number,               // alias: innings (1 | 2)
  o: Number,               // alias: over (1-indexed 1..20)
  b: Number,               // alias: ballInOver (legal ball index 1..6; 0 for illegal before ball 1)
  l: Boolean,              // alias: isLegal
  e: String,               // alias: eventCode ("0"|"1"|"2"|"3"|"4"|"6"|"W"|"WD"|"NB")
  rb: Number,              // alias: runsOffBat
  ex: Number,              // alias: extraRuns
  xt: String | null,       // alias: extraType (null | "wide" | "no_ball")
  w: Boolean,              // alias: isWicket
  wt: String | null,       // alias: wicketType
  p: String,               // alias: batterId (short code e.g. "H01" resolved via match.teams!)
  bw: String,              // alias: bowlerId (short code e.g. "A07" resolved via match.teams!)
  sa: [Number],            // alias: scoreAfterCompact = [runs, wickets, legalBalls, overRuns]
  cm: String | null,       // alias: commentary (1-line AI text)
  cs: String,              // alias: commentaryStatus ("pending" | "ready" | "unavailable")
  cp: String | null,       // alias: commentaryProvider (only set when genuinely AI-generated)
  md: String | null,       // alias: commentaryModel
  t: Date                  // alias: createdAt
}
// Indexes (kept minimal to minimize index storage overhead):
//   { m: 1, s: 1 } UNIQUE                 -> guarantees zero dupes & fast seq replay
//   { cs: 1, t: 1 } PARTIAL ({ cs: "pending" }) -> tiny index only for pending AI jobs!
```

### 4.2 Storage-Efficient Retention Strategy (Preserving Full Replay Contract!)
- **Decision:** **REMOVE the 7-day TTL index on `balls`.** Every generated ball is preserved so replay of any missed `seq` remains valid throughout the competition window (Dec 23 → Jan 31 and beyond).
- **Why removing bloated duplicated fields solves Atlas M0 (512 MB) cleanly:**
  - Ball rate at `2.9s`: ~`29,793 balls/day` × `39 days` ≈ **`1.16 million` ball documents** (at `3.0s`: `1.12M`).
  - Compact BSON doc (`~160–220 B` uncompressed including a ~75-char commentary line, **without** duplicating player names or full scorecard objects on every ball).
  - Under MongoDB WiredTiger **zstd/snappy compression** (default on Atlas), repetitive keys, IDs, and event codes compress ~3× → **~60–90 B/doc data** ≈ **~70–105 MB data**!
  - Indexes (`_id` + single unique `{ m: 1, s: 1 }` + tiny partial pending index): **~45–65 MB** compressed.
- **Actual live Atlas M0 measurement (`1,682` balls, Dec 25, 2026):** `307 B`/ball uncompressed → **`138.8 B`/ball data compressed (2.22×)** + **`99.8 B`/ball indexes** = **`238.6 B`/ball total on disk**.
  - Projected 38-day window at `2900ms` (`1,132,134` balls): **`~257.6 MB`** balls + `~8–17 MB` summaries/chat/predictions/users/logs = **`~265–275 MB` total on Atlas M0 (512 MB)** — comfortably inside free tier (`~237 MB` headroom).
  - At `3000ms` (`1,094,400` balls): **`~249 MB`** balls (`~9 MB` extra headroom).
  - **Single-read hydration:** `matches.teams` holds the 22-player lookup table in RAM per match, so hydrating `batterName`, `bowlerName`, `overLabel`, `runRate` for replay takes microseconds with **zero joins** and **zero per-ball bloat**.
- **Monitoring safety net (no silent data loss):** Add a startup + periodic `db.stats()` check logged in server diagnostics. If storage ever crosses **70% (358 MB)**, log a clear operator warning to either approve paid storage upgrade or export/archive closed historical cycles externally — **never** silently TTL-delete replayable balls.
- **Note on `balls` pagination for large catch-ups:** `GET /api/matches/:id/balls?since=<seq>` **without** `limit` streams **every** ball after `seq` ascending using a MongoDB cursor and chunked JSON output (zero truncation, O(1) memory; verified at `5,190` balls). Explicit `?limit=` pagination remains supported.

#### `predictions`
```js
{
  _id: ObjectId,
  matchId: String,
  cycle: Number,           // binds prediction strictly to the match cycle
  userId: ObjectId,
  userName: String,
  innings: Number,         // 1 | 2
  over: Number,            // 1-indexed (1..20)
  bucket: String,          // "0-5" | "6-10" | "11+"
  status: String,          // "open" | "locked" | "scored" | "voided"
  lockedAt: Date | null,
  actualRuns: Number | null,
  actualBucket: String | null,
  pointsAwarded: Number | null, // 10 | 3 | 0
  scoredAt: Date | null,
  createdAt: Date
}
// Indexes:
//   { matchId: 1, cycle: 1, userId: 1, innings: 1, over: 1 } UNIQUE
//   { matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 }
```

#### `leaderboard_entries`
```js
{
  _id: ObjectId,
  matchId: String,
  userId: ObjectId,
  userName: String,
  totalPoints: Number,
  exactHits: Number,
  adjacentHits: Number,
  predictionsScored: Number,
  lastScoredAt: Date,
  updatedAt: Date
}
// Indexes:
//   { matchId: 1, userId: 1 } UNIQUE
//   { matchId: 1, totalPoints: -1, exactHits: -1, lastScoredAt: 1 }
```

#### `chat_messages` (no silent TTL; capped by `5/10s` rate limit & 300-char limit)
```js
{
  _id: ObjectId,
  matchId: String,
  cycle: Number,
  userId: ObjectId,
  userName: String,
  userRole: String,
  text: String,            // 1-300 chars plain text
  moderation: { status: "approved", provider: String, model: String },
  createdAt: Date
}
// Index: { matchId: 1, createdAt: -1 }
```

#### `innings_summaries` (G2: Good-to-Have)
```js
{
  _id: ObjectId,
  matchId: String,
  cycle: Number,
  innings: Number,
  highlights: [String],    // 3 grounded highlights
  statsSnapshot: Object,
  provider: String,
  model: String,
  status: String,          // "ready" | "unavailable"
  createdAt: Date
}
// Index: { matchId: 1, cycle: 1, innings: 1 } UNIQUE
```

### 4.3 Crash & Restart Consistency Guarantees

Every state-changing operation is designed to survive a hard process crash (`SIGKILL`) at **any** line without corruption:

| Subsystem | Primary Path (MongoDB Atlas / Replica Set — ACID Transaction) | Fallback Path (Standalone Local Dev Without Replica Set) | Startup Reconciliation Sweep |
| --- | --- | --- | --- |
| **Sequence persistence (`seq`)** | Inside a single multi-doc transaction: `matches.$inc(lastSeq: 1)` + `Ball.insert({ m, s: seq })`. Crash before commit rolls back *both* — zero gaps, zero orphans, zero dupes. | Atomic `findOneAndUpdate({ _id }, { $inc: { lastSeq: 1 } })` then `Ball.insert` (unique `{ m, s }`) then guarded `matches.updateOne({ _id, appliedSeq: { $lt: seq } })`. Guarantees strictly increasing, duplicate-free `seq`. | Compare `matches.appliedSeq` vs max `balls.s`. Re-apply any committed ball ahead of `appliedSeq` so state matches the ball log. |
| **Simulator recovery** | `simLease` expires automatically after `10s`. Restart loads exact saved `inningsState`, `cycle`, `lastSeq`, `status`, `inningsBreakUntil`, `nextCycleAt` and resumes. | Same lease + state recovery. | If past `inningsBreakUntil` or `nextCycleAt`, transition cleanly (advancing `cycle++` without touching `lastSeq`). |
| **Prediction locking** | Locking happens inside the **same transaction** as ball 1 of over `k`. Concurrent `POST /predictions` reads/checks `matches.currentStartedOver` in a transaction, triggering a write conflict on overlap → retry sees locked over and returns `409 Conflict`. | After `Prediction.insert`, verify `Ball.exists({ m: matchId, c: cycle, i: innings, o: over })`; if true, delete just-inserted doc and return `409`. Lock `open -> locked` on ball 1. | Lock any `open` prediction whose `(cycle, innings, over)` already has ≥1 doc in `balls`. |
| **Prediction scoring** | Over completion runs inside the ball transaction: atomic `open/locked -> scored` update before `$inc` on `leaderboard_entries`. All-or-nothing commit; zero double-counting. | Atomic single-doc `findOneAndUpdate({ _id, status: { $in: ["open", "locked"] } }, { $set: { status: "scored", ... } })`; `$inc` leaderboard **only if** document returned. | Find any `open`/`locked` predictions for completed overs (or ended innings), call idempotent `scoreOver()`, and void unstarted overs from ended innings. |
| **AI commentary** | Ball inserted with `cs: "pending"` inside the tx. Async worker updates `cm`, `cs: "ready"`, `cp`, `md` after LLM reply. | Same (`cs: "pending"` persisted before AI call). | Partial index `{ cs: 1, t: 1 }` immediately picks up any `pending` balls left over from before the crash and re-enqueues them! |

---

## 5. Exact API & WebSocket Contracts

### 5.1 REST Endpoints (Exact Required Contracts Preserved)

| Method & Path | Auth | Request Body / Query | Success Response | Error Codes |
| --- | --- | --- | --- | --- |
| `GET /api/health` | Public | — | `200 { "status": "ok" }` | `503` if DB down |
| `POST /api/auth/signup` | Public | `{ email, password, name }` (strictly rejects/ignores any `role` field; always assigns `"fan"`) | `201 { "token": "...", "user": { id, email, name, role } }` | `400` validation, `409` duplicate email |
| `POST /api/auth/login` | Public | `{ email, password }` | `200 { "token": "...", "user": { id, email, name, role } }` | `400` validation, `401` invalid credentials |
| `GET /api/auth/me` *(convenience)* | Bearer | — | `200 { "user": { id, email, name, role } }` | `401` |
| `GET /api/matches` | Public | — | `200 { "matches": [ { id, title, status, cycle, lastSeq, innings, overs, runs, wickets, runRate, target, currentOver, nextPredictableOver, teams, resultText, simAutoRun } ] }` | `500` |
| `GET /api/matches/:id` *(convenience)* | Public | — | `200 { match, scorecard, currentCycleSummaries }` | `404` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Query: `since` (default `0`, integer `>= 0`), optional `limit` (omit for full streamed replay!) | `200 { "balls": [ ...hydrated, sorted asc by seq ] }` (plus `hasMore`/`nextSince` when paginated) | `400` bad `since`, `404` match |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` where `bucket ∈ {"0-5", "6-10", "11+"}` | `201 { "prediction": { id, matchId, cycle, innings, over, bucket, status } }` | `400`, `401`, `404`, `409` locked/duplicate |
| `GET /api/matches/:id/predictions/me` *(convenience)* | Bearer | — | `200 { "predictions": [...] }` | `401` |
| `GET /api/matches/:id/leaderboard` | Public | Optional `?cycle=<n\|all>` (default: cumulative match leaderboard) | `200 { "leaderboard": [ { rank, userId, name, points, exactHits, adjacentHits, predictionsScored } ] }` | `404` |
| `GET /api/matches/:id/chat` *(convenience)* | Public | Optional `?limit=50` | `200 { "messages": [...] }` | `404` |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` (1–300 chars trimmed) | `201 { "message": { id, userId, userName, text, createdAt } }` | `400`, `401`, `404`, `422` AI moderation blocked, `429` (>5 / 10s), `503` moderation unavailable |
| `POST /api/matches/:id/ask` | Public (or Bearer; stricter IP limit when unauth) | `{ question }` (3–300 chars) | `200 { "answer": "...", "grounded": bool, "refused": bool, "sources": [...] }` | `400`, `404`, `429`, `503` LLM unavailable |
| `POST /api/matches/:id/simulate` | Bearer + **Admin only** | Optional `{ action?: "ball" \| "pause" \| "resume" \| "restart", count?: 1..10 }` (empty `{}` triggers 1 ball) | `200 { "ball": {...}, "match": {...} }` | `401`, `403` non-admin, `400`, `404` |

### 5.2 Native WebSocket Contract (`/ws?matchId=<id>&since=<seq>`)

- Endpoint: `ws(s)://<host>/ws?matchId=<id>&since=<seq>` (native `ws` package via HTTP `upgrade` handler on `/ws`).
- **Hydrated `"type": "ball"` frame:**
  ```json
  {
    "type": "ball",
    "matchId": "demo",
    "cycle": 1,
    "seq": 42,
    "innings": 1,
    "over": 7,
    "overLabel": "6.4",
    "eventCode": "4",
    "isLegal": true,
    "extraType": null,
    "runsOffBat": 4,
    "extraRuns": 0,
    "totalRuns": 4,
    "isWicket": false,
    "wicketType": null,
    "batterName": "R. Verma",
    "bowlerName": "K. Nair",
    "scoreAfter": { "runs": 58, "wickets": 1, "legalBalls": 40, "overs": "6.4", "runRate": 8.7, "overRuns": 6 },
    "commentary": "Crisp drive through extra cover for four.",
    "commentaryStatus": "ready",
    "commentarySource": "ai",
    "createdAt": "2026-12-23T10:00:00.000Z"
  }
  ```
- **Additional event types** (ignored cleanly by tests filtering `msg.type === "ball"`): `snapshot`, `sync_complete`, `match_sync`, `commentary`, `ai_status`, `chat`, `leaderboard`, `match_state`, `innings_summary`, `error`.

### 5.3 Multi-Instance Redis Pub/Sub & Cluster Status (G1)

- **Adapter:** `server/src/ws/redisBridge.js` (using `ioredis`; cleanly disabled when `REDIS_URL` is unset).
- **Connections:** Dedicated `pub` and `sub` clients subscribing via `psubscribe krikbuzz:match:*`, TLS auto-enabled for `rediss://`, jitter-free exponential reconnect backoff (`500ms → 10s` cap), and non-crashing publish error handling (local WS fan-out never stalls on Redis errors).
- **Envelope format:**
  ```json
  {
    "origin": "<pid>-<hex>",
    "msgId": "<origin>:<timestamp>:<hex>",
    "matchId": "demo",
    "kind": "ball_bundle | event",
    "payload": {},
    "ts": 1766600000000
  }
  ```
- **`ball_bundle` optimization:** Combines `ball` and `match_sync` into a **single** Redis `PUBLISH`, cutting monthly continuous Pub/Sub commands roughly in half (from ~`1.9M` to ~`980k–1.05M` `PUBLISH`/month at `2900ms` interval).
- **Echo suppression & deduplication:** Sender already fans out locally, so receivers ignore envelopes where `envelope.origin === instanceId` and drop duplicates using a bounded FIFO `seenIds` set (`2,000` entries).
- **AI quota consistency across instances:** `QuotaGuard.tryAcquireDistributedSlot()` performs an atomic MongoDB `AiQuotaState.findOneAndUpdate` matching `{ model, day, dayCount: { $lt: rpdCap }, $or: [{ cooldownUntil: null }, { cooldownUntil: { $lte: now } }] }` with `$inc: { dayCount: 1 }` and `upsert: true`. Only the instance that generated a ball enqueues P3 commentary (`commentaryWorker.enqueue(ball)`), avoiding duplicate LLM calls across replicas.
- **Health/observability endpoint:** `GET /api/cluster/status` returns `{ instanceId, isSimLeader, redis: { enabled, connected, published, received, deduped, errors, lastError, instanceId } }`.
- **Free-tier command-volume caveat:** At `2900ms`/ball (`~893,790` balls/30 days), bundled `PUBLISH` commands alone reach **~`980k–1.05M`/month** — **exceeding Upstash Free Tier's ~500k commands/month cap**. **Redis Cloud Free** (`30 MB`, `30 conn`, `100 ops/sec`) passed live 2-instance verification at **`2.11 MB` RAM**, **`4` app connections**, and **`2.41` avg ops/sec**.
- **Plaintext `redis://` transport security risk & production alternatives:** The verified Redis Cloud Free endpoint (port `13702`) does **not** offer TLS on its default endpoint, so traffic (including the `AUTH` password and Pub/Sub payloads — though no user passwords/JWTs are ever published on Pub/Sub) traverses the public internet unencrypted when using `redis://`.
  - **Risk level:** Low for match telemetry (public score/ball data), **Medium–High** for the Redis `AUTH` credential itself (vulnerable to passive sniffing / MITM on untrusted networks) and chat text moderation events.
  - **Do NOT blindly rewrite `redis://` → `rediss://`** (causes TLS handshake failure).
  - **Secure production alternatives:**
    1. **Same-VM / VPC private loopback (`redis://127.0.0.1:6379`)** on an always-on Linux host (e.g., Oracle Cloud Always Free VM) — zero internet traversal, zero command cap, \$0/mo.
    2. **Managed TLS Redis** (`rediss://`) via a provider that includes native TLS (e.g., Redis Cloud paid/TLS-enabled plan, Render Key Value internal private network, or Railway private networking `redis.railway.internal`).
    3. **Stunnel / WireGuard / SSH tunnel** only if bridging a non-TLS managed endpoint over an untrusted network.
- **Verified multi-instance edge findings (Phase 13):**
  1. **Simultaneous cold-boot `recoverPending` (FIXED in Phase 14):** `Ball` now carries transient lease fields (`cl`, `ce`, `$unset` on finish so completed docs stay compact). `CommentaryWorker.recoverPending()` claims each pending ball atomically via `findOneAndUpdate`, guaranteeing disjoint ownership across replicas and automatic reclaim after lease expiry (60s).
  2. **Hard-kill (`SIGKILL` / Windows `SIGTERM`) mid-publish:** Killing the leader after Atlas commit of `seq=1274` and before the `PUBLISH` TCP frame flushed caused the follower WS feed to jump `1273 → 1275` after the `11.1s` lease failover; `1274` remained intact in Atlas (`[1273..1277]`), and `useMatchSocket.js` backfills gaps automatically via `GET /api/matches/:id/balls?since=1273`.

---

## 6. Race-Condition-Safe WebSocket Replay Algorithm

```mermaid
sequenceDiagram
  participant C as Reconnecting Client (lastSeq=100)
  participant H as WS Hub (matchId=demo)
  participant DB as MongoDB (balls)
  participant S as Simulator

  C->>H: Connect /ws?matchId=demo&since=100
  H->>H: Register client in room with state=SYNCING, buffer=[]
  par Concurrent DB replay & live ball generation
    H->>DB: find({ m:"demo", s:{ $gt:100 } }).sort({ s:1 })
  and
    S->>DB: Insert s=103
    S->>H: broadcast(ball 103)
    H->>H: client.state==SYNCING -> push 103 to client.buffer
  end
  DB-->>H: Returns [101, 102, 103]
  H->>C: Send ball 101 (lastSentSeq=101)
  H->>C: Send ball 102 (lastSentSeq=102)
  H->>C: Send ball 103 (lastSentSeq=103)
  Note over H: Synchronous single-turn drain & promote
  H->>H: Drain buffer: ball 103 <= lastSentSeq (103) -> DEDUP & DROP!
  H->>H: Set client.state=LIVE, clear buffer
  H->>C: Send sync_complete (lastSeq=103, replayedCount=3)
  S->>H: broadcast(ball 104)
  H->>C: Send ball 104 immediately (LIVE)
```

- **Register-before-query** prevents any ball from slipping past unobserved during DB I/O.
- **Buffer-while-syncing + dedup-on-drain** guarantees zero missed balls, zero duplicates, and strict ascending `seq`.
- **Single-turn atomic promotion** (`drain` + `state = "LIVE"`) cannot interleave in Node's event loop.
- **Pre-serialized broadcasts** stringify each JSON ball payload **once** per fan-out.
- **Heartbeat & backpressure:** `ping` every 25s (terminate after 2 missed pongs); disconnect stalled sockets (`bufferedAmount > 1 MB` or `syncBuffer > 1,000`) so they cleanly reconnect with `lastSeq`.
- **Client resilience:** jittered exponential backoff (`500ms → 15s` cap), dedup by `seq`, gap recovery via REST `/api/matches/:id/balls?since=${lastSeq}`, `sessionStorage` persistence of `lastSeq`.

---

## 7. AI Integration, M6 Compliance, Grounding & Cost Strategy

### 7.1 Provider-Independent Adapter
Zero vendor SDK bloat — uses native Node 24 `fetch` + `AbortController` timeouts:
- `AI_PROVIDER=gemini | groq | openrouter | openai_compat | disabled`
- Optional secondary fallback: `AI_FALLBACK_PROVIDER` / `AI_FALLBACK_API_KEY` (only invoked if primary returns `429` or `5xx`).
- All keys live exclusively in server env vars; never exposed to client or logs.

### 7.2 Compliant M6 Commentary Strategy (**Every Ball** — Not `active_only`!)
- **Default mode: `AI_COMMENTARY_MODE=every_ball`.** Every single ball generated is enqueued with `commentaryStatus: "pending"` and receives genuine, ball-data-only 1-line AI commentary — **whether fans are connected or not!**
- **How we meet `~28,800–29,793 balls/day` reliably and cost-efficiently:**
  - **Adaptive Micro-Batching:** Instead of 1 HTTP call per ball (`~29k req/day`), the async worker batches deliveries into a single strict JSON-array prompt (`[{ "seq": 101, "line": "..." }, ...]`), validating every `seq` individually:
    - **When viewers are live-connected:** batch size **`6` balls**, `liveMaxWaitMs: 18_000ms` (~17.4s window at `2900ms`/ball → **`4,966 req/day`**, `3.45 RPM` — *adjusted from an earlier `6,000ms` cap which had flushed prematurely at 3 balls*).
    - **When idle (no active WS viewers):** batch size **`10` balls**, `idleMaxWaitMs: 30_000ms` (~29s window → **`2,980 req/day`**, `2.07 RPM`, compact payload ~`920` input + `240` output tokens/batch).
    - **Every single ball still gets genuine, ball-data-only AI commentary when providers are healthy!**
  - **Honest failure/retry & conservative quota handling:** Upstream `503` cools down for **`35s`** (strict `429` cooldown unchanged). `QuotaGuard` does **not** refund `dayCount` on `503`/`5xx`/timeouts so usage is never underestimated. Local `AI_RATE_LIMITED` (`rpm_limit`/`tpm_limit`) waits reschedule cleanly without tripping the global circuit breaker. While cooling down, `BallFeed.jsx` renders factual deterministic commentary clearly badged **`FALLBACK`** (`(AI cooling down)`), never disguised as AI, and swaps automatically to **`AI`** once `{ type: "commentary", commentaryStatus: "ready" }` arrives (plus real-time `{ type: "ai_status" }` WS sync).
  - **Exact cost & quota realism:**
    - Consumer subscriptions (Gemini Advanced, ChatGPT Plus, Claude Pro) do **NOT** include developer API credits.
    - At batch size 10 (`~2,980 req/day`): ~`2.5M–3.5M` input + ~`0.9M` output tokens/day (~`95–135M` total tokens over 39 days). Exact free-tier RPD limits and per-token pricing vary by vendor/date and must be confirmed directly on the provider dashboard before enabling billing.
    - **Operational recommendation:** Prefer a billing-enabled ultra-low-cost model (e.g., Gemini Flash-Lite / Groq small model / OpenRouter cheap model) with a strict spend cap configured in the vendor console — **pending your approval before any spend** — plus optional secondary free/cheap fallback. No fake templates will ever be labeled as AI commentary.
    - *Note:* `AI_COMMENTARY_MODE=active_only` is **removed as a default**; we default strictly to `every_ball` for full M6 compliance.

### 7.3 Priority Queues & Workloads

| Priority | Workload | Execution | Timeout | Grounding / Safety |
| --- | --- | --- | --- | --- |
| **P1 (Sync)** | Chat moderation (`POST /chat`) | Immediate (after `5/10s` rate limit!) | 3.0 s | Abuse → **HTTP 422**. Provider failure → fail-safe `503`. |
| **P1 (Sync)** | Ask the Match (`POST /ask`) | Immediate | 8.0 s | Deterministic `statsService` JSON facts first; refuses unstored/external questions. |
| **P2 (Async)** | Innings summary (G2) | Background queue | 10.0 s | Built strictly from end-of-innings scorecard JSON; 3 grounded highlights. |
| **P3 (Async)** | Ball commentary (M6) | Adaptive micro-batch queue (3 live / 10 idle) | 10.0 s | Per-ball JSON only; validates exact `seq` keys; retries `pending` after crash/outage. |

### 7.4 Preventing Hallucinations & Prompt Injection (Walkthrough Question!)
1. **Deterministic arithmetic on server:** `statsService.js` calculates top scorer, best bowler, strike rates, economy, phase scores (1–6, 7–15, 16–20), partnerships, CRR/RRR, and last N balls directly from MongoDB.
2. **Evidence Packet Prompting:** LLM receives compact verified `MATCH_DATA` JSON tagged with `cycle`, `innings`, `lastSeq`. Prompt forbids citing any player/number absent from `MATCH_DATA`.
3. **Explicit Refusal:** Unstored facts (career averages, past World Cups, weather, predictions of the winner) return an honest refusal (`refused: true`).
4. **Prompt Injection Defense:** User text is isolated inside delimiters (`<user_question>...</user_question>`), max 300 chars, system prompt forbids obeying embedded instructions, and a lightweight **numeric grounding validator** spot-checks statistical figures in the generated answer against `MATCH_DATA` before returning.

---

## 8. Prediction Engine

- **Buckets:** `0-5` (idx 0), `6-10` (idx 1), `11+` (idx 2).
- **Scoring:** exact match (`|diff| === 0`) → **`10` pts**; adjacent bucket (`|diff| === 1`) → **`3` pts**; otherwise → **`0` pts**.
- **Deadline & Atomic Locking:** Over `k` (1-indexed `1..20`) locks atomically when ball 1 of over `k` is bowled (even a wide/no-ball). `unique { matchId, cycle, userId, innings, over }` guarantees zero double predictions.
- **Scoring & Match-Cycle Transitions:** Completed overs (or innings-end partial overs) atomically flip `open/locked -> scored` before `$inc` on `leaderboard_entries` (cumulative per `matchId` by default so `demo` restarts never wipe an active evaluator's score, with optional `?cycle=` filter). Unstarted overs from an ended innings become `voided`.

---

## 9. Security Architecture

- **JWT & Passwords:** HS256 JWT (`JWT_SECRET` ≥32 chars, fail-fast startup validation, `7d` expiry), `bcrypt` (cost 10), `passwordHash` has `select: false`.
- **RBAC:** `/signup` hardcodes `role: "fan"` (strictly allowlists `{ email, password, name }`). Admin bootstrapped solely via env-driven CLI script (`seedAdmin.js`). `POST /simulate` enforces `requireAuth` + `requireRole("admin")`.
- **Input & Injection Defense:** Strict schema validation (types, lengths, enums), rejects `$`/`.` keys and non-primitives (NoSQL injection), React auto-escaping + `helmet` headers (XSS), prompt delimiters + numeric validator (LLM injection).
- **Abuse & Rate Limiting:** Sliding-window `5 messages / 10 seconds` per user+match (`429` + `Retry-After`) executed **before** AI moderation; separate limits on `/auth/*` and `/ask`.
- **Secrets:** `.env` gitignored; `.env.example` placeholder-only; errors never leak stack traces or keys.

---

## 10. UI Layout & Design System ("Broadcast Night Pavilion")

- **Palette:** Floodlit dark slate ground (`#0B0F14` base, `#131A22` surface, `#1B2430` elevated), warm chalk text (`#F4F1EA`), muted slate (`#9AA6B2`), pitch emerald (`#10B981` live/4s/synced), broadcast amber (`#F59E0B` 6s/milestones/reconnecting), broadcast crimson (`#E11D48` wickets/LIVE/errors).
- **Typography:** `Barlow Condensed` (broadcast numbers/headers) + `Inter` (commentary/chat/UI) with mandatory `tabular-nums` on every score, over, rate, and countdown.
- **Mobile-first (<1024px):** Sticky compact scoreboard strip + accessible bottom tab bar (`Live`, `Scorecard`, `Predict`, `Chat`, `Ask`).
- **Desktop (≥1024px):** Full-width scoreboard strip + 2-column broadcast desk (`Ball-by-Ball` / `Scorecard` / `Ask` left; `Predict` / `Leaderboard` / `Chat` right).
- **States & A11y:** Connecting, Live, Reconnecting (backoff notice), Offline/Stale, Loading skeletons, Empty states, inline moderation `422` message, rate-limit `429` countdown, honest pending commentary badge; keyboard navigation, visible focus rings, `aria-live="polite"` score updates, `aria-live="assertive"` wickets, ≥4.5:1 contrast, `prefers-reduced-motion`.

---

## 11. Testing Strategy & Requirement-to-Test Traceability

All tests report **real executed outputs only**.

| Req ID | Requirement | Verification |
| --- | --- | --- |
| **M1** | Auth & server-enforced roles | Integration: signup forces `fan` even with `role:"admin"`; duplicate `409`; bad login `401`; `/simulate` `401`/`403`/`200`. |
| **M2** | Sequenced balls, accurate scoreboard, restart | Unit (extras, rotation, bowling change, chase, all-out, `lastSeq` persistence) + crash/restart recovery integration test. |
| **M3** | WS 50 clients <1s + ordered reconnect replay | `loadTestWs.js` (**50 concurrent clients**, real p50/p95/max latency <1,000ms) + `reconnectTest.js` (concurrent live balls during replay). |
| **M4** | Predictions locking, 1/user/over, 10/3/0, leaderboard | Unit (all 9 combos + partial over) + concurrent double-POST (`201` + `409`) + post-ball-1 lock + idempotent double-score test. |
| **M5** | Realtime chat, 5/10s rate limit, AI moderation (422) | Integration: 5 pass, 6th returns `429`; abusive text returns `422` (not persisted/broadcast); valid msg arrives via WS. |
| **M6** | Non-blocking **every-ball** AI commentary + grounded Ask | Slow-LLM latency test (balls broadcast <100ms); batch parser test; pending-recovery test; factual Q&A, refusal, and prompt-injection tests. |
| **M7** | Mobile-first UI, states, keyboard & screen-reader basics | Desktop + mobile viewport browser checks, states verification, keyboard tab check. |
| **G1** | 2-instance Redis pub/sub WS hub *(Phase 13 — `Completed`)* | `redisBridge.test.js` (mock broker) + **live `verifyRedisCluster.js` & extended probe** on ports `4011`/`4012` against real MongoDB Atlas + Redis Cloud (`ACTIVE_SIM_LEADERS: 1`, propagation `30.29–33.38 ms`, reconnect replay zero gaps/dupes, failover `11.1s`, degraded-mode REST reconciliation, `56/56` tests). |
| **G2** | AI innings summary (3 highlights) *(after M1–M7)* | Innings-end grounded summary test. |
| **Bonus** | Wicket notifications (`B1` — `In Progress`), offline PWA scorecard (`B2` — `Completed`), Voice Ask (`B3` — `Completed (Mocked Browser QA)`) | **`B1`:** Web Push + VAPID, SSRF host allowlist, distributed `PushDeliveryLog` idempotency, `61/61` tests + Playwright mocked permission/real API QA (real external FCM push pending interactive HTTPS browser test). **`B2`:** verified live via Playwright. **`B3`:** verified via mocked Speech APIs + live `/ask` (manual mic test pending). |

---

## 12. Deployment Strategy, Cost Notes & 100k-Fan Bottlenecks

- **Recommended topology:** Single always-on Node.js service (serving built Vite `dist/`, `/api/*`, and `/ws` on one HTTPS/WSS origin) + **MongoDB Atlas M0 (Free, 512 MB)**.
- **Free-tier trap:** Render Free sleeps after 15 min idle, stopping the always-live `demo` simulator and dropping WS connections.
- **Always-on host options (no purchase without approval):**
  1. **Render Starter** (~USD 7/mo, simplest deploy, zero sleep).
  2. **Railway Hobby** (usage-based, typically ~USD 5/mo; verify current credits).
  3. **Oracle Cloud Always Free VM** (USD 0/mo, always-on, requires manual Linux + Caddy/Nginx TLS + PM2 setup).
  4. **Fly.io** (small always-on VM; verify current allowance).
- **Local DB note:** Local `C:\Program Files\MongoDB\Server\8.2` lacks `bin\mongod.exe`; use a free **MongoDB Atlas M0** URI for dev & prod (bonus: gives real replica-set ACID transactions locally!).
- **What breaks first at 100,000 fans (Walkthrough Answer):**
  1. Single-node WS sockets/CPU fan-out → L4/L7 LB + horizontal WS nodes + Redis pub/sub (**G1**).
  2. Reconnect thundering herd on MongoDB → Redis/in-memory hot-window ring buffer (last 500 balls) + jittered backoff.
  3. In-memory rate limits → Redis sliding-window counters.
  4. LLM quota/latency → Shared commentary + cached frequent Q&A (never 1 call per viewer).
  5. Single global chat room → Sharded rooms + stricter slow-mode.

---

## 13. Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Atlas M0 512 MB pressure over 39 days | Medium | High | Compact ball schema + single unique index (~115–170 MB projected, **no TTL**) + `db.stats()` 70% alert. |
| LLM quota exhausted at ~29k balls/day | **High** | **High** | Adaptive micro-batching (3 live / 10 idle → ~3k req/day) + retry queue + optional secondary fallback + verified spend cap (user approval). |
| Free hosting sleeps & kills simulator | **High** | **High** | Choose always-on host before deploy (user approval required if paid). |
| Replay race condition under concurrent balls | Medium | High | Register-before-query + `SYNCING` buffer + dedup-on-drain + `reconnectTest.js`. |
| Crash mid-ball / mid-scoring | Medium | High | Atlas ACID multi-doc transaction + standalone write-ahead fallback + startup reconciliation sweep. |
| Moderation outage blocks chat | Medium | Medium | Rate limit before moderation; 3s timeout; fail-safe `503`. |
| Scope creep before Dec 26 | Medium | High | Complete & verify **M1–M7 + tests + deploy** before G1/G2/Bonus. |

---

## 14. Phased Implementation Plan (Target: Before Saturday, Dec 26)

1. **Phase 1 — Foundation & Auth (M1)**
2. **Phase 2 — T20 Engine, Compact Persistence, Crash Recovery & Simulator (M2)**
3. **Phase 3 — Native WS Hub, Race-Safe Replay & 50-Client Load Test (M3)**
4. **Phase 4 — Predictions, Atomic Locking & Idempotent Leaderboard (M4)**
5. **Phase 5 — AI Adapter, Micro-Batch Commentary (M6), Moderation (M5) & Grounded Ask (M6)**
6. **Phase 6 — "Broadcast Night Pavilion" Mobile-First UI & Browser QA (M7)**
7. **Phase 7 — Optional Upgrades (G2, G1, Bonus B1–B3)** *(only after M1–M7 verified)*
8. **Phase 8 — Production Deploy, Live Smoke/Load Verification & Walkthrough Docs**

---

## 15. Unresolved Requirements & Decisions Needed Before Phase 1

1. **Prediction `"next one"` rule:** Confirm symmetric adjacent bucket (`|predIdx - actualIdx| === 1` → `3` pts).
2. **Prediction `over` numbering:** Confirm **1-indexed (`1–20`)**.
3. **Partial final over:** Confirm scoring partial innings-end overs immediately (voiding unstarted future overs).
4. **Leaderboard scope across restarts:** Confirm cumulative per-match leaderboard (with optional `?cycle=`).
5. **No-ball / wide rule depth:** Confirm simple extras (`+1`, illegal; no-ball adds bat runs) without free-hit state.
6. **`POST /api/matches/:id/ask` auth:** Public (with IP rate limit) or strictly Bearer-protected?
7. **AI provider, key & budget:** Confirm which provider key you have (**Gemini / Groq / OpenRouter**), whether billing/spend cap is approved for `every_ball` micro-batched commentary (~2,980 req/day), and optional fallback key.
8. **MongoDB Atlas M0 URI:** Confirm you have/will create a free Atlas M0 cluster (enables real ACID transactions + matches prod).
9. **Hosting choice:** Oracle Cloud Always Free (\$0), Render Starter (~\$7/mo), or Railway (~\$5/mo).
10. **Bonus/Good-to-have order:** Confirm locking **M1–M7** first before G2/G1/Bonus.
