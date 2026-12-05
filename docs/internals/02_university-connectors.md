# University Connectors & Single-SSO Sync

Hayzen separates **reusable platform drivers** from **university manifests** so adding a new school rarely requires writing custom scraping code.

## Why Single-SSO Works Without IT Admin Registration

Most universities authenticate their LMS (Brightspace / Canvas), Student Information System (Banner / PeopleSoft), and Degree Audit (uAchieve / DegreeWorks) behind one shared Identity Provider (ADFS, Microsoft Entra, Shibboleth, or CAS).

Hayzen gives each university one isolated persistent Electron session partition (`persist:hayzen-brightspace-<universityId>`) in [`apps/desktop/src/browser-session.ts`](../../apps/desktop/src/browser-session.ts):
1. The student signs in **once** through their university's real login & MFA page inside an on-demand Electron `BrowserWindow` (destroyed immediately on close). Hayzen never sees or stores their university password.
2. During background sync (`university.syncAll`), Hayzen opens a **single hidden `BrowserWindow`** in that same partition, performs same-origin `fetch(..., { credentials: "include" })` calls so `SameSite=Lax/Strict` session cookies are always sent honestly, and destroys the hidden window in `endSync()` (`0 MB` idle RAM).

## Platform Drivers & Hard-Won Implementation Traps

### Brightspace (D2L) — `brightspace_d2l`
- **SameSite cookie trap:** Out-of-page Electron `session.fetch()` omits Brightspace's `d2lSessionVal` / `d2lSecureSessionVal` cookies, causing HTTP 403. Always execute D2L API fetches inside the hidden same-origin Brightspace window.
- **Silent SAML re-entry:** When a manifest specifies `lms.ssoButtonPattern` (e.g. `"MyCarletonOne"`), landing on `/d2l/login` while the shared IdP cookie is still valid automatically clicks the SAML button to re-enter `/d2l/home` without prompting the user.
- **Enrollment ordering:** D2L returns enrollments oldest-first; [`apps/server/src/brightspace/parser.ts`](../../apps/server/src/brightspace/parser.ts) sorts newest-first before applying the active-course cap.

### Ellucian Banner Self-Service (SSB) — `ellucian_banner_ssb`
Verified live against Carleton Central (`central.carleton.ca/prod/`):
1. **Per-request `SESSID` rotation:** Banner 8 SSB rotates its `SESSID` cookie on every HTTP response. **Never** run Banner requests with `Promise.all`—always execute sequentially (`for ... await`).
2. **The `p_idm_logout` / `wsignout1.0` trap:** Requesting a Banner sub-page with an expired `SESSID` returns a `<meta http-equiv="refresh" content="0;url=/prod/twbkwbis.p_idm_logout">` that redirects to the university IdP's global sign-out endpoint (`?wa=wsignout1.0`), killing the user's SSO session across all apps!
   - **Mitigation:** Before entering Banner, `fetchPortalPage(..., { clearOriginCookiesBeforeEntry: true })` deletes **only** cookies on Banner's origin (`central.carleton.ca`) while preserving the IdP session (`cufed.carleton.ca`), then loads `ssoEntryUrl` (`https://ssoman.carleton.ca/ssomanager/c/SSB`) to mint a fresh `SESSID` silently. Parsers check `isBannerSessionExpired(html)` and never follow `p_idm_logout`.
3. **Standard Banner SSB procedures reused across Banner universities:**
   - `bwskfshd.P_CrseSchdDetl` — Detailed schedule (courses, CRNs, lectures/labs/tutorials, buildings, rooms, instructors, date ranges).
   - `bwskogrd.P_ViewTermGrde` → `bwskogrd.P_ViewGrde` — Term selector & official final grades + program/standing metadata.
   - `bwskrsta.P_RegsStatusDisp` — Registration time-tickets and curriculum info.
   - `bwskoacc.P_ViewHold` — Administrative holds.
   - Optional school-specific exam schedule procedure (e.g. Carleton's `pkg_exam_class_list.p_exam_list`).

### CollegeSource uAchieve — `uachieve_audit`
- Navigating to `audit.dashboardUrl` (e.g. `https://carleton.uachieve.com/dashboard`) auto-authenticates via SAML from the shared IdP session into `/selfservice/audit/`.
- Sync reads `/selfservice/audit/list.html`, locates the newest `read.html?...` link via `parseUAchieveLatestAuditLink`, and parses requirement groups via `parseUAchieveAuditHtml`.

## Adding a New University or Platform Driver

- **Adding a university that uses existing drivers (Brightspace / Banner / uAchieve):** Follow [CONTRIBUTING-UNIVERSITIES.md](../../CONTRIBUTING-UNIVERSITIES.md) and add a manifest entry in [`packages/core/src/universities.ts`](../../packages/core/src/universities.ts).
- **Adding a new platform driver (e.g. Canvas, Moodle, Workday, DegreeWorks):**
  1. Add the driver kind to `PlatformDriverKindSchema` in [`packages/contracts/src/domain.ts`](../../packages/contracts/src/domain.ts).
  2. Write pure, zero-DOM parsers in `packages/core/src/` with unit tests using anonymized fixtures (never commit real student data).
  3. Wire the driver into [`apps/server/src/connectors/university-sync.ts`](../../apps/server/src/connectors/university-sync.ts) reusing `bridge.fetchPortalPage`.
