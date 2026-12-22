# Krikbuzz Live — Project Rules & Engineering Principles

> **Status:** Planning phase only. No application code, dependencies, or features are implemented yet.  
> **Objective:** Build **Krikbuzz Live**, a production-quality real-time cricket match centre with AI, maximizing the official competition evaluation score through genuine functionality, reliability, excellent UX, and engineering quality.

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
| AI / LLM layer | Provider-independent LLM integration |
| Language / Modules | JavaScript with ES modules (`"type": "module"`) |

---

## 2. Mandatory Engineering Principles

### Architecture & Code Quality
- Keep the architecture modular, maintainable, and understandable.
- Prioritize correctness over unnecessary complexity.
- Keep all required official API contracts unchanged.
- Avoid speculative abstractions and unnecessary dependencies.

### Security & Integrity
- Never expose secrets, tokens, or API keys in code, logs, client bundles, or git history.
- Use server-side validation and authorization on every protected or mutating operation.
- Never fabricate test results, benchmarks, logs, or fake/mocked-as-real functionality.
- Never commit or push code without explicit user approval.

### Real-Time & Data Guarantees
- Design for at least **50 simultaneous WebSocket clients**.
- Ensure **persistent, strictly increasing ball sequence numbers** (surviving restarts and concurrent writes).
- Guarantee **ordered replay of missed balls** during client reconnection.
- Ensure live state remains consistent across REST responses and WebSocket events.

### AI Reliability & Grounding
- Never allow AI requests to block or degrade the live ball feed.
- Ground all AI-generated statistics exclusively in stored match data; handle missing data and provider failures honestly and gracefully.
- Keep the LLM integration provider-independent behind a clean adapter interface.

### UX, Accessibility & Operations
- Design for **mobile-first accessibility** (semantic markup, keyboard navigation, contrast, responsive layout, reduced motion/clear live states).
- Consider hosting reliability, API quotas, rate limits, and operational costs in every architectural decision.
- Do not introduce paid services without explicit user approval.

---

## 3. Development Workflow

1. **Phased Delivery:** Work in small, independently testable phases.
2. **Approval Gates:**
   - Wait for explicit user approval before moving from planning to implementation.
   - Obtain approval before installing non-essential/new dependencies.
   - Obtain approval before introducing any paid service.
   - Obtain approval before running `git commit` or `git push`.
3. **Architecture Documentation:** Record and explain significant architectural decisions (ADRs) as they are made.
4. **Honest AI Usage Log:** Maintain a transparent record of AI assistance used during development and testing.
5. **Requirement Tracking:** Continuously track requirements as `Completed`, `Pending`, or `Failed`—never mark an unverified requirement as completed.
6. **Evidence-Based QA:** Report real test outputs, actual failures, and verified manual/automated checks.

---

## 4. Requirement Tracking (To Be Populated From Official Problem Statement)

| ID | Requirement | Status | Notes / Verification |
| --- | --- | --- | --- |
| _TBD_ | _Awaiting official competition problem statement_ | Pending | — |

---

## 5. Architectural Decision Log

| Date | Decision | Rationale | Alternatives Considered |
| --- | --- | --- | --- |
| 2026-12-22 | Placed `PROJECT_RULES.md` inside `krikbuzz-live/` | Matches the initialized Git repository root so project rules stay version-controlled with the codebase. | Placing in parent directory `Project/` (outside `.git`). |

---

## 6. Honest AI Usage Log

| Date | Phase / Area | How AI Was Used | Human Review / Verification |
| --- | --- | --- | --- |
| 2026-12-22 | Initial Planning | Inspected workspace/tooling environment and drafted initial `PROJECT_RULES.md`. No app code or dependencies created. | Pending user review |

---

## 7. Next Steps

1. Receive the complete official competition problem statement.
2. Produce and get approval on:
   - System architecture
   - Database schema & indexing strategy
   - Official API contract & WebSocket protocol specification
   - Phased implementation roadmap
   - Testing & load-verification strategy (including 50+ concurrent WS clients & replay)
   - Deployment, quota, and cost strategy
   - Risk assessment & mitigations
3. Begin implementation only after explicit approval.
