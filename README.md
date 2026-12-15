# Dealership Lead Automation

A web application that tests dealership websites end to end. You enter any dealership homepage URL; the backend opens it in a real Chromium browser, finds the new-vehicle inventory, picks a new vehicle, opens its details page, fills in the inquiry form with a test lead, submits it once, and reports whether the dealership **explicitly confirmed** receipt.

Possible results:

| Outcome | Meaning |
| --- | --- |
| **SUCCESS** | The inquiry was submitted and explicit confirmation was detected (thank-you message, confirmation page or acknowledgment). |
| **BLOCKED** | The site prevented automation: CAPTCHA, bot protection, access denied, or the duplicate-submission guard. Nothing is bypassed. |
| **NO CONFIRMATION** | The submission was attempted but no reliable confirmation was detected. |
| **FAILED** | An unexpected error, or the workflow could not be completed (no inventory, no vehicle, no form). |

Nothing is hardcoded per dealership: no homepage, inventory, vehicle URLs or form selectors. There are no LLM calls at runtime; everything is deterministic DOM inspection.

- **Public application:** _see [Deployment](#deployment) (URL added once deployed)_
- **Live test results:** see [Websites tested live](#websites-tested-live)

## Architecture

```
dealership-lead-automation/
├── frontend/   Angular 22 dashboard (standalone components, Signals, zoneless)
├── backend/    Node.js + Express 5 + Playwright automation engine
├── netlify.toml   Netlify build for the frontend
└── render.yaml    Render Blueprint for the backend (Docker)
```

```
 Angular (Netlify)                       Node/Express (Render, Docker)
 ┌──────────────────┐  POST /start   ┌───────────────────────────────────────────┐
 │ Start form       │ ─────────────▶ │ AutomationService ─▶ JobQueue (FIFO)      │
 │ Progress panel   │  202 {jobId}   │        │                   │              │
 │ Result panel     │ ◀───────────── │   JobStore (JSON files)  AutomationRunner │
 │ AutomationStore  │  GET /status   │        ▲                   │ Playwright   │
 │ (signals, 2s     │ ─────────────▶ │        └── stage updates ──┘ Chromium     │
 │  polling)        │ ◀───────────── │  /artifacts/<job>/*.png  (screenshots)    │
 └──────────────────┘                └───────────────────────────────────────────┘
```

The browser never talks to dealer sites: Playwright runs only on the backend. `POST /api/automation/start` returns a job ID immediately (HTTP 202) and the job runs in the background, so no HTTP request stays open during automation. The frontend polls `GET /api/automation/status/:jobId` every 2 seconds.

### Backend modules (`backend/src`)

| Path | Responsibility |
| --- | --- |
| `server.ts`, `app.ts` | Express setup, CORS, error handling, static screenshots, graceful shutdown |
| `routes/`, `controllers/` | REST endpoints |
| `services/automation-service.ts` | Validates input, applies the duplicate guard, creates and queues jobs |
| `services/job-queue.ts` | Bounded-concurrency FIFO queue (default: one browser job at a time) |
| `services/job-store.ts` | In-memory + JSON-file job store; survives restarts, purges expired jobs |
| `services/submission-guard.ts` | Records every real submission per domain *before* clicking submit; refuses repeats |
| `services/automation-runner.ts` | Runs the stages, enforces the job time limit, maps errors to truthful outcomes |
| `automation/browser.ts` | Chromium lifecycle, per-job contexts, navigation retries, overlay dismissal |
| `automation/discovery.ts` | Scores homepage links to find new-vehicle inventory (sitemap and platform fallbacks) |
| `automation/inventory.ts` | Recognizes new-vehicle listing links (VIN, VDP URL patterns, year/make text) |
| `automation/vehicle.ts` | Opens the vehicle details page and reads title, VIN, stock number, price |
| `automation/inquiry.ts` | Finds the lead form (page, modal, iframe, behind "Check availability"), fills and submits once |
| `automation/form-fields.ts` | Pure field classifier and form scorer (name/email/phone/ZIP/comments/consent) |
| `automation/verification.ts` | Collects confirmation evidence after submit |
| `automation/blockers.ts` | Detects CAPTCHA, bot walls and access-denied pages |
| `automation/dealer-info.ts` | Reads dealer name and ZIP from JSON-LD, microdata or address text |
| `config/` | All settings and the test lead, from environment variables |

### How submission is verified

The runner tracks the submission state precisely: `FORM_FILLED` → `SUBMIT_CLICKED` → `REQUEST_SENT` (a network request carrying the lead's email/phone left the page) → `REQUEST_ACCEPTED` (that request got a 2xx/3xx) → `CONFIRMED`.

**SUCCESS requires strong evidence**, meaning one of:

- New acknowledgement text ("Thank you, your request has been received", "A sales consultant will contact you", …) that was **not on the page before submit**, in the form's own frame, **corroborated** by the form disappearing, a lead request being accepted, or a navigation to a confirmation URL; or
- A navigation to a confirmation page (`/thank-you`, `/confirmation`, …) whose text acknowledges the request.

A 2xx response alone, a hidden form alone, or a click alone is only supporting evidence and results in **NO CONFIRMATION**. Validation errors and error messages are captured as evidence too. Chat widgets and boilerplate ("Thank you for visiting") are ignored. If anything goes wrong after the submit click (timeout, crash), the result is NO CONFIRMATION, never SUCCESS, and the submit is never retried.

### Safety

- One submit click per job; never retried after a click.
- A domain that received a real test inquiry is refused for 30 days (`RESUBMIT_COOLDOWN_HOURS`). The record is written *before* the click.
- Jobs interrupted by a server restart are marked FAILED, never resumed.
- Dry-run mode fills the form but never submits (`dryRun: true`, or `FORCE_DRY_RUN=true` server-wide).
- CAPTCHA and bot protection are reported as BLOCKED, never bypassed.
- Honeypot (off-screen/hidden) fields and forms asking for sensitive data (SSN, DOB, income) are never filled.
- Private/loopback targets are rejected by the API.

## Technology stack

- **Frontend:** Angular 22, TypeScript, standalone components, Signals, zoneless change detection, HttpClient
- **Backend:** Node.js 22, TypeScript, Express 5, Playwright 1.66 (Chromium)
- **Tests:** Vitest (backend unit + browser integration tests against local fixture dealer sites; Angular unit tests)
- **Hosting:** GitHub, Netlify (frontend), Render (backend, Docker)

## Local installation

Requirements: Node.js 20+ (22 recommended) and npm.

```bash
git clone https://github.com/AtifAfaq/dealership-lead-automation.git
cd dealership-lead-automation
cd backend && npm install     # also downloads Playwright's Chromium
cd ../frontend && npm install
```

### Run the backend

```bash
cd backend
cp .env.example .env          # optional
npm run dev                   # http://localhost:3000 (watch mode)
# or: npm run build && npm start
```

Run one dealership from the command line without the UI:

```bash
npm run cli -- https://www.exampledealer.com --dry-run   # finds and fills the form, does not submit
npm run cli -- https://www.exampledealer.com             # real single submission
```

Tests:

```bash
npm test          # unit + integration (integration needs Chromium)
```

### Run Angular

```bash
cd frontend
npm start         # http://localhost:4200, talks to http://localhost:3000
```

The API base URL comes from `API_BASE_URL` at build/serve time (written to `public/env.js` by `scripts/set-env.mjs`):

```bash
API_BASE_URL=https://your-backend.onrender.com npm run build
```

### Configure Playwright

`npm install` in `backend/` runs `playwright install chromium`. On Linux servers without the system libraries run `npx playwright install --with-deps chromium`, or use the Docker image (`backend/Dockerfile`, based on `mcr.microsoft.com/playwright`). To use another Chromium binary set `BROWSER_EXECUTABLE_PATH`. Set `BROWSER_HEADLESS=false` to watch the browser locally.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `ALLOWED_ORIGINS` | `http://localhost:4200` | CORS origins, comma separated (`*` for any) |
| `PUBLIC_BASE_URL` | request host | Base URL for screenshot links |
| `DATA_DIR` | `./data` | Jobs, screenshots and the submission log |
| `JOB_CONCURRENCY` | `1` | Parallel browser jobs |
| `JOB_MAX_QUEUE` | `20` | Max waiting jobs |
| `JOB_TIMEOUT_MS` | `240000` | Hard limit per job |
| `JOB_RETENTION_HOURS` | `72` | Finished jobs and screenshots are deleted after this |
| `NAVIGATION_TIMEOUT_MS` | `45000` | Page navigation timeout |
| `ACTION_TIMEOUT_MS` | `10000` | Click/fill timeout |
| `NAVIGATION_RETRIES` | `2` | Retries for transient navigation errors |
| `CONFIRMATION_TIMEOUT_MS` | `20000` | How long to watch for confirmation after submit |
| `BROWSER_HEADLESS` | `true` | Headless Chromium |
| `BROWSER_EXECUTABLE_PATH` | Playwright's | Custom Chromium binary |
| `BROWSER_BLOCK_HEAVY_RESOURCES` | `false` | Block images/fonts/media on small hosts |
| `RESUBMIT_COOLDOWN_HOURS` | `720` | Duplicate guard window per domain |
| `FORCE_DRY_RUN` | `false` | Never submit, server-wide |
| `LEAD_FIRST_NAME`, `LEAD_LAST_NAME`, `LEAD_EMAIL`, `LEAD_PHONE`, `LEAD_FALLBACK_ZIP` | Test / Lead / test@gmail.com / 847-654-3210 / none | Test lead values; ZIP is discovered from the dealer's public address |

## API

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/automation/start` | Body `{ "url": "https://dealer.com", "dryRun": false }` → `202 { jobId, status, statusUrl }`. `400` invalid URL, `409` already submitted / running, `503` queue full |
| `GET` | `/api/automation/status/:jobId` | Job status, stages, result, evidence, screenshots, logs |
| `GET` | `/api/automation/report/:jobId` | The same report as a downloadable JSON file |
| `GET` | `/api/automation/jobs` | Recent jobs |
| `GET` | `/api/health` | Health and queue size |

Job `status` is one of `QUEUED`, `RUNNING`, `COMPLETED`, `BLOCKED`, `FAILED`; `outcome` is `SUCCESS`, `BLOCKED`, `NO_CONFIRMATION` or `FAILED`.

## Deployment

### Backend on Render

1. In Render choose **New > Blueprint** and select this repository (it reads `render.yaml`), or create a **Web Service** with runtime **Docker**, root directory `backend`.
2. Use at least the **Starter** plan: Chromium needs about 1 GB of memory, and the free plan (512 MB, sleeps when idle) is not reliable for browser automation.
3. Attach a disk at `/data` (included in the Blueprint) so jobs and the duplicate-submission log survive deploys.
4. Set `ALLOWED_ORIGINS` to the Netlify URL and `PUBLIC_BASE_URL` to the Render URL.

### Frontend on Netlify

1. **Add new site > Import from Git**, pick this repository. `netlify.toml` sets base `frontend`, command `npm run build`, publish `dist/frontend/browser`.
2. Set the environment variable `API_BASE_URL` to the backend URL and deploy.

## Websites tested live

All results below were actually observed. They were run with the backend CLI (`npm run cli`) in the default headless Chromium mode, from a residential connection on Windows, on 15 December 2026. Nothing is extrapolated.

### Phase 1: dry runs (form found and filled, submit intentionally not clicked)

A dry run executes every stage up to and including filling the form, then stops. A completed dry run therefore ends as `NO_CONFIRMATION` by design.

| # | Dealership homepage | Platform (where identified) | Inventory URL found | Vehicle selected | Inquiry form | Dry-run result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | donmcgilltoyota.com | not identified | `/new-vehicles/` | New 2026 Toyota bZ XLE | "Schedule Test Drive", on page | Form filled |
| 2 | pattypeckhonda.com | not identified | `/new-vehicles/` | New 2027 Honda Civic Sedan LX | "Get Today's Price", modal | Form filled |
| 3 | bobjohnsonchevy.com → rjchevrolet.com | DealerOn | `/searchnew.aspx` | 2026 Chevrolet Equinox LT | "Confirm Availability", modal | Form filled |
| 4 | toyotaofclermont.com | not identified | `/new-vehicles/` | New 2026 Toyota Tacoma SR5 | "Ask a Question", on page | Form filled |
| 5 | lindsaychevrolet.com | DealerOn | landing page with new listings | 2026 Chevrolet Colorado LT | "Confirm Availability", modal | Form filled |
| 6 | hondaofthedesert.com | not identified | `/new-vehicles/` | New 2026 Honda Civic Hatchback Sport | "Schedule Test Drive", modal | Form filled |
| 7 | kendallford.com | not identified | `/new-vehicles/` | New 2026 Ford Bronco Sport Big Bend | opened by "Check Availability", modal | Form filled |
| 8 | toyotaofcoolsprings.com | Dealer eProcess | none (all 6 candidates challenged) | none | none | **BLOCKED** (Cloudflare) |
| 9 | rickcasehonda.com | Dealer.com | none | none | none | **BLOCKED** (Akamai "Access Denied") |
| 10 | lexusofmanhattan.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 11 | larrymillertoyota.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 12 | sunriseford.com | Dealer.com | none | none | none | **BLOCKED** (Akamai) |
| 13 | classicchevy.com | n/a | n/a | n/a | n/a | **FAILED**: `net::ERR_CONNECTION_REFUSED` (the test network resolved the domain to a private address) |

Headless dry runs reached a filled inquiry form on **7 of 13** sites. Typical run time was 26 to 46 seconds.

### Phase 2: real submissions (one per site)

_Not run yet. Results will be added here only after each site has actually been submitted to once, together with the confirmation evidence and screenshots in `docs/live-tests/`._

### Blocker encountered, what was attempted next, and how it was verified

**Akamai "Access Denied" on Dealer.com sites.** rickcasehonda.com, lexusofmanhattan.com, larrymillertoyota.com and sunriseford.com returned an Akamai "Access Denied … Reference #" page about 1 second after the homepage request.

- **What was tried next:** the runner's blocker detector recognised the page text (not just the status code) and stopped with `BLOCKED / ACCESS_DENIED`, saving a screenshot. As a diagnostic only, the same sites were opened in a visible (headed) browser on the same PC and network. They loaded normally there, and 3 of 4 reached a filled form. That proved the block was bot detection aimed at headless Chromium, not a network or URL problem.
- **Decision:** the project rules forbid bypassing anti-bot protection. The production configuration was therefore *not* changed to run headed or to spoof browser fingerprints, and an earlier `--disable-blink-features=AutomationControlled` launch flag was removed. These sites are reported as BLOCKED.
- **How it was verified:** a plain HTTP request also got HTTP 403, while the headed diagnostic loaded the page. The job report keeps the blocker text, URL and screenshot.

**Cloudflare challenge on toyotaofcoolsprings.com.** The homepage loaded, but the new-inventory page showed "Just a moment…". The runner first reported BLOCKED immediately. It was then changed to wait up to 15 seconds for the automatic browser check to finish on its own (nothing is solved or spoofed), and to try the remaining inventory candidates. All 6 candidates stayed challenged, ending with "Attention Required! | Cloudflare", so the final result is an honest **BLOCKED**.

**Other issues the live dry runs exposed, and how each was fixed:**

- An SMS consent group had every box ticked, including a marketing opt-in and a contradictory "No" option. Now optional marketing and SMS opt-ins are never ticked, and a required consent radio picks the decline option. A re-run confirmed only the contact fields are filled.
- A "Middle Name" field was being filled with the full name.
- A dealer-group landing page that only linked to location sites. It now follows the location link.
- Lead forms that render a few seconds after "Check Availability" is clicked. The runner now polls for the form for up to 8 seconds.

## License

MIT
