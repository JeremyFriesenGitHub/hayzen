# Contributing to Hayzen

Hayzen is an open-source, 100% free, local-first academic workspace for university students. Our goal is to let a student at **any university** sign in once and give themselves (and their AI assistant of choice) complete, deterministic knowledge of their semester.

Review capacity is limited, so focused, well-verified PRs move fastest.

## What we welcome

1. **University manifests & connector drivers.** Adding your university to [`packages/core/src/universities.ts`](packages/core/src/universities.ts) or building a reusable LMS / SIS / degree-audit driver (Canvas, Moodle, Workday, PeopleSoft, DegreeWorks, etc.) is the highest-impact contribution you can make. Start with [docs/internals/02_university-connectors.md](docs/internals/02_university-connectors.md) and [CONTRIBUTING-UNIVERSITIES.md](CONTRIBUTING-UNIVERSITIES.md).
2. **Bug fixes & parser edge cases.** Broken grade rules, timetable/exam date parsing bugs, SSO edge cases, crashes, regressions, and RAM/startup regressions.
3. **Focused improvements.** Open a Discussion or Issue first before spending time on large UI overhauls, new database schemas, or heavy native dependencies so we stay aligned on the architecture.

## Rules for every PR

### One problem per PR
Solve one underlying problem or add one university/driver per PR. Include everything that change needs across contracts, core, server, desktop, web, tests, and docs. Unrelated cleanups and refactors belong in separate PRs.

### Respect the core architecture
Before writing code, read [AGENTS.md](AGENTS.md) and [docs/internals/01_architecture.md](docs/internals/01_architecture.md):
- **Code computes, AI interprets.** Grade math, CGPA projections, free-slot finding, and title cleaning must be deterministic in `@hayzen/core` with unit tests.
- **No direct AI mutation.** Any AI-proposed edit must become a pending Inbox `Change` with transactional undo.
- **No secrets in renderer, logs, or LLM context.** API keys and OAuth tokens live strictly in `SecretStore`.
- **Low RAM & fast startup.** Never introduce Playwright, Puppeteer, secondary Chromium binaries, or heavy synchronous work on startup.

### Never commit student PII or credentials
When contributing a university parser or bug fix:
- **Never** commit real student IDs, names, email addresses, grades, balances, cookies, session tokens, or raw personal HTML dumps.
- Strip all personal values from HTML fixtures before adding them to unit tests.

### Show that it works
In your PR description, explain what changed, how you verified it, and what you observed. `"Tests pass"` alone is not enough.
- Run focused checks: `pnpm typecheck`, `pnpm test`, and `pnpm build` for affected packages.
- For UI changes, attach before/after screenshots (or a short recording for motion/interaction changes) directly to the GitHub PR. Never commit PR-only screenshots into git.

### Conventional commits
Use clear, atomic, conventional commit titles in plain language:
- `feat(core): add McGill Minerva Banner manifest`
- `fix(server): handle Banner SESSID timeout without triggering SSO logout`
- `fix(web): preserve composer draft when switching threads`

## Reporting bugs & requesting universities

- **Bugs:** Use the [Bug report](.github/ISSUE_TEMPLATE/bug_report.yml) form. Search open issues first to avoid duplicates.
- **New universities:** Use the [University integration request](.github/ISSUE_TEMPLATE/university_request.yml) form, or open a PR directly using [CONTRIBUTING-UNIVERSITIES.md](CONTRIBUTING-UNIVERSITIES.md).
- **Security vulnerabilities:** Do **not** open a public issue. Follow [.github/SECURITY.md](.github/SECURITY.md).

## Development setup

See the [development runbook](docs/operations/00_development.md) for prerequisites, local dev commands, Windows notes, and memory profiling.
