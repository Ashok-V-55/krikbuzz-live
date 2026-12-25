# Krikbuzz Live — Development Progress

> **Last updated:** 2026-12-25
>
> **Live URL:** [https://krikbuzz-live-xaiu.onrender.com](https://krikbuzz-live-xaiu.onrender.com) (`Render Free` · `MongoDB Atlas M0` · `Redis Cloud Free` · `UptimeRobot` 5-min monitoring)
>
> **Session status:** **Deployed & verified (`65/65` automated tests, public WSS `p50 20.21ms` / `max 222.77ms`, `60/60` normal ball intervals `<3000ms`)!**
>
> **Git status:** Branch `main` synced with `origin/main` (`https://github.com/Ashok-V-55/krikbuzz-live.git`); final documentation update committed on top of application commit `5322b9f`.
>
> **Submission deadline:** **December 27, 2026**; operational uptime target through **January 31, 2027**.

---

## 1. Completed Features

- **Project Rules & Architecture (`Planning`):**
  - Finalized [PROJECT_RULES.md](PROJECT_RULES.md) with cleaned-up workflow rules, full requirement tracker (`M1`–`M7`, `G1`–`G2`, `B1`–`B3`), ADR log with superseded decisions clearly marked, and honest AI usage log.
  - Finalized [ARCHITECTURE.md](ARCHITECTURE.md) including:
    - Single-origin Node.js (`Express` + `ws`) + Vite SPA architecture
    - Compact `balls` schema with **NO TTL** (**`~298–308 MB`** projected compressed on Atlas M0 through Jan 31, 2027 at Render `1300ms` setting) + `db.stats()` 70% alert
    - Compliant `AI_COMMENTARY_MODE=every_ball` with adaptive micro-batching (`6 live / 10 idle`, `18s / 30s` max wait)
    - Crash/restart transactional consistency (`withTransaction` + startup reconciliation sweep)
    - Race-condition-safe WebSocket replay (`SYNCING` buffer + dedup-on-drain)
    - Official API/WS contracts, UI design system ("Broadcast Night Pavilion"), testing matrix, deployment notes, and 100k-fan bottleneck analysis.
- **Production Deployment, Monitoring & Final Verification (`Completed` — `https://krikbuzz-live-xaiu.onrender.com`):**
  - Pushed final UI polish commit `5322b9f` (`polish(ui): improve commentary status presentation`) to `origin/main` — subtle `Match commentary:` label, removed repetitive `(AI cooling down)`, single subtle notice banner above the ball feed when AI is unavailable, genuine `AI` badge retained strictly for AI-generated commentary.
  - Deployed on **Render Free** (`NODE_ENV=production`, `TRUST_PROXY=1`, `DEMO_MATCH_INTERVAL_MS=1300`), **MongoDB Atlas M0**, and **Redis Cloud Free**; **UptimeRobot** monitoring enabled at **5-minute intervals**.
  - Verified live public HTTPS/WSS health (`200 { "status": "ok" }`), Redis (`connected: true`, `isSimLeader: true`, `errors: 0`), security headers (`HSTS`, explicit `CSP`, `nosniff`, `SAMEORIGIN`), auth/RBAC, predictions (`201` + dup `409`), chat (`201` safe + `422` abusive), grounded Ask (`200` + refusal), replay `?since=3630` (zero gaps/dupes), and Playwright desktop/mobile offline checks (`0` overflow, `0` failed requests).
  - **50-client public WSS benchmark:** 50/50 synced; live fan-out spreads **`p50: 20.21ms`**, **`max: 222.77ms`** (well under `1,000ms`).
  - **Final 60-interval WSS cadence benchmark (`DEMO_MATCH_INTERVAL_MS=1300` confirmed via `/api/ai/status`):** `61` balls (`seq 4314→4374`), **`avg: 2544.3ms`**, **`max: 2792ms`**, **`60/60` normal intervals below `3000ms`**, **zero** sequence gaps, **zero** duplicates, **zero** scoreboard mismatches. (Prior run captured an intentional **`~18s`** innings break transition.)
  - **Atlas M0 storage projection through Jan 31, 2027:** **`~298–308 MB`** total (~`58–60%` of `512 MB` free tier, ~`204–214 MB` headroom), based on measured `238.6 B/ball` compressed.
  - **Manual user verification updates:**
    - **Voice Ask (`B3`):** Voice recognition and text-to-speech **manually verified on Google Chrome** *(Brave speech recognition compatibility limitation documented)*.
    - **Offline PWA (`B2`):** PWA installation and offline functionality **manually confirmed by the user**.
    - **Wicket Push (`B1`):** Configured with VAPID keys, SSRF host allowlist, and `{ matchId, seq }` idempotency; **actual external notification delivery remains manually unverified**.
  - **Honest production limitations documented:** Render Free idle sleep (mitigated, not eliminated, by 5-min UptimeRobot ping), intermittent AI commentary (free-tier `503` spikes/caps), Brave speech recognition compatibility, plaintext `redis://` transport on Redis Cloud Free, intentional `~18s` innings breaks, and no guaranteed future latency or uptime.
- **Post-2028a38 Manual QA & Pre-Push Fixes (`Completed`):**
  - **`AuthModal` live-tick reset bug fixed** (`client/src/components/AuthModal.jsx`, `client/src/App.jsx`): split `useEffect` so mode/error reset only on `[open]` and `Escape` uses a ref; memoized `openAuth`/`closeAuth` with `useCallback`. Verified live against `http://localhost:4000` across multiple `2.9s` ticks (`signupStayedOpenAcrossLiveTicks: true`, `loginStayedOpenAcrossLiveTicks: true`, `Escape` close & reopen reset).
  - **Manual placeholder update verified:** `placeholder="Enter your name"` in `AuthModal.jsx` (confirmed live in headless Chrome).
  - **Offline session preservation** (`client/src/hooks/useAuth.jsx`): clears stored JWT **only** on HTTP `401` (not offline/network/`503` errors).
  - **Mobile `390px` header polish** (`client/src/components/Header.jsx`): added `whitespace-nowrap` to `Log out` / `Sign in` so buttons stay single-line on narrow phones.
  - **Commentary recovery, honest fallback & quota accuracy** (`server/src/ai/commentary.js`, `server/src/ai/quotaGuard.js`, `server/src/server.js`, `client/src/lib/format.js`, `client/src/components/BallFeed.jsx`, `client/src/hooks/useMatchSocket.js`):
    - Wrapped background `Ball.updateOne` calls in `try/catch` and attached `.catch()` on timer flushes so transient MongoDB drops never crash the server.
    - Adjusted `liveBatchSize=6` with **`liveMaxWaitMs=18_000`** (and `idleMaxWaitMs=30_000`), fixing the earlier `6,000ms` window mismatch that flushed prematurely at 3 balls (`9,931 req/day` instead of `4,966 req/day`). Updated `getQuotaProjection()` to account for `maxWaitMs`.
    - Compacted per-ball commentary prompt keys (~40% fewer input tokens).
    - Kept `QuotaGuard` `dayCount` **conservative** (removed `503` refund that risked underestimating provider-counted requests or going negative in DB); shortened upstream `503` cooldown from `90s` → `35s`; kept `AI_RATE_LIMITED` pacing waits from tripping the circuit breaker; added retry timer when `ready.length === 0`.
    - Emitted real-time `{ type: "ai_status" }` WS event on circuit open/close + 15s sync while online.
    - Added clearly labeled non-AI deterministic commentary in `BallFeed.jsx` during cooldowns/outages (subsequently polished in `5322b9f` to a subtle `Match commentary:` label + one banner above the feed; auto-swaps back to real **`AI`** badge on recovery).
  - **New regression suite** (`server/tests/prePushRegression.test.js`): 4 tests covering effective batch-size math (`18s → 6`, `6s → 3`), conservative no-refund `503` accounting, `AI_RATE_LIMITED` non-tripping, and deterministic fallback accuracy.
- **Phase 16 — B1 Wicket Push Notifications (`Configured` — Mocked QA Passed; External Delivery Unverified):**
  - Installed `web-push` in `server/` (`0 vulnerabilities`), generated VAPID keypair directly into gitignored `.env` (private key never printed), documented placeholders in `.env.example`, and added `config.vapid` in `server/src/config/env.js`.
  - Added `server/src/models/PushSubscription.js` (unique `endpoint` + SHA-256 `endpointHash`) and `server/src/models/PushDeliveryLog.js` (unique `{ matchId, seq }` distributed idempotency + 30-day TTL).
  - Added `server/src/services/pushService.js` (Node 24 named imports from `web-push`; strict HTTPS + official browser push-service hostname SSRF allowlist; rejects `http://`, `localhost`, `127.0.0.1`, `169.254.169.254`, arbitrary domains, embedded credentials, non-443 ports; `404`/`410` auto-pruning; 5-failure prune; bounded concurrency; non-blocking fire-and-forget dispatch).
  - Wired `GET /api/push/public-key` (`enabled`, `publicKey` only) in `app.js`, rate-limited (`10/60s`) `POST /api/matches/:id/push/subscribe` & `/unsubscribe` in `routes/matches.js`, and non-blocking `void pushService.notifyWicket(ball, rawMatch)` in `server.js`.
  - Upgraded `client/public/sw.js` (`CACHE_VERSION = "v2"`) with `push` & `notificationclick` handlers while preserving all existing offline caching & safe `SKIP_WAITING` updates.
  - Added `client/src/hooks/usePushNotifications.js` (explicit-click permission request only) and accessible Header **Alerts** Bell toggle.
  - **Playwright QA (`MOCKED` PushManager/Notification + real server API/Atlas; NOT external FCM delivery):** `publicKeyApi` (`enabled: true`, `publicKeyLen: 87`, `privateKeyExposed: false`), `permCallsBeforeClick: 0` → `1`, denied banner verified, `unsupportedBrowser.btnDisabled: true`, `grantedFlow` real subscribe/unsubscribe (`btnPressed: "true"`, `statusShown: true`, `swCacheKeys: ["krikbuzz-shell-v2", "krikbuzz-public-api-v2"]`, `unsubscribed: true`, `offlineDisabled: true`), `serviceWorkerHandlers` all `true`. Screenshot: `qa_push_alerts_desktop_1440.png`.
  - **Honest status:** Real external FCM push delivery to a live browser tab/closed-tab OS notification is **not yet verified** — keep `B1` marked `In Progress` until confirmed interactively.
- **Phase 15 — B3 Voice Ask the Match & G2 First-Innings Grounding Fix (`Completed` — Manually Verified on Chrome):**
  - **G2 semantic grounding fix:** Updated `server/src/ai/summary.js` (`SUMMARY_SYSTEM_PROMPT` explicitly clarifies innings 1 is NOT match completion; `buildInningsSnapshot` adds `isMatchFinished`, `targetSet`, `matchResult`; `validateSummaryResponse` adds `PREMATURE_RESULT_RE` rejecting premature victory/win/defeat wording on innings 1 while allowing innings-2 results). Added regression coverage in `server/tests/phase12.test.js`.
  - **Voice Ask the Match:** Added `client/src/hooks/useVoiceAsk.js` (single-utterance `SpeechRecognition`/`webkitSpeechRecognition`, `continuous = false`, `interimResults = true`, optional `speechSynthesis` playback, explicit stop/replay, zero background recording/audio storage, clean unmount/offline cancellation) and integrated accessible microphone button, **Read aloud** toggle, **Stop audio** & **Replay** buttons, live `Listening…` / `Processing…` / `Speaking…` states, and permission/silence/network/unsupported/offline handling into `client/src/components/AskMatch.jsx`.
  - **Playwright QA (`MOCKED` Speech APIs — NOT real hardware mic test):**
    - Supported mocked browser: `micInitialEnabled: true`, `listeningState` (`bodyHasListening: true`, `interimVisible: true`, `ariaPressed: "true"`), `continuousFlags: [false]` (`neverContinuous: true`), final transcript populated editable `#ask-input` (`"Who is the top scorer?"`), grounded live `/ask` answer returned, `ttsSpeaking` (`spokenCount: 1`, `speakingBanner: true`), `ttsStopped: true`, error handling verified (`not-allowed`, `no-speech`, `network`), `mobileAskOverflow: false`, `offlineVoice` (`micDisabled`, `inputDisabled`, `askBtnDisabled` all `true`).
    - Unsupported browser: `micDisabled: true`, `fallbackHintVisible: true`, `textInputEnabled: true`, `textFallbackWorked: true`.
    - Screenshots: `qa_voice_ask_desktop_1440.png`, `qa_voice_ask_mobile_390.png`.
    - **Manual verification update (2026-12-25):** Voice recognition (STT) and text-to-speech (TTS) subsequently **manually verified on Google Chrome**; Brave privacy defaults may block Web Speech recognition.
- **Phase 14 — B2 Offline PWA Scorecard & Distributed Commentary Recovery Fix (`Completed` — Playwright & User Confirmed):**
  - **Distributed commentary recovery fix:** Added transient `cl`/`ce` lease fields to `server/src/models/Ball.js` (`$unset` on `ready`/`unavailable` so completed docs stay compact). Updated `server/src/ai/commentary.js` (`recoverPending` atomically claims via `findOneAndUpdate`) and `server/src/server.js` (`ownerId: redisBridge.instanceId`). Added test in `server/tests/redisBridge.test.js` proving 2 concurrent workers claim disjoint sets (0 duplicates) and reclaim expired leases.
  - **PWA manifest, icons & service worker:** Added `client/public/manifest.webmanifest`, `client/public/icons/icon.svg`, generated `icon-192.png` (4,684 B), `icon-512.png` (15,499 B), `icon-maskable-512.png` (12,444 B), `client/public/sw.js` (`CACHE_VERSION = "v1"`, strict public-only GET allowlist — never caches JWTs, `Authorization` headers, `/auth/*`, `/predictions*`, `/chat*`, `/ask*`, `/simulate*`, or `/ws`; safe `SKIP_WAITING` update flow), and `Cache-Control: no-cache` headers in `server/src/app.js`.
  - **Frontend offline support:** Added `client/src/hooks/usePwa.js`, public-only `savePublicScorecard`/`loadPublicScorecard` in `client/src/lib/storage.js`, optional `withMeta` offline header detection in `client/src/lib/api.js`, flaky-Wi-Fi offline detection (2 consecutive WS failures) + auto-reconnect replay in `client/src/hooks/useMatchSocket.js`, `"Offline · Cached"` / `"Offline Snapshot"` badges, update banner, Install button, last-synced timestamp banner, and disabled states for `PredictionsPanel`, `FanChat`, `AskMatch`, and admin `Scoreboard` controls.
  - **Verified Playwright Results (isolated headless Chrome on `http://localhost:4000`):**
    - `manifest.webmanifest` (`200`, `application/manifest+json`, `display: standalone`), all 3 PNG icons (`200`, `image/png`), `sw.js` (`Cache-Control: no-cache, no-store, must-revalidate`, `Service-Worker-Allowed: /`).
    - Security audit: `krikbuzz-public-api-v1` holds **only** `/api/matches/demo`; `noAuthCached`, `noPredictionsCached`, `noChatCached`, `noAskCached`, `localStorageClean` all `true`.
    - Full offline reload (1440px & 390px): `headerShowsOfflineCached: true`, `scoreboardShowsOfflineSnapshot: true`, `neverShowsLiveSim: true`, `showsLastSyncedBanner: true`, `battingAndBowlingRows: 15`, `askDisabled: true`, `chatDisabled: true`, `mobileOverflow: false`.
    - Screenshots: `qa_pwa_offline_desktop_1440.png`, `qa_pwa_offline_mobile_390.png`.
    - Reconnect & replay: `seqBefore: 1434` (`Offline · Cached`) → `seqAfter: 1438` (`Live`, `AI ACTIVE`, `askEnabled: true`, `offlineBannerGone: true`, `replayedMissedBalls: true`).
    - Safe SW update (`v1 → v2` on isolated test server): `hasWaitingWorker: true`, `updateBannerVisible: true`, clicked **"Refresh to update"** → cleanly reloaded and deleted `v1` caches (`["krikbuzz-shell-v2", "krikbuzz-public-api-v2"]`).
- **Phase 13 — G1 Redis Pub/Sub Multi-Instance Scalability (`Completed` — LIVE 2-INSTANCE VERIFIED):**
  - Installed `ioredis` in `server/` (`0 vulnerabilities`).
  - Added `server/src/ws/redisBridge.js`: disabled cleanly when `REDIS_URL` is blank; separate `pub`/`sub` clients; `psubscribe krikbuzz:match:*`; `origin` echo suppression + bounded `seenIds` (`2,000`) dedup; `ball_bundle` combining `ball` + `match_sync` into 1 `PUBLISH`; exponential reconnect backoff; TLS (`rediss://`); non-crashing publish error handling.
  - Updated `server/src/config/env.js` (`redisUrl`), `server/src/app.js` (`GET /api/cluster/status`), `server/src/sim/scheduler.js` (`isLeader(matchId)`), `server/src/ai/quotaGuard.js` (`tryAcquireDistributedSlot()` atomic MongoDB RPD + cooldown reservation), `server/src/ai/providers/{gemini,openaiCompat}.js` (switched to `await tryAcquireDistributedSlot(...)`), and `server/src/server.js` (wired `redisBridge` for `ball_bundle`, `commentary`, `chat`, `leaderboard`, `match_state`, `innings_summary`; graceful `redisBridge.close()`).
  - Added `server/tests/redisBridge.test.js` (4 tests using mock Pub/Sub broker + real `MongoMemoryReplSet`) and `server/src/scripts/verifyRedisCluster.js` (real 2-process verifier on ports `4011` and `4012`).
  - **Live 2-Instance Verification Results (real MongoDB Atlas + Redis Cloud Free `30 MB / 30 conn / 100 ops/sec`):**
    - `verifyRedisCluster.js`: **`REAL_TWO_INSTANCE_VERIFIED: true`**, `ACTIVE_SIM_LEADERS: 1`, `INSTANCE_A_SEQS === INSTANCE_B_SEQS` (`1241..1267`), live cross-instance deltas **`30.29 ms`, `31.21 ms`, `33.38 ms`**, zero errors, zero deduped.
    - Extended probe: `AI_STATUS_MATCH` (exact same 4 hydrated models across both instances), `RECONNECT_REPLAY` on follower (`since=1267` → `1268..1273`, `synced: true`, `hasDupes: false`, `strictlyAscending: true`, `noGaps: true`).
    - Real Redis Cloud metrics: **`usedMemoryHuman: "2.11M"`** (peak `2.17M` / `30M`), `connectedClients: 5` (4 app + 1 monitor), **`avgCmdsPerSecDuringTest: 2.41`** (`2.4%` of `100 ops/sec`), `evictedKeys: 0`, `PUBSUB NUMPAT: 1`.
    - Live simulator failover: killed leader `4011` → surviving `4012` acquired lease in **`11,119 ms`** and emitted `1275..1277` with zero dupes (`1274` persisted in Atlas and reconciled cleanly via REST `/balls?since=1273`, illustrating hard-kill mid-publish recovery).
    - Unreachable-Redis degraded mode (`redis://127.0.0.1:1`): server stayed healthy (`200`), reported `redisConnected: false`, `redisErrors: 2`, and reconciled `[1273..1277]` from Atlas.
    - Disconnect/reconnect bridge cycle: `BEFORE_DROP_RECEIVED: [1]` → closed & reconnected → `AFTER_RECONNECT_RECEIVED: [1, 2]`.
    - **Security finding documented:** Redis Cloud Free port `13702` uses plaintext `redis://` (TLS unavailable on default free endpoint); alternatives documented in `ARCHITECTURE.md §5.3`.
    - **Minor optimization noted:** both instances called `recoverPending("demo", 60)` on simultaneous cold boot (idempotent in DB, protected by `QuotaGuard`, could be restricted to leader later).
    - All temporary scripts (`set-redis-url.ps1`, `verify-cluster-extended.mjs`) removed.
- **Phase 12 — Cross-Provider Failover, Persistent `QuotaGuard`, G2 Summary & Atlas Storage Measurement:**
  - `server/src/models/AiQuotaState.js` + `server/src/ai/quotaGuard.js`: daily UTC RPD counters and active `429`/`503` cooldowns now persist in MongoDB and hydrate on startup (`hydrateQuota()`).
  - `server/src/ai/providers/openaiCompat.js` + `server/src/ai/adapter.js`: cross-provider Groq/OpenRouter fallback integrated with shared `QuotaGuard`, `Retry-After` handling, and merged `/api/ai/status` quota snapshots.
  - **G2 AI Innings Summary:** `server/src/models/InningsSummary.js`, `server/src/ai/summary.js`, `client/src/components/InningsSummaryCard.jsx`; exactly 3 grounded highlights with numeric hallucination guard, async non-blocking trigger on `events.inningsEnded`, persisted & returned on `GET /api/matches/:id`.
  - **CRITICAL BUG CAUGHT & FIXED (Admin `401` root cause):** `config/env.js` previously called `dotenv.config()` even when `NODE_ENV=test`, and `auth.test.js` fell back to `process.env.MONGODB_URI` — so running the test suite wiped `krikbuzz_live.users` on real Atlas! Permanently fixed in both `config/env.js` (skip `.env` when `NODE_ENV=test`) and `auth.test.js` (never fall back to `MONGODB_URI`), re-seeded admin (`seedAdmin.js` also fixed Mongoose `returnDocument: "after"` warning), and verified `POST /api/auth/login` returns **`200 role=admin`** even **after** running all 52 tests.
  - **Real Atlas storage measurement (`435` balls):** `245 B`/ball data + `311 B`/ball index = `556 B`/ball pre-compaction (`sample_mflix` already dropped → **`511.445 MB` free**). Uncompressed worst-case 38-day projection at `2900ms`: **`599.8 MB`** (>512 MB); steady-state with WiredTiger compression typically ~`250–335 MB` (monitor via `db.stats()` 70% alert!).
  - **`52/52` server tests passed** (`7.41s`; 50-client WS max `31.26 ms`) + **Vite build succeeded** (`4.35s`).
  - **Live Groq discovery & verification (2026-12-25):** Discovered active Groq models (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `allam-2-7b`); **real `x-ratelimit-*` headers: `100 RPD` / `8,000 TPM` per model** (`llama-3.1-8b-instant` & `llama-3.3-70b-versatile` absent). Selected `openai/gpt-oss-20b` (fast) / `openai/gpt-oss-120b` (QA), added `reasoning_effort: "low"` + `max_tokens >= 450` in `openaiCompat.js`, verified **genuine Gemini → Groq failover**, restarted live server (`hydratedQuotaDocs=3, fallback=groq`), verified **real live G2 innings summary** (`cycle=3 inn=1`, `163/2 (20.0 ov)`, 3 accurate grounded highlights persisted in Atlas), captured live `AI ACTIVE` screenshot (`qa_live_ai_atlas_1440.png`), passed `52/52` tests & build, and deleted all temp scripts.
- **Phase 11 — Real MongoDB Atlas & Google AI Studio Free-Tier Integration (LIVE VERIFIED):**
  - Connected to real MongoDB Atlas M0 (`krikbuzz_live`, `TRANSACTIONS_SUPPORTED: true`); flagged `140.578 MB` unused `sample_mflix` database for optional user cleanup (`371.422 MB` currently free).
  - Seeded admin account cleanly via `npm run seed:admin`.
  - Discovered exact live AI Studio model IDs via `/v1beta/models`: `gemma-4-26b-a4b-it`, `gemma-4-31b-it` (both currently returning temporary HTTP `503` high demand spikes), and `gemini-3.5-flash-lite` (`200 OK`, `74` tokens/moderation check).
  - Added `server/src/ai/quotaGuard.js` (per-model sliding RPM/TPM, UTC RPD, protected P1 reserve, `429`/`503` cooldowns) and multi-model fallback + `thought: true` filtering in `server/src/ai/providers/gemini.js`.
  - Live verified on `http://localhost:4000`: **`70/72`** recent balls received genuine AI commentary (`0` failed, `0` retries); safe chat **`201`**; abusive chat threat **`422`** (`ABUSE_LEAKED_TO_DB: false`); grounded `Ask` **`200`** (`source: "ai"`, `aiUsed: true`); out-of-scope refusal **`200`** (`scope_guard`); persistence across server restart verified (`cycle=2, lastSeq=350`, `60` pending commentary jobs auto-re-enqueued).
  - `npm --prefix krikbuzz-live/server test`: **`48 passed, 0 failed, 0 cancelled, 0 skipped`** (`9439.72 ms`; 50-client WS max `49.49 ms`).
  - Removed all temporary credential & probe scripts (`set-mongo-creds.ps1`, `set-ai-key.ps1`, etc.).
- **Phase 5 — Fan Chat & AI Features (`M5`, `M6` — mock-tested; live LLM key pending):**
  - `server/src/models/ChatMessage.js` & `server/src/services/chatService.js`: `GET/POST /api/matches/:id/chat`, server-verified identity (impersonation fields ignored), exact **`5 messages / 10 seconds`** sliding-window rate limit run **before** AI moderation (`429` + `Retry-After`), fail-closed AI moderation (`422` blocked, never persisted/broadcast; `503` on provider failure/invalid JSON), WS live `{ type: "chat" }` broadcast.
  - Provider-independent AI adapter (`server/src/ai/adapter.js`, `providers/gemini.js`, `providers/openaiCompat.js`, `providers/disabled.js`) using native Node `fetch` + `AbortController` timeouts + optional fallback provider.
  - Adaptive micro-batch commentary worker (`server/src/ai/commentary.js`): `every_ball` mode, flushes at **3 balls (live)** / **10 balls (idle)**, strict `seq`-keyed JSON validation, non-blocking async delivery, bounded retries + backoff + circuit breaker, startup `recoverPending()` sweep, `GET /api/ai/status` with quota projections (`29,793 balls/day`, `2,980 req/day` idle batched, `89,379 req/30d`, `116,193 req/39d`).
  - Deterministic stats & grounded Q&A (`server/src/services/statsService.js`, `server/src/ai/ask.js`): `POST /api/matches/:id/ask`, out-of-scope & prompt-injection refusals, numeric hallucination guard (rejects invented numbers), honest `source` / `aiUsed` metadata.
- **Phase 6 — "Broadcast Night Pavilion" Frontend (`M7` — built & smoke-tested; screenshots pending Chrome debug):**
  - Modular React + Vite + Tailwind CSS UI (`client/src/lib/`, `client/src/hooks/`, `client/src/components/`): `Header`, `Scoreboard` (with `"Simulated Demo Match"` label & admin-only sim controls), `BallFeed` (honest AI / pending / unavailable commentary badges), `Scorecard` (batting/bowling/extras/FoW), `PredictionsPanel`, `LeaderboardPanel`, `FanChat`, `AskMatch`, `AuthModal`.
  - `useMatchSocket.js`: REST + WS reconciliation, stale-overwrite guard via `highestSeq`, deduplication by `seq`, gap backfill via REST, in-place async `commentary` patching, jittered exponential backoff, browser `online`/`offline` detection, polite/assertive `aria-live` announcements.
  - Mobile-first bottom tab bar (`<1024px`) + desktop 2-column broadcast desk (`>=1024px`), keyboard navigation, focus rings, skip link, `tabular-nums`, reduced-motion support.
- **Phase 2 — Cricket Engine & Persistence (`M2`):**
  - `server/src/db/withTransaction.js`: real MongoDB multi-document ACID transactions (`snapshot` / `majority`). **Production refuses non-transactional fallback (`503 TRANSACTIONS_REQUIRED` + fail-fast boot check).**
  - Compact `Match` & `Ball` schemas (**NO TTL index**; short keys + aliases + single unique `{ m: 1, s: 1 }` + partial pending `{ cs: 1, t: 1 }`).
  - Pure deterministic T20 scoring engine (`server/src/sim/teams.js`, `server/src/sim/engine.js`): legal deliveries, wides, no-balls, wickets (`run_out` not credited to bowler), strike rotation, bowler rotation, innings transitions, chase wins, ties, batting-first wins, and cycle restarts preserving `lastSeq`.
  - `MatchScheduler` (`server/src/sim/scheduler.js`): in-process serialization mutex, 10s Mongo lease, startup crash-recovery reconciliation sweep, `2900ms` auto-tick, and `db.stats()` 70% Atlas M0 alert.
  - Endpoints: `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>` (ordered, paginated), and admin-only `POST /api/matches/:id/simulate` (`401`/`403`/`200`).
- **Phase 3 — Real-Time WebSocket & Replay (`M3`):**
  - Native `ws` hub at exact `/ws?matchId=<id>&since=<seq>` (`server/src/ws/hub.js`, `server/src/ws/protocol.js`).
  - Race-condition-safe replay: register in `SYNCING` *before* DB query, buffer live balls during replay, deduplicate by `seq` & promote synchronously to `LIVE`.
  - Pre-serialized single-stringify broadcasts, `25s` ping/pong heartbeat, `1 MB` backpressure protection, `1000`-item sync-buffer guard, explicit `?since=N` full ordered replay vs omitted `since` snapshot + last 24 balls.
  - Reusable `server/src/scripts/loadTestWs.js` for benchmarking local or deployed `wss://` endpoints.
- **Phase 4 — Predictions & Leaderboard (`M4`):**
  - `Prediction` & `LeaderboardEntry` models with unique DB index `{ matchId, cycle, userId, innings, over }`.
  - Endpoints: `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/leaderboard` (cumulative default + optional `?cycle=<n>`).
  - Server-authoritative locking on ball 1 of over `k` (even wides/no-balls) + transaction write-conflict protection against concurrent late submissions.
  - Scoring: `10` exact, `3` symmetric adjacent bucket (explicitly documented assumption), `0` otherwise; idempotent atomic `open|locked -> scored` transition before `$inc`; live `leaderboard` WS broadcasts; unstarted overs voided on early innings end.
- **Phase 1 — Foundation & Authentication (`M1` core):**
  - Root, `server/`, and `client/` ES module project scaffolding.
  - Essential dependencies installed and audited (**0 vulnerabilities** in both `server` and `client`, including upgrading `bcrypt` to `^6.0.0` and `mongoose` to `^9.13.6` to patch legacy `tar@6` and critical MongoDB driver advisories).
  - Validated environment loader (`server/src/config/env.js`) with fail-fast `JWT_SECRET` enforcement.
  - MongoDB connection manager (`server/src/db/connection.js`) with replica-set transaction detection (`supportsTransactions()`), graceful disconnect, and health reporting.
  - `User` model (`email` unique/lowercase, `passwordHash` `select: false`, `name`, `role` enum `["fan", "admin"]`).
  - Security & validation middleware: `helmet`, strict allowlist signup/login validation, recursive NoSQL/prototype-pollution key guard (`$`, `.`, `__proto__`, `constructor`, `prototype`), strict Bearer JWT verification with live DB user lookup, `requireRole`, sliding-window rate limiter (`429` + `Retry-After`), and uniform error JSON handler (no stack trace leaks).
  - Exact API contracts implemented:
    - `GET /api/health` → `200 { "status": "ok" }` (`503` when DB disconnected)
    - `POST /api/auth/signup` `{ email, password, name }` → `201 { token, user }` (forces `role: "fan"`, ignores client `role`, `409` duplicate)
    - `POST /api/auth/login` `{ email, password }` → `200 { token, user }` (timing-equalized dummy hash, generic `401`)
    - `GET /api/auth/me` → `200 { user }` (Bearer JWT required)
  - Idempotent env-driven admin seed script (`server/src/scripts/seedAdmin.js`).
  - Minimal React + Vite + Tailwind CSS shell (`Broadcast Night Pavilion` theme tokens) performing a real `GET /api/health` check (no fake match data).

---

## 2. Files Created & Modified

### Root
- `PROJECT_RULES.md` (created & updated)
- `ARCHITECTURE.md` (created & revised)
- `DEVELOPMENT_PROGRESS.md` (this file)
- `package.json`
- `.env.example`
- `.gitignore`

### Backend (`server/`)
- `server/package.json` (and `server/package-lock.json`)
- `server/src/app.js`
- `server/src/server.js`
- `server/src/config/env.js`
- `server/src/utils/errors.js`
- `server/src/db/connection.js`
- `server/src/models/User.js`
- `server/src/middleware/validate.js`
- `server/src/middleware/auth.js`
- `server/src/middleware/requireRole.js`
- `server/src/middleware/rateLimit.js`
- `server/src/middleware/errorHandler.js`
- `server/src/services/authService.js`
- `server/src/routes/health.js`
- `server/src/routes/auth.js`
- `server/src/scripts/seedAdmin.js`
- `server/tests/auth.test.js`
- `server/tests/validation.test.js`

### Frontend (`client/`)
- `client/package.json` (and `client/package-lock.json`)
- `client/index.html`
- `client/vite.config.js`
- `client/tailwind.config.js`
- `client/postcss.config.js`
- `client/src/index.css`
- `client/src/main.jsx`
- `client/src/App.jsx`

---

## 3. Actual Test & Build Results

- **Server automated test suite** (`npm --prefix krikbuzz-live/server test`, Node 24 `node --test` + **`MongoMemoryReplSet` real ACID transactions**):
  - **Result (2026-12-25, pre-push):** **`65 passed, 0 failed, 0 cancelled, 0 skipped`** (12 suites, incl. `prePushRegression.test.js`).
  - **Previous (Phase 16):** `61 passed, 0 failed` (`12221.79 ms`, 11 suites; 50-client WS max `57.51 ms`).
  - **Frontend production build (2026-12-25, pre-push):** Succeeded in `8.46 s` (`dist/index.html 1.23 kB`, CSS `22.36 kB`, JS `228.88 kB`).
  - **Phase 5 AI tests note:** used clearly labeled **`mock_test_provider`**. Real provider verification awaits live `AI_API_KEY`.
- **Frontend production build** (`npm --prefix krikbuzz-live/client run build`):
  - **Result:** Succeeded in `1.73 s` (`dist/index.html 0.82 kB`, CSS `21.24 kB`, JS `205.44 kB`, gzip `60.76 kB`).
- **Targeted Playwright Regression (`pw-regression.mjs` on `http://127.0.0.1:4123`):**
  - `aiOffPillVisible: true`, `indefiniteGeneratingCount: 0`, `chatDisabledBanner: true` (after catching & fixing missing `aiStatus` prop on desktop `FanChat`), `restCallsDuringLiveTicks: 0`, `heroOvers: "7.1"`, `cardOvers: "7.1"`, `scorecardInLockstep: true`.
  - Screenshots: `qa_regression_desktop_1440.png`, `qa_regression_feed_1440.png`.
- **Previous full Playwright QA (1440px / 768px / 390px):**
  - Zero horizontal overflow across all 3 viewports, live WS tick, signup→logout→login (`AuthModal` reset fix), prediction lock, leaderboard empty-state CTA, Ask stats + World Cup refusal, fail-closed `503` chat, reduced motion & a11y landmarks all verified.
- **Validation-only run (no DB):** `4 passed, 0 failed` (`78.28 ms`).
- **Frontend production build** (`npm --prefix krikbuzz-live/client run build`):
  - **Result:** Succeeded in `1.69 s` (`dist/index.html 0.82 kB`, CSS `7.71 kB`, JS `145.98 kB`).
- **Security audit:**
  - `server`: `npm audit --omit=dev` → **`0 vulnerabilities`** (after upgrading `bcrypt@^6.0.0` & `mongoose@^9.13.6`).
  - `client`: `npm install` → **`0 vulnerabilities`**.

---

## 4. Known Issues, Limitations & Operational Notes

- **Render Free idle sleep:** Free Web Service can spin down after ~15 min idle. **UptimeRobot** 5-minute monitoring is enabled, though cold starts/restarts remain possible.
- **Intermittent AI commentary:** Free-tier Google `503` spikes and daily caps on fallbacks can pause AI commentary temporarily; deterministic `Match commentary:` entries appear until AI resumes.
- **Brave speech recognition compatibility:** Voice Ask (`B3`) is manually verified on **Google Chrome**, but Brave privacy defaults may block Web Speech API recognition. Text input always works.
- **Plaintext Redis transport:** Redis Cloud Free port `13702` uses plaintext `redis://` (no JWTs/passwords are published on Pub/Sub); upgrade to loopback/VPC or TLS `rediss://` for strict production security.
- **Intentional innings breaks:** `~18s` pause between innings 1 and 2 (and match cycles) for summary readability.
- **No guaranteed future latency or uptime:** Shared free-tier hosting offers no SLA; future delivery intervals and uptime are not guaranteed.
- **External push delivery (`B1`):** Configured and passed mocked/API tests, but real external OS push notification delivery remains manually unverified.
- **Sandbox note:** Running `mongodb-memory-server` tests inside the restricted Windows shell fails with `EPERM` reading `C:\Users\ashok\package.json`; running outside the sandbox passes cleanly (`65/65`).
- **Local MongoDB:** `C:\Program Files\MongoDB\Server\8.2` lacks `bin\mongod.exe`; live dev and production use **MongoDB Atlas M0**.
- **Historical snapshots note:** Section 2/3 below retain earlier Phase 1–16 milestone notes for auditability; current authoritative production state is summarized at the top of this document and in [README.md](README.md).

---

## 5. Required Environment Variables (No Secret Values)

Copy `.env.example` to `.env` (gitignored) and populate:

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Yes (`development` / `production`) | Runtime mode; enables strict checks in production |
| `PORT` | Yes (default `4000`; auto-assigned on Render) | HTTP + WebSocket listen port |
| `TRUST_PROXY` | Prod (`1`) | Reverse-proxy hop count for accurate rate-limit IPs |
| `CLIENT_ORIGIN` | Dev / split-origin only | Comma-separated allowed CORS origins (`http://localhost:5173` in dev; blank in same-origin prod) |
| `MONGODB_URI` | Yes (live server) | MongoDB Atlas M0 `mongodb+srv://...` connection string (supports ACID transactions) |
| `DNS_SERVERS` | Local Windows only | Optional workaround for local DNS SRV stubs; **leave unset in cloud hosting** |
| `JWT_SECRET` | Yes (≥32 chars) | Secret key for HS256 JWT signing/verification |
| `JWT_EXPIRES_IN` | Optional (default `7d`) | JWT expiry duration |
| `BCRYPT_ROUNDS` | Optional (default `10`) | Password hashing cost factor (`4..15`) |
| `ADMIN_EMAIL` | Only for `seed:admin` | Initial admin email address |
| `ADMIN_PASSWORD` | Only for `seed:admin` (≥12 chars) | Initial admin password |
| `ADMIN_NAME` | Only for `seed:admin` | Display name for seeded admin |
| `DEMO_MATCH_INTERVAL_MS` | Optional (default `2900`; Render `1300`) | Target delay between `demo` balls (`200..3000ms`) |
| `AI_PROVIDER` | Optional (`gemini` \| `groq` \| `openrouter` \| `openai_compat` \| `disabled`) | Active LLM provider |
| `AI_API_KEY` | If AI enabled | Server-side API key for chosen LLM provider |
| `AI_MODEL_FAST` | If AI enabled | Low-latency model for commentary & moderation |
| `AI_MODEL_QA` | If AI enabled | Model for Ask the Match & innings summary |
| `AI_BASE_URL` | Optional | Custom OpenAI-compatible base URL |
| `AI_COMMENTARY_MODE` | Optional (default `every_ball`) | Enforces M6 commentary for every ball |
| `AI_FALLBACK_MODELS` | Optional | Same-provider comma-separated fallback model IDs |
| `AI_FALLBACK_PROVIDER` | Optional | Secondary provider on `429`/`5xx`/timeout |
| `AI_FALLBACK_API_KEY` | Optional | API key for secondary provider |
| `AI_FALLBACK_MODEL` / `AI_FALLBACK_MODEL_FAST` / `AI_FALLBACK_MODEL_QA` | Optional | Model overrides for secondary provider |
| `REDIS_URL` | Optional (G1) | Redis URL for multi-instance WS pub/sub scaling |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Optional (B1) | Web Push VAPID keys for wicket notifications |

---

## 6. Production Deployment Status (Completed)

1. **Hosting:** Deployed on **Render Free** (`https://krikbuzz-live-xaiu.onrender.com`) with **MongoDB Atlas M0** and **Redis Cloud Free**.
2. **Monitoring:** **UptimeRobot** configured at **5-minute intervals**.
3. **Production env vars:** Configured directly on Render (`NODE_ENV=production`, `TRUST_PROXY=1`, `DEMO_MATCH_INTERVAL_MS=1300`, `DNS_SERVERS` unset, MongoDB, Redis, Gemini, Groq, JWT, VAPID). Temporary `.env.render` deleted after verification.
4. **Live verification passed:** `/api/health` (`200`), Redis (`connected: true`, `isSimLeader: true`, `errors: 0`), 50-client public WSS (`p50: 20.21ms`, `max: 222.77ms`), 60-interval cadence (`avg: 2544.3ms`, `max: 2792ms`, `60/60 < 3000ms`), zero gaps/dupes/mismatches, Playwright offline PWA check, user-confirmed PWA install/offline, Chrome-verified Voice STT/TTS.
5. **Remaining manual check:** Confirm real external OS push notification delivery for wicket alerts (`B1`).
6. **Ongoing monitoring through Jan 31, 2027:** Watch Atlas M0 `db.stats()` 70% threshold (`~298–308 MB` projected of `512 MB`), AI free-tier availability, and UptimeRobot uptime logs.

---

## 7. Submission Readiness Summary

- **Code & Git:** Application code at `5322b9f` (`https://github.com/Ashok-V-55/krikbuzz-live.git`); no application code changed during this final documentation pass.
- **Documentation:** `README.md`, `ARCHITECTURE.md`, and `DEVELOPMENT_PROGRESS.md` updated with exact production verification results, fixed Markdown tables, verified links/setup commands, and honest limitations.
- **Submission status:** Ready for competition submission.
