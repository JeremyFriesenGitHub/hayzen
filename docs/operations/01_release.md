# Release & Maintenance Runbook

## Commit & History Discipline

- Keep commits **atomic and scoped** (`feat(core): ...`, `fix(server): ...`, `fix(web): ...`, `docs: ...`). Never squash unrelated features across packages into one commit.
- Update docs when durable architectural boundaries or contributor workflows change; do not append changelogs into internal design docs.

## Pre-Release Verification Checklist

Before cutting a release or tagging `main`:

1. **Full workspace check & desktop bundle sync:**
   ```bash
   pnpm typecheck
   pnpm test
   pnpm --filter @hayzen/desktop build
   pnpm build
   ```
   Confirm `apps/desktop/dist-electron/{main,preload,sqlite-worker,ai-service}.cjs` builds cleanly whenever `apps/server`, `apps/desktop`, or `packages/*` changed.
2. **Startup & memory budget profile:**
   ```bash
   node scripts/profile-memory.mjs
   ```
   Verify compiled bundle sizes, SQLite worker cold-start latency, and host RSS/heap usage against a temporary directory (never a live student `hayzen-data/` directory).
3. **Real Electron smoke & memory check:**
   ```bash
   HAYZEN_BENCHMARK_EXIT=1 pnpm --filter @hayzen/desktop start
   ```
   Confirm exit code `0`, `0` renderer console errors, `totalProcessCount <= 4`, and `readyToShowMs < 1000`.
4. **Security boundary sanity check:**
   - Confirm `/rpc` rejects missing tokens and untrusted `Origin` headers (covered by `apps/server/src/server.test.ts`).
   - Confirm `/mcp` is disabled by default (`403`).
   - Confirm the desktop server binds loopback (`127.0.0.1`) by default unless `HAYZEN_ALLOW_LAN=1` or `lan-pairing.enabled` is present, and paired tablet tokens stay restricted to the study-surface RPC allowlist.
   - Confirm no secrets or student PII exist anywhere in git history (`git log --stat`).
5. **Third-party notices:**
   - Verify [`THIRD-PARTY-NOTICES.md`](../../THIRD-PARTY-NOTICES.md) accurately credits MIT upstream inspirations and runtime dependencies without using third-party trademarks or branding.

## Triaging Community University PRs

When reviewing a new university manifest or connector PR:
1. Check that **zero student PII** (student IDs, names, real grades, cookies, tokens) appears in code, fixtures, or PR screenshots.
2. Verify all parsing logic is pure, deterministic, and covered by unit tests in `packages/core/src/`.
3. Verify any new Banner/portal sync runs sequentially and never follows global SSO logout redirects (`p_idm_logout` / `wsignout1.0`).
4. Confirm `listUniversitySummaries()` accurately reflects the school's capabilities (`lms`, `timetable`, `exams`, `officialGrades`, `degreeAudit`, `singleSso`).

## Handling Security Advisories

Follow [SECURITY.md](../../SECURITY.md) and [.github/SECURITY.md](../../.github/SECURITY.md):
- Reproduce against a temporary directory, never a live student install.
- Prepare the fix privately (with a regression test) before disclosing advisory details publicly.
- Update [SECURITY.md](../../SECURITY.md) in the same commit if a trust boundary changed.
