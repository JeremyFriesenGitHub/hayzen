# Hayzen Engineering Guide

## Core Architecture Rules (Borrowed from t3code discipline)

1. **Fight for the smallest model.** Do not add abstractions, daemons, or native dependencies unless a student job requires them.
2. **One capability = one service method.** Every action (`semester.get`, `change.approve`, `brightspace.syncNow`, `chat.send`) lives once on the server. The desktop UI, the AI agent tools, and the local MCP server all call the same service methods through thin transports.
3. **Code computes, AI interprets.** Grades, what-if projections, deadlines, recurrence, title cleaning, and deduplication are 100% deterministic in `@hayzen/core`. The AI never computes grades and never mutates academic data directly—any suggested edit becomes a pending `Change` in the Inbox for student approval.
4. **Honest evidence & states.** Every AI citation `[S:id]` is server-verified against tool results from that turn. Demo data lives in its own `demo.db`, completely isolated from `hayzen.db`. Real connections never fake success; expired Brightspace SSO redirects set `state = "needs_reauth"`.
5. **Secrets stay out of the renderer and LLM context.** API keys and OAuth tokens are encrypted via OS `safeStorage` on desktop (`SecretStore`). Every client read returns `{ hasKey: boolean }` only.
6. **Low RAM & fast startup by design.**
   - No Playwright or secondary Chromium binaries. Brightspace background sync uses Electron's persistent partition `session.fetch()` with zero extra renderer processes.
   - The native Brightspace sign-in window is created lazily on demand and destroyed on close.
   - `node:sqlite` runs in a dedicated `worker_threads` worker so disk I/O never stalls the Electron main thread or UI.
   - AI provider SDKs are dynamically imported only when first invoked.
   - No heavy work on the startup critical path.

## Workspace Layout

- `packages/contracts` — `@hayzen/contracts`: Zod v4 schemas, branded IDs, single RPC method catalog, typed `RpcError` union.
- `packages/core` — `@hayzen/core`: Pure deterministic engines (grades, simulator, Brightspace title/record normalization, Today ranking, `DueAt` timezone math, citation anchoring).
- `apps/server` — `@hayzen/server`: Local-first SQLite worker store, migrations, `Change`/`Receipt` transactional undo, Brightspace D2L collector, AI providers & verified citation chat loop, local MCP server, loopback WebSocket RPC server.
- `apps/desktop` — `@hayzen/desktop`: Electron shell (`app://hayzen` protocol, hardened `BrowserSession` persistent partition, `ElectronSafeStorage`, single-process low-RAM host).
- `apps/web` — `@hayzen/web`: React 19 + Tailwind CSS v4 + `@base-ui/react` + TanStack Router UI implementing `DESIGN.md`.
