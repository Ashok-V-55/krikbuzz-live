# Krikbuzz Live — Technical Architecture

> **Status:** **Implemented, Deployed & Verified (`main` @ `5322b9f` prior to final doc commit, `65/65` tests passing).**
>
> **Live URL:** [https://krikbuzz-live-xaiu.onrender.com](https://krikbuzz-live-xaiu.onrender.com) (`Render Free` · `MongoDB Atlas M0` · `Redis Cloud Free` · `UptimeRobot` 5-min monitoring)
>
> **Submission target:** December 27, 2026 · **Operational uptime target:** Through **January 31, 2027**.
>
> **Evaluation target:** 100 mandatory points + up to 30 bonus points, designed to be clearly explainable in a 20-minute technical walkthrough. See [README.md](README.md) and [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).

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

## 2. Repository Structure (Implemented)

```text
krikbuzz-live/
├── PROJECT_RULES.md
├── ARCHITECTURE.md
├── DEVELOPMENT_PROGRESS.md
├── README.md                          # Live demo link, setup, env vars, API docs, verification results
├── .env.example                       # Zero secrets; documented variables only
├── .gitignore
├── package.json                       # Root orchestration scripts (dev/build/start/test/seed:admin)
├── server/
│   ├── package.json                   # "type": "module"
│   ├── src/
│   │   ├── app.js                     # Express app factory (security headers, CSP, routes, SPA fallback)
│   │   ├── server.js                  # HTTP + WS attach, DB connect, startup recovery, shutdown
│   │   ├── config/env.js              # Validated env config (skips .env when NODE_ENV=test)
│   │   ├── db/
│   │   │   ├── connection.js          # Mongoose connect + replica-set transaction detection
│   │   │   └── withTransaction.js     # Real ACID transactions (required in production)
│   │   ├── models/
│   │   │   ├── User.js
│   │   │   ├── Match.js
│   │   │   ├── Ball.js                # Compact stored fields + Mongoose aliases + cl/ce recovery leases
│   │   │   ├── Prediction.js
│   │   │   ├── LeaderboardEntry.js
│   │   │   ├── ChatMessage.js
│   │   │   ├── InningsSummary.js      # G2: 3 grounded highlights per cycle/innings
│   │   │   ├── AiQuotaState.js        # Persistent distributed RPD & cooldown state
│   │   │   ├── PushSubscription.js    # B1: unique endpoint + SHA-256 hash
│   │   │   └── PushDeliveryLog.js     # B1: unique { matchId, seq } idempotency (30d TTL)
│   │   ├── sim/
│   │   │   ├── teams.js               # Original fictional T20 squads with short player IDs
│   │   │   ├── engine.js              # Pure deterministic T20 state transition logic
│   │   │   └── scheduler.js           # Mutex + Mongo lease + startup reconciliation + auto-tick loop
│   │   ├── ws/
│   │   │   ├── hub.js                 # Match rooms, heartbeat, race-safe replay, broadcast
│   │   │   ├── protocol.js            # Typed JSON frame builders (hydrates compact ball docs)
│   │   │   └── redisBridge.js         # G1 pub/sub adapter (ball_bundle, echo suppression, dedup)
│   │   ├── services/
│   │   │   ├── authService.js         # Signup (forced fan role), login, bcrypt, JWT
│   │   │   ├── matchService.js        # Match queries, streamed replay query, admin simulate action
│   │   │   ├── statsService.js        # Deterministic scorecard, partnerships, over stats
│   │   │   ├── predictionService.js   # Deadline checks, atomic lock, idempotent scoring
│   │   │   ├── chatService.js         # Rate limit, moderation call, persist, WS emit
│   │   │   └── pushService.js         # B1: VAPID Web Push, SSRF allowlist, auto-prune
│   │   ├── ai/
│   │   │   ├── adapter.js             # Provider registry & cross-provider failover
│   │   │   ├── quotaGuard.js          # RPM/TPM/RPD sliding caps + MongoDB distributed slot reservation
│   │   │   ├── jsonParse.js           # Defensive structured JSON extraction
│   │   │   ├── providers/
│   │   │   │   ├── gemini.js          # Native fetch Google AI Studio REST adapter
│   │   │   │   ├── openaiCompat.js    # Groq / OpenRouter / OpenAI-compatible REST adapter
│   │   │   │   └── disabled.js        # Honest unavailable provider (tests/no-key mode)
│   │   │   ├── commentary.js          # Adaptive micro-batch commentary + distributed recovery sweep
│   │   │   ├── ask.js                 # Grounded Q&A, refusal rules, prompt-injection defense
│   │   │   ├── moderation.js          # Chat abuse classification (422 on abusive text)
│   │   │   └── summary.js             # G2: AI innings summary + first-innings premature-result guard
│   │   ├── middleware/
│   │   │   ├── auth.js                # Bearer JWT parser & strict verifier
│   │   │   ├── requireRole.js         # Server-side role guard (admin/fan)
│   │   │   ├── rateLimit.js           # Sliding-window rate limiters (chat 5/10s, auth, ask, push)
│   │   │   ├── validate.js            # Strict payload schema validation + NoSQL sanitizer
│   │   │   └── errorHandler.js        # Uniform error JSON, no stack trace leaks
│   │   ├── routes/
│   │   │   ├── health.js              # GET /api/health
│   │   │   ├── auth.js                # /api/auth/*
│   │   │   └── matches.js             # /api/matches/* (balls, predictions, chat, ask, simulate, push)
│   │   └── scripts/
│   │       ├── seedAdmin.js           # Idempotent env-driven admin bootstrap
│   │       ├── loadTestWs.js          # 50+ concurrent WS latency & ordering benchmark
│   │       └── verifyRedisCluster.js  # Real 2-process Redis Cloud Pub/Sub & failover verifier
│   └── tests/                         # 12 suites, 65/65 passing (hermetic MongoMemoryReplSet)
└── client/
    ├── package.json                   # "type": "module"
    ├── index.html
    ├── vite.config.js                 # Dev proxy for /api and /ws
    ├── tailwind.config.js
    ├── public/                        # B2/B1: manifest.webmanifest, sw.js (v2), icons/
    └── src/
        ├── main.jsx
        ├── index.css                  # Design tokens + typography + reduced-motion rules
        ├── App.jsx
        ├── lib/
        │   ├── api.js                 # Typed fetch wrapper with Bearer token & offline detection
        │   ├── storage.js             # Auth token + public-only offline scorecard snapshot helpers
        │   └── format.js              # Overs, rates, deterministic non-AI fallback commentary builder
        ├── hooks/
        │   ├── useAuth.jsx            # Auth state (clears JWT strictly on HTTP 401)
        │   ├── useMatchSocket.js      # Reconnect backoff, dedup, gap backfill, ai_status/commentary patch
        │   ├── usePwa.js              # B2: install prompt, SW update banner, offline status
        │   ├── useVoiceAsk.js         # B3: single-utterance Web Speech API + TTS playback
        │   └── usePushNotifications.js # B1: explicit-click Web Push subscribe/unsubscribe
        └── components/
            ├── Header.jsx
            ├── Scoreboard.jsx
            ├── BallFeed.jsx
            ├── Scorecard.jsx
            ├── PredictionsPanel.jsx
            ├── LeaderboardPanel.jsx
            ├── FanChat.jsx
            ├── AskMatch.jsx
            ├── InningsSummaryCard.jsx
            └── AuthModal.jsx
```

---

## 3. Cricket Simulation Engine & State Machine

### Design Goals
- Realistic T20 rules: 20 overs per innings, 10 wickets per innings, legal deliveries (`0, 1, 2, 3, 4, 6`, wickets), extras (`wide`, `no_ball`), wicket types (`bowled`, `caught`, `lbw`, `run_out`, `stumped`), strike rotation (odd runs + end of over), bowler rotation (cannot bowl consecutive overs), innings transition, chase completion as soon as target is reached, and match completion.
- Always-live demo match with `_id: "demo"`, generating **at least 1 ball every 3 seconds**. Default config is **`2900ms`** for fast/co-located databases; **production on Render Free is configured to `DEMO_MATCH_INTERVAL_MS=1300`** to absorb remote MongoDB Atlas transaction round-trips (~1.2s). Final live benchmark (60 consecutive normal intervals): **`avg 2544.3ms`**, **`max 2792ms`**, **`60/60` below `3000ms`**. Innings transitions intentionally pause for **`~18s`** so fans can read the innings summary.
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
  - Baseline projection at `2900ms` (`1,132,134` balls over 38 days): `~257.6 MB` balls / `~265–275 MB` total.
  - **Updated production projection at Render's `DEMO_MATCH_INTERVAL_MS=1300` (`~2544.3ms` actual avg, ~`33,958` balls/day → `~1.27M` balls through January 31, 2027):** **`~288.2 MB` balls only, `~298–308 MB` total** (~`58–60%` of the `512 MB` Atlas M0 cap, leaving `~204–214 MB` headroom).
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
  - **Honest failure/retry & conservative quota handling:** Upstream `503` cools down for **`35s`** (strict `429` cooldown unchanged). `QuotaGuard` does **not** refund `dayCount` on `503`/`5xx`/timeouts so usage is never underestimated. Local `AI_RATE_LIMITED` (`rpm_limit`/`tpm_limit`) waits reschedule cleanly without tripping the global circuit breaker. While cooling down or during intermittent outages, `BallFeed.jsx` shows one subtle notice above the feed (*"Live match commentary continues. AI insights will resume when available."*) and renders factual deterministic commentary labeled **`Match commentary:`** (reserving the emerald **`AI`** badge strictly for genuine AI-generated lines), swapping automatically once `{ type: "commentary", commentaryStatus: "ready" }` arrives (plus real-time `{ type: "ai_status" }` WS sync).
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
| **P3 (Async)** | Ball commentary (M6) | Adaptive micro-batch queue (6 live / 10 idle; `18s` / `30s` max wait) | 10.0 s | Per-ball JSON only; validates exact `seq` keys; distributed `cl`/`ce` recovery leases. |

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
| **M1** | Auth & server-enforced roles *(Verified)* | `65/65` suite + live Render checks: signup forces `fan`, duplicate `409`, bad login `401`, `/simulate` `401`/`403`/`200`. |
| **M2** | Sequenced balls, accurate scoreboard, restart *(Verified)* | Unit/integration tests + live Render `1300ms` 60-interval check (`avg 2544.3ms`, `max 2792ms`, `60/60 < 3000ms`, zero sequence gaps/dupes/scoreboard mismatches; intentional `~18s` innings breaks). |
| **M3** | WS 50 clients <1s + ordered reconnect replay *(Verified Live)* | Public WSS benchmark on Render: 50/50 synced, **`p50: 20.21ms`**, **`max: 222.77ms`** (<1,000ms); replay `?since=3630` strictly ascending, zero dupes. |
| **M4** | Predictions locking, 1/user/over, 10/3/0, leaderboard *(Verified)* | Unit (all 9 combos + partial over) + concurrent double-POST (`201` + `409`) + post-ball-1 lock + idempotent scoring + live Render `201`/`409`. |
| **M5** | Realtime chat, 5/10s rate limit, AI moderation (422) *(Verified)* | Automated tests + live Render safe chat `201` and abusive threat rejection `422` (`5/10s` sliding window + fail-closed `503`). |
| **M6** | Non-blocking **every-ball** AI commentary + grounded Ask *(Verified; Intermittent Free-Tier Availability)* | Slow-LLM non-blocking tests, batch/recovery tests, conservative quota tests, live Gemini/Groq failover, grounded Ask `200`, out-of-scope refusal `200`, prompt-injection guard. Intermittent during Google `503` spikes / daily caps. |
| **M7** | Mobile-first UI, states, keyboard & screen-reader basics *(Verified)* | Playwright desktop (`1440px`), tablet (`768px`), and mobile (`390px`) checks against Render (`0` overflow, `0` console/network errors, reduced motion, a11y landmarks, subtle commentary status UI). |
| **G1** | 2-instance Redis pub/sub WS hub *(Completed & Verified)* | `redisBridge.test.js` + **live `verifyRedisCluster.js`** on ports `4011`/`4012` (Atlas + Redis Cloud: `ACTIVE_SIM_LEADERS: 1`, `30.29–33.38 ms`, failover `11.1s`) + live Render `connected: true, errors: 0`. |
| **G2** | AI innings summary (3 highlights) *(Completed & Verified)* | Live Atlas/Render innings-end summaries (3 grounded highlights) + `PREMATURE_RESULT_RE` first-innings guard regression test. |
| **Bonus** | `B1` Wicket push *(Configured — External Delivery Unverified)* · `B2` Offline PWA *(Manually Confirmed)* · `B3` Voice Ask *(Manually Verified on Chrome)* | **`B1`:** VAPID, SSRF allowlist, `PushDeliveryLog` idempotency, mocked QA passed; **real external notification delivery remains manually unverified**. **`B2`:** Playwright offline reload + SW `v1 → v2` verified; **installation and offline functionality manually confirmed by user**. **`B3`:** mocked Playwright QA passed; **STT & TTS manually verified on Google Chrome** *(Brave speech recognition caveat documented)*. |

---

## 12. Deployment Topology, Operational Notes & 100k-Fan Bottlenecks

- **Deployed topology (`$0/mo` free tier):** Single-origin Node.js service on **Render Free** (`https://krikbuzz-live-xaiu.onrender.com`, build `npm --prefix server ci --omit=dev && npm --prefix client ci && npm run build` — pass `--include=dev` on `client` if `NODE_ENV=production` is exported during build so Vite/Tailwind devDependencies install; start `npm run start`, health `/api/health`) + **MongoDB Atlas M0 (Free, 512 MB)** + **Redis Cloud Free** (`30 MB / 30 conn / 100 ops/sec`) + **UptimeRobot** (`5-minute` HTTP ping).
- **Free-tier operational caveats:**
  - **Render Free idle sleep:** Spins down after ~15 min idle; mitigated by 5-minute UptimeRobot monitoring, though restarts and cold starts remain possible.
  - **No future latency/uptime guarantee:** Shared free-tier CPU/network/DB latency varies over time.
  - **Plaintext Redis:** Default Redis Cloud Free endpoint (port `13702`) does not offer TLS; upgrade to internal/loopback or TLS `rediss://` for strict security.
- **Upgrade options (only if approved):** Render Starter (~\$7/mo), Railway Hobby (~\$5/mo), or Oracle Cloud Always Free VM (\$0/mo with manual Linux/Caddy/loopback Redis setup).
- **What breaks first at 100,000 fans (Walkthrough Answer):**
  1. Single-node WS sockets/CPU fan-out → L4/L7 LB + horizontal WS nodes + Redis pub/sub (**G1**).
  2. Reconnect thundering herd on MongoDB → Redis/in-memory hot-window ring buffer (last 500 balls) + jittered backoff.
  3. In-memory rate limits → Redis sliding-window counters.
  4. LLM quota/latency → Shared commentary + cached frequent Q&A (never 1 call per viewer).
  5. Single global chat room → Sharded rooms + stricter slow-mode.

---

## 13. Risk Assessment

| Risk | Likelihood | Impact | Current Status & Mitigation |
| --- | --- | --- | --- |
| Atlas M0 512 MB pressure through Jan 31, 2027 | Medium | High | Compact ball schema + single unique index (**no TTL**), **`~298–308 MB` projected** at Render `1300ms` cadence (`~58–60%` of `512 MB`) + `db.stats()` 70% alert. |
| Free-tier AI commentary intermittent outages | **High** | Medium | Adaptive micro-batching (`6 live / 10 idle`, `18s / 30s`) + Gemini → Groq failover + conservative `QuotaGuard` + subtle `Match commentary:` deterministic fallback label until AI resumes. |
| Render Free idle sleep / cold starts | Medium | High | UptimeRobot 5-minute ping enabled; no SLA on free tier (paid always-on tier optional if approved). |
| Plaintext `redis://` transport (Redis Cloud Free) | Medium | Medium | No JWTs/passwords ever published on Pub/Sub; migrate to VPC/loopback Redis or TLS `rediss://` for strict production security. |
| Brave speech recognition compatibility | Medium | Low | Web Speech API manually verified on Google Chrome; Brave privacy defaults may block STT — typed Ask remains always available. |
| External Web Push delivery (`B1`) unverified | Low | Low | VAPID + SSRF allowlist + `{ matchId, seq }` idempotency passed automated/mocked tests; requires live external browser/OS push confirmation. |
| Replay race condition under concurrent balls | Low | High | Mitigated: register-before-query + `SYNCING` buffer + dedup-on-drain; verified live on Render (`50/50` clients, `0` gaps/dupes). |
| Crash mid-ball / mid-scoring | Low | High | Mitigated: Atlas ACID multi-doc transaction required in production + startup reconciliation sweep. |
| Intentional innings breaks vs. 3s cadence | Low | Low | Normal play measured `60/60 < 3000ms` (`max 2792ms`); `~18s` break between innings/cycles is intentional for summary readability. |

---

## 14. Completed Delivery Phases

1. **Phase 1 — Foundation & Auth (`M1`):** Completed & verified.
2. **Phase 2 — T20 Engine, Compact Persistence, Crash Recovery & Simulator (`M2`):** Completed & verified.
3. **Phase 3 — Native WS Hub, Race-Safe Replay & 50-Client Load Test (`M3`):** Completed & verified live.
4. **Phase 4 — Predictions, Atomic Locking & Idempotent Leaderboard (`M4`):** Completed & verified live.
5. **Phase 5 — AI Adapter, Micro-Batch Commentary (`M6`), Moderation (`M5`) & Grounded Ask (`M6`):** Completed & verified live (Gemini + Groq failover).
6. **Phase 6 — "Broadcast Night Pavilion" Mobile-First UI & Browser QA (`M7`):** Completed & verified live.
7. **Phases 7–16 — `G1` Redis Pub/Sub, `G2` Innings Summary, `B2` Offline PWA, `B3` Voice Ask, `B1` Wicket Push:** Completed (with `B1` external delivery noted as unverified).
8. **Phases 17–19 — Security Audit, GitHub Push (`5322b9f`), Render Deployment, UptimeRobot & Final WSS Verification:** Completed (`65/65` tests, `p50 20.21ms` / `max 222.77ms`, `60/60 < 3000ms`).

---

## 15. Resolved Decisions & Documented Assumptions

1. **Prediction `"next one"` rule:** Symmetric adjacent bucket (`|predIdx - actualIdx| === 1` → `3` pts).
2. **Prediction `over` numbering:** **1-indexed (`1–20`)**.
3. **Partial final over:** Scored immediately on innings end; unstarted future overs are marked `voided`.
4. **Leaderboard scope across restarts:** Cumulative per-match leaderboard (with optional `?cycle=` filter).
5. **No-ball / wide rule depth:** Simple extras (`+1`, illegal; no-ball adds bat runs) without free-hit state.
6. **`POST /api/matches/:id/ask` auth:** Public with rate limiting (accepts optional Bearer JWT).
7. **AI provider & budget:** **\$0/mo free tier** — Google AI Studio (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-3.5-flash-lite`) with Groq cross-provider fallback (`openai/gpt-oss-20b` / `openai/gpt-oss-120b`), `AI_COMMENTARY_MODE=every_ball`.
8. **Database:** MongoDB Atlas M0 (`512 MB`, replica-set ACID transactions enforced in production, no TTL on `balls`).
9. **Hosting:** **Render Free** + **Redis Cloud Free** + **UptimeRobot** 5-minute monitoring (`$0/mo`).
10. **Bonus delivery:** All `M1–M7` completed before `G1`, `G2`, and `B1–B3`; `B2` & `B3` (Chrome) manually verified, `B1` configured pending external delivery check.
