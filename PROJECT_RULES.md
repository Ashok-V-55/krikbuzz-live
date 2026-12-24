# Krikbuzz Live — Project Rules & Engineering Principles

> **Status:** **ALL mandatory requirements (`M1`–`M7`) + BOTH good-to-have (`G1`, `G2`) + ALL 3 bonus features (`B1`, `B2`, `B3`) implemented!** (`61/61` server tests passing, Vite build `5.61s`, live server running at `http://localhost:4000`). Ready for **always-on HTTPS deployment before Dec 27** (where real FCM push & hardware mic checks can be completed).  
> **Architecture:** Approved in [ARCHITECTURE.md](ARCHITECTURE.md).  
> **Target completion:** Before Saturday, **December 26, 2026** (submission deadline **December 27, 2026**; operational uptime through **January 31, 2027**).

---

## 1. Technology Stack

| Layer | Technology |
| --- | --- |
| Frontend | React with Vite |
| Styling | Tailwind CSS |
| Backend | Node.js with Express |
| Database | MongoDB with Mongoose |
| Real-time transport | Native WebSockets (`ws` package) |
| Authentication | JWT authentication + `bcrypt` password hashing |
| AI / LLM layer | Provider-independent LLM integration (native `fetch`) |
| Language / Modules | JavaScript with ES modules (`"type": "module"`) |

---

## 2. Mandatory Engineering Principles

### Architecture & Code Quality
- Keep the architecture modular, maintainable, and understandable (walkthrough-ready).
- Prioritize correctness over unnecessary complexity.
- Keep all required official API contracts unchanged.
- Avoid speculative abstractions and unnecessary dependencies.

### Security & Integrity
- Never expose secrets, tokens, or API keys in code, logs, client bundles, or git history.
- Use server-side validation and authorization on every protected or mutating operation.
- Never fabricate test results, benchmarks, logs, or fake/mocked-as-real functionality.
- Never commit or push code without explicit user approval.

### Real-Time & Data Guarantees
- Design for at least **50 simultaneous WebSocket clients** (<1s delivery latency).
- Ensure **persistent, strictly increasing ball sequence numbers** (surviving restarts and `demo` auto-restarts).
- Guarantee **ordered replay of missed balls** during client reconnection.
- Retain ball history without silent TTL deletion (compact schema + `db.stats()` monitoring).

### AI Reliability & Grounding
- Never allow AI requests to block or degrade the live ball feed.
- Generate genuine AI commentary for every ball (`every_ball` adaptive micro-batching); never disguise templates as AI.
- Ground all AI-generated statistics exclusively in stored match data; refuse unanswerable questions honestly.
- Keep the LLM integration provider-independent behind a clean adapter interface.

### UX, Accessibility & Operations
- Design for **mobile-first accessibility** (semantic markup, keyboard navigation, contrast, responsive layout, reduced motion/clear live states).
- Consider hosting reliability, API quotas, rate limits, and operational costs in every decision.
- Do not introduce paid services without explicit user approval.

---

## 3. Development Workflow

1. **Phased Delivery:** Implement in small, independently testable phases without artificial daily delays.
2. **Active Approval Gates:**
   - Obtain approval before installing non-essential/extra dependencies beyond the approved stack.
   - Obtain approval before purchasing or introducing any paid service.
   - Obtain approval before running `git commit` or `git push`.
3. **Architecture Documentation:** Record and explain significant architectural decisions (ADRs); mark replaced decisions as `Superseded` rather than erasing history.
4. **Honest AI Usage Log:** Maintain a transparent record of AI assistance used during development and testing.
5. **Requirement Tracking:** Track requirements as `Completed`, `In Progress`, `Pending`, or `Failed` — never mark an unverified requirement as completed.
6. **Evidence-Based QA:** Report actual executed test outputs, real failures, and verified manual/automated checks.

---

## 4. Requirement Tracking (Official Problem Statement)

