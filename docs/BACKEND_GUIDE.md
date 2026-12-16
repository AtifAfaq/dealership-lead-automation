# Backend guide for Angular developers

This guide explains the Node backend in plain words, using ideas you already know from Angular. Then it walks you step by step through running the backend, reading its logs, setting breakpoints in VS Code, and calling every endpoint in Postman.

> **Safety first.** A *real* run opens a real dealership website and **sends a real inquiry to that dealer**. Every example in this guide uses **dry run** (`"dryRun": true`), which fills the form but never clicks submit. Section 7 explains exactly what is safe and what is not.

---

## 1. The big picture

In Angular, the browser runs your code. You have components (HTML + CSS + TS), services that hold logic and call APIs, and routing that decides which component shows for a URL.

The backend is the other side of those HTTP calls. It is a Node.js program written in TypeScript, and it has **no HTML and no CSS**, because nobody looks at it directly. It only answers HTTP requests with JSON. Think of it as "a big Angular service that lives on a server".

It uses three libraries:

| Library | What it does | Angular comparison |
| --- | --- | --- |
| **Express** | Listens for HTTP requests and sends responses | The "server side" of `HttpClient`. Its router is like Angular's router, but it maps URLs to *functions* instead of components |
| **Playwright** | Opens a real Chromium browser (no window) and clicks around websites | Like Cypress/Protractor e2e tests, but used to do the actual work |
| **tsx** | Runs `.ts` files directly in development, with auto-restart on save | Like `ng serve` |

What happens when you press **Start** in the dashboard:

```
Angular dashboard                          Node backend (Express)
─────────────────                          ─────────────────────
AutomationApiService.start(url)  ──POST /api/automation/start──▶  returns { jobId } right away (202)
                                                                   job goes into a queue; Playwright starts working
AutomationStore polls every 2s   ──GET /api/automation/status/:jobId──▶ returns the whole job as JSON
                                  ◀── stages, logs, screenshots, result ──
```

The backend never waits for the automation to finish before answering. It replies "job created" immediately, and the frontend keeps asking "how is it going?" every 2 seconds. That is why there is a start call and a status call.

---

## 2. Folder map, with Angular comparisons

Everything lives in `backend/`.

```
backend/
├── package.json          scripts and dependencies (same idea as in Angular)
├── tsconfig.json         TypeScript settings (same idea as in Angular)
├── .env.example          sample settings; copy to .env  (≈ environment.ts)
├── Dockerfile            recipe to run the backend in a container on Render
├── vitest.config.ts      test runner settings (≈ karma/jest config)
├── src/
│   ├── server.ts         starts everything                    (≈ main.ts)
│   ├── app.ts            builds the Express app and middleware (≈ app.config.ts)
│   ├── cli.ts            run one job from the terminal, no HTTP
│   ├── routes/           URL → function mapping               (≈ app.routes.ts)
│   ├── controllers/      read the request, send the response  (≈ a component's .ts, without a template)
│   ├── services/         business logic, singletons           (≈ @Injectable services)
│   ├── automation/       the Playwright steps that drive the browser
│   ├── config/           reads settings from environment vars (≈ environment.ts / APP_CONFIG)
│   ├── types/            TypeScript interfaces                (≈ models/*.ts)
│   └── utils/            small helpers: logger, errors, url, text, fs
├── test/                 unit and integration tests, plus a fake dealer site
└── data/                 created at runtime: saved jobs, screenshots, submission log (not in git)
```

The quickest way to remember it:

| Backend | Closest Angular idea | In one sentence |
| --- | --- | --- |
| `server.ts` | `main.ts` | The file that boots the app |
| `app.ts` | `app.config.ts` + interceptors | Registers CORS, JSON parsing, routes and the global error handler |
| `routes/*.routes.ts` | `app.routes.ts` | "When someone calls this URL with this method, run this function" |
| `controllers/*.controller.ts` | A component's `.ts` | Takes the request, calls a service, returns JSON. Kept thin |
| `services/*.ts` | `@Injectable({ providedIn: 'root' })` | The real logic. Created once and shared (a singleton), just like a root service |
| `config/*.ts` | `environment.ts` | All settings in one place, read from `.env` |
| `types/*.ts` | `core/models/automation.models.ts` | The shapes of the data. The frontend models mirror these |
| `utils/errors.ts` → `HttpError` | `HttpErrorResponse` | The error object that becomes a 4xx/5xx response |
| `app.ts` error handler | An `HttpInterceptor` that catches errors | One place that turns any thrown error into a JSON error response |
| `.env` | `environment.ts` / `env.js` | Settings that change between your laptop and the server |

