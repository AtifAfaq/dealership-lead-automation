# Dealership Lead Automation

Enter any dealership homepage URL, and the app tests it end to end. A Playwright browser on the backend finds the new-vehicle inventory, opens a vehicle, submits one test inquiry, and reports whether the dealership **explicitly confirmed** receipt. Nothing is hardcoded per dealership, and no AI is used at runtime.

| Result | Meaning |
| --- | --- |
| **SUCCESS** | Inquiry submitted and an explicit confirmation detected (thank-you message or confirmation page) |
| **BLOCKED** | CAPTCHA, bot protection or access denial stopped the run (never bypassed) |
| **NO CONFIRMATION** | Submission attempted, but no reliable confirmation seen |
| **FAILED** | Unexpected error, or no inventory, vehicle or form found |

**Public URL:** not deployed yet; run it locally (below). Deployment configs are included.
**Outcome:** 5 of 11 dealerships confirmed in the final test round. See [Websites tested live](#websites-tested-live).

![Start screen](docs/screenshots/dashboard-start.png)
![Result screen](docs/screenshots/dashboard-result.png)

## Architecture

```
frontend/  Angular app  ──POST /api/automation/start──▶  backend/  Express API
           (polls every 2s) ◀──GET /api/automation/status/:id──   job queue + Playwright (Chromium)
```

- The **frontend** (Angular, standalone components, Signals) validates the URL, starts a job and polls its status every 2 seconds.
- The **backend** (Express) returns a job ID immediately and runs the automation in the background. Job state is saved to JSON files. The stages are separate modules in `backend/src/automation/`: `browser`, `discovery`, `inventory`, `vehicle`, `inquiry`, `verification`.
- **SUCCESS needs proof.** New acknowledgement text must appear after submit, backed up by the form closing, the dealer's lead API accepting the request, or a redirect to a thank-you page. A 200 response or a click alone is not enough.
- **Safety.** Each dealership is submitted only once (duplicate guard), and the submit is never retried. Honeypot fields and marketing opt-ins are left alone, and CAPTCHAs are never bypassed.

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): module map, every setting, and the API.
New to the Node side? [docs/BACKEND_GUIDE.md](docs/BACKEND_GUIDE.md) explains every backend file in Angular terms and shows how to debug the API with VS Code and Postman.

## Technology stack

Angular 22 (TypeScript, Signals, HttpClient) · Node.js 22 · Express 5 · Playwright 1.66 with Chromium · Vitest · GitHub · Netlify (frontend) · Render (backend, Docker)

## Run locally

Requirements: Node.js 20 or newer.

```bash
git clone https://github.com/AtifAfaq/dealership-lead-automation.git
cd dealership-lead-automation
```

