# Krikbuzz Live

> **Live Demo:** [https://krikbuzz-live-xaiu.onrender.com](https://krikbuzz-live-xaiu.onrender.com)
>
> **GitHub:** [https://github.com/Ashok-V-55/krikbuzz-live](https://github.com/Ashok-V-55/krikbuzz-live)
>
> **Production Hosting:** Render Free (`Web Service`) · MongoDB Atlas (`M0`) · Redis Cloud (`Free`) · UptimeRobot (`5-minute` monitoring)

A production-quality, real-time T20 cricket match centre with AI commentary, grounded match Q&A, AI-moderated fan chat, over-by-over predictions, Redis Pub/Sub horizontal scaling, offline PWA scorecard, Voice Ask, and Web Push wicket alerts.

> **Disclaimer:** The always-live `demo` match is a realistic T20 simulation driven by a deterministic server engine — not a real-world live cricket match.

---

## Architecture Overview

A **single-origin** Node.js service (`Express` + native `ws`) serves the built React/Vite SPA, REST API (`/api/*`), and native WebSocket hub (`/ws`) from one URL.

- **Hot path (never blocked by AI or Redis):** `Simulator → Pure T20 Engine → MongoDB ACID transaction (lastSeq++, ball insert, prediction lock/score) → Local WS fan-out`
- **Slow path (decoupled):**
  - Adaptive micro-batch AI commentary (`liveBatchSize=6` / `liveMaxWaitMs=18s`, `idleBatchSize=10` / `idleMaxWaitMs=30s`) with distributed recovery leases (`cl`/`ce`), compact payloads, real-time `ai_status` WS sync, and a subtle `Match commentary:` deterministic fallback label (plus one notice banner above the feed) during provider outages — genuine `AI` badges are reserved strictly for AI-generated lines
  - Async G2 innings summaries (3 grounded highlights, first-innings premature-victory guard)
  - Async Web Push wicket notifications (`web-push` + VAPID, distributed `{ matchId, seq }` idempotency)
  - Optional Redis Pub/Sub bridge (`ball_bundle` halving command volume + `origin` echo suppression)

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, database schemas, replay sequence diagram, and capacity projections. See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) for phase-by-phase build history and verification logs.

---

## Tech Stack

- **Frontend:** React 18, Vite 6, Tailwind CSS 3 (`"Broadcast Night Pavilion"` mobile-first UI)
- **Backend:** Node.js (≥20, ES Modules), Express 4, native WebSockets (`ws`)
- **Database:** MongoDB Atlas / Replica Set via Mongoose 9 (ACID transactions required in production)
- **Auth & Security:** HS256 JWT, `bcrypt`, `helmet` (CSP), strict schema validation, NoSQL-injection guard, SSRF allowlist for Web Push
- **Scaling & Messaging:** `ioredis` (optional G1 Pub/Sub), `web-push` (optional B1 VAPID)
- **AI Layer:** Provider-independent native `fetch` adapters (`gemini`, `groq`, `openrouter`, `openai_compat`, `disabled`) with `QuotaGuard`

---

## Quick Start (Local Development)

### 1. Prerequisites
- Node.js ≥ 20 (tested on Node v24.15.0)
- MongoDB Atlas M0 URI (replica-set transaction support required for live/prod)
- Optional: Google AI Studio / Groq API key, Redis URL, VAPID keys

### 2. Install Dependencies
```bash
npm --prefix server install
npm --prefix client install
```

### 3. Configure Environment
Copy `.env.example` to `.env` (gitignored) and fill in your secrets:
```bash
cp .env.example .env
```
Generate a strong `JWT_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```
Optional — generate VAPID keys for wicket push notifications (run inside `server/` where `web-push` is installed):
```bash
cd server
node -e "import('web-push').then(m => console.log(m.generateVAPIDKeys()))"
cd ..
```

### 4. Seed Admin Account (Optional, Required for `/simulate`)
```bash
npm run seed:admin
```

### 5. Build & Run (Single-Origin Production Mode)
```bash
npm run build
npm run start
```
Open `http://localhost:4000`.

### 6. Development Mode (Hot Reload)
```bash
# Terminal 1
npm run dev
# Terminal 2
npm run dev:client
```

---

## Production Build & Start Commands

| Action | Command |
| --- | --- |
| Build frontend | `npm run build` |
| Start single-origin server | `npm run start` |
| Render build command | `npm --prefix server ci --omit=dev && npm --prefix client ci && npm run build` *(if `NODE_ENV=production` is exported during build, use `npm --prefix client ci --include=dev` so Vite/Tailwind devDependencies install)* |
| Render health check path | `/api/health` |
| Run full automated test suite | `npm test` |
| Seed initial admin user | `npm run seed:admin` |
| 50-client WS latency benchmark | `node server/src/scripts/loadTestWs.js --url wss://<host>/ws --match demo --clients 50 --balls 5` |
| Real 2-instance Redis test | `node server/src/scripts/verifyRedisCluster.js` |

**Graceful shutdown:** Server handles `SIGINT` and `SIGTERM`, stopping the commentary worker and simulator lease, closing Redis Pub/Sub and WebSocket hub connections, draining HTTP, and disconnecting MongoDB cleanly.

---

## Environment Variables

All variables are documented in [`.env.example`](.env.example). **Never commit `.env` or real secrets.**

| Variable | Required | Notes |
| --- | --- | --- |
| `NODE_ENV` | Yes | `development` or `production` (strict checks enabled in prod) |
| `PORT` | Yes | Default `4000` |
| `TRUST_PROXY` | Prod | Defaults to `1` in production for accurate rate-limit IPs behind reverse proxies |
| `CLIENT_ORIGIN` | Dev only | Leave blank for single-origin prod |
| `MONGODB_URI` | Yes | MongoDB Atlas / replica set URI (ACID transactions required in prod) |
| `DNS_SERVERS` | Local Windows only | Optional workaround for local DNS SRV stubs; **leave unset in cloud hosting** |
| `JWT_SECRET` | Yes | ≥32 random characters; placeholder rejected in prod |
| `JWT_EXPIRES_IN` | Optional | Default `7d` |
| `BCRYPT_ROUNDS` | Optional | Default `10` (4..15) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | For `seed:admin` | Never exposed via signup |
| `DEMO_MATCH_INTERVAL_MS` | Optional | `200..3000` (default `2900`; production Render Free is set to `1300` to keep actual end-to-end delivery intervals under `3000ms` over remote Atlas round-trips) |
| `AI_PROVIDER` | Optional | `gemini` \| `groq` \| `openrouter` \| `openai_compat` \| `disabled` |
| `AI_API_KEY`, `AI_MODEL_FAST`, `AI_MODEL_QA`, `AI_FALLBACK_MODELS` | If AI enabled | Required non-empty in production when `AI_PROVIDER != disabled` |
| `AI_FALLBACK_PROVIDER`, `AI_FALLBACK_API_KEY`, `AI_FALLBACK_MODEL_FAST`, `AI_FALLBACK_MODEL_QA` | Optional | Cross-provider failover (e.g., Gemini → Groq) |
| `AI_COMMENTARY_MODE` | Optional | Default `every_ball` (adaptive micro-batching) |
| `REDIS_URL` | Optional (G1) | Enables multi-instance Pub/Sub (prefer private loopback or TLS `rediss://`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional (B1) | Enables Web Push wicket notifications |

---

## API & WebSocket Contract

| Method & Path | Auth | Summary |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok" }` (`503` if DB disconnected) |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (server forces `role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/auth/me` | Bearer | Returns authenticated user profile |
| `GET /api/matches` | Public | Lists matches including `demo` |
| `GET /api/matches/:id` | Public | Match summary, full scorecard, and current-cycle G2 innings summaries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Streams **every** ball after `seq` ascending (no truncation when `limit` omitted; optional `?limit=` pagination) |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`; locked on ball 1, 1/user/over, 10/3/0 scoring) |
| `GET /api/matches/:id/predictions/me` | Bearer | Authenticated user's predictions |
| `GET /api/matches/:id/leaderboard` | Public | Live cumulative leaderboard (optional `?cycle=`) |
| `GET /api/matches/:id/chat` | Public | Recent approved fan chat messages |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — `5 msgs / 10s` rate limit (`429`), fail-closed AI moderation (`422` abusive, `503` unavailable) |
| `POST /api/matches/:id/ask` | Optional auth | `{ question }` → grounded `{ answer, grounded, refused, source }` |
| `POST /api/matches/:id/simulate` | Admin Bearer | `{ action?: "ball" \| "pause" \| "resume" \| "restart" }` (`401`/`403` enforced) |
| `GET /api/ai/status` | Public | Provider status, merged `QuotaGuard` counters, commentary stats |
| `GET /api/cluster/status` | Public | Instance ID, `isSimLeader`, Redis Pub/Sub connection & stats |
| `GET /api/push/public-key` | Public | `{ enabled, publicKey }` (never exposes private key) |
| `POST /api/matches/:id/push/subscribe` | Optional auth | Rate-limited, SSRF-allowlisted Web Push subscription |
| `POST /api/matches/:id/push/unsubscribe` | Optional auth | Rate-limited subscription removal with ownership guard |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Race-safe ordered replay before live `"type": "ball"` frames (`seq` strictly increasing) |

---

## Production Verification Results

Verified live against **`https://krikbuzz-live-xaiu.onrender.com`** (commit `5322b9f`, Render Free + MongoDB Atlas + Redis Cloud + UptimeRobot 5-minute monitoring):

| Check | Result |
| --- | --- |
| **Automated test suite** (`npm test`) | **`65/65` passed** (`0` failed, `0` skipped, 12 suites, isolated `MongoMemoryReplSet` — never touches live Atlas) |
| **Frontend production build & audit** | Built cleanly (`vite build`); `npm audit --omit=dev` reported `0` vulnerabilities in both `server/` and `client/` |
| **50-client public WSS benchmark** | **50/50** synced on `wss://krikbuzz-live-xaiu.onrender.com/ws`; live fan-out latency **`p50: 20.21ms`**, **`max: 222.77ms`** (well under `1,000ms`) |
| **Simulator interval (`DEMO_MATCH_INTERVAL_MS=1300`)** | Confirmed via `/api/ai/status`; 60 consecutive normal intervals measured **`avg: 2544.3ms`**, **`max: 2792ms`**, **`60/60` below `3000ms`** |
| **Sequence & scoreboard integrity** | **Zero** sequence gaps, **zero** duplicate deliveries, and **zero** scoreboard mismatches during the final benchmark |
| **API contracts & security** | `/api/health` `200`, signup forces `role: "fan"`, duplicate `409`, bad login `401`, `/simulate` `401`/`403`, prediction `201` + dup `409`, chat safe `201` + abusive `422`, grounded Ask `200` + out-of-scope refusal, HSTS/CSP headers |
| **Redis Cloud multi-instance (G1)** | Verified live across 2 real server processes (`verifyRedisCluster.js`) and connected in production (`errors: 0`, `isSimLeader: true`) |
| **AI innings summaries (G2)** | Verified live with 3 grounded highlights and first-innings premature-victory guard |
| **Voice Ask the Match (B3)** | Voice recognition and text-to-speech **manually verified on Google Chrome** *(see Brave caveat under Known Limitations)* |
| **Offline PWA scorecard (B2)** | PWA installation and offline reload/caching **manually confirmed by the user** *(and automated Playwright offline/SW `v1 → v2` checks passed)* |
| **Wicket Push Notifications (B1)** | Configured with VAPID keys, SSRF host allowlist, and distributed `{ matchId, seq }` idempotency; **actual external notification delivery remains manually unverified** |
| **Uptime monitoring** | **UptimeRobot** monitoring enabled at **5-minute intervals** |
| **Projected Atlas storage (through Jan 31, 2027)** | **`~298–308 MB`** total on Atlas M0 (`512 MB` free tier), based on measured `238.6 B/ball` compressed |

---

## Walkthrough Quick Answers

1. **How does a reconnecting fan get every missed ball without losing live ones?**
   The WS hub registers the socket in `SYNCING` state with an in-memory buffer **before** querying MongoDB (`s > since`). Any ball generated mid-replay is appended to the buffer; after replay finishes, the buffer is drained and deduplicated (`seq <= lastSentSeq` dropped) synchronously before promoting the client to `LIVE`.
2. **How do you stop the AI from inventing cricket stats?**
   All stats are computed deterministically by `statsService.js` and `buildInningsSnapshot()` from MongoDB. Prompts isolate user text, forbid unprovided facts, validate numeric claims via `hasUnsupportedNumbers()`, refuse out-of-scope questions, and block premature innings-1 victory claims (`PREMATURE_RESULT_RE`).
3. **What breaks first at 100,000 fans?**
   Single-node WS memory/CPU fan-out (solved via L4/L7 LB + horizontal WS nodes + G1 Redis Pub/Sub), reconnect thundering herd on MongoDB (add Redis ring buffer for recent 500 balls + jittered backoff), in-memory rate limits (move to Redis sorted sets), LLM calls (shared commentary + cached frequent Q&A), and global chat room volume (sharded rooms / slow-mode).

---

## Known Limitations

- **Render Free idle sleep:** Render's Free Web Service spins down after ~15 minutes of inactivity. **UptimeRobot** is enabled at 5-minute intervals to keep the service awake, though platform restarts or cold starts can still occur.
- **Intermittent AI commentary:** Healthy free-tier Gemma 4 (`14,400 RPD` / `16K TPM` each) supports `every_ball` micro-batched commentary at \$0/mo (`2,980` idle batches/day; `4,966` live batches/day at `liveBatchSize=6`, `liveMaxWaitMs=18s`). During upstream Google `503` spikes or free-tier daily quota caps on fallbacks (`gemini-3.5-flash-lite` + Groq `gpt-oss-20b`), AI commentary becomes intermittent. When unavailable, the UI shows one subtle notice above the feed and clearly labeled deterministic **`Match commentary:`** entries (never disguised as AI), resuming genuine `AI` badges automatically when a provider recovers.
- **Brave speech recognition compatibility:** Voice Ask (`B3`) uses the browser-native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`), which works and was manually verified in **Google Chrome**, but may fail or be disabled in **Brave** due to Brave's privacy defaults blocking Google speech services. Standard typed Ask always remains available.
- **Plaintext Redis transport:** The Redis Cloud Free endpoint (port `13702`) does not offer TLS on the default free tier, so traffic uses plaintext `redis://` (no user passwords or JWTs are ever published on Pub/Sub). Use private loopback (`127.0.0.1`), VPC internal Redis, or a TLS-enabled `rediss://` plan in strict production environments.
- **Intentional innings breaks:** Between innings 1 and 2 (and between match cycles), the simulator intentionally pauses (`~18s` innings break) so fans can read the innings summary before play resumes.
- **No guaranteed future latency or uptime:** Shared free-tier hosting (Render Free, Atlas M0, Redis Cloud Free, free AI APIs) offers no SLA; future ball delivery intervals, WebSocket latency, and uptime are not guaranteed even though the final live benchmark achieved `60/60` normal intervals below `3000ms` and `max 222.77ms` WSS fan-out.
- **External push delivery unverified:** Wicket Push (`B1`) is configured and passed API/SSRF/mocked browser tests, but actual external OS notification delivery via FCM/push service remains manually unverified.
- **Conservative quota accounting:** `QuotaGuard` intentionally does **not** refund `dayCount` on upstream `503`/`5xx`/timeouts so timed-out or provider-counted requests never underestimate usage.
- **In-memory HTTP rate limiter:** Exact on single-instance deployments; migrate to Redis sorted sets if scaling to 2+ HTTP replicas behind a load balancer.
- **Atlas M0 storage trajectory:** Measured `238.6 B/ball` compressed. At the Render production setting (`DEMO_MATCH_INTERVAL_MS=1300`), projected storage through January 31, 2027 is **`~298–308 MB` total** (~`58–60%` of the `512 MB` M0 limit). Monitor via `db.stats()` 70% alert.