There is no dependency injection container like Angular's `inject()`. Instead, a service file creates one instance and exports it, for example `export const automationService = new AutomationService();`. Every file that imports it gets the same object, which behaves like a root-provided service.

---

## 3. Follow one request through the code

This is the most useful thing to understand. Here is `POST /api/automation/start`, file by file.

1. **`src/server.ts`** started the app earlier: it called `automationService.init()` (loads saved jobs and the submission log from `data/`), then `createApp()`, then `app.listen(3000)`.
2. **`src/app.ts`** receives the request. Middleware runs in order, like a chain of interceptors:
   - `cors(...)` checks the `Origin` header against `ALLOWED_ORIGINS`.
   - `express.json()` turns the JSON body into `req.body` (bad JSON becomes a 400 here).
   - `app.use('/api/automation', automationRouter)` hands the request to the router.
3. **`src/routes/automation.routes.ts`** matches `POST /start` and calls `startAutomation`.
4. **`src/controllers/automation.controller.ts`** → `startAutomation(req, res)` reads `url` and `dryRun` from the body and calls `automationService.start(url, dryRun)`.
5. **`src/services/automation-service.ts`** → `start()` does the checks:
   - URL missing or invalid → throws `HttpError(400, 'INVALID_URL')`.
   - Decides dry run: `FORCE_DRY_RUN` in `.env`, **or** `dryRun === true` in the body.
   - For a real run only: already submitted to this dealer → `409 ALREADY_SUBMITTED`; a real job for this dealer is already running → `409 ALREADY_RUNNING`.
   - Queue full → `503 QUEUE_FULL`.
   - Otherwise creates the job (`job-store.ts`) and puts it in the queue (`job-queue.ts`).
6. Back in the controller, it answers **202 Accepted** with `{ jobId, status, statusUrl }`. The HTTP request is now finished.
7. In the background, **`job-queue.ts`** starts **`automation-runner.ts`** → `run(job)`, which goes through the 8 stages and calls the files in `src/automation/` one by one.
8. Every log line and stage change is written onto the job object (and saved to `data/jobs/<id>.json`). When the dashboard calls `GET /status/:jobId`, **`getStatus`** in the controller just returns that object.

If anything throws in steps 4 or 5, Express skips straight to the **error handler at the bottom of `app.ts`**, which turns an `HttpError` into `{ "error": "...", "code": "..." }` with the right status code. Anything unexpected becomes `500 INTERNAL` and is logged with `[ERROR] [http] Unhandled error`.

---

## 4. Every file in simple words

### Entry points

| File | What it does |
| --- | --- |
| `src/server.ts` | Boots the app: initializes the service, starts listening on `PORT`, and closes the browser cleanly on Ctrl+C |
| `src/app.ts` | Creates the Express app: CORS, JSON body parsing (max 10 KB), the routes, static screenshots at `/artifacts/...`, a 404 handler, and the global error handler |
| `src/cli.ts` | Runs a single job from the terminal without HTTP: `npm run cli -- <url> --dry-run`. Handy for debugging the automation alone |

### Routes and controllers (the API surface)

| File | What it does |
| --- | --- |
| `routes/health.routes.ts` | `GET /api/health`: "is the server alive, and how busy is the queue?" |
| `routes/automation.routes.ts` | Maps the four automation URLs to controller functions |
| `controllers/automation.controller.ts` | `startAutomation`, `getStatus`, `getReport` (same JSON as status, but as a file download), `listJobs`. Also turns relative screenshot paths into full URLs |

### Services (the logic)

| File | What it does |
| --- | --- |
| `services/automation-service.ts` | The front door for the controllers. Validates the URL, applies dry run and the duplicate guard, creates and queues jobs |
| `services/job-store.ts` | Keeps jobs in memory for fast polling and saves each one to `data/jobs/<id>.json`. After a restart, a job that was still running is marked FAILED and never resumed, so a dealer can't get a second inquiry. Deletes jobs older than 72 hours |
| `services/job-queue.ts` | A waiting line. By default only one browser job runs at a time (`JOB_CONCURRENCY=1`) because Chromium is memory-hungry |
| `services/submission-guard.ts` | **The one-inquiry-per-dealer guard.** Remembers every dealer that got a real inquiry, in `data/submissions.json`, and refuses another for 30 days. It writes the record *before* clicking submit, so even a crash still counts |
| `services/automation-runner.ts` | Runs the 8 stages for one job, enforces the 4-minute time limit, and turns any error into an honest final status (SUCCESS / BLOCKED / NO_CONFIRMATION / FAILED) |