**Backend** (http://localhost:3000):

```bash
cd backend
npm install        # also installs Playwright's Chromium
npm run dev
```

**Angular** (http://localhost:4200), in a second terminal:

```bash
cd frontend
npm install
npm start
```

Open http://localhost:4200, paste a dealership homepage, and click **Start Automation**.

Optional: run one site from the terminal with `npm run cli -- https://www.exampledealer.com --dry-run` (fills the form without submitting). Run the tests with `npm test` in `backend/` (43 tests).

### Configure Playwright

`npm install` downloads Chromium automatically. On a Linux server, use `npx playwright install --with-deps chromium` or the provided Docker image. Settings come from environment variables (see `backend/.env.example`). The main ones:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ALLOWED_ORIGINS` | `http://localhost:4200` | Frontend URL(s) allowed by CORS |
| `BROWSER_HEADLESS` | `true` | Set `false` to watch the browser |
| `JOB_TIMEOUT_MS` | `240000` | Time limit per job |
| `CONFIRMATION_TIMEOUT_MS` | `20000` | How long to wait for a confirmation |
| `LEAD_FIRST_NAME`, `LEAD_LAST_NAME`, `LEAD_EMAIL`, `LEAD_PHONE` | Test, Lead, test@gmail.com, 847-654-3210 | Test lead. The ZIP code comes from the dealer's own address |

The frontend reads the backend URL from `API_BASE_URL` at build time (default `http://localhost:3000`).

## Deployment

- **Backend on Render:** New > Blueprint, then select this repo (`render.yaml` builds `backend/Dockerfile` on the official Playwright image). Use at least the Starter plan, because Chromium needs about 1 GB of RAM. Set `ALLOWED_ORIGINS` to the Netlify URL.
- **Frontend on Netlify:** import the repo (`netlify.toml` builds `frontend/`) and set `API_BASE_URL` to the Render URL.

## Websites tested live

Every dealership got exactly one real inquiry (Test Lead, test@gmail.com, 847-654-3210). All results were observed on 15 Dec 2026 and nothing is extrapolated. Job reports and screenshots for each run are in [`docs/live-tests-round2/`](docs/live-tests-round2) and [`docs/live-tests/`](docs/live-tests).

**Final round (after fixes): 5 SUCCESS, 3 NO CONFIRMATION, 3 BLOCKED out of 11 dealerships**

| Dealership | Vehicle | Result | Evidence |
| --- | --- | --- | --- |
| criswellchevrolet.com | 2026 Chevrolet Trax LT | **SUCCESS** | "An Experienced Internet Manager Will Contact You Shortly" |
| toyotaofkaty.com | 2027 Toyota Corolla LE | **SUCCESS** | "An experienced Internet Manager will contact you shortly" |
| halleenkia.com | 2027 Kia K5 GT | **SUCCESS** | "A team member at Halleen Kia will be in touch with you shortly." |
| kenganleykiamedina.com | 2027 Kia Telluride S | **SUCCESS** | "Thank you for your request! A member of our team will be in contact" |
| teamhonda.com | 2026 Honda Ridgeline TrailSport | **SUCCESS** | "Thank you inquiring! One of our Internet Sales Coordinators will be contacting you soon" |
| prestonford.com | 2026 Ford Bronco Sport | NO CONFIRMATION | Lead API returned 200, but no thank-you shown |
| tomwoodtoyota.com | 2027 Toyota Corolla LE | NO CONFIRMATION | No lead request or acknowledgement observed |
| jeffwylerchevrolet.com | 2025 Nissan Versa (group site) | NO CONFIRMATION | Lead endpoint returned HTTP 422 |
| toyotaofnorthcharlotte.com | 2026 Toyota Corolla LE | BLOCKED | Site: "There is an error with the reCAPTCHA" |
| sterlingmccallhyundai.com | 2026 Hyundai Elantra SE | BLOCKED | reCAPTCHA error after submit |
| planetnissan.com | 2026 Nissan Kicks S | BLOCKED | reCAPTCHA error after submit |

The first round, on earlier code, confirmed 2 of 10 sites (toyotaofclermont.com and hondaofthedesert.com). Its failures led to the fixes in the final round. The full tables, including inventory and vehicle URLs, dry runs on 35 sites, and round 1, are in [docs/TEST-RESULTS.md](docs/TEST-RESULTS.md).

### Blocker: what happened, what was tried, how it was verified

**Akamai "Access Denied" on Dealer.com sites** (e.g. rickcasehonda.com, larrymillertoyota.com):

- **What happened.** About 1 second after the homepage request, the site returned an Akamai "Access Denied" page.
- **What was tried next.** The blocker detector matched the page text, stopped the run, and saved a screenshot. As a diagnostic only, the same sites were opened in a normal visible browser on the same network. They loaded fine there, which showed the block targets headless automation and isn't a broken URL.
- **Outcome.** The spec forbids bypassing anti-bot protection, so nothing was spoofed, and these sites are reported as **BLOCKED**.
- **How it was verified.** A plain HTTP request also got 403, and the saved screenshot shows the denial page.

**reCAPTCHA rejecting submissions:**

- **What happened.** In round 1, the fallback submit skipped the site's own JavaScript.
- **What was tried next.** The submit button is now found and clicked the way a user would.
- **Outcome.** Where a site still answers "There is an error with the reCAPTCHA", the run is reported as **BLOCKED** with that message as evidence. It is never counted as a success.

## License

MIT
