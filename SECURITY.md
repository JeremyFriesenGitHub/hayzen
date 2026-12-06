# Security

To report a security vulnerability privately, follow [.github/SECURITY.md](.github/SECURITY.md). Do not open a public issue or PR containing exploit details or real credentials.

The rest of this file defines Hayzen's trust boundaries for maintainers, contributors, and security reviewers.

## Trust model in one paragraph

Hayzen is a local-first Electron desktop application running as the student's OS user. All academic data lives locally in SQLite (`hayzen.db` / `demo.db` / `config.db`) and never touches a Hayzen cloud backend. The local RPC/HTTP server binds exclusively to loopback (`127.0.0.1`) by default and only binds LAN (`0.0.0.0`) for `/ipad` pairing when the student explicitly opts in (`HAYZEN_ALLOW_LAN=1` or `lan-pairing.enabled` in `hayzen-data/`). Secrets (API keys, OAuth tokens) are encrypted via OS `safeStorage` (DPAPI on Windows, Keychain on macOS, Secret Service on Linux) and stay exclusively in the main/server process. University portals are accessed through an isolated persistent Electron partition (`persist:hayzen-brightspace-<universityId>`) with zero university passwords stored by Hayzen; session-status checks (`hasSessionCookies`) inspect the partition's cookie jar in the main process with zero windows spawned and return only a boolean, never reading or exposing raw cookies to the renderer or LLM.

## Principals