### Automation (the Playwright steps)

These are the "workers". The runner calls them in this order.

| File | Stage | What it does |
| --- | --- | --- |
| `automation/browser.ts` | all | Starts Chromium once, gives each job a fresh private window, retries page loads, closes cookie banners and chat pop-ups |
| `automation/context.ts` | all | One interface listing what every step receives (page, logger, screenshot function, etc.). Like an injected context object |
| `automation/blockers.ts` | after each page load | Spots CAPTCHA, bot walls and "access denied" pages. These are reported as BLOCKED, never bypassed |
| `automation/dealer-info.ts` | 1 Open homepage | Reads the dealer's name and ZIP code from the page |
| `automation/discovery.ts` | 2 Discover inventory | Scores homepage links to find the "New inventory" page |
| `automation/inventory.ts` | 3 Select vehicle | Recognizes vehicle links on the inventory page (VIN, year/make text, URL patterns) |
| `automation/vehicle.ts` | 4 Open vehicle details | Opens one car's page and reads title, VIN, stock number and price |
| `automation/dom-scan.ts` | 5 Detect form | Runs inside the page and lists every form, field and button it can see. Hidden "honeypot" fields are marked and never filled |
| `automation/form-fields.ts` | 5 Detect form | Pure functions that guess what each field is (first name, email, phone, ZIP...) and score which form is the inquiry form |
| `automation/inquiry.ts` | 5–7 Detect, fill, submit | Finds the form (on the page, in a pop-up, in an iframe, or behind a "Check availability" button), fills it, and clicks submit once |
| `automation/verification.ts` | 8 Verify | After the click, looks for proof: "thank you" text, a confirmation page, the form disappearing, the dealer's server accepting the request |

### Config, types and utils

| File | What it does |
| --- | --- |
| `config/env.ts` | Tiny helpers that read an environment variable as a string, number, boolean or list, with a default |
| `config/index.ts` | **All settings in one object** (`config`). The rest of the code reads `config.jobs.timeoutMs` etc., never `process.env` directly |
| `config/test-lead.ts` | The fake person typed into forms (Test Lead, test@gmail.com...). Change with `LEAD_*` variables |
| `types/job.ts` | The `Job` shape: status, stages, result, screenshots, logs. The frontend's `automation.models.ts` mirrors it |
| `types/api.ts` | Request and response shapes for the API, including the error shape `{ error, code }` |
| `utils/logger.ts` | Prints `time [LEVEL] [scope] message` to the terminal |
| `utils/errors.ts` | `HttpError` (becomes an HTTP error response) and `BlockedError` (the site stopped us) |
| `utils/url.ts` | Cleans up the URL you type (adds `https://`) and rejects `localhost`/private addresses |
| `utils/text.ts`, `utils/fs.ts` | Text helpers, and a safe "write JSON file" helper |

---

## 5. Run the backend locally

You need Node.js 20 or newer. Commands below work in PowerShell or the VS Code terminal.

```powershell
cd backend
npm install                  # also downloads Chromium for Playwright
copy .env.example .env       # macOS/Linux: cp .env.example .env
npm run dev                  # starts on http://localhost:3000 and restarts when you save a file
```

**Recommended for debugging:** open `backend/.env` and set

```
FORCE_DRY_RUN=true
```

With this on, *every* job is a dry run, even if Postman or the dashboard forgets to ask for one. Nothing can be submitted to a dealer while it is set. Remove it (or set it to `false`) only when you really mean to send an inquiry.

Other useful `.env` settings while debugging:

| Setting | Why |
| --- | --- |
| `BROWSER_HEADLESS=false` | Shows the Chromium window so you can watch the bot click around |
| `JOB_TIMEOUT_MS=600000` | Gives you 10 minutes instead of 4 when you are paused on breakpoints |
| `PORT=3000` | Change if port 3000 is busy |

