# Release & Maintenance Runbook

## Shipping a Release

Hayzen ships installers and auto-updates through GitHub Releases: `electron-builder` makes the installers and `electron-updater` manifests, and installed apps update from the release marked **Latest**. There is one track. Every release goes to every student.

To release, open **Actions → Release → Run workflow** and pick what to ship, or run `gh workflow run release.yml -f release=patch`. CI works out the version from the latest release, so there is no tag to push and no version to bump in the repo (the `version` fields in `package.json` are only a fallback for local builds).

| Pick           | Version (after `2.1.0`) | Use it for                                                                                                           |
| -------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **patch**      | `2.1.1`                 | Fixes, a new school, small additions. The usual choice.                                                              |
| **minor**      | `2.2.0`                 | A feature worth telling students about.                                                                              |
| **major**      | `3.0.0`                 | A change students have to prepare for.                                                                               |
| **test build** | `2.1.1-rc.57`           | Trying a risky change yourself first. Works on any branch and publishes nothing: the installers are on the run page. |

[`.github/workflows/release.yml`](../../.github/workflows/release.yml) resolves the version, runs typecheck + tests, builds on Windows (NSIS x64), macOS (DMG + zip, arm64 and x64 in one job) and Linux (AppImage + .deb x64), boots each packaged app once against a throwaway data folder, checks that it really updates itself from a local feed (`apps/desktop/scripts/update-check.mjs`), then creates the release as a **draft**, uploads everything, and only then publishes it. Updaters never see a release whose manifest points at a file that isn't there yet. Then it redeploys hayzen.ca, which lists schools that are on `main` but not in the latest release under **Coming in the next update**.

A test build opens the same data folder as the installed app, so a database migration in it is permanent. It updates itself to the next release.

### When to release

- **Right away:** broken sync or sign-in, wrong grades or deadlines, lost data, a crash, or a school students are waiting for.
- **Everything else:** at most once a day, batched.
- **Test build first:** changes to the updater, packaging, database migrations, or sign-in.

Decided 2026-12-25: the Nightly track (2026-12-06 to 2026-12-25) was dropped. Almost nobody installed it, and each stable release was built at the same moment as its nightly, so it never caught anything first.

### What installed apps do

- 15 seconds after launch, every hour, and 15 seconds after the computer wakes, the app checks the release marked Latest (`apps/desktop/src/updates/`).
- A newer version downloads in the background and installs when the student quits. The sidebar shows **Restart to update** once it is ready, and **Settings → Updates** shows progress and a manual check. A failed download is retried by the next check.
- A `.deb` install asks for the administrator password, so it waits for the click. A macOS build that can't replace itself shows **Update available**, which opens the release page.
- Downgrades are never offered, so a bad release is fixed by shipping a newer one.
- Installs from the retired Nightly track (`X.Y.Z-nightly.*`) follow the same releases (since 2026-12-25).
- Before installing, the app closes the SQLite worker and RPC server, then runs the installer silently and relaunches. Student data in `<appData>/@hayzen/desktop/hayzen-data` is untouched. Installed and dev builds deliberately share that folder (and so can't run at the same time).
- Updates are off in dev (`pnpm dev`/`start`), in builds packaged with `--no-feed`, with `HAYZEN_DISABLE_AUTO_UPDATE=1`, and for Linux users running a loose binary instead of the AppImage or .deb.

### Signing (optional, but needed for a smooth first install)

Without certificates the workflow still ships working unsigned installers:

- **Windows** shows a SmartScreen warning on first install. Auto-updates work.
- **macOS** needs System Settings → **Privacy & Security** → **Open Anyway** the first time, and Squirrel.Mac refuses to update an unsigned app. So unsigned builds swap their own `.app` (`apps/desktop/src/updates/mac-install.ts`). When they can't (run from the disk image, or no write access to the folder), **Get the update** opens the release page instead. Decided 2026-12-25: no paid Apple certificate for now.

To sign, add these repository secrets (Settings → Secrets and variables → Actions). The workflow picks them up automatically:

| Secret                                                     | Used for                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------- |
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD`                     | Developer ID Application certificate (base64 `.p12`) and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Notarization                                                          |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`                     | Windows code-signing certificate (base64 `.pfx`) and its password     |

### Updates through apt (optional, off until there is a key)

With a signing key set up, `sudo apt update && sudo apt upgrade` updates `.deb` installs, without an apt server. The `.deb` installs an apt source ([`hayzen.sources`](../../apps/desktop/resources/apt/hayzen.sources)) that reads a signed package list from the Latest release. The publish job adds that list, `Packages` and `InRelease`, with [`apt-index.cjs`](../../.github/scripts/apt-index.cjs). The in-app updater keeps working next to it.

To turn it on, make a key that has no passphrase and is used for nothing else, in a keyring you delete afterwards:

```bash
export GNUPGHOME="$(mktemp -d)"
gpg --batch --passphrase '' --quick-gen-key "Hayzen releases" rsa4096 sign never
# The repository secret APT_SIGNING_KEY. Keep an offline backup too.
gpg --armor --export-secret-keys
# The public key, to commit.
gpg --armor --output apps/desktop/resources/apt/hayzen.asc --export
gpgconf --kill all; rm -rf "$GNUPGHOME"; unset GNUPGHOME
```

Add the secret before you commit the public key. From then on every official `.deb` carries the source. Builds with a custom feed or no feed omit it. The signing job checks that the package is Hayzen for amd64 and matches the release version. A student gets it with the first one they install, by hand or with the in-app updater, and apt can update Hayzen from the release after that. On a computer where you try a test build before the first signed release is out, `apt update` fails until it is; `sudo apt purge hayzen` removes the source.

- **Once this is on, it stays on: every later release must be signed.** The source stays on students' computers, even after `apt remove` or if you delete the key file here. A Latest release without `InRelease` makes `apt update` fail there, and with it `sudo apt update && sudo apt upgrade` for the rest of their system. The publish job stops if the secret or the key file is missing, or if they don't match. If that job fails, don't publish its draft or files by hand: delete the draft, if there is one, and start a new run.
- **Don't change `hayzen.sources` or rename either file.** They are config files, so dpkg asks a student who edited or deleted their copy which version to keep. The in-app updater can't show that question, so their update stops halfway, and on Ubuntu 24.04 and later Hayzen doesn't open again, until they run `sudo dpkg --force-confold --configure -a`. A renamed file ends up next to the old one.
- **Don't lose the key.** apt rejects a new one until the student installs a `.deb` that carries it, by hand or with the in-app updater. To replace it, for example after a leak, make a new key but add its public half to the file (`gpg --armor --export >> apps/desktop/resources/apt/hayzen.asc`), and keep signing with the old one for a few releases. Then change the secret and take the old key out of the file.
- **Don't edit or delete a published release.** apt downloads the `.deb` from its own release, even after a newer one is out, and checks it against the signed list.
- **If a student's `apt update` keeps reporting "unexpected size" or "Hash Sum mismatch" for Hayzen,** it was once interrupted at a bad moment. `sudo apt clean` fixes it.

### Building an installer locally

```bash
pnpm dist            # pnpm build + an installer for this OS into apps/desktop/release/
node apps/desktop/scripts/package.mjs --platform mac --arch arm64 --version 2.0.0 --no-feed
```

Smoke-test a packaged build without touching real student data:

```bash
HAYZEN_USER_DATA_DIR="$(mktemp -d)" HAYZEN_BENCHMARK_EXIT=1 apps/desktop/release/win-unpacked/Hayzen.exe
```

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