| ID | Requirement | Status | Notes / Verification |
| --- | --- | --- | --- |
| M1 | Auth and roles (`signup`, `login`, Bearer JWT, `fan`/`admin` enforced on server) | Completed | Verified in `auth.test.js` + real `POST /api/matches/demo/simulate` RBAC (`401`/`403`/`200`) |
| M2 | Live feed (sequenced balls, always-live `demo` ≤3s, correct scoreboard & restart) | Completed | Compact `Match`/`Ball` (no TTL), T20 engine, `2900ms` simulator, lease + reconciliation sweep (`engine.test.js`, `matchesAndPredictions.test.js`) |
| M3 | Realtime (`/ws?matchId&since=`, 50 clients <1s, ordered replay before live) | Completed | Race-safe `SYNCING` buffer + dedup-on-drain; 50-client bench `p50=12.22ms p95=23.69ms max=23.91ms` (`websocket.test.js`) |
| M4 | Predictions (`0-5`/`6-10`/`11+`, locked at over start, 1/user/over, 10/3/0 scoring, leaderboard) | Completed | Unique DB index, concurrent `201+409`, lock on ball 1, idempotent scoring, live WS leaderboard push |
| M5 | Fan chat (realtime, 5 msg/10s rate limit, AI moderation HTTP 422) | Completed | Verified live against **real Google AI Studio** (`201` safe, `422` threat blocked, `ABUSE_LEAKED_TO_DB: false`) + `48/48` suite (`429` 5/10s before AI, `503` fail-closed, WS broadcast) |
| M6 | AI (non-blocking every-ball commentary + grounded Ask the match with refusal/guardrails) | Completed | Verified live against **real Google AI Studio**: `70/72` recent balls commented (`0` failed, `0` retries), grounded `Ask` (`source: "ai"`, `aiUsed: true`), out-of-scope refusal (`scope_guard`), `QuotaGuard` protecting P1 reserve & RPM/TPM/RPD |
| M7 | Product quality (mobile-first UI, loading/empty/error states, keyboard & screen-reader basics) | Completed | Broadcast Night Pavilion UI built & visually verified via isolated Playwright across **1440px, 768px, and 390px** (0 overflow, live WS tick, auth/predict/CTA/Ask/503-chat, a11y landmarks & reduced-motion); fixed `AuthModal` mode-reset bug caught during QA |
| G1 | Scale WS hub across 2 instances with Redis pub/sub | Completed | Verified live against **two real Node.js instances (`4011`/`4012`) sharing MongoDB Atlas + Redis Cloud**: `ACTIVE_SIM_LEADERS: 1`, `exactSeqMatch: true`, live propagation `30.29–33.38 ms`, follower reconnect replay `1268..1273` (0 gaps/dupes), leader failover `11.1s`, `2.11 MB / 30 MB` RAM, `2.41 / 100` ops/sec, unreachable-Redis degraded mode + REST catch-up, `56/56` tests passing. *(Note: Redis Cloud Free endpoint uses plaintext `redis://`; see `ARCHITECTURE.md §5.3`.)* |
| G2 | AI innings summary with 3 highlights at innings end | Completed | Live-verified on Atlas (`cycle=3 inn=1`: 3 mathematically accurate highlights persisted via `gemini-3.5-flash-lite`) + unit/integration tests (`phase12.test.js`) |
| B1 | Push notifications for wickets | In Progress (Mocked QA Passed; Real FCM Pending) | Implemented standard Web Push + VAPID (`web-push`), SSRF-allowlisted `PushSubscription`, distributed `PushDeliveryLog` unique `{ matchId, seq }` idempotency, rate-limited endpoints, non-blocking async dispatch, `404`/`410` auto-prune, SW `v2` `push`/`notificationclick` handlers, and accessible Header Bell button (`usePushNotifications.js`). Verified `61/61` server tests + Playwright mocked permission/subscribe/unsubscribe/offline/unsupported QA (`qa_push_alerts_desktop_1440.png`). **Real external FCM push delivery NOT yet verified (requires interactive browser/HTTPS test).** |
| B2 | Offline PWA scorecard | Completed | Verified via isolated Playwright on `http://localhost:4000`: valid `manifest.webmanifest` + 3 PNG icons (`200`), `sw.js` (`no-cache`, `v1 → v2` safe `SKIP_WAITING` update banner & old-cache cleanup), public-only cache (`onlyPublicEndpointsCached: true`, `localStorageClean: true`), full offline reload shows `Offline · Cached` / `Offline Snapshot` / last-synced banner / cached full scorecard (15 rows) / disabled Predict, Chat & Ask, auto-reconnect replayed `1434 → 1438` (`Live`, `AI ACTIVE`). Screenshots: `qa_pwa_offline_desktop_1440.png`, `qa_pwa_offline_mobile_390.png`. |
| B3 | Voice "Ask the match" | Completed (Mocked Browser QA) | Implemented accessible mic button (`useVoiceAsk.js`: single-utterance `SpeechRecognition`/`webkitSpeechRecognition`, `continuous=false`, editable transcript → grounded Ask API, optional `speechSynthesis` Read aloud / Replay / Stop, permission/silence/network/unsupported/offline handling). Verified via **mocked** Playwright Speech APIs + live `/ask` API (`qa_voice_ask_desktop_1440.png`, `qa_voice_ask_mobile_390.png`); **real hardware microphone verification not yet performed**. |