`.env` is read only at start-up. After changing it, stop the server (Ctrl+C) and run `npm run dev` again. Saving a `.ts` file restarts it automatically, but editing `.env` does not.

To run the dashboard against it, in a second terminal: `cd frontend`, `npm install`, `npm start`, then open http://localhost:4200. Note that the dashboard **always does real runs**; it has no dry-run switch (unless `FORCE_DRY_RUN=true` is set on the backend).

Other scripts in `backend/package.json`:

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server with auto-restart (≈ `ng serve`) |
| `npm run build` then `npm start` | Compile to `dist/` and run the compiled JS (≈ `ng build` + serving `dist`) |
| `npm run typecheck` | Type errors only, no output |
| `npm test` | Unit tests and integration tests against fake dealer sites on your machine. Safe: nothing real is contacted |
| `npm run cli -- example.com --dry-run` | One job in the terminal, no HTTP or Postman needed |

---

## 6. Read the logs

All logs go to the terminal where `npm run dev` runs. Each line looks like this:

```
2026-12-16T13:42:31.007Z [INFO] [server] Dealership Lead Tester API listening on port 3000
2026-12-16T13:42:47.690Z [INFO] [runner] [1505a007] Stage: Opening homepage - https://www.exampledealer.com/
2026-12-16T13:42:55.558Z [INFO] [runner] [1505a007] Clicking inquiry button "Check Availability"
2026-12-16T13:42:57.064Z [INFO] [runner] [1505a007] Finished with status COMPLETED / outcome NO_CONFIRMATION in 10.4s
```

How to read it: `time`, then `[LEVEL]` (INFO, WARN, ERROR), then `[scope]`, the part of the code that wrote it, then the message. In runner lines, `[1505a007]` is the first 8 characters of the job ID, so you can follow one job.

| Scope | Comes from | Look here when... |
| --- | --- | --- |
| `server` | `server.ts` | The server won't start or stop |
| `http` | `app.ts` | You got a 500 from the API (the full error and stack trace is printed) |
| `job-store` | `services/job-store.ts` | Jobs aren't saved or loaded |
| `job-queue` | `services/job-queue.ts` | A job crashed outside its normal handling |
| `browser` | `automation/browser.ts` | Chromium fails to launch |
| `runner` | `services/automation-runner.ts` | Anything about a specific job: stages, links found, form fields, why it stopped |

Three places hold the same story, so pick whichever is easiest:

1. **Terminal**: everything, including stack traces.
2. **`logs` array in the status response**: the job's own log lines (last 400), shown in Postman or the dashboard. No stack traces.
3. **Screenshots**: every job saves PNGs (`homepage`, `inventory`, `vehicle-details`, `form-filled`, `after-submit` or `failure`). Their URLs are in the `screenshots` array of the status response; open them in a browser. The files themselves are in `backend/data/artifacts/<jobId>/`.

A known harmless line: you may see `[ERROR] [job-store] Failed to persist job ... ENOENT: no such file or directory, rename ...` right when a job starts. Two saves of the same job happen in the same millisecond and the second one trips over the first. The very next save succeeds, so the job is not affected.

---

## 7. Dry run vs real run (read this before Postman)

| | Dry run | Real run |
| --- | --- | --- |
| How | `"dryRun": true` in the body, `--dry-run` on the CLI, or `FORCE_DRY_RUN=true` in `.env` | `dryRun` missing or `false`, and `FORCE_DRY_RUN` not set |
| Visits the dealer's website | Yes (just browsing, like a visitor) | Yes |
| Fills the form | Yes | Yes |
| Clicks submit | **Never** | **Yes: the dealer receives an inquiry** |
| Duplicate guard | Not checked, not recorded. Repeat as often as you like | Checked first. Recorded **before** the click |
| Final result | `COMPLETED` / `NO_CONFIRMATION`, with stages 7 and 8 `SKIPPED` | SUCCESS, NO_CONFIRMATION, BLOCKED or FAILED |

**A real run contacts a real dealership.** Someone at that dealership gets a lead and may call or email the test contact. Only start a real run when you mean it.

