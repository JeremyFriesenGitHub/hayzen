# Hayzen

**Your university life, understood.**

Hayzen is a **100% free, open-source, local-first AI desktop companion** for university students. It connects directly to Brightspace through a built-in persistent browser (no IT approval or Microsoft Entra registration needed), organizes your courses, deadlines, and grades locally in SQLite on your computer, and lets an AI assistant answer questions and propose updates—always with citations and student approval.

## Why Hayzen?

- **Zero setup friction:** Sign in to Brightspace once inside Hayzen's built-in browser—just like Chrome. Sessions stay alive across restarts and support Windows Hello / Touch ID passkeys.
- **100% local-first & private:** Your grades, deadlines, and course files stay on your own computer in local SQLite. Zero servers, zero subscriptions, zero data harvesting.
- **Deterministic math, grounded AI:** Grade calculations, drop-lowest rules, and what-if finals simulations run in deterministic code (`@hayzen/core`). AI reads, explains, and plans using your own **ChatGPT sign-in**, **Ollama** (free & local), or **OpenAI / Anthropic / Gemini** API key—with every claim verified against cited sources.
- **Built for speed & low RAM:** Runs in-process with Electron + Node's built-in SQLite on a worker thread, zero Playwright bloat, and lazy on-demand provider imports.
- **Works with your other AI tools (MCP):** Optional local MCP server lets Claude Desktop, Cursor, or any MCP client query your organized semester safely (read-only).

## Quick Start

```bash
pnpm install
pnpm dev
```

## License

MIT License — see [LICENSE](./LICENSE) and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