| Principal | How it connects | What it may do |
| --- | --- | --- |
| Desktop renderer (`app://hayzen`) | Loopback WebSocket (`127.0.0.1`) with per-launch 256-bit token + `Origin` check | Call typed RPC methods in `RPC_METHODS`. Never receives raw API keys, OAuth tokens, or university cookies. |
| Arbitrary local web page / browser tab | Network to `127.0.0.1` | Rejected on `/rpc` (missing launch token and disallowed `Origin`). Rejected on `/mcp` unless enabled and presenting the MCP bearer token. Rejected on pairing/device routes by `Origin` and auth checks. |
| External MCP client (e.g. Claude Desktop) | Opt-in HTTP `/mcp` with bearer token | Read-only tools declared with `readOnly: true` in `HAYZEN_TOOLS`. Disabled by default (`403`). Cannot call write RPCs or read secrets. |
| Paired tablet / iPad companion (`/ipad` PWA or native client) | Loopback-only by default; binds LAN (`0.0.0.0`) only when explicitly opted in (`HAYZEN_ALLOW_LAN=1` or `lan-pairing.enabled`). Paired via desktop-minted 5-minute single-use QR grant (`POST /pair/grant` → `POST /pair/redeem`), authenticated with a device token stored only as SHA-256 hash (`paired-devices.json`, `0o600`, `timingSafeEqual`) | Scoped study-surface allowlist only: `server.hello`, read-only semester (`semester.get`, `semester.subscribe`), `materials.*`, `annotations.*`, `flashcards.*`, byte-range `GET /files/:sha256`, and Follow-Me `/cursors`. Blocked (`Unauthorized`) from AI keys/providers (`ai.*`), university cookies/sync (`university.*`, `brightspace.*`), grade/academic mutations (`change.*`), `settings.*`, `mcp.*`, and `data.*` (wipe/export). Revoking (`DELETE /devices/:id`) immediately closes open sockets (`4401`). |
| AI model / provider output | Tool calls & streamed text | Can call declared tools in `HAYZEN_TOOLS`. Cannot mutate academic records directly; edits must go through `propose_change` into the student's Inbox. Citations `[S:id]` are server-verified against tool results from that turn. |
| University portal HTML (Brightspace, Banner, uAchieve) | Fetched inside isolated partition `BrowserWindow` (session presence checked via main-process `hasSessionCookies` without opening a window) | Untrusted remote content. Parsed as data only; never injected as raw HTML into the Hayzen renderer or given Node/Electron IPC access (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`). Raw cookies are never returned to the renderer or LLM. |
| GitHub Releases update feed (installed builds only) | `electron-updater` over HTTPS to `github.com/omaribrahim6/hayzen` releases, checked 15s after launch, hourly, and after wake | Offers a newer version only; never a downgrade. Nothing downloads or installs until the student clicks. The download must match the SHA-512 in the release's `latest*.yml` / `nightly*.yml`; Windows additionally verifies the publisher when the build is signed, and macOS installs in place only when the app is signed (unsigned macOS builds just link to the release page). Updater errors reach the renderer with URLs and credentials stripped. |
| Demo data (`demo.db`) | Separate SQLite file | Strictly isolated from real student records (`hayzen.db`). Clearing demo data deletes `demo.db` without touching `hayzen.db`. |

## What constitutes a real vulnerability

1. **Loopback RPC auth or Origin bypass.** Any request reaching `/rpc` without the per-launch token (or a valid paired device token for allowlisted study methods) or from an unauthorized `Origin`.
2. **Paired-device privilege escalation or unopted LAN exposure.** Binding to `0.0.0.0` without explicit opt-in (`HAYZEN_ALLOW_LAN=1` or `lan-pairing.enabled`), redeeming an expired or already-used QR pairing grant, a paired device accessing AI keys, university cookies/sync, settings, MCP config, wipe/export, or grade mutations, or a revoked device staying connected after `DELETE /devices/:id`.
3. **MCP privilege escalation.** Reaching `/mcp` while disabled, without its bearer token, or invoking a write operation through MCP.
4. **Credential, token, or cookie exposure.** API keys, ChatGPT OAuth tokens, refresh tokens, PKCE verifiers, MCP tokens, paired device tokens, or university session cookies leaking to the renderer, LLM context, error messages, logs, or `data.export`.
5. **Renderer XSS or preload/IPC escape.** Untrusted Brightspace/Banner/AI content executing script in `app://hayzen` or reaching Node/Electron APIs outside `preload.ts`.
6. **AI direct-mutation bypass.** An AI tool or prompt injection mutating courses, assessments, grades, or settings without explicit student approval in the Inbox.
7. **Cross-origin cookie leakage or SSRF.** University portal fetches sending session cookies to arbitrary third-party hosts, or following unintended logout/external redirects.
8. **Update-channel tampering.** An installed build downloading or running an update from anywhere other than the configured GitHub repository's releases, installing without the student's click, accepting a file whose hash doesn't match its manifest, or installing an older version over a newer one.
9. **OS-keychain bypass on desktop.** Storing API keys or OAuth tokens in plaintext when `safeStorage.isEncryptionAvailable()` is true.

## Intended behavior (not vulnerabilities)

- **Same-OS-user local access.** An attacker already executing code as the student's OS user can read local files in `userData` or inspect OS processes. That is outside a local desktop app's threat boundary.
- **User-configured AI endpoints.** When a student explicitly configures an OpenAI-compatible base URL or local Ollama server, Hayzen sends chat prompts to that endpoint as requested.
- **Local CLI subscriptions (`claude`, `agy`, `codex`).** Spawning the student's locally installed CLI runs under the student's own CLI login and OS account.

## Where enforcement lives

- **App protocol, CSP, window sandbox, external URL allowlist, & explicit LAN pairing opt-in (`HAYZEN_ALLOW_LAN=1` / `lan-pairing.enabled`):** [`apps/desktop/src/main.ts`](apps/desktop/src/main.ts)
- **Main-window permissions:** only the trusted `app://hayzen` renderer may get audio-only microphone (dictation) and notifications (opt-in Settings → Reminders, computed locally from the semester). Every other permission and every other origin is denied in [`apps/desktop/src/main.ts`](apps/desktop/src/main.ts).
- **Auto-update policy (feed, no auto-download, no downgrade, error redaction) & release pipeline:** [`apps/desktop/src/updates/`](apps/desktop/src/updates/) & [`.github/workflows/release.yml`](.github/workflows/release.yml)
- **OS secret encryption:** [`apps/desktop/src/safe-storage.ts`](apps/desktop/src/safe-storage.ts)
- **Brightspace data minimization:** sync reads only the student's own data: their "Work To Do" completion (`content/myItems`), grades and feedback, and unread counts (`updates/myUpdates`). Instructor names come from `classlist/paged/?roleId=<instructor role ids from the university manifest>` only, never the full classlist, and the parser drops every row whose role is not an instructor role before anything is stored, so classmates' names and emails never reach the database or the LLM. Paging `Next` links are followed only when they stay on the university's Brightspace origin; item links handed to the system browser are built from that origin and must be `http(s)`: [`apps/server/src/brightspace/sync.ts`](apps/server/src/brightspace/sync.ts), [`packages/core/src/lms-activity.ts`](packages/core/src/lms-activity.ts)
- **Isolated university browser partition, permission deny-list, & zero-window `hasSessionCookies` check:** [`apps/desktop/src/browser-session.ts`](apps/desktop/src/browser-session.ts)
- **Loopback WS token, paired-device RPC allowlist, & strict Origin validation:** [`apps/server/src/rpc/ws-server.ts`](apps/server/src/rpc/ws-server.ts)
- **Paired tablet 5-minute single-use QR grants, SHA-256 `paired-devices.json` (`0o600`), & Follow-Me presence:** [`apps/server/src/sync/pairing.ts`](apps/server/src/sync/pairing.ts) & [`apps/server/src/sync/ipad-pwa.ts`](apps/server/src/sync/ipad-pwa.ts)
- **Opt-in read-only MCP authentication:** [`apps/server/src/mcp/mcp-http.ts`](apps/server/src/mcp/mcp-http.ts)
- **Secret redaction, write-only provider reads, & citation verification:** [`apps/server/src/ai/service.ts`](apps/server/src/ai/service.ts)
- **Read-only tool boundaries & Inbox proposal gating:** [`apps/server/src/tools/registry.ts`](apps/server/src/tools/registry.ts)
- **Demo vs real database isolation:** [`apps/server/src/db/sqlite-engine.ts`](apps/server/src/db/sqlite-engine.ts)