**The duplicate guard is per backend.** It lives in `data/submissions.json` of whichever backend handled the job. Your local backend does not know about inquiries sent by the deployed backend (or by a teammate's laptop), and the other way round. So a dealer already tested on the server can still get a second inquiry from your laptop. Keep `FORCE_DRY_RUN=true` locally unless you've checked.

For a completely safe real submit, use the fake dealer site from section 10: it runs only on your machine.

---

## 8. Debug with breakpoints in VS Code

### Option A: JavaScript Debug Terminal (quickest, no setup)

1. In VS Code: **View → Command Palette → "Debug: JavaScript Debug Terminal"**.
2. In that terminal: `cd backend` then `npm run dev`.
3. Click in the gutter to set a red-dot breakpoint, for example in `src/controllers/automation.controller.ts` on the line `const job = automationService.start(body.url, body.dryRun);`.
4. Send the request from Postman. VS Code stops on that line. Hover over `req.body` to see what arrived.

### Option B: a launch configuration (F5)

Create `.vscode/launch.json` in the **repository root** (the existing one in `frontend/.vscode` is only for Angular):

```jsonc
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Backend: debug API",
      "type": "node",
      "request": "launch",
      "cwd": "${workspaceFolder}/backend",
      "runtimeExecutable": "node",
      "runtimeArgs": ["--import", "tsx", "--env-file-if-exists=.env"],
      "program": "${workspaceFolder}/backend/src/server.ts",
      "console": "integratedTerminal",
      "skipFiles": ["<node_internals>/**", "**/node_modules/**"]
    },
    {
      "name": "Backend: debug one dry run (CLI)",
      "type": "node",
      "request": "launch",
      "cwd": "${workspaceFolder}/backend",
      "runtimeExecutable": "node",
      "runtimeArgs": ["--import", "tsx", "--env-file-if-exists=.env"],
      "program": "${workspaceFolder}/backend/src/cli.ts",
      "args": ["https://www.example-dealer.com", "--dry-run"],
      "console": "integratedTerminal",
      "skipFiles": ["<node_internals>/**", "**/node_modules/**"]
    }
  ]
}
```

Then open the **Run and Debug** panel, pick "Backend: debug API" and press **F5**. Stop `npm run dev` first if it's running, or both will fight over port 3000. This mode doesn't auto-restart on save; press the restart button (Ctrl+Shift+F5) after changes.

### Good places for breakpoints

| To see... | Put a breakpoint in |
| --- | --- |
| What the API received | `controllers/automation.controller.ts` → `startAutomation` |
| Why a start request was refused (400/409/503) | `services/automation-service.ts` → `start` |
| What the dashboard gets on every poll | `controllers/automation.controller.ts` → `getStatus` |
| The whole automation, stage by stage | `services/automation-runner.ts` → `workflow` (each stage is marked `// 1.`, `// 2.` ...) |
| Why a job ended FAILED or BLOCKED | `services/automation-runner.ts` → `handleFailure` (inspect `error`) |
| Which links were picked as inventory | `automation/discovery.ts` → `discoverInventoryCandidates` |
| Which form fields were found and filled | `automation/inquiry.ts` → `fillInquiryForm` |
| Why a result was or wasn't confirmed | `automation/verification.ts` |

Tips:

- Set `JOB_TIMEOUT_MS=600000` in `.env` first. The 4-minute job timer keeps running while you're paused, and when it fires it closes the browser.
- Set `BROWSER_HEADLESS=false` to watch the Chromium window move as you step.
- The start request has already returned `202` by the time the runner code runs. Breakpoints in the runner don't block Postman; they pause the background job.
- A **logpoint** (right-click the gutter → Add Logpoint) prints a value without stopping. That's useful in polling code, which runs every 2 seconds.

---

## 9. Call every endpoint in Postman

A ready-made collection is in [`docs/postman/dealership-lead-automation.postman_collection.json`](postman/dealership-lead-automation.postman_collection.json). In Postman: **Import → choose that file**. It has a `baseUrl` variable (default `http://localhost:3000`), and the start request saves the new `jobId` automatically so the status and report requests work right after it. It contains **dry-run requests only**.

If you'd rather build requests by hand, here they are. The example responses below were captured from this backend running locally against the fake dealer site from section 10; only the addresses were swapped for `www.example-dealer.com` and long arrays were shortened.

### 9.1 `GET /` — what is this server?

```
GET http://localhost:3000/
```

**200 OK**

```json
{ "name": "Dealership Lead Tester API", "health": "/api/health", "start": "POST /api/automation/start" }
```

### 9.2 `GET /api/health` — is it alive?

```
GET http://localhost:3000/api/health
```

**200 OK**

```json
{ "status": "ok", "queue": { "waiting": 0, "running": 0 }, "time": "2026-12-16T13:42:42.449Z" }
```

`running: 1` means a job is in progress. `waiting` is how many jobs are queued behind it.

### 9.3 `POST /api/automation/start` — start a job (DRY RUN)

```
POST http://localhost:3000/api/automation/start
Content-Type: application/json
```

In Postman: **Body → raw → JSON**:

```json
{
  "url": "https://www.example-dealer.com",
  "dryRun": true
}
```

**Always check `"dryRun": true` is there before pressing Send.** Without it, this request sends a real inquiry to that dealer (unless `FORCE_DRY_RUN=true` is set in `.env`).

**202 Accepted** (also has a `Location` header pointing to the status URL)

```json
{
  "jobId": "1505a007-1c8d-405e-9f42-f18ebec72406",
  "status": "RUNNING",
  "statusUrl": "/api/automation/status/1505a007-1c8d-405e-9f42-f18ebec72406"
}
```

`status` is `QUEUED` if another job is ahead of it.

Error responses all have the same shape, `{ "error": "<message>", "code": "<CODE>" }`:

| Status | `code` | When | Example `error` |
| --- | --- | --- | --- |
| 400 | `INVALID_URL` | No `url` field | `Field "url" is required.` |
| 400 | `INVALID_URL` | Not a public http(s) address (also `localhost`, `192.168.x.x`...) | `Enter a valid public http(s) dealership homepage URL.` |
| 400 | `BAD_REQUEST` | Body isn't valid JSON (often a missing quote or comma) | `Unexpected token 'b', "{"url": bad json}" is not valid JSON` |
| 409 | `ALREADY_SUBMITTED` | Real run, and this dealer already received an inquiry from this backend in the last 30 days | `This dealership already received a test inquiry on Wed, 16 Dec 2026 13:43:13 GMT. To avoid duplicate leads it will not be submitted again; use dry-run mode to re-test detection.` |
| 409 | `ALREADY_RUNNING` | Real run, and a real job for this dealer is already queued or running | `A job for this dealership is already in progress (52ca1fb2-...).` |
| 503 | `QUEUE_FULL` | 20 jobs already waiting | `Too many automation jobs are waiting. Please try again in a few minutes.` |

A 409 is the duplicate guard doing its job, not a bug. Dry runs never get a 409.

### 9.4 `GET /api/automation/status/:jobId` — how is it going?

```
GET http://localhost:3000/api/automation/status/1505a007-1c8d-405e-9f42-f18ebec72406
```

Send it again every few seconds, the same way the dashboard does. While running, `status` is `RUNNING` and `currentStage` tells you where it is. When finished, the response looks like this (shortened; real values from a dry run):

**200 OK**

```json
{
  "id": "1505a007-1c8d-405e-9f42-f18ebec72406",
  "url": "https://www.example-dealer.com/",
  "dryRun": true,
  "status": "COMPLETED",
  "outcome": "NO_CONFIRMATION",
  "stages": [
    { "key": "OPEN_HOMEPAGE", "label": "Opening homepage", "status": "DONE", "startedAt": "...", "finishedAt": "..." },
    { "key": "DISCOVER_INVENTORY", "label": "Discovering inventory", "status": "DONE" },
    { "key": "SELECT_VEHICLE", "label": "Selecting vehicle", "status": "DONE", "detail": "Vehicle 1: 2025 Toyota Camry LE" },
    { "key": "OPEN_VEHICLE_DETAILS", "label": "Opening vehicle details", "status": "DONE" },
    { "key": "DETECT_FORM", "label": "Detecting inquiry form", "status": "DONE" },
    { "key": "FILL_INQUIRY", "label": "Filling inquiry", "status": "DONE" },
    { "key": "SUBMIT_INQUIRY", "label": "Submitting inquiry", "status": "SKIPPED", "detail": "Dry run: submit intentionally not clicked" },
    { "key": "VERIFY_CONFIRMATION", "label": "Verifying confirmation", "status": "SKIPPED", "detail": "Dry run" }
  ],
  "result": {
    "homepageUrl": "https://www.example-dealer.com/",
    "dealerName": "Fixture Motors",
    "dealerZip": "62701",
    "inventoryUrl": "https://www.example-dealer.com/new-vehicles/",
    "vehicle": { "title": "2025 Toyota Camry LE", "vin": "4T1C11AK5RU123456", "stockNumber": "T12345", "price": "$29,495", "condition": "New" },
    "inquiry": {
      "formFound": true,
      "formDescription": "\"Check Availability\" with fields: firstName, lastName, email, phone, zip, comments, consent (score 118)",
      "formLocation": "modal dialog on page",
      "filledFields": [
        { "role": "firstName", "name": "First Name*", "value": "Test" },
        { "role": "email", "name": "Email*", "value": "test@gmail.com" }
      ],
      "missingRequiredFields": [],
      "submitClicked": false,
      "submissionState": "FORM_FILLED",
      "dryRun": true
    },
    "confirmation": { "confirmed": false, "message": "Dry run: the form was filled but intentionally not submitted.", "evidence": [] }
  },
  "screenshots": [
    { "stage": "homepage", "file": "01-homepage.png", "url": "http://localhost:3000/artifacts/1505a007-.../01-homepage.png" },
    { "stage": "form-filled", "file": "04-form-filled.png", "url": "http://localhost:3000/artifacts/1505a007-.../04-form-filled.png" }
  ],
  "logs": [
    { "at": "...", "level": "info", "message": "Stage: Opening homepage - https://www.example-dealer.com/" },
    { "at": "...", "level": "info", "message": "Filled 7 field(s)" },
    { "at": "...", "level": "info", "message": "Finished with status COMPLETED / outcome NO_CONFIRMATION in 10.4s" }
  ],
  "durationMs": 10382
}
```

How to read a status response, top to bottom:

1. **`status` and `outcome`**: did it finish, and what's the verdict. A dry run that got all the way to the form ends `COMPLETED` / `NO_CONFIRMATION`; that is the *good* dry-run result.
2. **`stages`**: the first one that isn't `DONE` is where it stopped.
3. **`result.blocker`** (only when stopped early): `kind` and `detail` explain why, for example `CAPTCHA`, `NO_INVENTORY`, `NO_FORM`.
4. **`result.error`**: the human-readable failure reason.
5. **`result.inquiry.filledFields`** and **`missingRequiredFields`**: what was typed where.
6. **`logs`**: the step-by-step story.
7. **`screenshots[].url`**: open in a browser to see what the bot saw.

`status` values: `QUEUED`, `RUNNING`, `COMPLETED`, `BLOCKED`, `FAILED`. `outcome` values: `SUCCESS`, `BLOCKED`, `NO_CONFIRMATION`, `FAILED`.

Unknown or expired ID → **404** `{ "error": "No job with this ID exists (it may have expired).", "code": "JOB_NOT_FOUND" }`. Jobs are deleted after 72 hours.

### 9.5 `GET /api/automation/report/:jobId` — download the report

```
GET http://localhost:3000/api/automation/report/1505a007-1c8d-405e-9f42-f18ebec72406
```

Same JSON as status, sent with `Content-Disposition: attachment; filename="report-<jobId>.json"`. In Postman use **Send and Download** to save it as a file. This is what the dashboard's "Download JSON report" button opens.

### 9.6 `GET /api/automation/jobs` — the last 25 jobs

```
GET http://localhost:3000/api/automation/jobs
```

**200 OK**

```json
[
  {
    "id": "1505a007-1c8d-405e-9f42-f18ebec72406",
    "url": "https://www.example-dealer.com/",
    "dryRun": true,
    "status": "COMPLETED",
    "outcome": "NO_CONFIRMATION",
    "createdAt": "2026-12-16T13:42:46.680Z",
    "durationMs": 10382
  }
]
```

Useful to find a job ID you lost. The dashboard doesn't call this one.

### 9.7 Screenshots — `GET /artifacts/:jobId/:file`

```
GET http://localhost:3000/artifacts/1505a007-1c8d-405e-9f42-f18ebec72406/04-form-filled.png
```

Returns the PNG; Postman shows it inline. Copy the URL from `screenshots[].url`.

### 9.8 Anything else → 404

```json
{ "error": "Not found", "code": "NOT_FOUND" }
```

Check for a typo in the path, or a missing `/api`.

---

## 10. A safe playground: a fake dealer site on your machine

The tests include fake dealership websites (`backend/test/fixtures/dealer-site.ts`). You can start one yourself and point the backend at it. Nothing leaves your computer, so you can even try **real** submits, 409s and the full SUCCESS path safely.

1. Create `backend/fixture-site.mts` (don't commit it):

   ```ts
   import { startFixture } from './test/fixtures/dealer-site.ts';
   const site = await startFixture('modal-success');
   console.log(`Fake dealer site running at ${site.url}`);
   ```

   Other variants you can pass instead of `'modal-success'`: `'no-confirmation'`, `'iframe-thank-you-page'`, `'captcha'`, `'bot-wall'`, `'captcha-error'`, `'covered-footer-button'`, `'test-drive-first'`.

2. Run it: `cd backend` then `npx tsx fixture-site.mts`. It prints an address like `http://127.0.0.2:39427/`. Leave it running.
3. The API normally rejects local addresses, so add this to `backend/.env` and restart `npm run dev`:

   ```
   ALLOW_PRIVATE_HOSTS=true
   DATA_DIR=./data-playground
   ```

   `DATA_DIR` keeps playground jobs and submission records apart from your normal ones. **Never set `ALLOW_PRIVATE_HOSTS` on the deployed server.**
4. In Postman, start a job with `"url": "http://127.0.0.2:39427/"` (your printed address). With `"dryRun": true` you get the dry-run result above. Without it, on `modal-success`, you get `SUCCESS` with the evidence list filled in, and a second start for the same address returns `409 ALREADY_SUBMITTED`.
5. When done, remove both lines from `.env` and restart.

---

## 11. Troubleshooting

| What you see | Likely cause | Fix |
| --- | --- | --- |
| Postman: `Error: connect ECONNREFUSED 127.0.0.1:3000` | Backend isn't running, or it's on another port | Run `npm run dev` in `backend/`, check the "listening on port" log line |
| Terminal: `EADDRINUSE: address already in use :::3000` | Something else uses port 3000 (often a second `npm run dev` or a debug session) | Stop the other one, or set `PORT=3001` in `.env` |
| Works in Postman, fails in the dashboard with a CORS error in the browser console | The dashboard's origin isn't in `ALLOWED_ORIGINS` | Add it, e.g. `ALLOWED_ORIGINS=http://localhost:4200`, restart. Postman doesn't send an `Origin`, so it's never blocked |
| Log: `Executable doesn't exist` / Chromium fails to launch | Playwright's browser wasn't downloaded | `npx playwright install chromium` in `backend/` |
| `400 INVALID_URL` for a real-looking address | Typo, missing dot in the domain, or a local/private address | Use the public homepage, e.g. `www.dealer.com` |
| `409 ALREADY_SUBMITTED` | The guard: this backend already sent this dealer an inquiry | Expected. Use `"dryRun": true` to re-test detection |
| Job stuck in `QUEUED` | Another job is running (one at a time by default) | Check `GET /api/health`; wait, or raise `JOB_CONCURRENCY` |
| Job `FAILED` with `Job exceeded the 240s time limit` | Slow site, or you were paused on a breakpoint | Raise `JOB_TIMEOUT_MS` in `.env` |
| `BLOCKED` with `CAPTCHA` / `BOT_PROTECTION` | The dealer site protects itself | Expected; the app never bypasses these. Look at the `failure` screenshot |
| `[ERROR] [job-store] Failed to persist job ... ENOENT ... rename` at job start | Two saves in the same millisecond (harmless) | Ignore; the job's next save succeeds |
| Changed `.env` but nothing changed | `.env` is only read at start-up | Restart the server |

---

## 12. Cheat sheet

```text
Start backend           cd backend && npm run dev
Safe mode               FORCE_DRY_RUN=true in backend/.env (restart after editing)
Watch the browser       BROWSER_HEADLESS=false
Health                  GET  /api/health
Start (dry run)         POST /api/automation/start   { "url": "...", "dryRun": true }
Poll                    GET  /api/automation/status/{jobId}
Download report         GET  /api/automation/report/{jobId}
Recent jobs             GET  /api/automation/jobs
Screenshot              GET  /artifacts/{jobId}/{file}.png
One job, no HTTP        npm run cli -- <url> --dry-run
Tests (all local/fake)  npm test
Breakpoints             JavaScript Debug Terminal → npm run dev, or F5 with the launch.json above
```

Remember: **no `dryRun: true` and no `FORCE_DRY_RUN` means a real inquiry to a real dealer.**
