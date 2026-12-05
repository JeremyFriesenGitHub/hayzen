# Hayzen

**Your university life, understood.**

Hayzen is a **100% free, open-source, local-first AI desktop workspace** for university students. Sign in **once** through your university's built-in SSO browser (no IT admin approval needed) to bring your entire academic graph—**courses, live grades, weekly class timetable, official exam schedule & seat rows, official transcript & CGPA, holds, and degree audit**—into local SQLite on your own laptop, ready for any AI model you choose.

## Why Hayzen?

- **One university sign-in, everything synced:** On single-SSO universities (like Carleton University), signing in once unlocks Brightspace, Carleton Central (Ellucian Banner SSB), and myAudit (uAchieve) together—with zero passwords stored in Hayzen.
- **Built for any university:** Reusable platform drivers (`brightspace_d2l`, `ellucian_banner_ssb`, `uachieve_audit`) + tiny declarative manifests mean any student can add their school in under 40 lines. See [CONTRIBUTING-UNIVERSITIES.md](./CONTRIBUTING-UNIVERSITIES.md).
- **AI-first, model-agnostic:** Use your existing local subscriptions (**Claude Code**, **Antigravity / Gemini**, **Codex**), **Sign in with ChatGPT**, **Ollama** (100% offline & free), or any API key (**Anthropic**, **Gemini**, **OpenAI / OpenRouter / Groq**)—with 13 deterministic academic tools and server-verified `[S:id]` citations.
- **Code computes, AI interprets:** Course grades, drop-lowest rules, minimum-exam hurdles, CGPA projections, and open study slots are calculated deterministically in `@hayzen/core`. AI suggestions always land in your **Inbox** with transactional Approve / Dismiss / Undo.
- **Ultra-low RAM & fast startup:** Built-in `node:sqlite` on a worker thread, zero Playwright bloat, lazy AI SDK loading, and `0 MB` idle university browser overhead.
- **Local MCP server (opt-in):** Expose your read-only academic tools to Claude Desktop, Cursor, or any local MCP client.

## Quick Start

```bash
pnpm install
pnpm build
pnpm --filter @hayzen/desktop start
```

For hot-reload development (`Vite` + `Electron`), see the [Development Runbook](./docs/operations/00_development.md).

## Documentation

- **Students:** [User Guide](./docs/user/README.md)
- **Contributors & Maintainers:** [Documentation Index](./docs/README.md) · [Architecture](./docs/internals/01_architecture.md) · [University Connectors](./docs/internals/02_university-connectors.md) · [AI & Tools](./docs/internals/03_ai-and-tools.md)
- **Adding Your University:** [CONTRIBUTING-UNIVERSITIES.md](./CONTRIBUTING-UNIVERSITIES.md)
- **Contributing & Governance:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)

## License

MIT License — see [LICENSE](./LICENSE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