---

## 5. Architectural Decision Log

| Date | Decision | Status | Rationale | Alternatives Considered |
| --- | --- | --- | --- | --- |
| 2026-12-22 | Placed `PROJECT_RULES.md` inside `krikbuzz-live/` | Active | Matches initialized Git repository root so project rules stay version-controlled with code. | Placing in parent directory `Project/` (outside `.git`). |
| 2026-12-22 | Single-origin Express + `ws` + Vite SPA | Active | Eliminates CORS complexity, simplifies WSS URLs, ensures exact required route contracts, minimizes hosting cost. | Separate frontend/backend hosts. |
| 2026-12-22 | Persistent `match.lastSeq` across cycles + `cycle` field on balls/predictions | Active | Preserves monotonic replay across `demo` auto-restarts while cleanly scoping per-over prediction uniqueness. | Resetting `seq` on restart (violates contract). |
| 2026-12-22 | Register-before-query `SYNCING` WS buffer + dedup-on-drain | Active | Provably prevents lost or out-of-order balls during concurrent live generation and DB replay. | Naive query-then-subscribe (loses balls in the gap). |
| 2026-12-22 | 7-day TTL index on `balls` & `chat_messages` | **Superseded** | Replaced because TTL deletion could break long-window replay contract. | See compact no-TTL decision below. |
| 2026-12-22 | Compact `balls` schema + single unique index, **NO TTL** | Active | Preserves every replayable ball through Jan 31 (~115–170 MB projected compressed on Atlas M0); adds `db.stats()` 70% alert. | 7-day TTL deletion (could break replay). |
| 2026-12-22 | `AI_COMMENTARY_MODE=active_only` default | **Superseded** | Replaced because skipping idle balls risks violating strict M6 ("AI commentary for every ball"). | See `every_ball` micro-batching below. |
| 2026-12-22 | Default `AI_COMMENTARY_MODE=every_ball` with adaptive micro-batching (3 live / 10 idle) | Active | Strictly fulfills M6 while cutting requests ~10× when idle (~2,980 req/day). | `active_only` (skips idle balls). |
| 2026-12-22 | Atlas multi-doc transactions + startup reconciliation sweep | Active | Ensures crash-consistent `lastSeq`, ball insert, prediction lock, and scoring (with documented standalone fallback). | Best-effort non-transactional writes without recovery sweep. |
| 2026-12-22 | Priority AI queue + native `fetch` adapters + honest commentary status | Active | Keeps live ball delivery unblocked, avoids heavy vendor SDKs, prevents starving Q&A/moderation, never fakes AI text. | Calling LLM synchronously on ball tick or hiding templates as AI. |
| 2026-12-22 | Upgraded `bcrypt` to `^6.0.0` and `mongoose` to `^9.13.6` | Active | Removed legacy `tar@6`/`node-pre-gyp` warnings and patched critical MongoDB driver advisories (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`, `GHSA-c5cf-gf4q-92vj`); `0 vulnerabilities` in both server & client. | Initial `bcrypt@5` & `mongoose@8` (reported 4 and 2 audit advisories). |
| 2026-12-22 | Built-in `node:test` + native `fetch` + `mongodb-memory-server` (dev only if needed) | Active | Zero unnecessary test-framework bloat on Node 24; genuine MongoDB integration verification. | Jest/Mocha/Supertest. |
| 2026-12-24 | Production requires replica-set ACID transactions (`withTransaction`) | Active | Prevents partial writes across `matches`, `balls`, `predictions`, and `leaderboard_entries`; production fails fast if `!supportsTransactions()`. Standalone fallback allowed in non-prod dev only. | Allowing non-transactional fallback in production (rejected). |
| 2026-12-24 | Prediction `"next one"` scored symmetrically (`|predIdx - actualIdx| === 1` → `3` pts) | Active (Assumption) | Interprets official prompt's `"10 for the right bucket, 3 for the next one"` symmetrically for `0-5`, `6-10`, `11+`; documented in `predictionService.js` & tests. | Directional-only adjacency. |
| 2026-12-24 | Streamed cursor replay for `GET /api/matches/:id/balls?since=N` (no explicit `limit`) | Active | Guarantees 100% official contract compliance (zero truncation even at >5,000 balls) with O(1) memory using MongoDB cursor + chunked JSON output; explicit `?limit=` still paginates. | Default 500-ball cap without pagination (truncated 110 of 610 missed balls). |
| 2026-12-24 | Sequence-aware `match_sync` WS frame for hero + detailed scorecard | Active | Keeps scoreboard, batting/bowling tables, and over-by-over chart 100% lockstep (`7.1` = `7.1`) with zero REST polling storm during live ticks. | 6-second REST polling throttle (lagged 1–2 balls behind hero). |
| 2026-12-24 | Production env hardening (`TRUST_PROXY`, placeholder rejection, required `AI_API_KEY` when enabled) | Active | Ensures accurate per-user rate limits behind reverse proxies and prevents accidental production boots with `.env.example` placeholders. | Unchecked env placeholders / missing `trust proxy`. |
| 2026-12-24 | Google AI Studio `QuotaGuard` + verified model chain (`gemma-4-26b-a4b-it` → `gemma-4-31b-it` → `gemini-3.5-flash-lite`) | Active | Protects free-tier RPM/TPM/RPD, reserves P1 quota (`120 RPD` on Flash-Lite) for chat/Ask, cools down on `429`/`503` (both Gemma models showed live `503` spikes), filters `thought: true` parts, keeps P1 user requests fast (`AI_MODEL_QA=gemini-3.5-flash-lite`). | Single unguarded model (fails on `503` spikes or starves P1). |
| 2026-12-24 | Isolated `playwright-core` headless Chrome QA in artifact `scratch/` | Active | Unblocked real desktop/tablet/mobile screenshots & E2E verification without adding Playwright to repo dependencies or requiring Chrome remote debugging. | Waiting on `DevToolsActivePort`. |
| 2026-12-25 | Redis Pub/Sub `ball_bundle` + `origin` echo suppression + atomic MongoDB `tryAcquireDistributedSlot` | Active | Separate `pub`/`sub` `ioredis` clients (`psubscribe krikbuzz:match:*`), bundles `ball` + `match_sync` into 1 `PUBLISH` (halves monthly Redis commands to ~`980k–1.05M`), suppresses self-echo via `origin` + bounded `seenIds` (2,000), enforces shared daily RPD & cooldowns atomically in `AiQuotaState`. Upstash free tier (~500k cmds/mo) flagged as insufficient for 24/7 continuous play. | Separate `PUBLISH` per frame (~1.9M cmds/mo) or per-instance-only quota counters. |

---

## 6. Honest AI Usage Log

| Date | Phase / Area | How AI Was Used | Human Review / Verification |
| --- | --- | --- | --- |
| 2026-12-22 | Initial Planning | Inspected workspace/tooling environment and drafted initial `PROJECT_RULES.md`. | Approved by user |
| 2026-12-22 | Architecture Design & Revision | Drafted `ARCHITECTURE.md`, revised storage retention (no TTL), M6 `every_ball` micro-batching, and crash consistency guarantees. | Approved by user |
| 2026-12-22 | Phase 1 — Foundation & Auth | Cleaned up `PROJECT_RULES.md`, scaffolded `server/` and `client/`, upgraded `bcrypt@6` & `mongoose@9` (0 vulns), implemented auth/RBAC/health/validation/error handling, built `client`, ran `14/14` passing tests. | Verified via real test & build outputs |
| 2026-12-22 | Session Wrap-up | Created `DEVELOPMENT_PROGRESS.md` with completed features, file list, actual test/build/audit results, required env vars (no secrets), known notes, and Phase 2 handoff instructions. | Reviewed by user |
| 2026-12-24 | Phases 2–4 (`M2`, `M3`, `M4`) | Implemented T20 engine, compact `Match`/`Ball` (no TTL), ACID `withTransaction`, `MatchScheduler` (mutex, 10s lease, recovery sweep), match/replay/simulate APIs, native `ws` hub with race-safe replay, prediction locking & idempotent leaderboard, `loadTestWs.js`, and 37/37 passing tests (incl. 50-client WS bench). | Verified via real test & benchmark outputs; pending user review |
| 2026-12-24 | Phases 5–6 (`M5`, `M6`, `M7`) | Implemented provider-independent AI adapter (Gemini/Groq/OpenRouter/disabled), fail-closed AI moderation (`422`/`503`), `5/10s` chat rate limit, adaptive micro-batch commentary worker (3 live / 10 idle), deterministic `statsService` + grounded `Ask` with refusal/hallucination guards, wall-clock sim smoke test (`42/42` tests passing), Broadcast Night Pavilion mobile-first React/Vite UI, production build, and live single-origin smoke check. Chrome screenshot QA could not connect (`DevToolsActivePort` missing). | Superseded by QA follow-up below |
| 2026-12-24 | Replay Fix, UI Polish & Playwright QA | Fixed `GET /balls?since=N` via MongoDB cursor streaming (**45/45** tests incl. **5,190 balls** streamed with zero truncation), added boundary/wicket arrival flashes (reduced-motion safe), over-by-over runs bar chart, leaderboard empty-state CTA, synced seq/catch-up banner, caught & fixed `AuthModal` mode-reset bug via isolated Playwright E2E, and visually verified 1440px/768px/390px screenshots. | Superseded by hardening pass below |
| 2026-12-24 | Final Hardening & Regression Pass | Fixed indefinite `"Generating AI commentary…"`, added `AI Active`/`Degraded`/`Off` indicator + FanChat offline banner, added `match_sync` lockstep WS sync (0 REST polls), hardened prod env validation (`JWT_SECRET`/`MONGODB_URI`/`AI_API_KEY`/`TRUST_PROXY`), fixed streamed replay disconnect/backpressure cursor cleanup, updated `.env.example`, updated 38-day AI token projections (**47/47** tests, Vite build, Playwright regression passed). | Verified via real test, build & screenshot outputs; live Atlas/AI creds & deploy pending |
| 2026-12-24 | Phase 11 — Real Google AI Studio & Atlas Live | Connected real MongoDB Atlas M0 (replica-set transactions enabled; flagged `140.58 MB` `sample_mflix` sample DB), seeded admin, verified exact AI Studio model IDs (`gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-3.5-flash-lite`), implemented `QuotaGuard` + multi-model fallback (`48/48` tests passing), verified live real AI commentary (`70/72`), live `201` safe / `422` abusive chat moderation, and grounded `Ask`. Removed all temp scripts. | Verified live on `http://localhost:4000` |
| 2026-12-24 | Phase 12 — Production AI Reliability & G2 | Added cross-provider Groq `QuotaGuard` + merged quota snapshots, MongoDB-persisted `AiQuotaState` (survives restarts), G2 `InningsSummary` backend + `InningsSummaryCard` UI, **caught & fixed critical `auth.test.js` DB wipe bug** (`config/env.js` no longer auto-loads `.env` in `NODE_ENV=test` + `auth.test.js` never falls back to `MONGODB_URI`), re-seeded admin & verified `200 role=admin` survives full 52-test suite (`52/52` passing, Vite build succeeded), measured real Atlas growth (`435` balls = `556 B`/ball pre-compaction), created masked `set-groq-key.ps1` helper. | Live Groq key & natural G2 summary pending |
| 2026-12-25 | Phase 12 — Live Groq Failover & G2 Verified | Discovered real active Groq models (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`, `allam-2-7b`) & exact headers (`100 RPD, 8K TPM` each — legacy Llama models absent), added `reasoning_effort: "low"` + `max_tokens >= 450` fix for `gpt-oss-*`, verified genuine live Gemini→Groq failover, verified real persisted G2 innings summary (`cycle=3 inn=1`), restarted Atlas server (`hydratedQuotaDocs=3, fallback=groq`), captured live `AI ACTIVE` UI screenshot, passed `52/52` tests & build, deleted all temp scripts. | Ready for deployment before Dec 27 |
| 2026-12-25 | Phase 13 — G1 Redis Pub/Sub Multi-Instance Hub | Installed `ioredis`, implemented `redisBridge.js` (`ball_bundle`, `origin` echo suppression, bounded `seenIds`, TLS `rediss://`, non-crashing publish failures, exponential reconnect), wired into `server.js` & `app.js` (`GET /api/cluster/status`), added `scheduler.isLeader()`, upgraded `QuotaGuard` with atomic MongoDB `tryAcquireDistributedSlot()`, wrote `redisBridge.test.js` (4 tests using mock Pub/Sub broker) and `verifyRedisCluster.js` (real 2-process verifier). Passed `56/56` server tests + Vite build (`3.16s`). | Superseded by live verification row below |
| 2026-12-25 | Phase 13 — Live 2-Instance Redis Cloud Verification | Ran `verifyRedisCluster.js` + extended live cluster probe on ports `4011`/`4012` against real MongoDB Atlas + Redis Cloud (`REAL_TWO_INSTANCE_VERIFIED: true`, `ACTIVE_SIM_LEADERS: 1`, propagation `30.29–33.38 ms`, reconnect replay zero gaps/dupes, failover `11.1s`, `2.11 MB` RAM, `2.41` ops/sec, degraded-mode REST reconciliation, `PUBSUB NUMPAT=1` + disconnect/reconnect cycle), passed `56/56` tests & Vite build (`7.55s`), documented plaintext `redis://` risk & alternatives, cleaned temp scripts, restarted `localhost:4000`. | `G1` marked `Completed` |
| 2026-12-25 | Phase 14 — B2 Offline PWA Scorecard & Distributed Recovery Fix | Added `manifest.webmanifest`, brand SVG + generated PNG icons (`192`, `512`, `maskable 512`), versioned `sw.js` (public-only GET allowlist, `SKIP_WAITING` safe update), `usePwa.js`, public-only `localStorage` scorecard cache, `no-cache` SW headers in `app.js`, flaky-Wi-Fi offline detection (2 consecutive WS failures) keeping `Offline · Cached` / `Offline Snapshot` honest and disabling Predict/Chat/Ask while offline, and fixed duplicate `CommentaryWorker.recoverPending` claims using transient atomic `cl`/`ce` leases (`$unset` on completion). Passed `57/57` tests, Vite build (`5.43s`), and real Playwright offline reload, SW `v1 → v2` update, and `1434 → 1438` reconnect replay QA. | `B2` marked `Completed` |
| 2026-12-25 | Phase 15 — B3 Voice Ask & G2 First-Innings Grounding Fix | Built `useVoiceAsk.js` (single-utterance `SpeechRecognition`/`webkitSpeechRecognition`, `continuous=false`, editable transcript, optional `speechSynthesis` Replay/Stop/Read aloud, full error/unsupported/offline fallbacks) inside `AskMatch.jsx`. Added G2 semantic grounding guard (`PREMATURE_RESULT_RE` + `isMatchFinished`/`targetSet`) in `server/src/ai/summary.js` + regression tests in `phase12.test.js`. Passed `57/57` tests, Vite build (`6.92s`), and Playwright **mocked** Speech API QA (1440px & 390px). | Real hardware mic test still pending manual check |
| 2026-12-25 | Phase 16 — B1 Wicket Push Notifications | Installed `web-push` (0 vulns), generated VAPID keys into gitignored `.env`, added `PushSubscription` & `PushDeliveryLog` models, SSRF-guarded `pushService.js` (HTTPS push-service allowlist, distributed `{ matchId, seq }` idempotency, `404`/`410` pruning, non-blocking fire-and-forget dispatch), rate-limited `/api/matches/:id/push/*` & `/api/push/public-key` routes, fixed Node 24 ESM named imports for `web-push`, upgraded `sw.js` to `v2` with `push` & `notificationclick` handlers, added `usePushNotifications.js` + Header Bell button. Passed `61/61` tests, Vite build (`5.61s`), and Playwright mocked permission + real Atlas subscribe/unsubscribe QA. | Real external FCM push delivery pending manual browser test |

---

## 7. Next Steps

1. *(Optional Atlas cleanup)* Drop unused `sample_mflix` (`140.58 MB`) in Atlas UI to maximize M0 headroom through Jan 31.
2. *(Optional redundancy)* Add a secondary `AI_FALLBACK_PROVIDER` (e.g., Groq free key) if both Gemma models experience prolonged `503` spikes on Google AI Studio.
3. Deploy to an always-on host before **Dec 27** (leave `DNS_SERVERS` unset in cloud hosting), run `loadTestWs.js` & live contract smoke tests against the public URL, then obtain approval to commit/push.
